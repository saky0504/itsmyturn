import { useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { signInWithGoogle } from '../lib/auth';
import { isIosApp } from '../lib/platform';

/** 로그인 버튼 공통 동작. iOS 앱은 Apple 로그인도 함께 보여야 해서(지침 4.8) 선택 화면으로 보낸다. */
export function useLogin() {
  const navigate = useNavigate();

  return useCallback(async (returnTo: string) => {
    if (isIosApp()) {
      navigate(`/profile?next=${encodeURIComponent(returnTo)}`);
      return;
    }
    try {
      await signInWithGoogle(returnTo);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : '로그인에 실패했습니다');
    }
  }, [navigate]);
}
