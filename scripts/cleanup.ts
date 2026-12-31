/**
 * 데이터 정리 (판정 규칙은 cleanup-rules.ts)
 *
 * 기본은 dry-run — 삭제 대상 수·채널별 분포·샘플만 출력한다.
 *
 *   npx tsx scripts/cleanup.ts                      # dry-run
 *   npx tsx scripts/cleanup.ts --apply              # 실제 삭제
 *   npx tsx scripts/cleanup.ts --rules=exactDuplicates     # 일부 규칙만
 *   npx tsx scripts/cleanup.ts --apply --rules=exactDuplicates --max-offers=400 --max-ratio=0.05   # 상한을 한 번만 올림
 *
 * hourly-sync 등에서 호출할 때는 환경변수 CLEANUP_APPLY=true 일 때만 삭제한다.
 * 삭제 대상이 상한(기본: 전체의 2%, offer 200건, 상품 20건)을 넘으면
 * 한 건도 지우지 않고 예외를 던진다.
 */

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';
import {
    DEFAULT_OFFER_LIMIT,
    DEFAULT_PRODUCT_LIMIT,
    checkDeletionLimit,
    excludeProtectedProducts,
    findDuplicateOffers,
    findExactDuplicateOffers,
    findInvalidUrlOffers,
    findLowPriceOffers,
    isMissingProductData,
    isNonLpProduct,
    type CleanupRule,
    type DeletionLimit,
    type OfferRow,
    type ProductRow,
} from './cleanup-rules';

const __filename = fileURLToPath(import.meta.url);
const root = path.resolve(path.dirname(__filename), '..');
dotenv.config({ path: [path.join(root, '.env.local'), path.join(root, '.env')] });

const PAGE_SIZE = 1000;
// .in() 필터는 URL에 실리므로 UUID를 한 번에 너무 많이 넣으면 요청이 거부된다
const ID_BATCH_SIZE = 100;
const SAMPLE_SIZE = 5;

/** 정리에 필요한 DB 접근. 테스트에서는 가짜 구현을 넣는다. */
export interface CleanupStore {
    loadProducts(): Promise<ProductRow[]>;
    loadOffers(): Promise<OfferRow[]>;
    loadRatedProductIds(productIds: string[]): Promise<Set<string>>;
    deleteOffers(ids: string[]): Promise<void>;
    deleteProducts(ids: string[]): Promise<void>;
}

export interface CleanupOptions {
    rules?: CleanupRule[];
    /** 생략하면 환경변수 CLEANUP_APPLY === 'true' 일 때만 삭제 */
    apply?: boolean;
    offerLimit?: DeletionLimit;
    productLimit?: DeletionLimit;
    store?: CleanupStore;
}

export interface CleanupResult {
    applied: boolean;
    offerIds: string[];
    productIds: string[];
    /** dry-run에서 상한을 넘은 사유. 실제 실행이었다면 거부됐을 내용이다. */
    limitViolations: string[];
}

function batches<T>(items: T[], size: number): T[][] {
    const result: T[][] = [];
    for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
    return result;
}

/** id 커서로 끝까지 읽는다. 응답 행 수 제한이 PAGE_SIZE보다 작아도 누락되지 않는다. */
async function loadAll<T extends { id: string }>(
    client: SupabaseClient, table: string, columns: string,
): Promise<T[]> {
    const rows: T[] = [];
    for (;;) {
        let query = client.from(table).select(columns).order('id', { ascending: true }).limit(PAGE_SIZE);
        if (rows.length > 0) query = query.gt('id', rows[rows.length - 1].id);
        const { data, error } = await query;
        if (error) throw new Error(`${table} 조회 실패: ${error.message}`);
        if (!data || data.length === 0) return rows;
        rows.push(...(data as unknown as T[]));
    }
}

function createSupabaseStore(): CleanupStore {
    const url = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
    const key = process.env.VITE_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) throw new Error('Supabase 환경 변수가 없습니다 (URL, SERVICE_ROLE_KEY)');
    const client = createClient(url, key, { auth: { persistSession: false } });

    const deleteByIds = async (table: string, ids: string[]) => {
        for (const batch of batches(ids, ID_BATCH_SIZE)) {
            const { error } = await client.from(table).delete().in('id', batch);
            if (error) throw new Error(`${table} 삭제 실패: ${error.message}`);
        }
    };

    return {
        loadProducts: () => loadAll<ProductRow>(client, 'lp_products', 'id, title, artist, format'),
        loadOffers: () => loadAll<OfferRow>(
            client, 'lp_offers',
            'id, product_id, channel_id, vendor_name, url, base_price, shipping_fee, shipping_policy, '
            + 'is_stock_available, badge, edition_id, last_checked, created_at',
        ),
        async loadRatedProductIds(productIds) {
            const rated = new Set<string>();
            // 평점 여부만 알면 되므로 상품별로 1건씩 확인한다 (행 수 제한에 걸리지 않음)
            for (const id of productIds) {
                const { data, error } = await client.from('lp_ratings').select('product_id').eq('product_id', id).limit(1);
                if (error) throw new Error(`lp_ratings 조회 실패: ${error.message}`);
                if (data.length > 0) rated.add(id);
            }
            return rated;
        },
        deleteOffers: ids => deleteByIds('lp_offers', ids),
        deleteProducts: ids => deleteByIds('lp_products', ids),
    };
}

function countByChannel(offers: OfferRow[]): string {
    const counts = new Map<string, number>();
    for (const offer of offers) {
        const channel = offer.channel_id ?? '(없음)';
        counts.set(channel, (counts.get(channel) ?? 0) + 1);
    }
    return [...counts].sort((a, b) => b[1] - a[1]).map(([channel, n]) => `${channel} ${n}`).join(', ');
}

function reportOffers(rule: string, offers: OfferRow[]) {
    console.log(`🧹 [Cleanup] ${rule}: offer ${offers.length}건${offers.length > 0 ? ` (${countByChannel(offers)})` : ''}`);
    for (const o of offers.slice(0, SAMPLE_SIZE)) {
        console.log(`   - ${o.id} ${o.vendor_name} ${o.base_price}원 ${o.url}`);
    }
}

function reportProducts(rule: string, products: ProductRow[], candidateCount: number) {
    const kept = candidateCount - products.length;
    console.log(`🧹 [Cleanup] ${rule}: 상품 ${products.length}건${kept > 0 ? ` (보호 offer/평점 때문에 유지 ${kept}건)` : ''}`);
    for (const p of products.slice(0, SAMPLE_SIZE)) {
        console.log(`   - ${p.id} ${p.artist} | ${p.title} | ${p.format}`);
    }
}

const PRODUCT_RULES: Array<[CleanupRule, (product: ProductRow) => boolean]> = [
    ['badProducts', isNonLpProduct],
    ['missingData', isMissingProductData],
];

const OFFER_RULES: Array<[CleanupRule, (offers: OfferRow[]) => OfferRow[]]> = [
    ['badOffers', findLowPriceOffers],
    ['exactDuplicates', findExactDuplicateOffers],
    ['duplicateOffers', findDuplicateOffers],
    ['invalidUrls', findInvalidUrlOffers],
];

/** hourly-sync 가 돌리는 규칙 */
export const DEFAULT_RULES: CleanupRule[] = ['badProducts', 'badOffers', 'exactDuplicates', 'duplicateOffers', 'invalidUrls'];

/**
 * 모든 규칙의 대상을 먼저 모아 상한을 한 번에 검사한 뒤 삭제한다.
 * (규칙별로 나눠 검사하면 합계가 상한을 넘어도 통과할 수 있다)
 */
export async function runCleanup(options: CleanupOptions = {}): Promise<CleanupResult> {
    const rules = options.rules ?? DEFAULT_RULES;
    const apply = options.apply ?? process.env.CLEANUP_APPLY === 'true';
    const store = options.store ?? createSupabaseStore();

    console.log(`🧹 [Cleanup] ${apply ? '실제 삭제 모드' : 'dry-run (삭제하지 않음)'} — ${rules.join(', ')}`);

    const productRules = PRODUCT_RULES.filter(([name]) => rules.includes(name));
    const offerRules = OFFER_RULES.filter(([name]) => rules.includes(name));

    const products = productRules.length > 0 ? await store.loadProducts() : [];
    const candidates = products.filter(p => productRules.some(([, matches]) => matches(p)));
    const offers = offerRules.length > 0 || candidates.length > 0 ? await store.loadOffers() : [];
    const rated = candidates.length > 0
        ? await store.loadRatedProductIds(candidates.map(p => p.id))
        : new Set<string>();

    const targetProducts = excludeProtectedProducts(candidates, offers, rated);
    for (const [name, matches] of productRules) {
        reportProducts(name, targetProducts.filter(matches), candidates.filter(matches).length);
    }

    const targetOffers = new Map<string, OfferRow>();
    for (const [name, find] of offerRules) {
        const found = find(offers);
        reportOffers(name, found);
        for (const offer of found) targetOffers.set(offer.id, offer);
    }

    // 상품 삭제에 딸려 사라지는 offer도 삭제량에 포함한다
    const productIds = targetProducts.map(p => p.id);
    const productIdSet = new Set(productIds);
    const lostOffers = new Set(targetOffers.keys());
    for (const offer of offers) {
        if (offer.product_id && productIdSet.has(offer.product_id)) lostOffers.add(offer.id);
    }

    const limitViolations = [
        checkDeletionLimit('상품', productIds.length, products.length, options.productLimit ?? DEFAULT_PRODUCT_LIMIT),
        checkDeletionLimit('offer', lostOffers.size, offers.length, options.offerLimit ?? DEFAULT_OFFER_LIMIT),
    ].filter((v): v is string => v !== null);

    const offerIds = [...targetOffers.keys()];
    console.log(`📋 [Cleanup] 합계: 상품 ${productIds.length}/${products.length}건, offer ${lostOffers.size}/${offers.length}건`);

    if (!apply) {
        for (const violation of limitViolations) {
            console.warn(`⚠️ [Cleanup] 상한 초과 — 실제 실행이면 거부됨: ${violation}`);
        }
        return { applied: false, offerIds, productIds, limitViolations };
    }
    if (limitViolations.length > 0) {
        throw new Error(`[Cleanup] 상한 초과로 아무것도 삭제하지 않음: ${limitViolations.join(' / ')}`);
    }

    await store.deleteOffers(offerIds);
    await store.deleteProducts(productIds);
    console.log('✅ [Cleanup] 삭제 완료');
    return { applied: true, offerIds, productIds, limitViolations };
}

/** LP가 아니라는 근거가 분명한 상품 (CD·카세트·굿즈 등) */
export async function cleanupBadProducts() {
    await runCleanup({ rules: ['badProducts'] });
}

/** 비정상적으로 싼 offer (액세서리 오매칭) */
export async function cleanupBadOffers() {
    await runCleanup({ rules: ['badOffers'] });
}

/** 같은 상품·채널·판매처·URL이 반복된 offer */
export async function cleanupDuplicateOffers() {
    await runCleanup({ rules: ['exactDuplicates', 'duplicateOffers'] });
}

/** URL 형식이 깨진 offer */
export async function cleanupInvalidUrls() {
    await runCleanup({ rules: ['invalidUrls'] });
}

/** 제목이나 아티스트가 빈 상품 */
export async function cleanupMissingData() {
    await runCleanup({ rules: ['missingData'] });
}

/** 전체 규칙 일괄 실행 */
export async function cleanupAllInaccurateData() {
    await runCleanup({ rules: [...DEFAULT_RULES, 'missingData'] });
}

/** --name=값 형식의 양수 인자. 잘못된 값이면 실행을 멈춘다. */
function numberArg(name: string, fallback: number): number {
    const arg = process.argv.find(a => a.startsWith(`--${name}=`));
    if (!arg) return fallback;
    const value = Number(arg.slice(name.length + 3));
    if (!Number.isFinite(value) || value <= 0) throw new Error(`--${name} 값이 잘못됨: ${arg}`);
    return value;
}

/** --rules=a,b 인자. 모르는 규칙 이름이면 실행을 멈춘다. */
function rulesArg(fallback: CleanupRule[]): CleanupRule[] {
    const arg = process.argv.find(a => a.startsWith('--rules='));
    if (!arg) return fallback;
    const known = [...PRODUCT_RULES, ...OFFER_RULES].map(([name]) => name);
    return arg.slice('--rules='.length).split(',').map(name => {
        const rule = known.find(k => k === name);
        if (!rule) throw new Error(`알 수 없는 규칙: ${name} (가능: ${known.join(', ')})`);
        return rule;
    });
}

async function main(defaultRules: CleanupRule[]) {
    const maxRatio = numberArg('max-ratio', DEFAULT_OFFER_LIMIT.maxRatio);
    await runCleanup({
        rules: rulesArg(defaultRules),
        // CLI에서는 플래그만 본다 — 환경변수가 남아 있어도 인자 없이 실행하면 dry-run
        apply: process.argv.includes('--apply'),
        offerLimit: { maxRatio, maxCount: numberArg('max-offers', DEFAULT_OFFER_LIMIT.maxCount) },
        productLimit: { maxRatio, maxCount: numberArg('max-products', DEFAULT_PRODUCT_LIMIT.maxCount) },
    });
}

export function runCleanupCli(defaultRules: CleanupRule[]) {
    main(defaultRules).catch(error => {
        console.error('❌', error instanceof Error ? error.message : error);
        process.exit(1);
    });
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
    runCleanupCli(DEFAULT_RULES);
}
