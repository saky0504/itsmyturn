import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Flag } from 'lucide-react';
import { toast } from 'sonner';
import type { Comment } from '../lib/supabase';
import type { ReportReason } from '../lib/commentModeration';

const TEXT = {
  ko: {
    open: '댓글 신고 또는 차단',
    title: '이 댓글에 문제가 있나요?',
    hint: '신고하면 댓글이 바로 숨겨지고 운영자가 검토합니다.',
    reasons: { spam: '스팸·광고', abuse: '욕설·혐오·괴롭힘', sexual: '음란한 내용', other: '기타 부적절한 내용' },
    block: '이 작성자 차단',
    cancel: '취소',
    reported: '신고가 접수되었습니다',
    reportFailed: '신고 접수에 실패했습니다. 잠시 후 다시 시도해주세요.',
    blocked: '이 작성자의 댓글을 더 이상 표시하지 않습니다',
  },
  en: {
    open: 'Report or block',
    title: 'What is wrong with this comment?',
    hint: 'Reported comments are hidden right away and reviewed by our team.',
    reasons: { spam: 'Spam', abuse: 'Abuse or hate', sexual: 'Sexual content', other: 'Something else' },
    block: 'Block this user',
    cancel: 'Cancel',
    reported: 'Report submitted',
    reportFailed: 'Could not submit the report. Please try again.',
    blocked: 'You will no longer see comments from this user',
  },
} as const;

interface CommentActionsProps {
  comment: Comment;
  onReport: (comment: Comment, reason: ReportReason) => Promise<void>;
  onBlock: (comment: Comment) => void;
  lang?: keyof typeof TEXT;
}

export function CommentActions({ comment, onReport, onBlock, lang = 'ko' }: CommentActionsProps) {
  const t = TEXT[lang];
  const [isOpen, setIsOpen] = useState(false);
  const [isSending, setIsSending] = useState(false);

  const handleReport = async (reason: ReportReason) => {
    setIsSending(true);
    try {
      await onReport(comment, reason);
      toast.success(t.reported);
      setIsOpen(false);
    } catch (err) {
      console.error('[comment_reports]', err);
      toast.error(t.reportFailed);
    } finally {
      setIsSending(false);
    }
  };

  const handleBlock = () => {
    setIsOpen(false);
    toast.success(t.blocked);
    onBlock(comment);
  };

  const itemClass = 'w-full px-4 py-3 text-sm text-left hover:bg-gray-50 disabled:opacity-50 transition-colors';

  return (
    <>
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        aria-label={t.open}
        title={t.open}
        className="ml-auto flex-shrink-0 p-2 -m-2 text-gray-400 hover:text-red-500 transition-colors"
      >
        <Flag className="w-3.5 h-3.5" />
      </button>

      {isOpen && createPortal(
        <div
          className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 p-4"
          onClick={() => setIsOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label={t.title}
        >
          <div
            className="w-full max-w-xs rounded-2xl bg-white text-gray-900 overflow-hidden shadow-2xl"
            onClick={e => e.stopPropagation()}
          >
            <div className="px-4 pt-4 pb-3">
              <p className="text-sm font-semibold">{t.title}</p>
              <p className="text-xs text-gray-500 mt-1">{t.hint}</p>
            </div>
            <div className="border-t border-gray-200 divide-y divide-gray-200">
              {(Object.keys(t.reasons) as ReportReason[]).map(reason => (
                <button key={reason} type="button" disabled={isSending} onClick={() => handleReport(reason)} className={itemClass}>
                  {t.reasons[reason]}
                </button>
              ))}
              <button type="button" disabled={isSending} onClick={handleBlock} className={`${itemClass} text-red-600`}>
                {t.block}
              </button>
              <button type="button" onClick={() => setIsOpen(false)} className={`${itemClass} text-gray-500`}>
                {t.cancel}
              </button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </>
  );
}
