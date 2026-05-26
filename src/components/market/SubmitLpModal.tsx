import { useState } from 'react';
import { useNavigate } from 'react-router-dom';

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
      const res = await fetch('/api/lp-submit', {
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
      const res = await fetch('/api/lp-submit', {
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

        <div className="flex gap-2 mb-4 border-b border-border">
          <button
            onClick={() => setTab('link')}
            className={`px-3 py-2 text-sm ${
              tab === 'link'
                ? 'border-b-2 border-foreground font-medium'
                : 'text-muted-foreground'
            }`}
          >
            Discogs 링크
          </button>
          <button
            onClick={() => setTab('search')}
            className={`px-3 py-2 text-sm ${
              tab === 'search'
                ? 'border-b-2 border-foreground font-medium'
                : 'text-muted-foreground'
            }`}
          >
            이름 검색
          </button>
        </div>

        {tab === 'link' && (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">
              Discogs release 페이지 URL을 붙여넣거나 숫자 ID만 입력하세요.
            </p>
            <input
              type="text"
              value={linkInput}
              onChange={(e) => setLinkInput(e.target.value)}
              placeholder="https://www.discogs.com/release/249504 또는 249504"
              className="w-full px-3 py-2 rounded border border-border bg-background text-sm"
              disabled={busy}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleLinkSubmit();
              }}
            />
            <button
              onClick={handleLinkSubmit}
              disabled={busy || !linkInput.trim()}
              className="w-full py-2 rounded bg-foreground text-background text-sm font-medium disabled:opacity-50"
            >
              {busy ? '추가 중…' : '추가'}
            </button>
          </div>
        )}

        {tab === 'search' && (
          <div className="space-y-3">
            <p className="text-xs text-muted-foreground">
              아티스트 + 앨범명으로 검색하세요. 예: "Fleetwood Mac Rumours"
            </p>
            <div className="flex gap-2">
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="아티스트 + 앨범"
                className="flex-1 px-3 py-2 rounded border border-border bg-background text-sm"
                disabled={busy}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSearch();
                }}
              />
              <button
                onClick={handleSearch}
                disabled={busy || !searchInput.trim()}
                className="px-4 py-2 rounded bg-foreground text-background text-sm font-medium disabled:opacity-50"
              >
                검색
              </button>
            </div>

            {searchedOnce && results.length === 0 && !busy && !error && (
              <p className="text-sm text-muted-foreground">결과가 없어요.</p>
            )}

            <ul className="space-y-2">
              {results.map((r) => (
                <li key={r.discogs_id}>
                  <button
                    onClick={() => createById(r.discogs_id)}
                    disabled={busy}
                    className="w-full flex items-center gap-3 p-2 rounded border border-border hover:bg-accent text-left disabled:opacity-50"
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
          </div>
        )}

        {error && (
          <p className="mt-3 text-sm text-red-500">{error}</p>
        )}
      </div>
    </div>
  );
}
