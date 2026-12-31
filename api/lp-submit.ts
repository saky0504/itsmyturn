/**
 * 공개 LP 추가 엔드포인트
 *   POST /api/lp-submit
 *   { action: "search", query: "..." }      → 검색 후보 5개
 *   { action: "create", discogs_id: "..." } → master_id 중복/블록 체크 후 추가
 *
 * 어뷰즈 방지:
 *   - IP rate limit: 분당 3건, 시간당 10건 (lp_submit_log 기준)
 *   - 입력 검증 (숫자 ID, 길이 제한)
 *   - master_id dedup + 블록리스트 (importRelease가 처리)
 */
import { searchDiscogs, importRelease } from './lib/discogs-import';
import { nativeCorsHeaders } from '../api-lib/native-cors';

export const config = { runtime: 'edge' };

const BASE_URL = 'https://itsmyturn.app';

function clientIp(req: Request): string {
  const xff = req.headers.get('x-forwarded-for') || '';
  const ip = xff.split(',')[0]?.trim() || req.headers.get('x-real-ip') || 'unknown';
  return ip;
}

function pgHeaders(key: string) {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
}

async function checkRateLimit(
  supabaseUrl: string,
  supabaseKey: string,
  ip: string,
): Promise<{ ok: true } | { ok: false; reason: 'rate-limit' }> {
  // 최근 1시간 카운트
  const since1h = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  const since1m = new Date(Date.now() - 60 * 1000).toISOString();

  // 1시간
  const r1 = await fetch(
    `${supabaseUrl}/rest/v1/lp_submit_log?ip=eq.${encodeURIComponent(ip)}&created_at=gte.${encodeURIComponent(since1h)}&select=created_at`,
    { headers: pgHeaders(supabaseKey) },
  );
  if (r1.ok) {
    const rows = (await r1.json()) as Array<{ created_at: string }>;
    if (rows.length >= 10) return { ok: false, reason: 'rate-limit' };
    const within1m = rows.filter((r) => r.created_at >= since1m).length;
    if (within1m >= 3) return { ok: false, reason: 'rate-limit' };
  }
  return { ok: true };
}

async function logSubmit(
  supabaseUrl: string,
  supabaseKey: string,
  ip: string,
  discogsId: string | null,
  ok: boolean,
  reason: string | null,
): Promise<void> {
  try {
    await fetch(`${supabaseUrl}/rest/v1/lp_submit_log`, {
      method: 'POST',
      headers: pgHeaders(supabaseKey),
      body: JSON.stringify({ ip, discogs_id: discogsId, ok, reason }),
    });
  } catch {
    // 로깅 실패는 무시
  }
}

async function pingIndexNow(productId: string): Promise<void> {
  const key = process.env.INDEXNOW_KEY;
  if (!key) return;
  const url = `${BASE_URL}/market/lp/${productId}`;
  try {
    await fetch('https://api.indexnow.org/indexnow', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        host: 'itsmyturn.app',
        key,
        keyLocation: `${BASE_URL}/${key}.txt`,
        urlList: [url],
      }),
    });
  } catch {
    // 무시
  }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export default async function handler(req: Request): Promise<Response> {
  const cors = nativeCorsHeaders(req);
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

  const res = await handleSubmit(req);
  Object.entries(cors).forEach(([name, value]) => res.headers.set(name, value));
  return res;
}

async function handleSubmit(req: Request): Promise<Response> {
  if (req.method !== 'POST') return json({ ok: false, reason: 'method' }, 405);

  let body: any;
  try {
    body = await req.json();
  } catch {
    return json({ ok: false, reason: 'invalid' }, 400);
  }

  const supabaseUrl = (process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL || '').trim();
  const supabaseKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.VITE_SUPABASE_SERVICE_ROLE_KEY ||
    ''
  ).trim();
  const discogsToken = (process.env.VITE_DISCOGS_TOKEN || process.env.DISCOGS_TOKEN || '').trim();

  if (!supabaseUrl || !supabaseKey || !discogsToken) {
    return json({ ok: false, reason: 'server-config' }, 500);
  }

  const action = String(body.action || '');

  if (action === 'search') {
    const query = String(body.query || '').trim();
    if (!query || query.length > 100) {
      return json({ ok: false, reason: 'invalid' }, 400);
    }
    const results = await searchDiscogs(query, discogsToken, 5);
    return json({ ok: true, results });
  }

  if (action === 'create') {
    const ip = clientIp(req);
    const discogsId = String(body.discogs_id || '').trim();

    if (!/^\d{1,10}$/.test(discogsId)) {
      return json({ ok: false, reason: 'invalid' }, 400);
    }

    // rate limit
    const rl = await checkRateLimit(supabaseUrl, supabaseKey, ip);
    if (!rl.ok) {
      await logSubmit(supabaseUrl, supabaseKey, ip, discogsId, false, 'rate-limit');
      return json({ ok: false, reason: 'rate-limit' });
    }

    const result = await importRelease({
      discogsId,
      supabaseUrl,
      supabaseKey,
      discogsToken,
    });

    await logSubmit(
      supabaseUrl,
      supabaseKey,
      ip,
      discogsId,
      result.ok,
      result.ok ? null : result.reason,
    );

    if (result.ok) {
      // 비동기 핑 (응답 지연 방지)
      pingIndexNow(result.productId);
      return json({
        ok: true,
        productId: result.productId,
        redirectUrl: `/market/lp/${result.productId}`,
      });
    }

    return json({ ok: false, reason: result.reason, detail: (result as any).detail });
  }

  return json({ ok: false, reason: 'invalid' }, 400);
}
