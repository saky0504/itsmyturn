import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createAdminToken, getAdminPassword, safeEqual } from '../../api-lib/admin-auth.js';
import {
  FAILURE_DELAY_MS,
  clearFailures,
  getClientIp,
  getLockSeconds,
  recordFailure,
  setAdminCors,
} from '../../api-lib/admin-http.js';

/**
 * Admin 인증 API
 * 
 * 클라이언트에서 비밀번호를 직접 비교하지 않고,
 * 서버 사이드에서 비밀번호를 검증합니다.
 * ADMIN_PASSWORD 환경변수는 VITE_ 접두사 없이 서버에서만 사용합니다.
 */
export default async function handler(
  request: VercelRequest,
  response: VercelResponse,
) {
  // CORS
  setAdminCors(request, response);

  if (request.method === 'OPTIONS') {
    return response.status(200).end();
  }

  if (request.method !== 'POST') {
    return response.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const ip = getClientIp(request);
    const lockSeconds = getLockSeconds(ip);
    if (lockSeconds > 0) {
      response.setHeader('Retry-After', String(lockSeconds));
      return response.status(429).json({ error: '로그인 시도가 너무 많습니다. 잠시 후 다시 시도하세요.' });
    }

    const { password } = request.body;

    if (!password || typeof password !== 'string') {
      return response.status(400).json({ error: 'Password is required' });
    }

    // 서버 사이드 환경변수에서 비밀번호 가져오기 (VITE_ 접두사 없음 = 클라이언트 번들에 포함되지 않음)
    const adminPassword = getAdminPassword();

    if (!adminPassword) {
      console.error('[Admin Auth] ADMIN_PASSWORD 환경변수가 설정되지 않음');
      return response.status(500).json({ error: 'Server configuration error' });
    }

    if (!safeEqual(password, adminPassword)) {
      recordFailure(ip); // 지연 전에 기록해야 동시 요청으로 우회되지 않음
      await new Promise((r) => setTimeout(r, FAILURE_DELAY_MS));
      return response.status(401).json({ error: 'Invalid password' });
    }

    clearFailures(ip);

    // 인증 성공 — 간단한 서명된 토큰 생성
    // 실제 프로덕션에서는 JWT를 사용하는 것이 좋지만,
    // 단일 관리자 시나리오에서는 HMAC 기반 토큰으로 충분합니다.
    const token = createAdminToken(adminPassword);

    return response.status(200).json({
      success: true,
      token,
    });
  } catch (error: unknown) {
    console.error('[Admin Auth] Error:', error);
    return response.status(500).json({ error: 'Internal server error' });
  }
}
