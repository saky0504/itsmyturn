/**
 * Shopify Global Catalog — 해외 판매처 가격.
 * https://shopify.dev/docs/agents/catalog (Usage guidelines) 를 따른다:
 *  - 상품 상세를 연 사용자에게 보여줄 때만 조회한다. 일괄 수집 금지.
 *  - 결과를 DB 나 메모리에 남기지 않는다. 이 파일에 저장·캐시 코드를 넣지 말 것.
 *  - url 과 판매처 이름은 응답 그대로 쓴다.
 */
import { getKrwRate } from './fx.js';
import { sortOverseasOffers, type OverseasOffer } from '../src/lib/offerRules.js';

const CATALOG_ENDPOINT = 'https://catalog.shopify.com/api/ucp/mcp';
const TOKEN_ENDPOINT = 'https://api.shopify.com/auth/access_token';
/** 저장소의 public/ucp/agent-profile.json. Shopify 서버가 이 주소를 읽는다. */
const DEFAULT_PROFILE_URL = 'https://itsmyturn.app/ucp/agent-profile.json';

// 함수 제한 10초 안에서 끝나도록 나눈다: 토큰 2초 + 검색 4.5초 + 환율 2.5초
const TOKEN_TIMEOUT_MS = 2000;
const SEARCH_TIMEOUT_MS = 4500;
const FX_TIMEOUT_MS = 2500;

interface Money { amount: number; currency: string }

export interface CatalogVariant {
  title?: string;
  url?: string;
  price?: Money;
  availability?: { available?: boolean };
  condition?: string[];
  seller?: { name?: string };
  options?: { name?: string; label?: string }[];
  requires?: { selling_plan?: boolean };
  fulfillment?: {
    methods?: {
      type?: string;
      availability?: { available?: boolean };
      options?: { total?: Money }[];
    }[];
  };
}

export interface CatalogProduct {
  title?: string;
  description?: { plain?: string };
  variants?: CatalogVariant[];
}

// ---- 판정 ----

const LP_WORD = /\b\d*\s?[x×]?\s?lps?\b|vinyl|바이닐|\b(?:12|10)\s?(?:"|”|inch)|\b1[48]0\s?(?:g|gram)\b/i;
const OTHER_FORMAT = /\b\d*x?cds?\b|\bsacd\b|cassette|\btapes?\b|\bdvd\b|blu-?ray|\b8-?track\b|\bdigital\b|\bmp3\b|\b7\s?(?:"|”|inch)/i;
const MERCH = [
  'shirt', 'tshirt', 'tee', 'hoodie', 'sweatshirt', 'poster', 'print', 'sticker', 'decal', 'slipmat', 'mug', 'coaster',
  'clock', 'patch', 'keychain', 'puzzle', 'book', 'songbook', 'magazine', 'frame', 'framed', 'canvas', 'tote', 'sleeves',
  'turntable', 'cap', 'hat', 'socks', 'ornament',
];
/** 같은 이름이 들어가지만 다른 음반인 경우 */
const DIFFERENT_RECORD = [
  'live', 'tribute', 'karaoke', 'instrumental', 'demos', 'outtakes', 'sessions', 'bootleg', 'broadcast', 'lullaby',
  'remixes', 'remixed', 'covers', 'interpretations', 'version', 'versions', 'orchestral', 'unplugged',
];
const STOP_WORDS = new Set(['the', 'of', 'and', 'in', 'a', 'an', 'to', 'for', 'with', 'on', 'at', 'by', 'is', 'it', 's']);
const EDITION_WORDS = new Set([
  'lp', 'lps', 'vinyl', 'record', 'records', 'album', 'disc', 'edition', 'anniversary', 'remaster', 'remastered', 'reissue',
  'repress', 'pressing', 'press', 're', 'rp', 'rm', 'ltd', 'limited', 'deluxe', 'special', 'standard', 'expanded', 'gatefold',
  'stereo', 'mono', 'import', 'eu', 'us', 'uk', 'usa', 'new', 'used', 'sealed', 'mint', 'nm', 'vg', 'g', 'gram', 'grams',
  'heavyweight', 'audiophile', 'half', 'speed', 'master', 'mastered', 'inch', 'x', 'color', 'colored', 'colour', 'coloured',
  'black', 'white', 'red', 'blue', 'green', 'pink', 'yellow', 'orange', 'purple', 'gold', 'silver', 'clear', 'marble',
  'marbled', 'splatter', 'translucent', 'transparent', 'indie', 'exclusive', 'th', 'st', 'nd', 'rd', 'year', 'original', 'w',
  'download', 'ost', 'soundtrack', 'motion', 'picture', 'box', 'set', 'rock', 'explicit',
]);

const tokenize = (text: string): string[] =>
  text.normalize('NFKD').replace(/\p{M}/gu, '').normalize('NFC').toLowerCase()
    .split(/[^\p{L}\p{N}]+/u).filter(Boolean);

const significant = (tokens: string[]): string[] => {
  const kept = tokens.filter(token => !STOP_WORDS.has(token));
  return kept.length > 0 ? kept : tokens;
};

/** Discogs 식 동명 구분 번호 "Nirvana (2)" 와 제목 뒤 판본 설명 "(Remastered)" 를 뗀다 */
const stripParens = (text: string): string => text.replace(/\s*[([][^)\]]*[)\]]/g, ' ').trim() || text;

/** 이 옵션이 찾는 앨범의 LP 인지 판정한다. 검색이 문자열 기반이라 굿즈·CD·다른 앨범이 섞여 온다. */
export function isOverseasLpMatch(
  product: CatalogProduct,
  variant: CatalogVariant,
  album: { artist: string; title: string },
): boolean {
  const title = product.title || variant.title || '';
  const labels = (variant.options || []).map(option => option.label || '').join(' ');

  // 포맷: 옵션 라벨이 포맷을 말하면 그쪽이 우선 (한 상품에 CD/LP 옵션이 같이 있다)
  if (LP_WORD.test(labels)) {
    // 라벨로 확정
  } else if (OTHER_FORMAT.test(labels) || !LP_WORD.test(title) || OTHER_FORMAT.test(title.replace(album.title, ''))) {
    return false;
  }

  const artist = significant(tokenize(stripParens(album.artist)));
  const wanted = significant(tokenize(stripParens(album.title)));
  const queryWords = new Set([...tokenize(album.artist), ...tokenize(album.title)]);
  const found = tokenize(title);
  const foundSet = new Set(found);

  if ([...found, ...tokenize(labels)].some(t => MERCH.includes(t) && !queryWords.has(t))) return false;
  if (found.some(t => DIFFERENT_RECORD.includes(t) && !queryWords.has(t))) return false;
  if (wanted.length === 0 || !wanted.every(t => foundSet.has(t))) return false;

  // 제목에 아티스트를 안 쓰는 가게가 있어 설명까지 본다
  const isVarious = /^(various|v\.?a\.?)\b/i.test(album.artist);
  if (!isVarious) {
    const haystack = new Set([...found, ...tokenize(product.description?.plain || '')]);
    if (artist.filter(t => haystack.has(t)).length < Math.ceil(artist.length / 2)) return false;
  }

  // 설명되지 않는 단어가 많으면 다른 앨범. 셀프 타이틀은 아티스트 이름만으로 다 걸리므로 하나도 허용하지 않는다.
  const extras = found.filter(t => !queryWords.has(t) && !STOP_WORDS.has(t) && !EDITION_WORDS.has(t) && !/^\d+(lp|g|x\d*|gram|th|st|nd|rd)?$/.test(t));
  const isSelfTitled = wanted.every(t => artist.includes(t));
  return extras.length <= (isSelfTitled ? 0 : 2);
}

// ---- 변환 ----

/** 최소 통화 단위 → 실제 금액. KRW·JPY 는 소수 단위가 없다. */
export function fromMinorUnits({ amount, currency }: Money): number {
  const digits = new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  return amount / 10 ** digits;
}

/** 가장 싼 배송비. total 이 없으면 무료가 아니라 모름이다. */
export function cheapestShipping(variant: CatalogVariant, rates: Map<string, number | null>): number | null {
  const fees = (variant.fulfillment?.methods || [])
    .filter(method => method.type === 'shipping' && method.availability?.available !== false)
    .flatMap(method => method.options || [])
    .map(option => (option.total ? toKrw(option.total, rates) : null))
    .filter((fee): fee is number => fee !== null);
  return fees.length > 0 ? Math.min(...fees) : null;
}

function toKrw(money: Money, rates: Map<string, number | null>): number | null {
  if (money.amount === 0) return 0;
  const rate = rates.get(money.currency);
  return rate ? Math.round(fromMinorUnits(money) * rate) : null;
}

const isMoney = (money: Money | undefined): money is Money =>
  !!money && Number.isFinite(money.amount) && /^[A-Z]{3}$/.test(money.currency || '');

export function collectMatches(products: CatalogProduct[], album: { artist: string; title: string }): CatalogVariant[] {
  const matches = products.flatMap(product =>
    (product.variants || [])
      .filter(variant =>
        variant.availability?.available === true &&
        !variant.requires?.selling_plan &&
        isMoney(variant.price) && variant.price.amount > 0 &&
        !!variant.seller?.name && /^https:\/\//.test(variant.url || '') &&
        isOverseasLpMatch(product, variant, album))
      .map(variant => ({ ...variant, title: product.title || variant.title })));
  return [...new Map(matches.map(variant => [variant.url, variant])).values()];
}

export function toOverseasOffers(variants: CatalogVariant[], rates: Map<string, number | null>): OverseasOffer[] {
  return sortOverseasOffers(variants.map(variant => {
    const price = variant.price as Money;
    const priceKrw = toKrw(price, rates);
    const shippingKrw = cheapestShipping(variant, rates);
    return {
      seller: variant.seller?.name || '',
      title: variant.title || '',
      url: variant.url || '',
      isUsed: (variant.condition || []).includes('secondhand'),
      price: fromMinorUnits(price),
      currency: price.currency,
      priceKrw,
      shippingKrw,
      totalKrw: priceKrw !== null && shippingKrw !== null ? priceKrw + shippingKrw : null,
    };
  }));
}

// ---- 호출 ----

let cachedToken: { value: string; expiresAt: number } | null = null;

/** Dev Dashboard 키가 있으면 토큰을 받아 쓴다(호출 한도 상향). 없거나 실패하면 익명으로 부른다. */
async function getAccessToken(): Promise<string | null> {
  const clientId = process.env.SHOPIFY_CATALOG_CLIENT_ID;
  const clientSecret = process.env.SHOPIFY_CATALOG_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  if (cachedToken && cachedToken.expiresAt > Date.now()) return cachedToken.value;
  try {
    const res = await fetch(TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, grant_type: 'client_credentials' }),
      signal: AbortSignal.timeout(TOKEN_TIMEOUT_MS),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { access_token: value } = await res.json();
    if (!value) throw new Error('access_token 없음');
    // 토큰 수명은 60분
    cachedToken = { value, expiresAt: Date.now() + 50 * 60 * 1000 };
    return value;
  } catch (err) {
    console.error('[해외 가격] Shopify 토큰 발급 실패, 익명으로 조회:', err instanceof Error ? err.message : err);
    return null;
  }
}

/** 조회에 실패하면 null. 빈 배열은 판매처가 없다는 뜻이다. */
export async function searchOverseasOffers(album: { artist: string; title: string }): Promise<OverseasOffer[] | null> {
  try {
    const token = await getAccessToken();
    const res = await fetch(CATALOG_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: `Bearer ${token}` }) },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'tools/call',
        params: {
          name: 'search_catalog',
          arguments: {
            meta: { 'ucp-agent': { profile: process.env.SHOPIFY_AGENT_PROFILE_URL || DEFAULT_PROFILE_URL } },
            catalog: {
              // "vinyl LP" 가 없으면 티셔츠·CD 가 섞인다
              query: `${stripParens(album.artist)} ${stripParens(album.title)} vinyl LP`,
              view: 'compact',
              context: { address_country: 'KR', currency: 'KRW' },
              filters: { available: true, ships_to: { country: 'KR' } },
              pagination: { limit: 10 },
            },
          },
        },
      }),
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    });
    if (!res.ok) {
      if (res.status === 401) cachedToken = null;
      throw new Error(`HTTP ${res.status}`);
    }
    const data = await res.json();
    const products = data?.result?.structuredContent?.products;
    if (data?.error || data?.result?.isError || !Array.isArray(products)) {
      throw new Error(JSON.stringify(data?.error ?? data?.result ?? data).slice(0, 300));
    }

    const variants = collectMatches(products, album);
    const currencies = new Set(variants.flatMap(variant => [
      variant.price?.currency,
      ...(variant.fulfillment?.methods || []).flatMap(m => (m.options || []).map(o => o.total?.currency)),
    ]).filter((currency): currency is string => !!currency));
    const rates = new Map(await Promise.all(
      [...currencies].map(async currency => [currency, await getKrwRate(currency, FX_TIMEOUT_MS)] as const),
    ));
    return toOverseasOffers(variants, rates);
  } catch (err) {
    console.error('[해외 가격] Shopify 조회 실패:', err instanceof Error ? err.message : err);
    return null;
  }
}
