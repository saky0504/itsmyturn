/**
 * 국내/해외 판매 채널 구분. 해외 가격은 최저가·판매처 수에 넣지 않는다.
 * 미들웨어(Edge)에서도 쓰므로 의존성을 두지 않는다.
 */
export const OVERSEAS_CHANNELS: ReadonlySet<string> = new Set(['discogs']);

export const isOverseasChannel = (channelId: string | null): boolean =>
  channelId !== null && OVERSEAS_CHANNELS.has(channelId);
