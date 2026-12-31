import { useCallback, useState } from 'react';
import { supabase, type Comment } from './supabase';

// 신고·차단한 결과는 이 기기에 저장한다. 비로그인 댓글이 허용되는 서비스라 계정 기준으로는 막을 수 없다.
const STORAGE_KEY = 'imt-comment-moderation';

export type ReportReason = 'spam' | 'abuse' | 'sexual' | 'other';

interface ModerationState {
  hiddenComments: string[];
  blockedAuthors: string[];
}

const EMPTY: ModerationState = { hiddenComments: [], blockedAuthors: [] };

function load(): ModerationState {
  try {
    return { ...EMPTY, ...JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}') };
  } catch {
    return EMPTY;
  }
}

/** 로그인 사용자는 계정으로, 비로그인 사용자는 닉네임으로 구분한다. */
const authorKey = (c: Comment) => (c.user_id ? `id:${c.user_id}` : `name:${c.author}`);

export function useCommentModeration() {
  const [state, setState] = useState<ModerationState>(load);

  const save = useCallback((next: ModerationState) => {
    setState(next);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    } catch {
      // 저장에 실패해도 이번 화면에서는 숨김을 유지한다.
    }
  }, []);

  const isHidden = (c: Comment) =>
    state.hiddenComments.includes(c.id) || state.blockedAuthors.includes(authorKey(c));

  /** 접수에 성공하면 댓글을 숨긴다. 실패하면 다시 신고할 수 있도록 그대로 두고 오류를 던진다. */
  const report = async (c: Comment, reason: ReportReason) => {
    const { error } = await supabase.from('comment_reports').insert({ comment_id: c.id, reason });
    // 23505: 이미 신고한 댓글
    if (error && error.code !== '23505') throw error;
    save({ ...state, hiddenComments: [...state.hiddenComments, c.id] });
  };

  const block = (c: Comment) => save({ ...state, blockedAuthors: [...state.blockedAuthors, authorKey(c)] });

  const reset = () => save(EMPTY);

  return { isHidden, report, block, reset };
}

// 게시 전에 막는 최소한의 욕설·혐오 표현 목록. 앨범명에 흔한 단어나 일상어와 겹치는 표현은 넣지 않는다.
const BLOCKED_WORDS = [
  '씨발', '씨팔', '개새끼', '병신', '좆', '느금마', '니애미', '한남충', '김치녀', '틀딱',
  'nigger', 'faggot', 'kike',
];

export const hasBlockedWord = (text: string): boolean => {
  const normalized = text.toLowerCase().replace(/\s+/g, '');
  return BLOCKED_WORDS.some(word => normalized.includes(word));
};
