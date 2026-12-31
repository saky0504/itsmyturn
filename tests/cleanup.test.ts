import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runCleanup, type CleanupStore } from '../scripts/cleanup';
import type { OfferRow, ProductRow } from '../scripts/cleanup-rules';

/** 정상 offer 1000건 + 형식이 깨진 URL badCount건 */
function fakeStore(badCount: number, products: ProductRow[] = []) {
  const offers: OfferRow[] = Array.from({ length: 1000 + badCount }, (_, i) => ({
    id: `o${i}`,
    product_id: `p${i}`,
    channel_id: 'yes24',
    vendor_name: 'YES24',
    url: i < 1000 ? `https://www.yes24.com/product/goods/${i}` : 'broken',
    base_price: 40000,
    shipping_fee: 0,
    shipping_policy: null,
    is_stock_available: true,
    badge: null,
    edition_id: null,
    last_checked: null,
    created_at: null,
  }));
  return {
    loadProducts: vi.fn(async () => products),
    loadOffers: vi.fn(async () => offers),
    loadRatedProductIds: vi.fn(async () => new Set<string>()),
    deleteOffers: vi.fn<(ids: string[]) => Promise<void>>(async () => {}),
    deleteProducts: vi.fn<(ids: string[]) => Promise<void>>(async () => {}),
  } satisfies CleanupStore;
}

beforeEach(() => {
  vi.stubEnv('CLEANUP_APPLY', undefined);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('runCleanup', () => {
  it('기본은 dry-run이다', async () => {
    const store = fakeStore(3);
    const result = await runCleanup({ store });
    expect(result).toMatchObject({ applied: false, offerIds: ['o1000', 'o1001', 'o1002'] });
    expect(store.deleteOffers).not.toHaveBeenCalled();
    expect(store.deleteProducts).not.toHaveBeenCalled();
  });

  it('CLEANUP_APPLY는 정확히 true일 때만 켜진다', async () => {
    const store = fakeStore(3);
    vi.stubEnv('CLEANUP_APPLY', '1');
    await runCleanup({ store });
    expect(store.deleteOffers).not.toHaveBeenCalled();

    vi.stubEnv('CLEANUP_APPLY', 'true');
    await runCleanup({ store });
    expect(store.deleteOffers).toHaveBeenCalledWith(['o1000', 'o1001', 'o1002']);
  });

  it('상한을 넘으면 한 건도 지우지 않고 실패한다', async () => {
    const store = fakeStore(50);
    await expect(runCleanup({ store, apply: true })).rejects.toThrow('상한 초과');
    expect(store.deleteOffers).not.toHaveBeenCalled();
    expect(store.deleteProducts).not.toHaveBeenCalled();
  });

  it('dry-run에서는 상한 초과를 알리기만 한다', async () => {
    const result = await runCleanup({ store: fakeStore(50), apply: false });
    expect(result.limitViolations).toHaveLength(1);
  });

  it('상품에 딸려 사라지는 offer도 상한에 포함한다', async () => {
    // p0~p19가 CD: 상품은 1000건 중 20건(2%)으로 통과, offer는 20+5건(2.5%)이라 거부
    const products = Array.from({ length: 1000 }, (_, i) => ({
      id: `p${i}`, title: 't', artist: 'a', format: i < 20 ? 'CD' : 'LP',
    }));
    const store = fakeStore(5, products);
    await expect(runCleanup({ store, apply: true })).rejects.toThrow('offer 삭제 대상 25/1005건');
    expect(store.deleteProducts).not.toHaveBeenCalled();
  });

  it('조회가 실패하면 삭제하지 않고 실패한다', async () => {
    const store = fakeStore(3);
    store.loadOffers.mockRejectedValue(new Error('timeout'));
    await expect(runCleanup({ store, apply: true })).rejects.toThrow('timeout');
    expect(store.deleteOffers).not.toHaveBeenCalled();
  });
});
