import { Capacitor } from '@capacitor/core';

/** 웹 배포 주소. 앱은 capacitor://localhost(iOS)·https://localhost(Android)에서 돌아 상대 경로가 서버로 가지 않는다. */
export const WEB_ORIGIN = 'https://itsmyturn.app';

/** 네이티브 OAuth 복귀 주소. Info.plist / AndroidManifest 의 URL 스킴, Supabase Redirect URLs 와 같아야 한다. */
export const NATIVE_AUTH_CALLBACK = 'itsmyturn://auth/callback';

export const isNativeApp = (): boolean => Capacitor.isNativePlatform();

export const isIosApp = (): boolean => isNativeApp() && Capacitor.getPlatform() === 'ios';

/** 웹에서는 그대로, 앱에서는 배포 주소를 붙인다. API 호출과 정적 문서 링크에 쓴다. */
export const webUrl = (path: string): string => (isNativeApp() ? `${WEB_ORIGIN}${path}` : path);

/** 공유 링크처럼 항상 절대 주소가 필요할 때 쓴다. */
export const publicUrl = (path: string): string =>
  `${isNativeApp() ? WEB_ORIGIN : window.location.origin}${path}`;

/** 로그인 후 이동 경로는 앱 내부 경로만 허용한다 ('//host', '/\host' 는 외부로 나갈 수 있다). */
export const safeInternalPath = (path: string | null | undefined, fallback = '/'): string =>
  path && /^\/(?![/\\])/.test(path) ? path : fallback;
