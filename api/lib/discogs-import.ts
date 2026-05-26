/**
 * Discogs → Supabase 임포트 공용 유틸 (edge runtime 호환)
 * - searchDiscogs: 검색 결과 상위 N개 반환
 * - importRelease: master_id 중복/블록리스트 체크 후 lp_products insert
 *
 * 의존성: 순수 fetch만 사용. supabase-js 안 씀 (edge 번들 가벼우려고).
 */

export interface SearchResult {
  discogs_id: string;
  master_id: string | null;
  title: string;
  artist: string;
  year: string | null;
  thumb: string | null;
}

export interface ImportSuccess {
  ok: true;
  productId: string;
}
export interface ImportFailure {
  ok: false;
  reason: 'duplicate' | 'blocked' | 'not-found' | 'invalid' | 'db-error';
  detail?: string;
}
export type ImportResult = ImportSuccess | ImportFailure;

interface ImportOpts {
  discogsId: string;
  supabaseUrl: string;
  supabaseKey: string;
  discogsToken: string;
}

const DISCOGS_HEADERS = (token: string) => ({
  'User-Agent': 'itsmyturn/1.0',
  Accept: 'application/json',
  Authorization: `Discogs token=${token}`,
});

function pgHeaders(key: string) {
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
}

export async function searchDiscogs(
  query: string,
  token: string,
  limit = 5,
): Promise<SearchResult[]> {
  if (!query.trim()) return [];
  const url = `https://api.discogs.com/database/search?q=${encodeURIComponent(query)}&format=LP&type=release&per_page=${limit}&page=1`;
  const res = await fetch(url, { headers: DISCOGS_HEADERS(token) });
  if (!res.ok) return [];
  const data = (await res.json()) as { results?: any[] };
  return (data.results || []).slice(0, limit).map((r) => {
    // r.title 포맷: "Artist - Title"
    const split = String(r.title || '').split(' - ');
    const artist = split.length > 1 ? split[0] : (r.label?.[0] || '');
    const title = split.length > 1 ? split.slice(1).join(' - ') : r.title;
    return {
      discogs_id: String(r.id),
      master_id: r.master_id ? String(r.master_id) : null,
      title,
      artist,
      year: r.year ? String(r.year) : null,
      thumb: r.thumb || r.cover_image || null,
    };
  });
}

export async function importRelease(opts: ImportOpts): Promise<ImportResult> {
  const { discogsId, supabaseUrl, supabaseKey, discogsToken } = opts;

  if (!/^\d+$/.test(discogsId)) {
    return { ok: false, reason: 'invalid', detail: 'discogs_id must be numeric' };
  }

  // 1) Discogs release detail fetch
  const detailRes = await fetch(`https://api.discogs.com/releases/${discogsId}`, {
    headers: DISCOGS_HEADERS(discogsToken),
  });
  if (!detailRes.ok) {
    return { ok: false, reason: 'not-found', detail: `discogs ${detailRes.status}` };
  }
  const d = (await detailRes.json()) as any;
  const masterId: string | null = d.master_id ? String(d.master_id) : null;

  // 2) master_id 없는 release는 거의 부틀렉 → 거부
  if (!masterId) {
    return { ok: false, reason: 'invalid', detail: 'no master_id' };
  }

  // 3) lp_master_blocklist 체크
  const blRes = await fetch(
    `${supabaseUrl}/rest/v1/lp_master_blocklist?master_id=eq.${encodeURIComponent(masterId)}&select=master_id`,
    { headers: pgHeaders(supabaseKey) },
  );
  if (blRes.ok) {
    const blocked = (await blRes.json()) as Array<{ master_id: string }>;
    if (blocked.length > 0) {
      return { ok: false, reason: 'blocked' };
    }
  }

  // 4) lp_products 중복 체크 (discogs_id OR master_id)
  //    master_id는 컬럼 존재. discogs_id도 컬럼.
  const dupRes = await fetch(
    `${supabaseUrl}/rest/v1/lp_products?or=(discogs_id.eq.${encodeURIComponent(discogsId)},master_id.eq.${encodeURIComponent(masterId)})&select=id`,
    { headers: pgHeaders(supabaseKey) },
  );
  if (dupRes.ok) {
    const dup = (await dupRes.json()) as Array<{ id: string }>;
    if (dup.length > 0) {
      return { ok: false, reason: 'duplicate', detail: dup[0].id };
    }
  }

  // 5) insert
  const artistRaw = (d.artists || [])
    .map((a: any) => String(a.name || '').replace(/\s*\(\d+\)\s*$/, ''))
    .filter(Boolean)
    .join(', ');
  const title: string = d.title || '';
  if (!title) return { ok: false, reason: 'invalid', detail: 'no title' };

  const barcode = (d.identifiers || []).find((i: any) => i.type === 'Barcode')?.value || null;
  const insertRow = {
    title,
    artist: artistRaw || 'Unknown',
    cover: d.images?.[0]?.uri || null,
    format: 'LP',
    discogs_id: discogsId,
    master_id: masterId,
    ean: barcode,
    description: d.notes || '',
    genres: d.genres || [],
    styles: d.styles || [],
    track_list: d.tracklist || [],
    release_date: d.released || null,
    last_synced_at: new Date().toISOString(),
  };

  const insRes = await fetch(`${supabaseUrl}/rest/v1/lp_products`, {
    method: 'POST',
    headers: { ...pgHeaders(supabaseKey), Prefer: 'return=representation' },
    body: JSON.stringify(insertRow),
  });
  if (!insRes.ok) {
    const txt = await insRes.text();
    return { ok: false, reason: 'db-error', detail: `${insRes.status}: ${txt.slice(0, 200)}` };
  }
  const inserted = (await insRes.json()) as Array<{ id: string }>;
  const productId = inserted[0]?.id;
  if (!productId) return { ok: false, reason: 'db-error', detail: 'no id returned' };

  return { ok: true, productId };
}
