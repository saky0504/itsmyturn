/**
 * EAN(바코드) → Discogs 릴리즈 메타데이터 조회 (서버 전용, 관리자 화면에서 사용)
 * Discogs 규칙: 호출 간격 1.2초. 429 의 30초 대기는 함수 제한(10초)을 넘으므로 호출자에게 429 로 알린다.
 */
const CALL_INTERVAL_MS = 1200;
const CALL_TIMEOUT_MS = 3500;
export const DISCOGS_RETRY_AFTER_SEC = 30;

interface DiscogsSearchItem {
  id: number;
  title?: string;
  format?: string[];
  cover_image?: string;
}

interface DiscogsRelease {
  id: number;
  title?: string;
  tracklist?: { type_?: string; position?: string; title?: string; duration?: string }[];
  artists?: { name: string }[];
  labels?: { name?: string }[];
  images?: { type?: string; uri?: string }[];
  released?: string;
  year?: number;
  genres?: string[];
  styles?: string[];
}

export class DiscogsError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = 'DiscogsError';
  }
}

let nextCallAt = 0; // 같은 인스턴스 안에서 요청이 겹쳐도 간격 유지

async function discogsGet<T>(url: string, token: string, label: string): Promise<T> {
  const now = Date.now();
  const startAt = Math.max(now, nextCallAt);
  nextCallAt = startAt + CALL_INTERVAL_MS;
  if (startAt > now) await new Promise((r) => setTimeout(r, startAt - now));

  const res = await fetch(url, {
    headers: { Authorization: `Discogs token=${token}`, 'User-Agent': 'ItsmyturnAdmin/1.0' },
    signal: AbortSignal.timeout(CALL_TIMEOUT_MS),
  });
  if (res.status === 429) throw new DiscogsError('Discogs 호출 한도를 초과했습니다.', 429);
  if (!res.ok) throw new DiscogsError(`${label} 실패: ${res.status}`, 502);
  return res.json() as Promise<T>;
}

export async function fetchDiscogsByEan(rawEan: unknown) {
  // VITE_DISCOGS_TOKEN 은 이전 설정 호환용 폴백 (서버에서만 읽음)
  const token = (process.env.DISCOGS_TOKEN || process.env.VITE_DISCOGS_TOKEN || '').trim();
  if (!token) throw new DiscogsError('서버에 DISCOGS_TOKEN이 설정되지 않았습니다.', 500);

  const ean = String(rawEan ?? '').replace(/[^0-9]/g, '');
  if (!ean) throw new DiscogsError('유효한 EAN이 아닙니다.', 400);

  // 1) 바코드로 검색
  const search = await discogsGet<{ results?: DiscogsSearchItem[] }>(
    `https://api.discogs.com/database/search?barcode=${ean}&type=release&per_page=5`, token, 'Discogs 검색');
  const results = search.results || [];
  // Vinyl 우선, 없으면 첫 번째 결과 사용
  const result = results.find((r) => r.format?.some((f) => f.toLowerCase().includes('vinyl'))) || results[0];
  if (!result) throw new DiscogsError(`EAN ${ean}에 해당하는 Discogs 릴리즈를 찾을 수 없습니다.`, 404);

  // 2) 릴리즈 상세 가져오기
  const release = await discogsGet<DiscogsRelease>(
    `https://api.discogs.com/releases/${Number(result.id)}`, token, '릴리즈 상세 가져오기');

  return {
    tracks: (release.tracklist || [])
      .filter((t) => t.type_ !== 'heading')
      .map((t) => ({ position: t.position || '', title: t.title || '', duration: t.duration || '' })),
    title: release.title || result.title?.split(' - ').slice(1).join(' - ') || '',
    artist: release.artists?.map((a) => a.name.replace(/\s*\(\d+\)\s*$/, '')).join(', ') || result.title?.split(' - ')[0] || '',
    label: release.labels?.[0]?.name || '',
    releaseDate: release.released || release.year?.toString() || '',
    cover: release.images?.find((img) => img.type === 'primary')?.uri || release.images?.[0]?.uri || result.cover_image || '',
    discogsId: String(release.id),
    genres: release.genres || [],
    styles: release.styles || [],
  };
}
