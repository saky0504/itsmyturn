/**
 * 계정 삭제 시 Sign in with Apple 토큰 취소
 *   POST /api/apple-revoke  { code: "<authorization code>" }
 *
 * code 는 우리 앱에 방금 발급된 1회용(5분) 값이라 그 자체가 본인 확인이 된다.
 * 필요한 환경변수: APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY(.p8 내용), APPLE_CLIENT_ID(iOS 번들 ID)
 */
import { nativeCorsHeaders } from '../api-lib/native-cors';

export const config = { runtime: 'edge' };

const APPLE = 'https://appleid.apple.com';

const base64url = (input: string | Uint8Array): string => {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};

/** Apple 이 client_secret 으로 요구하는 ES256 JWT */
export async function createClientSecret(teamId: string, keyId: string, privateKey: string, clientId: string): Promise<string> {
  // 환경변수에 줄바꿈이 \n 문자로 들어간 경우까지 PEM 껍데기와 공백을 제거한다.
  const der = privateKey.replace(/-----[^-]+-----/g, '').replace(/\\n|\s/g, '');
  const key = await crypto.subtle.importKey(
    'pkcs8',
    Uint8Array.from(atob(der), c => c.charCodeAt(0)),
    { name: 'ECDSA', namedCurve: 'P-256' },
    false,
    ['sign'],
  );
  const now = Math.floor(Date.now() / 1000);
  const body = [
    base64url(JSON.stringify({ alg: 'ES256', kid: keyId })),
    base64url(JSON.stringify({ iss: teamId, iat: now, exp: now + 300, aud: APPLE, sub: clientId })),
  ].join('.');
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(body));
  return `${body}.${base64url(new Uint8Array(signature))}`;
}

const post = (path: string, form: Record<string, string>) =>
  fetch(`${APPLE}${path}`, { method: 'POST', body: new URLSearchParams(form) });

export default async function handler(req: Request): Promise<Response> {
  const cors = nativeCorsHeaders(req);
  const reply = (status: number, reason?: string) =>
    Response.json(reason ? { ok: false, reason } : { ok: true }, { status, headers: { ...cors, 'Cache-Control': 'no-store' } });

  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return reply(405, 'method');

  const { APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY, APPLE_CLIENT_ID } = process.env;
  if (!APPLE_TEAM_ID || !APPLE_KEY_ID || !APPLE_PRIVATE_KEY || !APPLE_CLIENT_ID) {
    console.error('[apple-revoke] APPLE_* 환경변수가 설정되지 않음');
    return reply(500, 'server-config');
  }

  const body = (await req.json().catch(() => null)) as { code?: unknown } | null;
  const code = body?.code;
  if (typeof code !== 'string' || !code || code.length > 1000) return reply(400, 'invalid');

  try {
    const client = {
      client_id: APPLE_CLIENT_ID,
      client_secret: await createClientSecret(APPLE_TEAM_ID, APPLE_KEY_ID, APPLE_PRIVATE_KEY, APPLE_CLIENT_ID),
    };
    const tokenRes = await post('/auth/token', { ...client, grant_type: 'authorization_code', code });
    const tokens = (await tokenRes.json()) as { refresh_token?: string; error?: string };
    if (!tokenRes.ok || !tokens.refresh_token) {
      console.error('[apple-revoke] token 교환 실패:', tokenRes.status, tokens.error);
      return reply(502, 'apple-token');
    }
    const revokeRes = await post('/auth/revoke', {
      ...client,
      token: tokens.refresh_token,
      token_type_hint: 'refresh_token',
    });
    if (!revokeRes.ok) {
      console.error('[apple-revoke] 취소 실패:', revokeRes.status);
      return reply(502, 'apple-revoke');
    }
    return reply(200);
  } catch (err) {
    console.error('[apple-revoke]', err);
    return reply(500, 'error');
  }
}
