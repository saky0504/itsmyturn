import { createHash, timingSafeEqual } from 'node:crypto';

/**
 * 관리자 인증 공용 로직 (서버 전용).
 * 비밀번호는 ADMIN_PASSWORD 에서만 읽는다. VITE_ 접두사 변수는 클라이언트 번들에 노출되므로 쓰지 않는다.
 */
const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

const sha256 = (value: string) => createHash('sha256').update(value).digest();

/** 길이가 달라도 시간 차이가 드러나지 않도록 해시한 뒤 비교 */
export function safeEqual(a: string, b: string): boolean {
  return timingSafeEqual(sha256(a), sha256(b));
}

export function getAdminPassword(): string | undefined {
  return process.env.ADMIN_PASSWORD || undefined;
}

const signPayload = (payload: string, adminPassword: string) =>
  sha256(`${payload}:${adminPassword}`).toString('hex');

export function createAdminToken(adminPassword: string): string {
  const payload = `admin:${Date.now()}`;
  return `${Buffer.from(payload).toString('base64')}.${signPayload(payload, adminPassword)}`;
}

/** 유효하면 null, 아니면 거부 사유 */
export function getAdminTokenError(token: string, adminPassword: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 2) return 'Invalid token format';

  const payload = Buffer.from(parts[0], 'base64').toString();
  if (!safeEqual(parts[1], signPayload(payload, adminPassword))) return 'Invalid token';

  const timestamp = parseInt(payload.split(':')[1], 10);
  if (isNaN(timestamp) || Date.now() - timestamp > TOKEN_TTL_MS) return 'Token expired';

  return null;
}
