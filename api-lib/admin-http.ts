import type { VercelRequest, VercelResponse } from '@vercel/node';

/** 관리자 API 를 다른 출처에서 부를 수 있는 곳. 같은 출처 요청은 CORS 가 필요 없다. */
const ALLOWED_ORIGINS = new Set([
  'https://itsmyturn.app',
  'http://localhost:7777',
  'http://127.0.0.1:7777',
]);

export function setAdminCors(request: VercelRequest, response: VercelResponse): void {
  response.setHeader('Vary', 'Origin');
  const origin = request.headers.origin;
  if (!origin || !ALLOWED_ORIGINS.has(origin)) return;
  response.setHeader('Access-Control-Allow-Origin', origin);
  response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
}

/**
 * 로그인 무차별 대입 완화.
 * 한계: 카운터가 함수 인스턴스 메모리에만 있어 인스턴스가 늘거나 재시작하면 초기화된다.
 * 확실한 차단은 Vercel Firewall rate limit 같은 외부 수단이 필요하다.
 */
const MAX_FAILURES = 5;
const WINDOW_MS = 15 * 60 * 1000;
const MAX_TRACKED_IPS = 1000;
export const FAILURE_DELAY_MS = 1000;

const failures = new Map<string, { count: number; resetAt: number }>();

export function getClientIp(request: VercelRequest): string {
  // Vercel 이 설정하는 헤더 (클라이언트가 보낸 값은 플랫폼이 덮어씀)
  const header = request.headers['x-real-ip'] || request.headers['x-forwarded-for'];
  return String(header || '').split(',')[0].trim() || 'unknown';
}

/** 차단 중이면 남은 초, 아니면 0 */
export function getLockSeconds(ip: string): number {
  const entry = failures.get(ip);
  if (!entry) return 0;
  const remaining = entry.resetAt - Date.now();
  if (remaining <= 0) {
    failures.delete(ip);
    return 0;
  }
  return entry.count >= MAX_FAILURES ? Math.ceil(remaining / 1000) : 0;
}

export function recordFailure(ip: string): void {
  const entry = failures.get(ip);
  if (entry) {
    entry.count += 1;
    return;
  }
  if (failures.size >= MAX_TRACKED_IPS) {
    failures.delete(failures.keys().next().value as string); // 가장 오래된 항목 제거
  }
  failures.set(ip, { count: 1, resetAt: Date.now() + WINDOW_MS });
}

export function clearFailures(ip: string): void {
  failures.delete(ip);
}
