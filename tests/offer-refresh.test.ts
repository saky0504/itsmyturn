import { describe, expect, it } from 'vitest';
import { dedupeCollectedOffers, isValidUrl, replaceOffers, type OfferStore } from '../scripts/offer-refresh';

const collected = (vendorName: string, channelId: string, url: string) => ({ vendorName, channelId, url });
const yes24 = collected('YES24', 'mega-book', 'https://www.yes24.com/product/goods/1');

describe('isValidUrl', () => {
  it.each([
    'https://www.yes24.com/product/goods/199203193',
    'https://www.yes24.com/Product/Goods/199203193',
    'https://product.kyobobook.co.kr/detail/S000221565159',
    'https://www.aladin.co.kr/shop/wproduct.aspx?ItemId=1',
  ])('정상 상품 주소를 통과시킨다: %s', url => expect(isValidUrl(url)).toBe(true));

  it.each(['', 'https://shop.kr/health/scale/1', 'https://shop.kr/goods/poster/1'])(
    '기존 차단은 유지한다: %s', url => expect(isValidUrl(url)).toBe(false));
});

describe('dedupeCollectedOffers', () => {
  it('ItemId가 다르면 둘 다 남기고, 추적 파라미터만 다르면 하나만 남긴다', () => {
    const url = 'https://www.aladin.co.kr/shop/wproduct.aspx?ItemId=';
    const a = collected('알라딘', 'aladin-api', `${url}1`);
    const b = collected('알라딘', 'aladin-api', `${url}2`);
    const a2 = collected('알라딘', 'aladin-api', `${url}1&partner=openAPI`);
    expect(dedupeCollectedOffers([a, b, a2])).toEqual([a, b]);
  });
});

describe('replaceOffers', () => {
  type Row = { id: string; channelId: string; vendorName: string };
  function memoryStore(rows: Row[], insertFails = false) {
    let current = [...rows];
    const store: OfferStore<typeof yes24> = {
      findOfferIds: async (_productId, channelId, vendorName) =>
        current.filter(r => r.channelId === channelId && r.vendorName === vendorName).map(r => r.id),
      insertOffers: async (_productId, offers) => {
        if (insertFails) throw new Error('insert failed');
        current.push(...offers.map((o, i) => ({ id: `new${i}`, channelId: o.channelId, vendorName: o.vendorName })));
      },
      deleteOffers: async ids => {
        current = current.filter(r => !ids.includes(r.id));
      },
    };
    return { store, ids: () => current.map(r => r.id) };
  }
  const existing: Row[] = [
    { id: 'yes24-old', channelId: 'mega-book', vendorName: 'YES24' },
    { id: 'kyobo-old', channelId: 'mega-book', vendorName: '교보문고' },
    { id: 'interpark-old', channelId: 'mega-book', vendorName: '인터파크' },
    { id: 'naver-old', channelId: 'naver', vendorName: 'YES24' },
  ];

  it('같은 채널을 쓰는 다른 판매처의 offer는 지우지 않는다', async () => {
    const { store, ids } = memoryStore(existing);
    await replaceOffers(store, 'p', [yes24]);
    expect(ids()).toEqual(['kyobo-old', 'interpark-old', 'naver-old', 'new0']);
  });

  it('수집 결과가 없으면 아무것도 바꾸지 않는다', async () => {
    const { store, ids } = memoryStore(existing);
    await replaceOffers(store, 'p', []);
    expect(ids()).toEqual(existing.map(r => r.id));
  });

  it('저장이 실패하면 기존 offer가 남는다', async () => {
    const { store, ids } = memoryStore(existing, true);
    await expect(replaceOffers(store, 'p', [yes24])).rejects.toThrow('insert failed');
    expect(ids()).toEqual(existing.map(r => r.id));
  });
});
