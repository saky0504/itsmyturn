import { useCallback, useState } from 'react';
import { toast } from 'sonner';
import { supabase } from './supabase';

// 신고한 댓글은 이 기기에서 즉시 숨긴다 (App Store 심사 지침 1.2: UGC 신고·차단 수단).
const STORAGE_KEY = 'imt-hidden-comments';

function loadHidden(): Set<string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}

export function useCommentReports() {
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(loadHidden);

  const reportComment = useCallback(async (commentId: string) => {
    if (!window.confirm('이 댓글을 신고할까요?\n신고한 댓글은 더 이상 표시되지 않으며, 운영자가 검토합니다.')) return;

    setHiddenIds(prev => {
      const next = new Set(prev).add(commentId);
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify([...next]));
      } catch {
        // 저장 실패해도 이번 세션에서는 숨김 유지
      }
      return next;
    });

    const { error } = await supabase.from('comment_reports').insert({ comment_id: commentId });
    if (error) {
      console.error('[comment_reports]', error);
      toast.error('신고 접수에 실패했습니다. 댓글은 이 기기에서 숨겨졌습니다.');
      return;
    }
    toast.success('신고가 접수되었습니다');
  }, []);

  return { hiddenIds, reportComment };
}
