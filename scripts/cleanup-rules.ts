/**
 * 데이터 정리 판정 규칙 (순수 함수)
 *
 * DB를 호출하지 않는다. 읽기/삭제는 scripts/cleanup.ts 가 담당하고, 여기서는
 * "무엇을 왜 지워도 되는가"만 결정한다. 애매하면 지우지 않는다.
 */

export interface OfferRow {
    id: string;
    product_id: string | null;
    channel_id: string | null;
    vendor_name: string | null;
    url: string | null;
    base_price: number | null;
    shipping_fee: number | null;
    shipping_policy: string | null;
    is_stock_available: boolean | null;
    badge: string | null;
    edition_id: string | null;
    last_checked: string | null;
    created_at: string | null;
}

export interface ProductRow {
    id: string;
    title: string | null;
    artist: string | null;
    format: string | string[] | null;
}

export type CleanupRule = 'badProducts' | 'missingData' | 'badOffers' | 'exactDuplicates' | 'duplicateOffers' | 'invalidUrls';

/**
 * 자동 정리를 허용하는 채널. 다시 수집할 수 있는 곳만 넣는다.
 *
 * 여기에 없는 채널은 전부 보호된다(새 채널·관리자가 직접 넣은 offer 포함).
 * 재수집할 수 없는 채널과 그 이유는 src/lib/offer-freshness.ts 의 UNREFRESHABLE_CHANNELS 참고.
 */
export const RECOLLECTABLE_CHANNELS: ReadonlySet<string> = new Set([
    'yes24', 'kyobo', 'gimbab', 'discogs', 'dope',
    'mega-book', 'indy-shop',
]);

export function isProtectedOffer(offer: Pick<OfferRow, 'channel_id'>): boolean {
    return !offer.channel_id || !RECOLLECTABLE_CHANNELS.has(offer.channel_id);
}

// ── URL ────────────────────────────────────────────────────────────────

/** 상품 식별과 무관하다고 확인된 파라미터. 목록에 없는 것은 모두 식별자로 취급한다. */
const TRACKING_PARAMS = new Set([
    'partner', 'start', // 알라딘 OpenAPI 링크 (partner=openAPI&start=api)
    'fbclid', 'gclid', 'napm',
]);

function parseHttpUrl(url: string | null): URL | null {
    if (!url) return null;
    try {
        // 알라딘 API는 "&amp;"가 그대로 들어간 링크를 준다
        const parsed = new URL(url.trim().replace(/&amp;/gi, '&'));
        const isHttp = parsed.protocol === 'http:' || parsed.protocol === 'https:';
        return isHttp && parsed.hostname.includes('.') ? parsed : null;
    } catch {
        return null;
    }
}

/** 중복 비교용 URL. 추적 파라미터만 제거하고 나머지 쿼리는 보존한다. 해석 불가면 null. */
export function normalizeOfferUrl(url: string | null): string | null {
    const parsed = parseHttpUrl(url);
    if (!parsed) return null;

    const params = [...parsed.searchParams]
        .map(([key, value]) => [key.toLowerCase(), value] as const)
        .filter(([key]) => !TRACKING_PARAMS.has(key) && !key.startsWith('utm_'))
        .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
        .sort();

    const host = parsed.host.replace(/^www\./, '');
    const path = parsed.pathname.replace(/\/+$/, '');
    return `${host}${path}${params.length > 0 ? `?${params.join('&')}` : ''}`;
}

/**
 * 형식이 깨져 열 수 없는 URL만 해당한다.
 * 주소에 든 단어(goods, book, cd …)로 상품 종류를 추측하지 않는다.
 */
export function findInvalidUrlOffers(offers: OfferRow[]): OfferRow[] {
    return offers.filter(o => !isProtectedOffer(o) && parseHttpUrl(o.url) === null);
}

// ── 중복 ───────────────────────────────────────────────────────────────

/** 음수면 a가 더 최신 */
function compareNewestFirst(a: OfferRow, b: OfferRow): number {
    const time = (value: string | null) => (value ? Date.parse(value) || 0 : 0);
    return time(b.last_checked) - time(a.last_checked)
        || time(b.created_at) - time(a.created_at)
        || a.id.localeCompare(b.id);
}

/** 한 번의 수집에서 같은 결과가 두 번 저장된 것으로 볼 시간 차 */
const SAME_INSERT_WINDOW_MS = 5000;

/**
 * 같은 수집에서 똑같은 내용으로 두 번 저장된 행. 지워도 동일한 행이 남으므로
 * 재수집할 수 없는 보호 채널에도 적용한다. URL은 정규화하지 않고 원문 그대로 비교한다.
 */
export function findExactDuplicateOffers(offers: OfferRow[]): OfferRow[] {
    const groups = new Map<string, OfferRow[]>();
    for (const o of offers) {
        if (!o.product_id || !o.url || !o.created_at) continue;
        const key = JSON.stringify([
            o.product_id, o.channel_id, o.vendor_name, o.url, o.base_price, o.shipping_fee,
            o.shipping_policy, o.is_stock_available, o.badge, o.edition_id,
        ]);
        const group = groups.get(key);
        if (group) group.push(o);
        else groups.set(key, [o]);
    }
    return [...groups.values()].flatMap(group => {
        const [kept, ...rest] = [...group].sort(compareNewestFirst);
        return rest.filter(o =>
            Math.abs(Date.parse(o.created_at!) - Date.parse(kept.created_at!)) <= SAME_INSERT_WINDOW_MS);
    });
}

/**
 * 같은 상품·채널·판매처·URL인 offer 중 가장 최근에 확인한 1건만 남긴다.
 * 가격이나 수집 시각이 달라도 지우므로 보호 채널에는 적용하지 않는다.
 * 판매처명을 키에 넣는 이유: "알라딘"과 "알라딘 중고"는 같은 링크를 쓸 수 있다.
 */
export function findDuplicateOffers(offers: OfferRow[]): OfferRow[] {
    const groups = new Map<string, OfferRow[]>();
    for (const offer of offers) {
        if (isProtectedOffer(offer) || !offer.product_id) continue;
        const url = normalizeOfferUrl(offer.url);
        if (!url) continue;
        const key = JSON.stringify([offer.product_id, offer.channel_id, offer.vendor_name, url]);
        const group = groups.get(key);
        if (group) group.push(offer);
        else groups.set(key, [offer]);
    }
    return [...groups.values()].flatMap(group => [...group].sort(compareNewestFirst).slice(1));
}

// ── 가격 ───────────────────────────────────────────────────────────────

export const MIN_OFFER_PRICE = 15000;

export function findLowPriceOffers(offers: OfferRow[]): OfferRow[] {
    return offers.filter(o => !isProtectedOffer(o) && o.base_price !== null && o.base_price < MIN_OFFER_PRICE);
}

// ── 상품 ───────────────────────────────────────────────────────────────

const VINYL_EVIDENCE =
    /(?<![a-z])(?:\d+\s*x?\s*)?lps?(?![a-z])|vinyl|바이닐|엘피|레코드판|(?<!\d)(?:7|10|12)\s*(?:"|''|”|inch|인치)/i;

const NON_VINYL_FORMAT =
    /(?<![a-z])(?:cds?|sacd|cdr|compact disc|cassettes?|tapes?|vhs|dvds?|blu-?ray|posters?|books?|magazines?|t-?shirts?|hoodies?|stickers?|slipmats?|file|mp3|flac)(?![a-z])|카세트|포스터|티셔츠/i;

/** 제목만으로 판단할 때는 앨범명으로 쓰일 법한 단어(tape, sticker, book, poster …)를 넣지 않는다. */
const NON_VINYL_TITLE =
    /(?<![a-z])(?:cds?|sacd|compact disc|dvds?|blu-?ray|t-?shirts?|hoodies?|slipmats?|tote ?bags?)(?![a-z])|메트로놈|클리너|슬립매트/i;

/**
 * LP가 아니라는 적극적인 근거가 있고, LP라는 근거가 제목·포맷 어디에도 없을 때만 true.
 */
export function isNonLpProduct(product: Pick<ProductRow, 'title' | 'format'>): boolean {
    const title = product.title ?? '';
    const format = Array.isArray(product.format) ? product.format.join(', ') : product.format ?? '';

    if (VINYL_EVIDENCE.test(format) || VINYL_EVIDENCE.test(title)) return false;
    return format.trim() ? NON_VINYL_FORMAT.test(format) : NON_VINYL_TITLE.test(title);
}

export function isMissingProductData(product: Pick<ProductRow, 'title' | 'artist'>): boolean {
    return !product.title?.trim() || !product.artist?.trim();
}

/**
 * 상품을 지우면 딸린 offer와 사용자 평점도 함께 사라질 수 있으므로,
 * 보호 채널 offer나 평점이 하나라도 있는 상품은 후보에서 뺀다.
 */
export function excludeProtectedProducts(
    candidates: ProductRow[],
    offers: OfferRow[],
    ratedProductIds: ReadonlySet<string>,
): ProductRow[] {
    const guarded = new Set(offers.filter(isProtectedOffer).map(o => o.product_id));
    return candidates.filter(p => !guarded.has(p.id) && !ratedProductIds.has(p.id));
}

// ── 삭제량 상한 ────────────────────────────────────────────────────────

export interface DeletionLimit {
    /** 전체 대비 비율 (0.02 = 2%) */
    maxRatio: number;
    /** 절대 건수 */
    maxCount: number;
}

export const DEFAULT_OFFER_LIMIT: DeletionLimit = { maxRatio: 0.02, maxCount: 200 };
export const DEFAULT_PRODUCT_LIMIT: DeletionLimit = { maxRatio: 0.02, maxCount: 20 };

/** 상한을 넘으면 사유를, 괜찮으면 null을 돌려준다. */
export function checkDeletionLimit(
    label: string,
    targetCount: number,
    totalCount: number,
    limit: DeletionLimit,
): string | null {
    if (targetCount === 0) return null;
    if (targetCount > limit.maxCount) {
        return `${label} 삭제 대상 ${targetCount}건 > 절대 상한 ${limit.maxCount}건`;
    }
    if (targetCount > totalCount * limit.maxRatio) {
        const ratio = ((targetCount / totalCount) * 100).toFixed(1);
        return `${label} 삭제 대상 ${targetCount}/${totalCount}건(${ratio}%) > 비율 상한 ${limit.maxRatio * 100}%`;
    }
    return null;
}
