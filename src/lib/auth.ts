import { supabase } from './supabase';
import { APP_URL_SCHEME, isNativeApp } from './platform';

export type OAuthProvider = 'google' | 'apple';

const NATIVE_CALLBACK = `${APP_URL_SCHEME}://auth/callback`;

export async function signInWithProvider(provider: OAuthProvider, redirectPath: string = '/') {
  const next = encodeURIComponent(redirectPath);

  if (isNativeApp()) {
    // Google 은 임베디드 웹뷰(WKWebView) 로그인을 차단하므로 시스템 브라우저 시트에서 진행하고
    // 커스텀 URL 스킴으로 앱에 복귀한다. 복귀 처리는 handleNativeAuthCallback 참조.
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider,
      options: {
        redirectTo: `${NATIVE_CALLBACK}?next=${next}`,
        skipBrowserRedirect: true,
        queryParams: provider === 'google' ? { prompt: 'select_account' } : undefined,
      },
    });
    if (error) throw error;
    if (!data?.url) throw new Error('로그인 주소를 받지 못했습니다');
    const { Browser } = await import('@capacitor/browser');
    await Browser.open({ url: data.url });
    return;
  }

  const { error } = await supabase.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo: `${window.location.origin}/auth/callback?next=${next}`,
      queryParams: provider === 'google' ? { prompt: 'select_account' } : undefined,
    },
  });
  if (error) throw error;
}

export async function signInWithGoogle(redirectPath: string = '/') {
  return signInWithProvider('google', redirectPath);
}

export async function signInWithApple(redirectPath: string = '/') {
  return signInWithProvider('apple', redirectPath);
}

/**
 * 네이티브 앱이 itsmyturn://auth/callback?... 으로 열렸을 때 세션을 확정한다.
 * 처리했으면 이동할 경로(next)를, 해당 URL이 아니면 null 을 돌려준다.
 */
export async function handleNativeAuthCallback(url: string): Promise<string | null> {
  if (!url.startsWith(NATIVE_CALLBACK)) return null;

  const parsed = new URL(url);
  const hash = new URLSearchParams(parsed.hash.replace(/^#/, ''));
  const query = parsed.searchParams;
  const next = query.get('next') || '/';

  const oauthError = query.get('error_description') || hash.get('error_description');
  if (oauthError) throw new Error(oauthError);

  const code = query.get('code');
  const accessToken = hash.get('access_token');
  const refreshToken = hash.get('refresh_token');

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) throw error;
  } else if (accessToken && refreshToken) {
    const { error } = await supabase.auth.setSession({ access_token: accessToken, refresh_token: refreshToken });
    if (error) throw error;
  } else {
    throw new Error('로그인 정보를 받지 못했습니다');
  }

  // next 는 앱 내부 경로만 허용
  return next.startsWith('/') && !next.startsWith('//') ? next : '/';
}

export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

/** 본인 계정과 연결된 데이터(프로필·별점·투표·업적)를 영구 삭제한다. */
export async function deleteMyAccount() {
  const { error } = await supabase.rpc('delete_my_account');
  if (error) throw error;
  // 서버에서 이미 사용자가 지워졌으므로 로컬 세션만 정리
  await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
}

export async function claimLoginBonus(): Promise<{ granted: boolean; reputation: number } | null> {
  const { data, error } = await supabase.rpc('claim_login_bonus');
  if (error) {
    console.error('[claim_login_bonus]', error);
    return null;
  }
  const row = Array.isArray(data) ? data[0] : data;
  if (!row) return null;
  return { granted: !!row.granted, reputation: row.reputation ?? 0 };
}
