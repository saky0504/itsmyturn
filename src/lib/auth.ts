import type { User } from '@supabase/supabase-js';
import { supabase } from './supabase';
import { NATIVE_AUTH_CALLBACK, isIosApp, isNativeApp, safeInternalPath, webUrl } from './platform';

// 로그인 시작 시 기록하고 복귀 시 한 번만 꺼내 쓴다.
// 콜드 스타트에도 남아 있어야 해서 메모리가 아니라 localStorage 에 둔다.
const PENDING_LOGIN_KEY = 'imt-pending-login';

const errorMessage = (err: unknown) => (err instanceof Error ? err.message : String((err as { message?: string })?.message ?? err));

export async function signInWithGoogle(redirectPath: string = '/') {
  const queryParams = { prompt: 'select_account' };

  if (isNativeApp()) {
    // Google 은 앱 내장 웹뷰 로그인을 막으므로 시스템 브라우저에서 진행하고 딥링크로 돌아온다.
    // 이동할 경로는 redirectTo 에 붙이지 않고 기기에 저장한다 (Redirect URLs 에 주소 하나만 등록하면 된다).
    const { data, error } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: NATIVE_AUTH_CALLBACK, skipBrowserRedirect: true, queryParams },
    });
    if (error) throw error;
    localStorage.setItem(PENDING_LOGIN_KEY, safeInternalPath(redirectPath));
    const { Browser } = await import('@capacitor/browser');
    await Browser.open({ url: data.url });
    return;
  }

  const redirectTo = `${window.location.origin}/auth/callback?next=${encodeURIComponent(redirectPath)}`;
  const { error } = await supabase.auth.signInWithOAuth({
    provider: 'google',
    options: { redirectTo, queryParams },
  });
  if (error) throw error;
}

/**
 * itsmyturn://auth/callback 으로 앱이 열렸을 때 로그인을 마무리하고 이동할 경로를 돌려준다.
 * 로그인 복귀가 아니거나 이미 처리한 URL 이면 null
 * (콜드 스타트에서는 getLaunchUrl 과 appUrlOpen 이 같은 URL 을 둘 다 전달한다).
 */
export async function completeNativeLogin(url: string): Promise<string | null> {
  const [base, query = ''] = url.split('#')[0].split('?');
  if (base.replace(/\/$/, '') !== NATIVE_AUTH_CALLBACK) return null;

  const next = localStorage.getItem(PENDING_LOGIN_KEY);
  if (next === null) return null;
  localStorage.removeItem(PENDING_LOGIN_KEY);

  const params = new URLSearchParams(query);
  // PKCE code 만 받는다. URL 로 넘어온 토큰을 그대로 믿으면 다른 앱이 임의의 세션을 심을 수 있다.
  const code = params.get('code');
  if (!code) throw new Error(params.get('error_description') || '로그인 정보를 받지 못했습니다');

  const { error } = await supabase.auth.exchangeCodeForSession(code);
  if (error) throw error;
  return safeInternalPath(next);
}

/** iOS 네이티브 Apple 인증 시트. 사용자가 취소하면 null. */
async function authorizeWithApple(nonce?: string) {
  const { SignInWithApple } = await import('@capacitor-community/apple-sign-in');
  try {
    const { response } = await SignInWithApple.authorize({
      // clientId/redirectURI 는 타입상 필수지만 iOS 에서는 쓰이지 않는다 (앱의 번들 ID 가 쓰인다).
      clientId: '',
      redirectURI: '',
      scopes: 'email name',
      nonce,
    });
    return response;
  } catch (err) {
    // ASAuthorizationError.canceled
    if (/\b1001\b/.test(errorMessage(err))) return null;
    throw err;
  }
}

const toHex = (bytes: Uint8Array) => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');

/** iOS 앱 전용. 로그인했으면 true, 사용자가 취소했으면 false. */
export async function signInWithApple(): Promise<boolean> {
  const rawNonce = toHex(crypto.getRandomValues(new Uint8Array(32)));
  const hashedNonce = toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rawNonce))));

  const credential = await authorizeWithApple(hashedNonce);
  if (!credential) return false;

  const { data, error } = await supabase.auth.signInWithIdToken({
    provider: 'apple',
    token: credential.identityToken,
    nonce: rawNonce,
  });
  if (error) throw error;

  // Apple 은 이름을 최초 로그인에서만, 토큰 밖으로 준다. 새 계정일 때만 표시 이름으로 저장한다.
  const name = appleDisplayName(credential.givenName, credential.familyName);
  const isNewUser = Date.now() - new Date(data.user.created_at).getTime() < 5 * 60 * 1000;
  if (name && isNewUser) {
    const { error: nameError } = await supabase.from('profiles').update({ display_name: name }).eq('id', data.user.id);
    if (nameError) console.error('[apple display name]', nameError);
  }
  return true;
}

function appleDisplayName(given: string | null, family: string | null): string {
  const korean = /[가-힣]/.test(`${given ?? ''}${family ?? ''}`);
  return (korean ? [family, given] : [given, family]).filter(Boolean).join(korean ? '' : ' ').slice(0, 30);
}

export async function signOut() {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

/**
 * 본인 계정과 연결된 데이터를 영구 삭제한다. 사용자가 Apple 재확인을 취소하면 null.
 * appleStillLinked: Apple 토큰 취소를 못 해서 사용자가 기기 설정에서 직접 연결을 끊어야 하는 경우.
 */
export async function deleteMyAccount(user: User): Promise<{ appleStillLinked: boolean } | null> {
  const providers = (user.app_metadata.providers as string[] | undefined) ?? [];
  let appleStillLinked = providers.includes('apple');
  if (isIosApp() && appleStillLinked) {
    // Apple 은 계정 삭제 시 토큰을 취소하라고 안내한다 (TN3194). 취소에는 방금 발급된 authorization code 가 필요하다.
    const credential = await authorizeWithApple();
    if (!credential) return null;
    try {
      const res = await fetch(webUrl('/api/apple-revoke'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: credential.authorizationCode }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      appleStillLinked = false;
    } catch (err) {
      // 토큰 취소가 실패해도 사용자의 삭제 요청은 막지 않는다.
      console.error('[apple-revoke]', err);
    }
  }

  const { error } = await supabase.rpc('delete_my_account');
  if (error) throw error;
  // 서버의 사용자는 이미 없으므로 이 기기의 세션만 지운다.
  await supabase.auth.signOut({ scope: 'local' });
  return { appleStillLinked };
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
