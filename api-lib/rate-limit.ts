/**
 * IP 별 호출 횟수 제한 (메모리 기반).
 * 함수 인스턴스마다 따로 세고 인스턴스가 내려가면 사라지므로 정확한 상한이 아니다.
 * 한 곳에서 몰아치는 호출을 줄이는 용도다.
 */
const WINDOW_MS = 60 * 1000;
const MAX_TRACKED_IPS = 5000;

const callsByIp = new Map<string, number[]>();

/** 최근 1분 호출이 limit 번을 넘으면 true */
export function isRateLimited(ip: string, limit: number, now = Date.now()): boolean {
  const recent = (callsByIp.get(ip) ?? []).filter(calledAt => now - calledAt < WINDOW_MS);
  const isOver = recent.length >= limit;
  if (!isOver) recent.push(now);
  // 지웠다 넣어 최근에 부른 IP 가 뒤로 가게 한다. 가득 차면 가장 오래 조용했던 IP 부터 버린다.
  callsByIp.delete(ip);
  callsByIp.set(ip, recent);
  if (callsByIp.size > MAX_TRACKED_IPS) callsByIp.delete(callsByIp.keys().next().value as string);
  return isOver;
}
