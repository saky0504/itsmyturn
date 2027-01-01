/**
 * 가격을 "현재가"로 보여줘도 되는지 판단하는 기준.
 * 미들웨어(Edge)와 스크립트에서도 쓰므로 의존성을 두지 않는다.
 */

/** 마지막 확인 후 이 일수를 넘긴 가격은 최저가로 쓰지 않는다 */
export const OFFER_PRICE_MAX_AGE_DAYS = 30;

/**
 * 다시 수집할 수 없어 가격이 갱신되지 않는 채널.
 * - naver: 쇼핑 검색 API 종료 (2026-07-31)
 * - aladin: OpenAPI 종료 (2026-10-30)
 * - bunjang: 개인 중고 매물이라 같은 매물을 다시 확인할 수 없음
 */
export const UNREFRESHABLE_CHANNELS: ReadonlySet<string> = new Set([
  'naver', 'naver-api', 'aladin', 'aladin-api', 'bunjang',
]);

export interface OfferFreshnessInput {
  channel_id: string | null;
  last_checked: string | null;
}

export function isCurrentPrice(offer: OfferFreshnessInput, now: number = Date.now()): boolean {
  if (offer.channel_id && UNREFRESHABLE_CHANNELS.has(offer.channel_id)) return false;
  const checkedAt = offer.last_checked ? Date.parse(offer.last_checked) : NaN;
  // 확인 시각이 없거나 해석할 수 없으면(NaN) false
  return now - checkedAt <= OFFER_PRICE_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;
}
