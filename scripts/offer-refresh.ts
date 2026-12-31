/**
 * 가격 동기화(sync-lp-data.ts)에서 기존 offer를 새 결과로 바꿀 때의 규칙.
 * DB 접근은 OfferStore로 받아 테스트할 수 있게 한다.
 */
import { normalizeOfferUrl } from './cleanup-rules';

interface CollectedOffer {
  vendorName: string;
  channelId: string;
  url: string;
}

/**
 * URL 검증 함수: 잘못된 상품 링크 필터링
 * URL 경로와 쿼리 파라미터를 분석하여 실제 상품 카테고리를 확인
 * 앨범 제목에 키워드가 들어가 있어도 정상 LP는 통과시킴
 * 
 * 예: "The Weight" 앨범의 URL이 /music/lp/the-weight 이면 통과
 *     체중계 상품의 URL이 /health/scale/weight 이면 차단
 * 
 * 특별 처리: 네이버 스마트스토어 URL은 제품 ID만 있어서 URL 검증이 어려움
 *           따라서 제품명 검증에 의존해야 함 (이 함수는 기본 검증만 수행)
 */
export function isValidUrl(url: string): boolean {
  if (!url) return false;

  try {
    const urlObj = new URL(url);
    const lowerPath = urlObj.pathname.toLowerCase();
    const lowerSearch = urlObj.search.toLowerCase();
    const lowerHost = urlObj.hostname.toLowerCase();

    // 네이버 스마트스토어 URL 특별 처리
    // smartstore.naver.com/main/products/숫자 형태는 제품명 검증에 의존
    if (lowerHost.includes('smartstore.naver.com')) {
      // 네이버 스마트스토어는 URL만으로는 판단 어려우므로 기본적으로 통과
      // 제품명 검증(isValidLpMatch)에서 엄격하게 필터링됨
      // 단, 명시적으로 잘못된 패턴만 차단
      if (lowerPath.includes('/health/') || lowerPath.includes('/book/') || lowerPath.includes('/clothing/')) {
        return false;
      }
      return true; // 나머지는 제품명 검증에 의존
    }

    // URL 경로에서 카테고리 확인 (더 정확한 필터링)
    // 음악/LP 카테고리가 아닌 경우만 차단
    const musicCategories = ['/music/', '/lp/', '/vinyl/', '/record/', '/album/', '/음악/', '/레코드/', '/앨범/'];
    const isMusicCategory = musicCategories.some(cat => lowerPath.includes(cat));

    // 책/의류/전자제품 카테고리 명시적 차단
    const invalidCategories = [
      '/book/', '/책/', '/novel/', '/소설/',
      '/clothing/', '/의류/', '/apparel/', '/fashion/',
      '/electronics/', '/전자/', '/health/', '/건강/',
      '/scale/', '/체중계/', '/inbody/', '/인바디/',
      // '/goods/'는 넣지 않는다: YES24의 모든 상품 주소가 /product/goods/<번호> 다
      '/poster/', '/포스터/', '/굿즈/',
      '/cd/', '/compact-disc/', '/cassette/', '/카세트/',
      '/turntable/', '/턴테이블/', '/needle/', '/stylus/',
    ];

    // 명시적으로 잘못된 카테고리인 경우 차단
    const hasInvalidCategory = invalidCategories.some(cat => lowerPath.includes(cat));
    if (hasInvalidCategory && !isMusicCategory) {
      // 잘못된 카테고리이고 음악 카테고리가 아니면 차단
      return false;
    }

    // 쿼리 파라미터에서 카테고리 확인
    const categoryParam = urlObj.searchParams.get('category') || urlObj.searchParams.get('cat') || urlObj.searchParams.get('c');
    if (categoryParam) {
      const lowerCategory = categoryParam.toLowerCase();
      const invalidCategoryParams = ['book', '책', 'clothing', '의류', 'electronics', '전자', 'health', '건강', 'scale', '체중계'];
      if (invalidCategoryParams.some(cat => lowerCategory.includes(cat))) {
        return false;
      }
    }

    // URL에 명시적으로 잘못된 상품 타입이 포함된 경우만 차단
    // 예: /product/scale/, /item/체중계/ 등
    const explicitInvalidPatterns = [
      '/product/scale', '/item/scale', '/goods/scale',
      '/product/체중계', '/item/체중계', '/goods/체중계',
      '/product/poster', '/item/poster', '/goods/poster',
      '/product/포스터', '/item/포스터', '/goods/포스터',
      '/product/cd/', '/item/cd/', '/goods/cd/',
    ];

    if (explicitInvalidPatterns.some(pattern => lowerPath.includes(pattern))) {
      return false;
    }

    // 기본적으로 통과 (제목에 키워드가 있어도 URL 경로가 정상이면 OK)
    // 예: "The Weight" 앨범의 URL이 /music/lp/the-weight 이면 통과
    return true;

  } catch (error) {
    // URL 파싱 실패 시 기본적으로 통과 (너무 엄격하게 차단하지 않음)
    console.warn(`[URL 검증] URL 파싱 실패: ${url}`, error);
    return true;
  }
}

/**
 * 같은 판매처의 같은 상품 URL만 중복으로 본다.
 * 쿼리에 든 상품 번호(ItemId 등)는 남기고 추적 파라미터만 무시한다.
 */
export function dedupeCollectedOffers<T extends CollectedOffer>(offers: T[]): T[] {
  const seen = new Set<string>();
  return offers.filter(offer => {
    if (!offer.url) return false;
    const key = JSON.stringify([offer.channelId, offer.vendorName, normalizeOfferUrl(offer.url) ?? offer.url]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export interface OfferStore<T> {
  findOfferIds(productId: string, channelId: string, vendorName: string): Promise<string[]>;
  insertOffers(productId: string, offers: T[]): Promise<void>;
  deleteOffers(ids: string[]): Promise<void>;
}

/**
 * 이번에 결과를 얻은 "채널+판매처"의 기존 offer만 교체한다.
 * 채널만으로 지우면 mega-book(YES24·교보·인터파크)처럼 채널을 함께 쓰는
 * 다른 판매처의 offer까지 사라진다.
 *
 * 새 offer를 넣은 뒤에 옛 것을 지운다. 중간에 실패하면 예외를 던지며,
 * 그때 남는 것은 유실이 아니라 중복이다.
 */
export async function replaceOffers<T extends CollectedOffer>(
  store: OfferStore<T>, productId: string, offers: T[],
): Promise<void> {
  if (offers.length === 0) return;

  const vendors = new Map(offers.map(o => [JSON.stringify([o.channelId, o.vendorName]), o]));
  const staleIds: string[] = [];
  for (const { channelId, vendorName } of vendors.values()) {
    staleIds.push(...await store.findOfferIds(productId, channelId, vendorName));
  }

  await store.insertOffers(productId, offers);
  if (staleIds.length > 0) await store.deleteOffers(staleIds);
}
