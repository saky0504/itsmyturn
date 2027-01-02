/**
 * 가격 표시·저장 규칙. 화면(src)과 서버(api/search-prices.ts)가 같이 쓴다.
 * 순수 함수만 둔다. 서버가 Node ESM 으로 실행하므로 import 에 .js 확장자가 필요하다.
 * "현재가" 기준은 offer-freshness.ts 에 있다.
 */
import { isCurrentPrice } from './offer-freshness.js';
import { isOverseasChannel } from './offer-region.js';

export { isOverseasChannel };

export type OfferBadge = 'fresh' | 'lowest' | 'exclusive' | 'used' | 'out-of-print';

/** 가격 검색 한 번에 함께 조회하는 국내 채널 */
export const DOMESTIC_VENDORS = ['yes24', 'kyobo', 'gimbab', 'dope'] as const;

const HOUR_MS = 60 * 60 * 1000;
const PRICE_TTL_MS = 24 * HOUR_MS;
/** 판매처 오류로 0건이면 이만큼만 쉬고 다시 조회한다 */
const FAILED_SEARCH_RETRY_MS = HOUR_MS;
/** Discogs 데이터는 6시간이 지나면 보여주지 않는다. 경계에서 넘기지 않게 조금 일찍 만료시킨다. */
const DISCOGS_TTL_MS = 5.5 * HOUR_MS;

interface DatedOffer {
  channelId: string;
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

export const isStaleOffer = (offer: DatedOffer, now = Date.now()): boolean =>
  !isCurrentPrice({ channel_id: offer.channelId, last_checked: offer.lastChecked ?? null }, now);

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

/**
 * lp_products.last_synced_at 에 적을 시각. 0건이어도 적어야 열 때마다 다시 조회하지 않는다.
 * 컬럼이 하나뿐이라, 실패한 조회는 시각을 앞당겨 적어 1시간 뒤에 만료되게 한다.
 */
export const searchedAtStamp = (isComplete: boolean, now = Date.now()): string =>
  new Date(isComplete ? now : now - PRICE_TTL_MS + FAILED_SEARCH_RETRY_MS).toISOString();

/**
 * 상품을 등록하는 코드도 last_synced_at 에 등록 시각을 적는다. 그 값은 가격을 조회한 적이 없다는 뜻이다.
 * 등록 시각은 저장 직전에 만들어지므로 created_at 보다 조금 앞선다.
 */
const isImportStamp = (syncedAt: string | null | undefined, createdAt: string | null | undefined): boolean => {
  const gap = Date.parse(createdAt ?? '') - Date.parse(syncedAt ?? '');
  return gap >= -1000 && gap <= 10 * 60 * 1000;
};

/** 국내 가격을 다시 조회할 때가 됐는지. Discogs 확인 시각은 섞지 않는다. */
export function needsDomesticSearch(
  { offers, lastSyncedAt, createdAt }: { offers: DatedOffer[]; lastSyncedAt?: string | null; createdAt?: string | null },
  now = Date.now(),
): boolean {
  const ages = offers
    .filter(offer => (DOMESTIC_VENDORS as readonly string[]).includes(offer.channelId))
    .map(offer => ageMs(offer.lastChecked, now));
  if (!isImportStamp(lastSyncedAt, createdAt)) ages.push(ageMs(lastSyncedAt, now));
  return Math.min(Infinity, ...ages) >= PRICE_TTL_MS;
}

/** 보여줄 수 있는 Discogs 가격이 저장돼 있지 않은지 */
export const needsDiscogsSearch = (offers: DatedOffer[], now = Date.now()): boolean =>
  !offers.some(offer => offer.channelId === 'discogs' && isWithinTtl('discogs', offer.lastChecked, now));

/** 새 결과로 교체할 "채널+판매처". 결과에 없는 판매처의 기존 가격은 지우지 않는다. */
export const sellersToReplace = (offers: { channelId: string; vendorName: string }[]) =>
  [...new Map(offers.map(({ channelId, vendorName }) =>
    [JSON.stringify([channelId, vendorName]), { channelId, vendorName }])).values()];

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
