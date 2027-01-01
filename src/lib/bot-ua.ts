/**
 * 자동화 클라이언트(수집 봇, 헤드리스 브라우저) 판별.
 * 의존성 없음 — 브라우저와 미들웨어(Edge) 양쪽에서 쓴다.
 * api/search-prices.ts 에 같은 정규식이 있다. 바꿀 때 함께 바꾼다.
 */
export const AUTOMATED_UA =
  /bot\b|bot\/|crawl|spider|externalagent|externalhit|exauser|yeti|daumoa|scrap|headless|lighthouse|prerender|python-requests|curl\/|wget|axios|node-fetch|go-http-client/i;

export const isAutomatedUserAgent = (userAgent: string | null | undefined): boolean =>
  !userAgent || AUTOMATED_UA.test(userAgent);

/** 브라우저에서: 봇이거나 자동화 도구가 조종하는 브라우저인지 */
export const isAutomatedBrowser = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  return navigator.webdriver === true || isAutomatedUserAgent(navigator.userAgent);
};
