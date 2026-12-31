import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';

// Vercel Serverless Function Limit: 10s (Hobby)
// This endpoint performs Admin database operations bypassing RLS using the service role key.
// It requires the VITE_ADMIN_PASSWORD in the Authorization header.

export default async function handler(
  request: VercelRequest,
  response: VercelResponse,
) {
  // 1. CORS Headers for browser requests
  response.setHeader('Access-Control-Allow-Credentials', 'true');
  response.setHeader('Access-Control-Allow-Origin', '*');
  response.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,PATCH,DELETE,POST,PUT');
  response.setHeader(
    'Access-Control-Allow-Headers',
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization'
  );

  // Handle preflight OPTIONS request
  if (request.method === 'OPTIONS') {
    return response.status(200).end();
  }

  // 2. Authentication Check — 서명된 토큰 검증
  const authHeader = request.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return response.status(401).json({ error: 'Unauthorized: Missing token' });
  }

  const token = authHeader.slice(7); // 'Bearer ' 제거
  const adminPassword = process.env.ADMIN_PASSWORD || process.env.VITE_ADMIN_PASSWORD;

  if (!adminPassword) {
    console.error('[Admin DB] ADMIN_PASSWORD 환경변수가 설정되지 않음');
    return response.status(500).json({ error: 'Server configuration error' });
  }

  // 토큰 검증
  const tokenParts = token.split('.');
  if (tokenParts.length !== 2) {
    return response.status(401).json({ error: 'Unauthorized: Invalid token format' });
  }

  try {
    const payloadStr = Buffer.from(tokenParts[0], 'base64').toString();
    const encoder = new TextEncoder();
    const data = encoder.encode(payloadStr + ':' + adminPassword);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    const expectedHash = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');

    if (tokenParts[1] !== expectedHash) {
      return response.status(401).json({ error: 'Unauthorized: Invalid token' });
    }

    // 토큰 만료 검증 (24시간)
    const parts = payloadStr.split(':');
    const timestamp = parseInt(parts[1], 10);
    if (isNaN(timestamp) || Date.now() - timestamp > 24 * 60 * 60 * 1000) {
      return response.status(401).json({ error: 'Unauthorized: Token expired' });
    }
  } catch {
    return response.status(401).json({ error: 'Unauthorized: Token verification failed' });
  }

  // 3. Request Validation
  if (request.method !== 'POST') {
    return response.status(405).json({ error: 'Method Not Allowed. Use POST.' });
  }

  const { action, payload } = request.body;

  if (!action || !payload) {
    return response.status(400).json({ error: 'Bad Request: Missing action or payload' });
  }

  // 4. Initialize Admin Supabase Client
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL)?.trim();
  const supabaseServiceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();

  if (!supabaseUrl || !supabaseServiceKey) {
    console.error('Server configuration error: Missing Supabase URL or Service Role Key');
    return response.status(500).json({ error: 'Server configuration error' });
  }

  const adminSupabase = createClient(supabaseUrl, supabaseServiceKey, {
    auth: { persistSession: false },
  });

  // 5. Execute Action
  try {
    let result;

    switch (action) {
      // --- LP Products ---
      case 'insertProduct':
        result = await adminSupabase.from('lp_products').insert(payload.data).select(payload.select || '*').single();
        break;
      case 'updateProduct':
        result = await adminSupabase.from('lp_products').update(payload.data).eq('id', payload.id).select(payload.select || '*');
        break;
      case 'deleteProduct':
        result = await adminSupabase.from('lp_products').delete().eq('id', payload.id);
        break;
      
      // --- LP Offers ---
      case 'insertOffer':
        result = await adminSupabase.from('lp_offers').insert(payload.data);
        break;
      case 'updateOffer':
        result = await adminSupabase.from('lp_offers').update(payload.data).eq('id', payload.id);
        break;
      case 'deleteOffer':
        result = await adminSupabase.from('lp_offers').delete().eq('id', payload.id);
        break;
      case 'deleteOffersByProductId':
        result = await adminSupabase.from('lp_offers').delete().eq('product_id', payload.productId);
        break;
      case 'saveEditionDiscogs': {
        const { productId, discogsId } = payload as { productId: string; discogsId: string };
        if (!discogsId) { result = { data: null, error: null }; break; }
        result = await adminSupabase
          .from('lp_editions')
          .insert({ product_id: productId, discogs_id: discogsId, label: '병합' });
        if (result.error?.code === '23505') result = { data: null, error: null };
        break;
      }
      case 'moveOffersToNewProduct': {
        // 1. 새 상품(baseId)이 이미 가진 Offer 조회
        const { data: newOffers } = await adminSupabase
          .from('lp_offers')
          .select('id, vendor_name')
          .eq('product_id', payload.newProductId);

        // 2. 병합될 이전 상품(oldId)의 Offer 조회
        const { data: oldOffers } = await adminSupabase
          .from('lp_offers')
          .select('id, vendor_name')
          .eq('product_id', payload.oldProductId);

        const existingVendors = new Set((newOffers || []).map(o => o.vendor_name));
        const offersToMove: string[] = [];
        const offersToDelete: string[] = [];

        for (const old of (oldOffers || [])) {
          if (existingVendors.has(old.vendor_name)) {
            // 이미 기준 앨범에 같은 판매처 정보가 있다면, 중복이므로 파기
            offersToDelete.push(old.id);
          } else {
            // 중복이 아니면 이동 목록에 넣고, 중복 체크 셋에 추가
            offersToMove.push(old.id);
            existingVendors.add(old.vendor_name);
          }
        }

        // 중복 데이터 먼저 파기
        if (offersToDelete.length > 0) {
          const { error: deleteError } = await adminSupabase.from('lp_offers').delete().in('id', offersToDelete);
          if (deleteError) throw deleteError;
        }

        // 유효한 데이터만 새 상품으로 이동
        if (offersToMove.length > 0) {
          result = await adminSupabase
            .from('lp_offers')
            .update({ product_id: payload.newProductId, updated_at: payload.updatedAt })
            .in('id', offersToMove);
        } else {
          result = { data: null, error: null };
        }
        break;
      }

      // --- Comments ---
      case 'deleteComment':
        result = await adminSupabase.from('comments').delete().eq('id', payload.id);
        break;
      case 'deleteAllComments':
        result = await adminSupabase.from('comments').delete().neq('id', '00000000-0000-0000-0000-000000000000');
        break;

      // --- Comment Reports ---
      case 'listCommentReports':
        result = await adminSupabase
          .from('comment_reports')
          .select('id, comment_id, reason, anonymous, created_at, comment:comments(author, message, created_at)')
          // 비로그인 신고가 몰려도 로그인 사용자의 신고가 한도 밖으로 밀리지 않게 한다
          .order('anonymous', { ascending: true })
          .order('created_at', { ascending: false })
          .limit(500);
        break;
      case 'dismissCommentReports':
        result = await adminSupabase.from('comment_reports').delete().eq('comment_id', payload.commentId);
        break;

      // --- LP Ratings (Admin) ---
      case 'deleteRating':
        result = await adminSupabase.from('lp_ratings').delete().eq('id', payload.id);
        break;
      case 'deleteRatingsByUser':
        result = await adminSupabase.from('lp_ratings').delete().eq('user_id', payload.userId);
        break;

      // --- Profiles / Members (Admin) ---
      case 'updateProfile': {
        const { id, data } = payload as { id: string; data: Record<string, unknown> };
        result = await adminSupabase.from('profiles').update(data).eq('id', id).select('*').single();
        break;
      }
      case 'adjustReputation': {
        const { id, delta } = payload as { id: string; delta: number };
        const { data: row, error: fetchErr } = await adminSupabase
          .from('profiles')
          .select('reputation')
          .eq('id', id)
          .single();
        if (fetchErr) throw fetchErr;
        const next = Math.max(0, (row?.reputation ?? 0) + delta);
        result = await adminSupabase
          .from('profiles')
          .update({ reputation: next })
          .eq('id', id)
          .select('*')
          .single();
        break;
      }
      case 'deleteUser': {
        const { id } = payload as { id: string };
        // auth.users 삭제 → cascade로 profiles/lp_ratings/user_achievements 정리
        const { data, error } = await (adminSupabase as any).auth.admin.deleteUser(id);
        if (error) throw error;
        result = { data, error: null };
        break;
      }

      default:
        return response.status(400).json({ error: `Unknown action: ${action}` });
    }

    if (result.error) {
      console.error(`Supabase DB Error [${action}]:`, result.error);
      throw result.error;
    }

    return response.status(200).json({ success: true, data: result.data });

  } catch (error: unknown) {
    const err = error instanceof Error ? error : new Error(String(error));
    console.error('Admin API Error:', err);
    return response.status(500).json({ 
      success: false, 
      error: err.message || String(err) 
    });
  }
}
