import { safeEqual } from './admin-auth.js';

/**
 * Cron 엔드포인트 인증. CRON_SECRET 이 없으면 항상 거부한다 (fail closed).
 * Vercel Cron 은 CRON_SECRET 이 설정돼 있을 때만 Authorization 헤더를 보낸다.
 */
export function isCronAuthorized(authHeader: string | null | undefined): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    console.error('[Cron Auth] CRON_SECRET 환경변수가 설정되지 않음 — 요청 거부');
    return false;
  }
  return !!authHeader && safeEqual(authHeader, `Bearer ${secret}`);
}
