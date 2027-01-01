import { describe, expect, it } from 'vitest';
import {
  checkDeletionLimit,
  excludeProtectedProducts,
  findDuplicateOffers,
  findExactDuplicateOffers,
  findInvalidUrlOffers,
  findLowPriceOffers,
  isMissingProductData,
  isNonLpProduct,
  normalizeOfferUrl,
  type OfferRow,
  type ProductRow,
} from '../scripts/cleanup-rules';
import { UNREFRESHABLE_CHANNELS } from '../src/lib/offer-freshness';

let seq = 0;
function offer(overrides: Partial<OfferRow>): OfferRow {
  return {
    id: `offer-${++seq}`,
    product_id: 'p1',
    channel_id: 'yes24',
    vendor_name: 'YES24',
    url: 'https://www.aladin.co.kr/shop/wproduct.aspx?ItemId=1',
    base_price: 40000,
    shipping_fee: 0,
    shipping_policy: null,
    is_stock_available: true,
    badge: null,
    edition_id: null,
    last_checked: '2026-10-01T00:00:00Z',
    created_at: '2026-10-01T00:00:00Z',
    ...overrides,
  };
}
const ids = (rows: Array<{ id: string }>) => rows.map(r => r.id);
const product = (title: string, format: ProductRow['format'], artist = 'Artist'): ProductRow =>
  ({ id: title, title, artist, format });

describe('findInvalidUrlOffers', () => {
  it.each([
    ['yes24', 'https://www.yes24.com/product/goods/199203193'],
    ['kyobo', 'https://hottracks.kyobobook.co.kr/media/music/detail/S000050631095'],
    ['kyobo', 'https://product.kyobobook.co.kr/detail/S000221565159'],
    ['gimbab', 'https://gimbabrecords.com/product/carole-king-tapestry-lp/989/category/32/display/1/'],
    ['aladin', 'https://www.aladin.co.kr/shop/wproduct.aspx?ItemId=715020&amp;partner=openAPI&amp;start=api'],
  ])('%s 정상 주소는 유지한다: %s', (channel_id, url) => {
    expect(findInvalidUrlOffers([offer({ channel_id, url })])).toEqual([]);
  });

  it.each([null, '', 'undefined', '/product/goods/1', 'javascript:void(0)', 'https://'])(
    '열 수 없는 URL은 대상이다: %s',
    url => {
      const bad = offer({ url });
      expect(ids(findInvalidUrlOffers([bad]))).toEqual([bad.id]);
    },
  );
});

describe('findDuplicateOffers', () => {
  it('ItemId가 다른 알라딘 상품은 중복이 아니다', () => {
    expect(findDuplicateOffers([
      offer({ url: 'https://www.aladin.co.kr/shop/wproduct.aspx?ItemId=111&amp;partner=openAPI&amp;start=api' }),
      offer({ url: 'https://www.aladin.co.kr/shop/wproduct.aspx?ItemId=222&amp;partner=openAPI&amp;start=api' }),
    ])).toEqual([]);
  });

  it('추적 파라미터만 다르면 중복이고, 가장 최근에 확인한 것을 남긴다', () => {
    const old = offer({ url: 'https://www.aladin.co.kr/shop/wproduct.aspx?ItemId=111' });
    const fresh = offer({
      url: 'http://www.aladin.co.kr/shop/wproduct.aspx?ItemId=111&amp;partner=openAPI&amp;start=api',
      last_checked: '2026-11-01T00:00:00Z',
    });
    expect(ids(findDuplicateOffers([old, fresh]))).toEqual([old.id]);
    expect(ids(findDuplicateOffers([fresh, old]))).toEqual([old.id]);
  });

  it('3건이 겹치면 2건만 대상이다', () => {
    expect(findDuplicateOffers([offer({}), offer({}), offer({})])).toHaveLength(2);
  });

  it('상품·판매처·채널이 다르면 같은 URL이어도 중복이 아니다', () => {
    expect(findDuplicateOffers([
      offer({}),
      offer({ product_id: 'p2' }),
      offer({ vendor_name: '알라딘 중고' }),
      offer({ channel_id: 'mega-book' }),
    ])).toEqual([]);
  });

  it('모르는 파라미터는 식별자로 취급한다', () => {
    expect(normalizeOfferUrl('https://shop.kr/view?goodsNo=1&utm_source=x'))
      .not.toBe(normalizeOfferUrl('https://shop.kr/view?goodsNo=2&utm_source=x'));
  });
});

describe('findExactDuplicateOffers', () => {
  const aladin = (overrides: Partial<OfferRow> = {}) =>
    offer({ channel_id: 'aladin', vendor_name: '알라딘', created_at: '2026-10-30T02:44:59.100Z', ...overrides });

  it('보호 채널이어도 같은 수집에서 두 번 저장된 동일 행은 1건만 남긴다', () => {
    expect(findExactDuplicateOffers([aladin(), aladin({ created_at: '2026-10-30T02:45:01Z' }), aladin()])).toHaveLength(2);
  });

  it.each<[string, Partial<OfferRow>]>([
    ['가격', { base_price: 39000 }],
    ['URL', { url: 'https://www.aladin.co.kr/shop/wproduct.aspx?ItemId=2' }],
    ['판매처', { vendor_name: '알라딘 중고' }],
    ['상품', { product_id: 'p2' }],
    ['배송 문구', { shipping_policy: '중고 3건' }],
    ['5초 넘는 생성 시각', { created_at: '2026-10-30T02:45:10Z' }],
  ])('%s 이(가) 다르면 유지한다', (_name, difference) => {
    expect(findExactDuplicateOffers([aladin(), aladin(difference)])).toEqual([]);
  });
});

describe('보호 채널', () => {
  it.each([...UNREFRESHABLE_CHANNELS, '처음보는채널', null])('%s offer는 삭제 규칙에 걸리지 않는다', channel_id => {
    const rows = [
      offer({ channel_id, url: null, base_price: 1 }),
      offer({ channel_id, base_price: 1 }),
      offer({ channel_id, base_price: 1 }),
    ];
    expect(findInvalidUrlOffers(rows)).toEqual([]);
    expect(findDuplicateOffers(rows)).toEqual([]);
    expect(findLowPriceOffers(rows)).toEqual([]);
  });
});

describe('findLowPriceOffers', () => {
  it('15,000원 미만만 대상이다', () => {
    const cheap = offer({ base_price: 14999 });
    expect(ids(findLowPriceOffers([cheap, offer({ base_price: 15000 }), offer({ base_price: null })]))).toEqual([cheap.id]);
  });
});

describe('isNonLpProduct', () => {
  it.each([
    ['Tapestry', 'LP'],
    ['Tapestry', null],
    ['Sticker', 'LP'],
    ['Sticker', ''],
    ['Lee Eun Mee Twelve Songs [ Lp + CD ]', 'LP'],
    ['The Book Of Souls', 'Vinyl, LP, Album'],
    ['Abcd', null],
    ['Some Album (CD 포함, 2LP)', null],
    ['Blue Monday', '12", 45 RPM'],
    ['Box', 'Vinyl, LP, CD, Box Set'],
    ['Unknown Format', 'Album'],
    ['Array Format', ['Vinyl', 'CD']],
  ])('유지: %s / %s', (title, format) => {
    expect(isNonLpProduct(product(title, format as ProductRow['format']))).toBe(false);
  });

  it.each([
    ['OK Computer', 'CD, Album'],
    ['Nevermind', 'Cassette, Album, Reissue'],
    ['Live At Wembley', ['DVD', 'PAL']],
    ['OK Computer (CD)', null],
    ['Nirvana T-Shirt', ''],
  ])('삭제 대상: %s / %s', (title, format) => {
    expect(isNonLpProduct(product(title, format as ProductRow['format']))).toBe(true);
  });
});

describe('상품 보호', () => {
  it('보호 채널 offer나 사용자 평점이 있으면 후보에서 뺀다', () => {
    const [a, b, c] = ['a', 'b', 'c'].map(id => ({ ...product(id, 'CD'), id }));
    const offers = [offer({ product_id: 'a', channel_id: 'naver' }), offer({ product_id: 'c' })];
    expect(ids(excludeProtectedProducts([a, b, c], offers, new Set(['b'])))).toEqual(['c']);
  });

  it('제목이나 아티스트가 비면 불완전한 상품이다', () => {
    expect(isMissingProductData({ title: ' ', artist: 'x' })).toBe(true);
    expect(isMissingProductData({ title: 'x', artist: 'x' })).toBe(false);
  });
});

describe('checkDeletionLimit', () => {
  const limit = { maxRatio: 0.02, maxCount: 200 };
  it('비율과 절대 건수를 각각 검사한다', () => {
    expect(checkDeletionLimit('offer', 0, 0, limit)).toBeNull();
    expect(checkDeletionLimit('offer', 20, 1000, limit)).toBeNull();
    expect(checkDeletionLimit('offer', 21, 1000, limit)).toContain('비율 상한');
    expect(checkDeletionLimit('offer', 201, 1_000_000, limit)).toContain('절대 상한');
  });
});
