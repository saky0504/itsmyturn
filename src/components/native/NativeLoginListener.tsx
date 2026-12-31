import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { completeNativeLogin } from '../../lib/auth';
import { isNativeApp } from '../../lib/platform';

/** 앱에서 시스템 브라우저 로그인 후 딥링크로 돌아오는 것을 처리한다. 웹에서는 아무 일도 하지 않는다. */
export function NativeLoginListener() {
  const navigate = useNavigate();
  // navigate 는 경로가 바뀔 때마다 새로 만들어진다. 의존성에 넣으면 리스너가 계속 다시 등록된다.
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    if (!isNativeApp()) return;

    let cancelled = false;
    let removeListener: (() => void) | undefined;

    const handleUrl = async (url: string) => {
      const { Browser } = await import('@capacitor/browser');
      try {
        const next = await completeNativeLogin(url);
        if (next === null) return;
        navigateRef.current(next, { replace: true });
      } catch (err) {
        console.error('[native login]', err);
        toast.error('로그인에 실패했습니다. 다시 시도해주세요.');
      }
      // 콜드 스타트나 Android 처럼 닫을 창이 없는 경우의 오류는 무시한다.
      await Browser.close().catch(() => {});
    };

    (async () => {
      const { App } = await import('@capacitor/app');
      const handle = await App.addListener('appUrlOpen', ({ url }) => void handleUrl(url));
      if (cancelled) {
        void handle.remove();
        return;
      }
      removeListener = () => void handle.remove();
      const launch = await App.getLaunchUrl();
      if (launch?.url) await handleUrl(launch.url);
    })();

    return () => {
      cancelled = true;
      removeListener?.();
    };
  }, []);

  return null;
}
