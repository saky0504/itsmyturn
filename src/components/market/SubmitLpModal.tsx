import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { apiUrl } from '../../lib/platform';

interface SearchResult {
  discogs_id: string;
  master_id: string | null;
  title: string;
  artist: string;
  year: string | null;
  thumb: string | null;
}

type Tab = 'link' | 'search';

const REASON_KO: Record<string, string> = {
  duplicate: '이미 등록된 앨범이에요',
  blocked: '부틀렉/비공식 음반으로 분류되어 추가할 수 없어요',
  'not-found': 'Discogs에서 찾을 수 없는 ID에요',
  invalid: '입력값이 올바르지 않아요',
  'rate-limit': '잠시 후 다시 시도해 주세요 (분당 3건 / 시간당 10건)',
  'db-error': '저장 중 오류가 났어요',
  'server-config': '서버 설정 오류',
};

function extractDiscogsId(input: string): string | null {
  const trimmed = input.trim();
  if (/^\d{1,10}$/.test(trimmed)) return trimmed;
  const m = trimmed.match(/discogs\.com\/(?:[a-z-]+\/)?release\/(\d+)/i);
  return m ? m[1] : null;
}

export function SubmitLpModal({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate();
  const [tab, setTab] = useState<Tab>('link');
  const [linkInput, setLinkInput] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [results, setResults] = useState<SearchResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchedOnce, setSearchedOnce] = useState(false);

  async function createById(discogsId: string) {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(apiUrl('/api/lp-submit'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'create', discogs_id: discogsId }),
      });
      const data = await res.json();
      if (data.ok && data.redirectUrl) {
        onClose();
        navigate(data.redirectUrl);
        return;
      }
      if (data.reason === 'duplicate' && data.detail) {
        // 이미 있으면 그 페이지로 보내주는 게 친절
        onClose();
        navigate(`/market/lp/${data.detail}`);
        return;
      }
      setError(REASON_KO[data.reason] || '추가 실패');
    } catch (e) {
      setError('네트워크 오류');
    } finally {
      setBusy(false);
    }
  }

  async function handleLinkSubmit() {
    const id = extractDiscogsId(linkInput);
    if (!id) {
      setError('Discogs 링크 또는 release ID를 입력해 주세요');
      return;
    }
    await createById(id);
  }

  async function handleSearch() {
    const q = searchInput.trim();
    if (!q) return;
    setError(null);
    setBusy(true);
    setResults([]);
    setSearchedOnce(true);
    try {
      const res = await fetch(apiUrl('/api/lp-submit'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'search', query: q }),
      });
      const data = await res.json();
      if (data.ok) {
        setResults(data.results || []);
      } else {
        setError(REASON_KO[data.reason] || '검색 실패');
      }
    } catch {
      setError('네트워크 오류');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/60 px-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-xl bg-background border border-border p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold">앨범 추가</h2>
          <button
            onClick={onClose}
            className="text-muted-foreground hover:text-foreground"
            aria-label="닫기"
          >
            ✕
          </button>
        </div>

        {/* 세그먼티드 탭 */}
        <div className="flex p-1 mb-4 bg-muted rounded-lg">
          <button
            onClick={() => setTab('link')}
            className={`flex-1 px-3 py-1.5 text-sm rounded-md transition-colors ${
              tab === 'link'
                ? 'bg-background shadow-sm font-medium'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            Discogs 링크
          </button>
          <button
            onClick={() => setTab('search')}
            className={`flex-1 px-3 py-1.5 text-sm rounded-md transition-colors ${
              tab === 'search'
                ? 'bg-background shadow-sm font-medium'
                : 'text-muted-foreground hover:text-foreground'
            }`}
          >
            이름 검색
          </button>
        </div>

        {/* 통일된 입력 영역: input + 버튼 side-by-side */}
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            {tab === 'link'
              ? 'Discogs release 페이지 URL 또는 숫자 ID를 입력하세요.'
              : '아티스트 + 앨범명으로 검색하세요. 예: "Fleetwood Mac Rumours"'}
          </p>
          <div className="flex gap-2">
            <input
              type="text"
              value={tab === 'link' ? linkInput : searchInput}
              onChange={(e) =>
                tab === 'link' ? setLinkInput(e.target.value) : setSearchInput(e.target.value)
              }
              placeholder={
                tab === 'link'
                  ? 'discogs.com/release/249504 또는 249504'
                  : '아티스트 + 앨범'
              }
              className="flex-1 px-3 py-2 rounded-md border border-border bg-background text-sm focus:outline-none focus:ring-2 focus:ring-foreground/20"
              disabled={busy}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  tab === 'link' ? handleLinkSubmit() : handleSearch();
                }
              }}
            />
            <button
              onClick={tab === 'link' ? handleLinkSubmit : handleSearch}
              disabled={
                busy || (tab === 'link' ? !linkInput.trim() : !searchInput.trim())
              }
              className="px-4 py-2 rounded-md bg-foreground text-background text-sm font-medium hover:opacity-90 active:scale-95 transition-all disabled:opacity-40 disabled:active:scale-100"
            >
              {busy ? '…' : tab === 'link' ? '추가' : '검색'}
            </button>
          </div>

          {tab === 'search' && searchedOnce && results.length === 0 && !busy && !error && (
            <p className="text-sm text-muted-foreground">결과가 없어요.</p>
          )}

          {tab === 'search' && results.length > 0 && (
            <ul className="space-y-2">
              {results.map((r) => (
                <li key={r.discogs_id}>
                  <button
                    onClick={() => createById(r.discogs_id)}
                    disabled={busy}
                    className="w-full flex items-center gap-3 p-2 rounded-md border border-border hover:bg-accent text-left disabled:opacity-50 transition-colors"
                  >
                    {r.thumb ? (
                      <img
                        src={r.thumb}
                        alt=""
                        className="w-12 h-12 object-cover rounded"
                      />
                    ) : (
                      <div className="w-12 h-12 bg-muted rounded" />
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium truncate">
                        {r.artist ? `${r.artist} - ${r.title}` : r.title}
                      </div>
                      <div className="text-xs text-muted-foreground">
                        {r.year || '연도미상'} · Discogs #{r.discogs_id}
                      </div>
                    </div>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {error && (
          <p className="mt-3 text-sm text-red-500">{error}</p>
        )}
      </div>
    </div>
  );
}
