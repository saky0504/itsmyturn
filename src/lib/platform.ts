// 네이티브(Capacitor) / 웹 분기 헬퍼.
// @capacitor/* 를 정적으로 import 하지 않아 웹 번들에 영향이 없다.

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
}

const cap = (): CapacitorGlobal | undefined =>
  typeof window !== 'undefined' ? (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor : undefined;

export const isNativeApp = (): boolean => !!cap()?.isNativePlatform?.();

export const isIosApp = (): boolean => isNativeApp() && cap()?.getPlatform?.() === 'ios';

/** 웹 배포 주소. 네이티브 앱은 capacitor://localhost 에서 돌기 때문에 API/공유 링크는 이 주소를 써야 한다. */
export const WEB_ORIGIN = 'https://itsmyturn.app';

/** 네이티브 OAuth 콜백용 커스텀 URL 스킴 (Info.plist / AndroidManifest 와 일치해야 함) */
export const APP_URL_SCHEME = 'itsmyturn';

/** '/api/...' 같은 상대 경로를 네이티브에서는 배포 서버 절대 주소로 바꾼다. */
export const apiUrl = (path: string): string => (isNativeApp() ? `${WEB_ORIGIN}${path}` : path);

/** 공유·법적 문서 링크용 origin. 네이티브에서는 항상 배포 주소. */
export const publicOrigin = (): string =>
  isNativeApp() || typeof window === 'undefined' ? WEB_ORIGIN : window.location.origin;
