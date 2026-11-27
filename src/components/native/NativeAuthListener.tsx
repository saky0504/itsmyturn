import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { handleNativeAuthCallback } from '../../lib/auth';
import { isNativeApp } from '../../lib/platform';

/** 네이티브 앱에서 OAuth 딥링크(itsmyturn://auth/callback) 복귀를 처리한다. 웹에서는 아무 것도 하지 않는다. */
export function NativeAuthListener() {
  const navigate = useNavigate();

  useEffect(() => {
    if (!isNativeApp()) return;

    let remove: (() => void) | undefined;
    let cancelled = false;

    (async () => {
      const [{ App }, { Browser }] = await Promise.all([
        import('@capacitor/app'),
        import('@capacitor/browser'),
      ]);
      const handle = await App.addListener('appUrlOpen', async ({ url }) => {
        try {
          const next = await handleNativeAuthCallback(url);
          if (next === null) return;
          await Browser.close().catch(() => {});
          navigate(next, { replace: true });
        } catch (err) {
          await Browser.close().catch(() => {});
          toast.error(err instanceof Error ? err.message : '로그인에 실패했습니다');
        }
      });
      if (cancelled) handle.remove();
      else remove = () => handle.remove();
    })();

    return () => {
      cancelled = true;
      remove?.();
    };
  }, [navigate]);

  return null;
}
