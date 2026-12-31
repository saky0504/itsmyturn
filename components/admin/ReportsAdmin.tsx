import { useEffect, useMemo, useState } from 'react';
import { RefreshCw, Trash2, Check } from 'lucide-react';
import { Button } from '../ui/button';
import { toast } from 'sonner';

interface ReportRow {
  id: string;
  comment_id: string;
  reason: string;
  created_at: string;
  comment: { author: string; message: string; created_at: string } | null;
}

const REASON_LABEL: Record<string, string> = {
  spam: '스팸·광고',
  abuse: '욕설·혐오',
  sexual: '음란',
  other: '기타',
};

async function fetchAdminApi(action: string, payload: Record<string, unknown>) {
  const res = await fetch('/api/admin/db', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${sessionStorage.getItem('admin_token') || ''}`,
    },
    body: JSON.stringify({ action, payload }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => null);
    throw new Error(err?.error || `API ${res.status}`);
  }
  return res.json();
}

const showError = (err: unknown) => toast.error(err instanceof Error ? err.message : '요청에 실패했습니다');

export function ReportsAdmin() {
  const [rows, setRows] = useState<ReportRow[]>([]);
  const [isLoading, setIsLoading] = useState(false);

  const load = async () => {
    setIsLoading(true);
    try {
      const { data } = await fetchAdminApi('listCommentReports', {});
      setRows(data || []);
    } catch (err) {
      showError(err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  // 댓글별로 묶는다. rows 가 최신순이므로 그룹도 최근 신고순이다.
  const groups = useMemo(() => {
    const map = new Map<string, ReportRow[]>();
    rows.forEach(r => map.set(r.comment_id, [...(map.get(r.comment_id) || []), r]));
    return [...map.entries()];
  }, [rows]);

  const resolve = async (action: 'deleteComment' | 'dismissCommentReports', commentId: string) => {
    if (action === 'deleteComment' && !confirm('이 댓글을 삭제할까요?')) return;
    try {
      // 댓글을 삭제하면 신고도 함께 지워진다 (on delete cascade)
      await fetchAdminApi(action, action === 'deleteComment' ? { id: commentId } : { commentId });
      setRows(prev => prev.filter(r => r.comment_id !== commentId));
      toast.success(action === 'deleteComment' ? '댓글을 삭제했습니다' : '신고를 기각했습니다');
    } catch (err) {
      showError(err);
    }
  };

  return (
    <div className="bg-white rounded-lg shadow-sm border border-gray-200">
      <div className="p-4 border-b border-gray-200 bg-gray-50 flex items-center justify-between">
        <h2 className="font-semibold text-gray-900">신고된 댓글 ({groups.length})</h2>
        <Button onClick={load} disabled={isLoading} variant="outline" size="sm">
          <RefreshCw className={`w-4 h-4 mr-2 ${isLoading ? 'animate-spin' : ''}`} />
          새로고침
        </Button>
      </div>
      {groups.length === 0 ? (
        <p className="text-center py-12 text-sm text-gray-500">{isLoading ? '불러오는 중...' : '신고된 댓글이 없습니다'}</p>
      ) : (
        <div className="divide-y divide-gray-200">
          {groups.map(([commentId, reports]) => (
            <div key={commentId} className="p-4 flex items-start justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <p className="text-sm font-medium text-gray-900">{reports[0].comment?.author}</p>
                <p className="text-sm text-gray-800 whitespace-pre-wrap break-words">{reports[0].comment?.message}</p>
                <p className="text-xs text-gray-500">
                  신고 {reports.length}건 ({[...new Set(reports.map(r => REASON_LABEL[r.reason] || r.reason))].join(', ')}) · 최근{' '}
                  {new Date(reports[0].created_at).toLocaleString('ko-KR')}
                </p>
              </div>
              <div className="flex gap-2 flex-shrink-0">
                <Button onClick={() => resolve('dismissCommentReports', commentId)} variant="outline" size="sm">
                  <Check className="w-4 h-4 mr-1" />
                  기각
                </Button>
                <Button
                  onClick={() => resolve('deleteComment', commentId)}
                  variant="outline"
                  size="sm"
                  className="text-red-600 hover:text-red-700 hover:bg-red-50 border-red-200"
                >
                  <Trash2 className="w-4 h-4 mr-1" />
                  삭제
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
