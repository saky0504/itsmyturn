/**
 * 가격 표시·저장 규칙. 화면(src)과 서버(api/search-prices.ts)가 같이 쓴다.
 * 다른 모듈을 import 하지 않는 순수 함수만 둔다.
 */

export type OfferBadge = 'fresh' | 'lowest' | 'exclusive' | 'used' | 'out-of-print';

/** 화면이 차례로 조회하는 채널 */
export const LIVE_VENDORS = ['yes24', 'kyobo', 'gimbab', 'discogs', 'dope'] as const;

/**
 * 더 이상 수집할 수 없는 채널. 저장된 가격은 날짜와 상관없이 "오래된 가격"으로 본다.
 * 네이버 쇼핑 API 2026-07-31 종료, 알라딘 OpenAPI 2026-10-30 종료, 번개장터 robots.txt 전체 차단.
 * '-api' 는 scripts/sync-lp-data.ts 가 쓰는 채널 이름이다.
 */
const RETIRED_CHANNELS = new Set(['naver', 'naver-api', 'aladin', 'aladin-api', 'bunjang']);

const HOUR_MS = 60 * 60 * 1000;
const PRICE_TTL_MS = 24 * HOUR_MS;
/** Discogs 데이터는 6시간이 지나면 보여주지 않는다. 경계에서 넘기지 않게 조금 일찍 만료시킨다. */
const DISCOGS_TTL_MS = 5.5 * HOUR_MS;
export const STALE_AFTER_DAYS = 30;

interface DatedOffer {
  channelId: string;
  vendorName: string;
  lastChecked?: string | null;
}

const ageMs = (lastChecked: string | null | undefined, now: number): number => {
  const checkedAt = lastChecked ? new Date(lastChecked).getTime() : NaN;
  return Number.isNaN(checkedAt) ? Infinity : now - checkedAt;
};

export const channelTtlMs = (channelId: string): number =>
  channelId === 'discogs' ? DISCOGS_TTL_MS : PRICE_TTL_MS;

export const isWithinTtl = (channelId: string, lastChecked: string | null | undefined, now = Date.now()): boolean =>
  ageMs(lastChecked, now) < channelTtlMs(channelId);

export const isOverseasChannel = (channelId: string): boolean => channelId === 'discogs';

export const isStaleOffer = (offer: DatedOffer, now = Date.now()): boolean =>
  RETIRED_CHANNELS.has(offer.channelId) ||
  offer.vendorName.startsWith('알라딘') ||
  ageMs(offer.lastChecked, now) > STALE_AFTER_DAYS * 24 * HOUR_MS;

/** 저장된 offer 를 화면 구역별로 나눈다. 6시간이 지난 Discogs 가격은 어디에도 넣지 않는다. */
export function partitionOffers<T extends DatedOffer>(offers: T[], now = Date.now()) {
  const domestic: T[] = [];
  const overseas: T[] = [];
  const stale: T[] = [];
  for (const offer of offers) {
    if (isOverseasChannel(offer.channelId)) {
      if (isWithinTtl(offer.channelId, offer.lastChecked, now)) overseas.push(offer);
    } else if (isStaleOffer(offer, now)) {
      stale.push(offer);
    } else {
      domestic.push(offer);
    }
  }
  return { domestic, overseas, stale };
}

/** 대표 최저가. 해외·오래된 가격은 빼고, 재고 있는 것을 우선한다. */
export function pickBestOffer<T extends DatedOffer & { basePrice: number; shippingFee: number; inStock: boolean }>(
  offers: T[],
  now = Date.now(),
): T | undefined {
  const { domestic } = partitionOffers(offers, now);
  const inStock = domestic.filter(offer => offer.inStock);
  const total = (offer: T) => offer.basePrice + (offer.shippingFee || 0);
  return (inStock.length > 0 ? inStock : domestic).sort((a, b) => total(a) - total(b))[0];
}

/** 지금 다시 조회해야 하는 채널 */
export function vendorsToRefresh(offers: DatedOffer[], now = Date.now()): string[] {
  const newestAge = Math.min(Infinity, ...offers.map(offer => ageMs(offer.lastChecked, now)));
  if (newestAge > PRICE_TTL_MS) return [...LIVE_VENDORS];
  const discogs = offers.filter(offer => offer.channelId === 'discogs');
  const isDiscogsExpired = discogs.length > 0 && !discogs.some(offer => isWithinTtl('discogs', offer.lastChecked, now));
  return isDiscogsExpired ? ['discogs'] : [];
}

/** 새 결과로 교체할 채널. 결과에 없는 채널의 기존 가격은 지우지 않는다. */
export const channelsToReplace = (offers: { channelId: string }[]): string[] =>
  [...new Set(offers.map(offer => offer.channelId))];

export interface ShippingInfo {
  /** false 면 배송비 0 은 "무료"가 아니라 "모름"이다 */
  known: boolean;
  isFree: boolean;
  /** 금액 대신 보여줄 문구 */
  label: string;
}

const STATUS_MARKERS: [OfferBadge, string][] = [['used', ' [중고]'], ['out-of-print', ' [절판]']];

const stripStatusMarker = (policy: string): string =>
  STATUS_MARKERS.reduce((text, [, marker]) => text.replace(marker, ''), policy);

/** DB 에는 금액과 정책 문구만 있으므로 "무료"와 "모름"은 문구로 구분한다. */
export function describeShipping(fee: number, policy: string | null | undefined, basePrice: number): ShippingInfo {
  const text = stripStatusMarker(policy || '').trim();
  if (fee > 0) return { known: true, isFree: false, label: text };

  const threshold = text.match(/(\d+)\s*만\s*원/);
  if (threshold && text.includes('무료')) {
    const isFree = basePrice >= Number(threshold[1]) * 10000;
    return { known: isFree, isFree, label: isFree ? '무료배송' : `${threshold[1]}만원 이상 무료` };
  }
  if (/^무료(배송)?$/.test(text)) return { known: true, isFree: true, label: '무료배송' };
  if (text.includes('조건부')) return { known: false, isFree: false, label: '조건부 무료' };
  return { known: false, isFree: false, label: '배송비 미확인' };
}

/**
 * lp_offers.badge 는 CHECK 제약이 'fresh','lowest','exclusive','best' 만 받는다.
 * 'used' 를 넣으면 삽입이 통째로 실패하므로 정책 문구 끝에 표시를 붙여 저장한다.
 */
export function encodeShippingPolicy(policy: string, badge?: string | null): string {
  const marker = STATUS_MARKERS.find(([name]) => name === badge)?.[1] ?? '';
  return `${stripStatusMarker(policy)}${marker}`;
}

/** 저장된 행에서 뱃지를 되살린다. 표시가 없던 시절의 행은 채널·판매처·링크로 판단한다. */
export function decodeBadge(row: {
  badge?: string | null;
  shipping_policy?: string | null;
  channel_id: string;
  vendor_name: string;
  url: string;
}): OfferBadge | undefined {
  if (row.badge && row.badge !== 'best') return row.badge as OfferBadge;
  const marked = STATUS_MARKERS.find(([, marker]) => row.shipping_policy?.includes(marker));
  if (marked) return marked[0];
  const isUsed =
    row.channel_id === 'discogs' || row.vendor_name.includes('중고') || row.url.includes('UsedShopHub');
  return isUsed ? 'used' : undefined;
}

export const decodeShippingPolicy = (policy: string | null | undefined): string => stripStatusMarker(policy || '');

/** 예스24 API 약관은 화면에 "예스24"를 출처로 적도록 한다. 저장된 이름은 'YES24' 다. */
export const vendorLabel = (vendorName: string): string => (/^yes24$/i.test(vendorName) ? '예스24' : vendorName);

export interface OverseasOffer {
  seller: string;
  title: string;
  /** 응답 그대로. 귀속 파라미터를 지우거나 바꾸면 약관 위반이다. */
  url: string;
  isUsed: boolean;
  /** 현지 통화 금액 (소수 단위 환산 후) */
  price: number;
  currency: string;
  /** 환율을 못 구하면 null */
  priceKrw: number | null;
  /** null 이면 배송비를 모른다는 뜻이다. 0 은 무료 */
  shippingKrw: number | null;
  totalKrw: number | null;
}

/** 합계가 있는 것끼리 합계순, 배송비를 모르는 것은 뒤에 상품가순 */
export function sortOverseasOffers<T extends Pick<OverseasOffer, 'priceKrw' | 'totalKrw'>>(offers: T[]): T[] {
  const byPrice = (a: number | null, b: number | null) => (a ?? Infinity) - (b ?? Infinity) || 0;
  return [
    ...offers.filter(o => o.totalKrw !== null).sort((a, b) => byPrice(a.totalKrw, b.totalKrw)),
    ...offers.filter(o => o.totalKrw === null).sort((a, b) => byPrice(a.priceKrw, b.priceKrw)),
  ];
}
