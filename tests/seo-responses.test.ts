import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import middleware from '../middleware';
import { fetchProduct as fetchOgProduct } from '../api/og/lp/[id]';
import sitemap from '../api/sitemap';
import { OFFER_PRICE_MAX_AGE_DAYS, UNREFRESHABLE_CHANNELS, isCurrentPrice } from '../src/lib/offer-freshness';

const ID = '11111111-2222-4333-8444-555555555555';
const PRODUCT = { id: ID, title: 'Tapestry', artist: 'Carole King', track_list: [] };
const INDEX_HTML = '<html><head><title>x</title></head><body><div id="root"></div></body></html>';

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();
const offerRow = (base_price: number, channel_id: string, last_checked: string | null = daysAgo(1)) =>
  ({ base_price, shipping_fee: 0, is_stock_available: true, channel_id, last_checked });

interface Routes {
  product?: () => Response;
  probe?: () => Response;
  offers?: () => Response;
}

function mockFetch({ product, probe, offers }: Routes) {
  const mock = vi.fn(async (input: string | URL | Request) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url.endsWith('/index.html')) return new Response(INDEX_HTML);
    if (url.includes('/lp_products?id=eq.')) return (product ?? (() => json([PRODUCT])))();
    if (url.includes('/lp_products?')) return (probe ?? (() => json([{ id: 'other' }])))();
    if (url.includes('/lp_offers?')) return (offers ?? (() => json([])))();
    throw new Error(`unexpected fetch: ${url}`);
  });
  vi.stubGlobal('fetch', mock);
  return mock;
}

const visit = (path = `/market/lp/${ID}`, userAgent = 'Googlebot/2.1') =>
  middleware(new Request(`https://itsmyturn.app${path}`, { headers: { 'user-agent': userAgent } }));

const networkError = () => {
  throw new TypeError('fetch failed');
};

function expectRetryable(res: Response) {
  expect(res.status).toBe(503);
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(res.headers.get('retry-after')).toBeTruthy();
}

beforeEach(() => {
  for (const name of ['SUPABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'VITE_SUPABASE_ANON_KEY']) vi.stubEnv(name, '');
  vi.stubEnv('VITE_SUPABASE_URL', 'https://db.test');
  vi.stubEnv('VITE_SUPABASE_SERVICE_ROLE_KEY', 'key');
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('middleware', () => {
  it('일반 사용자는 DB 조회 없이 통과한다', async () => {
    const fetchMock = mockFetch({ product: networkError });
    const res = await visit(undefined, 'Mozilla/5.0 Chrome/131');
    expect(res.headers.get('x-middleware-next')).toBe('1');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('있는 상품은 메타를 넣어 200', async () => {
    mockFetch({ offers: () => json([offerRow(40000, 'yes24')]) });
    const res = await visit();
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('s-maxage=300');
    expect(await res.text()).toContain('40,000원');
  });

  it('조회 성공 + 행 없음은 410', async () => {
    mockFetch({ product: () => json([]) });
    const res = await visit();
    expect(res.status).toBe(410);
    expect(res.headers.get('cache-control')).toContain('s-maxage=86400');
  });

  it('UUID가 아닌 id는 410', async () => {
    mockFetch({ product: () => json({ code: '22P02' }, 400) });
    expect((await visit('/market/lp/not-a-uuid')).status).toBe(410);
  });

  it('깨진 퍼센트 인코딩에도 예외를 던지지 않는다', async () => {
    mockFetch({ product: () => json({ code: '22P02' }, 400) });
    expect((await visit('/market/lp/%E0%A4%A')).status).toBe(410);
  });

  it.each<[string, Routes]>([
    ['키 오류(401)', { product: () => json({ message: 'Invalid API key' }, 401) }],
    ['DB 장애(500)', { product: () => json({}, 500) }],
    ['컬럼 오류(400)', { product: () => json({ code: '42703' }, 400) }],
    ['네트워크 예외', { product: networkError }],
    ['JSON이 아닌 응답', { product: () => new Response('<html>') }],
    ['테이블 전체가 안 보임(RLS)', { product: () => json([]), probe: () => json([]) }],
    ['확인 조회 실패', { product: () => json([]), probe: () => json({}, 500) }],
  ])('%s는 410이 아니라 캐시 없는 503', async (_name, routes) => {
    mockFetch(routes);
    expectRetryable(await visit());
  });

  it('환경 변수가 없으면 503', async () => {
    vi.stubEnv('VITE_SUPABASE_SERVICE_ROLE_KEY', '');
    mockFetch({});
    expectRetryable(await visit());
  });

  it.each([['HTTP 오류', () => json({}, 500)], ['네트워크 예외', networkError]])(
    'offer 조회만 실패(%s)하면 "판매처 없음"이라 하지 않고 캐시하지 않는다',
    async (_name, offers) => {
      mockFetch({ offers });
      const res = await visit();
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(await res.text()).not.toContain('현재 등록된 판매처가 없습니다');
    },
  );
});

describe('middleware 최저가', () => {
  const page = async (offers: unknown[]) => {
    mockFetch({ offers: () => json(offers) });
    return (await visit()).text();
  };

  it('재수집 불가 채널과 오래된 가격은 더 싸도 쓰지 않는다', async () => {
    const html = await page([
      ...[...UNREFRESHABLE_CHANNELS].map(channel => offerRow(10000, channel)),
      offerRow(20000, 'kyobo', daysAgo(OFFER_PRICE_MAX_AGE_DAYS + 1)),
      offerRow(45000, 'yes24'),
      offerRow(47000, 'gimbab'),
    ]);
    expect(html).toContain('It&#39;s My Turn 최저가 45,000원');
    expect(html).toContain('"lowPrice":45000');
    expect(html).toContain('"offerCount":2');
    expect(html).not.toMatch(/10,000원|20,000원/);
  });

  it('최신 가격이 없으면 가격 없이, 판매처 없음과 다른 문구로 응답한다', async () => {
    const html = await page([offerRow(30000, 'aladin'), offerRow(30000, 'yes24', daysAgo(60))]);
    expect(html).toContain('최근 확인된 가격이 없습니다');
    expect(html).not.toContain('현재 등록된 판매처가 없습니다');
    expect(html).not.toContain('AggregateOffer');
    expect(html).not.toContain('30,000원');
  });

  it('Discogs만 있는 상품은 가격 없이, 국내 가격이 없다고 알린다', async () => {
    const html = await page([offerRow(30000, 'discogs')]);
    expect(html).toContain('현재 확인된 국내 판매 가격이 없습니다');
    expect(html).not.toContain('현재 등록된 판매처가 없습니다');
    expect(html).not.toContain('AggregateOffer');
    expect(html).not.toContain('30,000원');
  });

  it('Discogs가 더 싸도 국내 최저가와 국내 판매처 수만 쓴다', async () => {
    const html = await page([offerRow(30000, 'discogs'), offerRow(45000, 'yes24')]);
    expect(html).toContain('"lowPrice":45000');
    expect(html).toContain('"offerCount":1');
    expect(html).not.toContain('30,000원');
  });

  it('국내 가격이 오래됐으면 Discogs가 최신이어도 가격을 넣지 않는다', async () => {
    const html = await page([offerRow(30000, 'discogs'), offerRow(45000, 'yes24', daysAgo(60))]);
    expect(html).toContain('최근 확인된 가격이 없습니다');
    expect(html).not.toContain('AggregateOffer');
    expect(html).not.toMatch(/30,000원|45,000원/);
  });

  it('offer가 아예 없으면 판매처 없음', async () => {
    expect(await page([])).toContain('현재 등록된 판매처가 없습니다');
  });

  it('기준일 경계와 확인 시각 누락', () => {
    const now = Date.parse('2026-12-31T00:00:00Z');
    const at = (last_checked: string | null) => isCurrentPrice({ channel_id: 'yes24', last_checked }, now);
    expect(at('2026-12-01T00:00:00Z')).toBe(true);
    expect(at('2026-11-30T23:59:59Z')).toBe(false);
    expect(at(null)).toBe(false);
    expect(at('???')).toBe(false);
  });
});

describe('sitemap', () => {
  const run = () => sitemap(new Request('https://itsmyturn.app/sitemap.xml'));

  it('정상이면 상품을 담아 200', async () => {
    mockFetch({ probe: () => json([{ id: ID, artist: 'X', updated_at: null }]), offers: () => json([{ product_id: ID }]) });
    const res = await run();
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(`/market/lp/${ID}`);
  });

  it.each<[string, Routes]>([
    ['offer 조회 오류', { offers: () => json({ message: 'x' }, 500) }],
    ['상품 조회 오류', { offers: () => json([{ product_id: ID }]), probe: () => json({ message: 'x' }, 500) }],
    ['상품 0행', { offers: () => json([{ product_id: ID }]), probe: () => json([]) }],
    ['offer 0행', { offers: () => json([]) }],
  ])('%s면 빈 사이트맵 대신 503', async (_name, routes) => {
    mockFetch(routes);
    expectRetryable(await run());
  });

  it('환경 변수가 없으면 503', async () => {
    vi.stubEnv('VITE_SUPABASE_SERVICE_ROLE_KEY', '');
    expectRetryable(await run());
  });
});

describe('OG 이미지 상품 조회', () => {
  it.each<[string, unknown[], number | null, number]>([
    ['Discogs만', [offerRow(30000, 'discogs')], null, 0],
    ['국내+더 싼 Discogs', [offerRow(30000, 'discogs'), offerRow(45000, 'yes24')], 45000, 1],
    ['오래된 국내+Discogs', [offerRow(30000, 'discogs'), offerRow(45000, 'yes24', daysAgo(60))], null, 0],
  ])('%s: 국내 현재가만 이미지에 넣는다', async (_name, offers, lowestPrice, offerCount) => {
    mockFetch({ offers: () => json(offers) });
    expect((await fetchOgProduct(ID)).product).toMatchObject({ lowestPrice, offerCount });
  });

  it('없는 상품과 조회 실패를 구분한다', async () => {
    mockFetch({ product: () => json([]) });
    expect(await fetchOgProduct(ID)).toEqual({ product: null, failed: false });
    mockFetch({ product: () => json({}, 500) });
    expect(await fetchOgProduct(ID)).toEqual({ product: null, failed: true });
    mockFetch({ product: networkError });
    expect(await fetchOgProduct(ID)).toEqual({ product: null, failed: true });
  });
});
