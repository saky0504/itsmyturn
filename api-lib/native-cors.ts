/** 앱 웹뷰의 origin. iOS 는 capacitor://localhost, Android 는 https://localhost 로 고정이다. */
const APP_ORIGINS = ['capacitor://localhost', 'https://localhost'];

/** 앱에서 온 요청에만 CORS 를 허용한다. 웹은 같은 origin 이라 필요 없다. */
export const nativeCorsHeaders = (req: Request): Record<string, string> =>
  corsHeadersFor(req.headers.get('origin') ?? '');

export function corsHeadersFor(origin: string): Record<string, string> {
  if (!APP_ORIGINS.includes(origin)) return { Vary: 'Origin' };
  return {
    Vary: 'Origin',
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
  };
}
