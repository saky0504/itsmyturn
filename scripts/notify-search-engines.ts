/**
 * DB가 바뀐 뒤 검색엔진에 능동 통보
 * - Google: sitemap ping (deprecated지만 작동)
 * - IndexNow (Bing/Yandex/Naver Yeti): URL 직접 통보
 *
 * 사용법:
 *   import { pingSitemap, pingUrls } from './notify-search-engines';
 *   await pingSitemap();
 *   await pingUrls(['https://itsmyturn.app/market/lp/abc']);
 */
import * as dotenv from 'dotenv';
dotenv.config({ path: ['.env.local', '.env'] });

const HOST = 'itsmyturn.app';
const SITEMAP_URL = `https://${HOST}/sitemap.xml`;
const INDEXNOW_KEY = process.env.INDEXNOW_KEY || '';
const KEY_LOCATION = INDEXNOW_KEY ? `https://${HOST}/${INDEXNOW_KEY}.txt` : '';

export async function pingSitemap(): Promise<void> {
  const url = `https://www.google.com/ping?sitemap=${encodeURIComponent(SITEMAP_URL)}`;
  try {
    const res = await fetch(url);
    console.log(`[ping] Google sitemap: ${res.status}`);
  } catch (e) {
    console.warn('[ping] Google sitemap 실패:', e);
  }
}

export async function pingUrls(urls: string[]): Promise<void> {
  if (!INDEXNOW_KEY) {
    console.warn('[ping] INDEXNOW_KEY 미설정 — IndexNow 스킵');
    return;
  }
  if (urls.length === 0) return;

  // IndexNow는 한 번에 10,000개까지 허용. 안전하게 1,000개씩.
  const CHUNK = 1000;
  for (let i = 0; i < urls.length; i += CHUNK) {
    const batch = urls.slice(i, i + CHUNK);
    const body = {
      host: HOST,
      key: INDEXNOW_KEY,
      keyLocation: KEY_LOCATION,
      urlList: batch,
    };
    try {
      const res = await fetch('https://api.indexnow.org/indexnow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      console.log(`[ping] IndexNow ${batch.length}개 → ${res.status}`);
    } catch (e) {
      console.warn('[ping] IndexNow 실패:', e);
    }
  }
}

// 단독 실행: 사이트맵만 한 번 핑
if (process.argv[1]?.endsWith('notify-search-engines.ts')) {
  pingSitemap().then(() => console.log('done'));
}
