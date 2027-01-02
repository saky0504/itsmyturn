/**
 * YES24 공식 Open API (https://developers.yes24.com/api-doc/goods-item-list).
 * 키 발급 전에 문서만 보고 작성했다. 응답이 예상과 다르면 null 을 돌려 HTML 방식으로 넘긴다.
 */
export interface Yes24Item {
  title: string;
  salePrice: number;
  link: string;
  itemStatus: string;
  goodsType?: string;
  goodsSortNm?: string;
}

export interface Yes24Offer {
  title: string;
  price: number;
  url: string;
  inStock: boolean;
  isOutOfPrint: boolean;
}

/** 분류 경로에 'CD/LP' 처럼 묶인 이름이 있어 LP 만 가리키는 단계가 있을 때만 인정한다. */
export const isLpCategory = (item: Pick<Yes24Item, 'goodsType' | 'goodsSortNm'>): boolean =>
  [item.goodsType, ...(item.goodsSortNm || '').split('-')].some(
    name => !!name && /\blp\b|바이닐|vinyl/i.test(name) && !/cd|dvd/i.test(name),
  );

function isYes24Item(item: unknown): item is Yes24Item {
  const it = item as Yes24Item | null;
  if (!it || typeof it.title !== 'string' || typeof it.salePrice !== 'number' || typeof it.link !== 'string') return false;
  try {
    const { protocol, hostname } = new URL(it.link);
    return protocol.startsWith('http') && /(^|\.)yes24\.com$/.test(hostname);
  } catch {
    return false;
  }
}

/** 응답 본문 → offer 목록. 문서와 다른 형태면 null. */
export function mapYes24Response(
  body: unknown,
  isMatch: (title: string, isLpKnown: boolean) => boolean,
): Yes24Offer[] | null {
  const res = body as { success?: boolean; errorCode?: string | null; data?: { items?: unknown } | null } | null;
  if (res?.errorCode === 'SEARCH_001') return []; // 검색 결과 없음 (HTTP 404)
  const items = res?.data?.items;
  if (res?.success !== true || !Array.isArray(items)) return null;
  if (items.length > 0 && !items.some(isYes24Item)) return null;

  return items
    .filter(isYes24Item)
    // 결과가 없으면 검색어를 자동 교정해 다른 앨범이 올 수 있으므로 제목을 반드시 대조한다
    .filter(item => isMatch(item.title, isLpCategory(item)))
    .slice(0, 5)
    .map(item => ({
      title: item.title,
      price: item.salePrice,
      url: item.link,
      // 문서에는 '판매중' 예시만 있고 전체 값 목록이 없다
      inStock: !/품절|절판|중지|종료|불가/.test(item.itemStatus || ''),
      isOutOfPrint: (item.itemStatus || '').includes('절판'),
    }));
}

/** 키가 없거나 쓸 수 없는 응답이면 null (호출한 쪽이 HTML 방식으로 폴백) */
export async function searchYes24Api(
  query: string,
  isMatch: (title: string, isLpKnown: boolean) => boolean,
): Promise<Yes24Offer[] | null> {
  const apiKey = process.env.YES24_API_KEY;
  if (!apiKey) return null;
  try {
    const params = new URLSearchParams({ query, category: 'MUSIC', sort: 'RELATION', pageSize: '20' });
    const res = await fetch(`https://apis.yes24.com/v1/goods/itemList?${params}`, {
      headers: { 'X-Api-Key': apiKey, Accept: 'application/json' },
      signal: AbortSignal.timeout(3000),
    });
    const body = await res.json().catch(() => null);
    const offers = mapYes24Response(body, isMatch);
    if (!offers) console.error(`[가격 검색 API] ❌ YES24 공식 API HTTP ${res.status} ${body?.errorCode ?? '응답 형태 다름'} — HTML 방식으로 조회`);
    return offers;
  } catch (err) {
    console.error('[가격 검색 API] ❌ YES24 공식 API 실패 — HTML 방식으로 조회:', err instanceof Error ? err.message : err);
    return null;
  }
}
