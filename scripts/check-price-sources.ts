/** 가격 출처 로직 확인. 네트워크·DB 를 쓰지 않는다. 상품 데이터는 모두 지어낸 것이다. */
import { isDeepStrictEqual } from 'node:util';
import {
  sellersToReplace, decodeBadge, decodeShippingPolicy, describeShipping, encodeShippingPolicy, isStaleOffer, isWithinTtl,
  partitionOffers, pickBestOffer, sortOverseasOffers, needsDiscogsSearch, needsDomesticSearch, searchedAtStamp, DOMESTIC_VENDORS,
} from '../src/lib/offerRules';
import { collectMatches, fromMinorUnits, isOverseasLpMatch, toOverseasOffers, type CatalogVariant } from '../api-lib/shopify-catalog';
import { isLpCategory, mapYes24Response } from '../api-lib/yes24-api';
import { isValidLpMatch } from '../api/search-prices';

let total = 0;
let failed = 0;
const check = (name: string, actual: unknown, expected: unknown) => {
  total++;
  if (isDeepStrictEqual(actual, expected)) return;
  failed++;
  console.error(`실패: ${name}\n  결과 ${JSON.stringify(actual)}\n  기대 ${JSON.stringify(expected)}`);
};

const NOW = new Date('2026-12-31T00:00:00Z').getTime();
const hoursAgo = (hours: number) => new Date(NOW - hours * 3600_000).toISOString();
const offer = (channelId: string, basePrice: number, ageHours: number, extra = {}) => ({
  channelId, vendorName: channelId, basePrice, shippingFee: 0, inStock: true, lastChecked: hoursAgo(ageHours), ...extra,
});

// --- 해외: 통화 ---
check('KRW 는 그대로', fromMinorUnits({ amount: 63000, currency: 'KRW' }), 63000);
check('JPY 는 그대로', fromMinorUnits({ amount: 4200, currency: 'JPY' }), 4200);
check('USD 는 /100', fromMinorUnits({ amount: 3399, currency: 'USD' }), 33.99);
check('KWD 는 /1000', fromMinorUnits({ amount: 12500, currency: 'KWD' }), 12.5);

// --- 해외: LP 판정 ---
const lp = (title: string, artist: string, album: string, label?: string, description?: string) =>
  isOverseasLpMatch(
    { title, description: { plain: description } },
    { options: label ? [{ name: 'Format', label }] : [] },
    { artist, title: album },
  );
const RAINBOWS = ['Radiohead', 'In Rainbows'] as const;
check('제목에 LP', lp('Radiohead - In Rainbows (LP, Album, RE)', ...RAINBOWS), true);
check('옵션 라벨에만 LP', lp('Radiohead - In Rainbows', ...RAINBOWS, 'LP - Black'), true);
check('2xLP', lp('Radiohead - In Rainbows 2xLP', ...RAINBOWS), true);
check('LP 표기 없음', lp('Radiohead - In Rainbows', ...RAINBOWS), false);
check('CD', lp('Radiohead - In Rainbows CD', ...RAINBOWS), false);
check('CD/LP 상품의 CD 옵션', lp('Radiohead - In Rainbows CD / LP', ...RAINBOWS, 'CD'), false);
check('CD/LP 상품의 LP 옵션', lp('Radiohead - In Rainbows CD / LP', ...RAINBOWS, 'LP'), true);
check('티셔츠', lp('Radiohead In Rainbows Vinyl T-Shirt', ...RAINBOWS), false);
check('굿즈 옵션', lp('Radiohead In Rainbows vinyl', ...RAINBOWS, 'Poster'), false);
check('다른 앨범', lp('Radiohead - Kid A LP', ...RAINBOWS), false);
check('아티스트 없음', lp('In Rainbows LP', ...RAINBOWS), false);
check('아티스트가 설명에만', lp('In Rainbows LP', ...RAINBOWS, undefined, 'The seventh album by Radiohead.'), true);
check('라이브반', lp('Pink Floyd - The Dark Side of the Moon Live at Wembley LP', 'Pink Floyd', 'The Dark Side Of The Moon'), false);
check('50주년반', lp('Pink Floyd - Dark Side of the Moon (50th Anniversary 180g Remastered Vinyl LP)', 'Pink Floyd', 'The Dark Side Of The Moon'), true);
check('원래 라이브 앨범', lp('Nirvana - MTV Unplugged In New York LP', 'Nirvana', 'MTV Unplugged In New York'), true);
check('셀프 타이틀', lp('Metallica - Metallica 2LP', 'Metallica', 'Metallica'), true);
check('셀프 타이틀인데 다른 앨범', lp('Metallica - Master of Puppets LP', 'Metallica', 'Metallica'), false);
check('숫자 제목', lp('Adele - 30 LP', 'Adele', '25'), false);
check('30주년은 앨범 30 이 아니다', lp('Adele - 25 LP', 'Adele', '30'), false);
check('Discogs 동명 번호', lp('Nirvana - Nevermind LP', 'Nirvana (2)', 'Nevermind'), true);
check('발음 기호', lp('Bjork - Debut LP', 'Björk', 'Debut'), true);
check('한글', lp('잔나비 - 환상의 나라 LP', '잔나비', '환상의 나라'), true);
check('한글 앨범에 무관한 LP', lp('Nas - It Was Written (2 Lp) - Vinyl', '잔나비', '환상의 나라'), false);

// --- 해외: 변환·정렬 ---
const variant = (seller: string, amount: number, currency: string, fees: (number | null)[], extra = {}): CatalogVariant => ({
  url: `https://${seller}.example/p?_gsid=abc&utm_source=shopify`, seller: { name: seller }, price: { amount, currency },
  availability: { available: true }, options: [{ label: 'LP' }],
  fulfillment: { methods: [{ type: 'shipping', options: fees.map(fee => (fee === null ? {} : { total: { amount: fee, currency } })) }] },
  ...extra,
});
const rates = new Map<string, number | null>([['KRW', 1], ['USD', 1300], ['NZD', null]]);
const mapped = toOverseasOffers([
  variant('a-unknown', 10000, 'KRW', [null]),
  variant('b-usd', 3000, 'USD', [2000, 1000], { condition: ['secondhand'] }),
  variant('c-free', 45000, 'KRW', [0]),
  variant('d-norate', 100, 'NZD', [0]),
], rates);
check('합계순, 배송비 모르면 뒤로', mapped.map(o => o.seller), ['c-free', 'b-usd', 'a-unknown', 'd-norate']);
check('합계', mapped.map(o => o.totalKrw), [45000, 52000, null, null]);
check('무료와 모름 구분', mapped.map(o => o.shippingKrw), [0, 13000, null, 0]);
check('환율 없으면 현지가만', [mapped[3].priceKrw, mapped[3].price, mapped[3].currency], [null, 1, 'NZD']);
check('중고', mapped.map(o => o.isUsed), [false, true, false, false]);
check('링크 그대로', mapped[0].url, 'https://c-free.example/p?_gsid=abc&utm_source=shopify');
check('빈 목록 정렬', sortOverseasOffers([]), []);
const album = { artist: 'Radiohead', title: 'In Rainbows' };
const v = variant('shop', 100, 'KRW', []);
check('품절·정기구독·중복·잘못된 링크 제외', collectMatches([{
  title: 'Radiohead - In Rainbows LP',
  variants: [v, v, { ...v, url: 'https://x.example/1', availability: { available: false } },
    { ...v, url: 'https://x.example/2', requires: { selling_plan: true } }, { ...v, url: 'javascript:alert(1)' }, { ...v, url: 'https://x.example/3', price: undefined }],
}], album).length, 1);

// --- 오래된 가격 ---
check('29일', isStaleOffer(offer('yes24', 1, 29 * 24), NOW), false);
check('31일', isStaleOffer(offer('yes24', 1, 31 * 24), NOW), true);
check('확인 날짜 없음', isStaleOffer(offer('yes24', 1, 0, { lastChecked: '' }), NOW), true);
check('종료 채널은 최근이어도', ['naver', 'naver-api', 'aladin', 'aladin-api', 'bunjang'].every(c => isStaleOffer(offer(c, 1, 1), NOW)), true);
const mixed = [offer('yes24', 40000, 1), offer('aladin', 10000, 1), offer('discogs', 20000, 1), offer('kyobo', 5000, 40 * 24), offer('dope', 30000, 1, { inStock: false })];
const parts = partitionOffers(mixed, NOW);
check('구역', [parts.domestic, parts.overseas, parts.stale].map(g => g.map(o => o.channelId)), [['yes24', 'dope'], ['discogs'], ['aladin', 'kyobo']]);
check('최저가에 해외·오래된·품절 제외', pickBestOffer(mixed, NOW)?.channelId, 'yes24');
check('6시간 지난 Discogs 는 어디에도 없음', Object.values(partitionOffers([offer('discogs', 1, 6)], NOW)).flat().length, 0);
check('Discogs TTL', [isWithinTtl('discogs', hoursAgo(5), NOW), isWithinTtl('discogs', hoursAgo(6), NOW), isWithinTtl('yes24', hoursAgo(23), NOW)], [true, false, true]);

// --- 재조회 대상 ---
const needs = (offers: ReturnType<typeof offer>[], lastSyncedAt: string | null = null, createdAt: string | null = hoursAgo(1000)) =>
  needsDomesticSearch({ offers, lastSyncedAt, createdAt }, NOW);
check('조회한 적 없음', needs([]), true);
check('국내 가격이 최근', needs([offer('yes24', 1, 23)]), false);
check('국내 가격이 24시간 경과', needs([offer('yes24', 1, 25)], hoursAgo(25)), true);
check('Discogs 가 최근이어도 국내는 따로 본다', needs([offer('yes24', 1, 25), offer('discogs', 1, 1)], hoursAgo(25)), true);
check('종료 채널의 최근 가격은 조회로 치지 않음', needs([offer('aladin', 1, 1)]), true);
check('0건이었지만 24시간 안에 조회함', needs([], hoursAgo(23)), false);
check('다시 조회했는데 0건이면 옛 가격이 있어도 쉰다', needs([offer('yes24', 1, 48)], hoursAgo(1)), false);
check('정상 0건 → 24시간', [23, 24].map(h => needsDomesticSearch({ offers: [], lastSyncedAt: searchedAtStamp(true, NOW) }, NOW + h * 3600_000)), [false, true]);
check('판매처 오류 0건 → 1시간', [0.9, 1].map(h => needsDomesticSearch({ offers: [], lastSyncedAt: searchedAtStamp(false, NOW) }, NOW + h * 3600_000)), [false, true]);
check('상품 등록 시각은 조회로 치지 않음', needs([], hoursAgo(2), new Date(NOW - 2 * 3600_000 + 300).toISOString()), true);
check('등록 직후의 실제 조회는 인정', needs([], hoursAgo(2), new Date(NOW - 2 * 3600_000 - 5000).toISOString()), false);
check('등록 직후 실패한 조회도 1시간 쉰다', needs([], searchedAtStamp(false, NOW), new Date(NOW - 60_000).toISOString()), false);
check('Discogs 재조회', [needsDiscogsSearch([], NOW), needsDiscogsSearch([offer('discogs', 1, 5)], NOW), needsDiscogsSearch([offer('discogs', 1, 6), offer('yes24', 1, 1)], NOW)], [true, false, true]);
check('종료 채널은 조회하지 않음', DOMESTIC_VENDORS.some(vendor => ['naver', 'aladin', 'bunjang'].includes(vendor)), false);

// --- 저장 ---
const seller = (channelId: string, vendorName: string) => ({ channelId, vendorName });
check('교체 단위는 채널+판매처', sellersToReplace([seller('mall', 'A'), seller('mall', 'B'), seller('mall', 'A')]), [seller('mall', 'A'), seller('mall', 'B')]);
const row = (extra = {}) => ({ badge: null, shipping_policy: '', channel_id: 'yes24', vendor_name: 'YES24', url: 'https://www.yes24.com/1', ...extra });
for (const badge of ['used', 'out-of-print'] as const) {
  const stored = encodeShippingPolicy('5만원 무료', badge);
  check(`${badge} 왕복`, decodeBadge(row({ shipping_policy: stored })), badge);
  check(`${badge} 문구 복원`, decodeShippingPolicy(stored), '5만원 무료');
  check(`${badge} 표시가 배송비 판정에 영향 없음`, describeShipping(0, stored, 60000), describeShipping(0, '5만원 무료', 60000));
}
check('새 상품', decodeBadge(row({ shipping_policy: encodeShippingPolicy('5만원 무료') })), undefined);
check('예전 행: 알라딘 중고', decodeBadge(row({ vendor_name: '알라딘 중고' })), 'used');

// --- 배송비 ---
const shipping = (fee: number, policy: string, price = 30000) => {
  const { known, isFree, label } = describeShipping(fee, policy, price);
  return [known, isFree, label];
};
check('금액', shipping(3000, '택배').slice(0, 2), [true, false]);
check('무료배송', shipping(0, '무료배송'), [true, true, '무료배송']);
check('5만원 미만', shipping(0, '5만원 무료'), [false, false, '5만원 이상 무료']);
check('5만원 이상', shipping(0, '5만원 이상 무료배송', 50000), [true, true, '무료배송']);
check('조건부', shipping(0, '조건부 무료'), [false, false, '조건부 무료']);
check('Discogs', shipping(0, '해외배송 별도 · 판매 3건'), [false, false, '배송비 미확인']);
check('상세정보 확인', shipping(0, '상세정보 확인'), [false, false, '배송비 미확인']);
check('빈 문구', shipping(0, ''), [false, false, '배송비 미확인']);

// --- YES24 공식 API (문서 기준) ---
const nevermind = { artist: 'Nirvana', title: 'Nevermind' };
const isMatch = (title: string, isLpKnown: boolean) => isValidLpMatch(title, nevermind, isLpKnown);
const item = (extra = {}) => ({ title: 'Nirvana - Nevermind [LP]', salePrice: 39000, link: 'https://www.yes24.com/product/goods/1', itemStatus: '판매중', goodsType: 'CD/LP', goodsSortNm: 'CD/LP-팝', ...extra });
const envelope = (items: unknown) => ({ success: true, errorCode: null, data: { items } });
check('매핑', mapYes24Response(envelope([item()]), isMatch), [{ title: 'Nirvana - Nevermind [LP]', price: 39000, url: 'https://www.yes24.com/product/goods/1', inStock: true, isOutOfPrint: false }]);
check('CD/LP 분류는 LP 근거가 아님', mapYes24Response(envelope([item({ title: 'Nirvana - Nevermind' })]), isMatch), []);
check('LP 분류', isLpCategory({ goodsSortNm: 'CD/LP-LP(바이닐)-팝' }), true);
check('제목에 없고 분류로 LP', mapYes24Response(envelope([item({ title: 'Nirvana - Nevermind', goodsSortNm: 'CD/LP-LP-팝' })]), isMatch)?.length, 1);
check('절판', mapYes24Response(envelope([item({ itemStatus: '절판' })]), isMatch)?.map(o => [o.inStock, o.isOutOfPrint]), [[false, true]]);
check('검색어 교정으로 온 다른 앨범', mapYes24Response(envelope([item({ title: 'Queen - Jazz [LP]' })]), isMatch), []);
check('결과 없음', mapYes24Response({ success: false, errorCode: 'SEARCH_001', data: null }, isMatch), []);
check('인증 실패 → 폴백', mapYes24Response({ success: false, errorCode: 'AUTH_001', data: null }, isMatch), null);
check('형태 다름 → 폴백', mapYes24Response(envelope([{ name: 'x', price: 1 }]), isMatch), null);
check('다른 도메인 링크 → 폴백', mapYes24Response(envelope([item({ link: 'https://yes24.com.example/1' })]), isMatch), null);
check('HTML 응답 → 폴백', mapYes24Response(null, isMatch), null);

console.log(`가격 출처 확인: ${total}개 중 ${failed}개 실패`);
process.exit(failed ? 1 : 0);
