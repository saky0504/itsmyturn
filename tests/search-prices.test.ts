/** /api/search-prices 확인. 가짜 DB(PostgREST)와 가짜 판매처를 쓴다. 상품·가격은 지어낸 것이다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import handler from '../api/search-prices';
import { isRateLimited } from '../api-lib/rate-limit';
import { getDailyLpRecommendations } from '../src/lib/recommendation';
import type { LpProduct } from '../src/data/lpMarket';

const ID = '11111111-2222-4333-8444-555555555555';
const HOUR = 3600_000;
const BROWSER_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1';
const hoursAgo = (hours: number) => new Date(Date.now() - hours * HOUR).toISOString();

interface Row { product_id: string; channel_id: string; vendor_name: string; base_price: number; shipping_policy: string; url: string; is_stock_available: boolean; last_checked: string }
type Vendor = (url: string, signal: AbortSignal) => Promise<Response>;

let product: Record<string, unknown>;
let rows: Row[];
let isInsertBroken: boolean;
let vendors: Record<'yes24' | 'kyobo' | 'gimbab' | 'dope' | 'discogs' | 'shopify', Vendor>;
let vendorCalls: string[];
let dbCalls: string[];

const row = (channel_id: string, vendor_name: string, base_price: number, ageHours: number): Row => ({
  product_id: ID, channel_id, vendor_name, base_price, shipping_policy: '', url: `https://shop.test/${vendor_name}`, is_stock_available: true, last_checked: hoursAgo(ageHours),
});

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
const html = (body: string, url = '') => {
  const res = new Response(body);
  if (url) Object.defineProperty(res, 'url', { value: url });
  return res;
};
const kyoboPage = (price?: number) =>
  html(`<title>검색결과</title>${price ? `<div class="prod_item"><a class="prod_info" href="/1"><span id="cmdtName1">Nirvana Nevermind LP</span></a><span class="price"><span class="val">${price}</span></span></div>` : ''}`);
const cafe24Page = (price?: number) =>
  html(`<div class="xans-element- xans-search"><ul class="prdList">${price ? `<li><div class="thumbnail"><img alt="Nirvana - Nevermind LP"></div><strong class="name"><a href="/p/1">Nirvana - Nevermind LP</a></strong><div class="description" ec-data-price="${price}"></div><ul class="spec"><li rel="판매가"><span>${price}원</span></li></ul></li>` : ''}</ul></div>`);
const challengePage = () => html('<title>Cafe24</title>', 'https://veritas-hub.cafe24.com/challenge?auth=x');
const yes24Empty = () => new Response(null, { status: 302, headers: { location: '/Main/default.aspx' } });
const hang: Vendor = (_url, signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason)));

const HOSTS: [string, keyof typeof vendors][] = [
  ['www.yes24.com', 'yes24'], ['search.kyobobook.co.kr', 'kyobo'], ['gimbabrecords.com', 'gimbab'],
  ['doperecord.com', 'dope'], ['api.discogs.com', 'discogs'], ['catalog.shopify.com', 'shopify'],
];

async function fakeFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : String(input));
  if (url.hostname === 'api.frankfurter.dev') return json({ rates: { KRW: 1300 } });
  if (url.hostname !== 'db.test') {
    const name = HOSTS.find(([host]) => host === url.hostname)?.[1];
    if (!name) throw new Error(`unexpected fetch: ${url}`);
    vendorCalls.push(name);
    return vendors[name](String(url), init?.signal as AbortSignal);
  }

  const method = init?.method ?? 'GET';
  const table = url.pathname.split('/').pop();
  dbCalls.push(`${method} ${table}`);
  const param = (name: string) => url.searchParams.get(name)?.replace(/^(eq|lt)\./, '');
  if (table === 'lp_products' && method === 'GET') return json(param('id') === ID ? [{ ...product, offers: rows }] : []);
  if (table === 'lp_products' && method === 'PATCH') {
    Object.assign(product, JSON.parse(String(init?.body)));
    return new Response(null, { status: 204 });
  }
  if (table === 'lp_offers' && method === 'POST') {
    if (isInsertBroken) return json({ message: 'insert failed' }, 400);
    rows.push(...JSON.parse(String(init?.body)));
    return new Response(null, { status: 201 });
  }
  if (table === 'lp_offers' && method === 'DELETE') {
    rows = rows.filter(r => !(r.channel_id === param('channel_id') && r.vendor_name === param('vendor_name') && r.last_checked < (param('last_checked') as string)));
    return new Response(null, { status: 204 });
  }
  throw new Error(`unexpected db call: ${method} ${url}`);
}

async function call(body: unknown, headers: Record<string, string> = {}, method = 'POST') {
  const out = { status: 0, body: null as any, headers: {} as Record<string, string> };
  const res: any = {
    status: (code: number) => { out.status = code; return res; },
    setHeader: (name: string, value: string) => { out.headers[name] = value; return res; },
    json: (data: unknown) => { out.body = data; return res; },
  };
  await handler({ method, headers: { 'user-agent': BROWSER_UA, ...headers }, body } as any, res);
  return out;
}
const search = (extra = {}) => call({ productId: ID, ...extra });
const hoursUntilRetry = () => 24 - (Date.now() - Date.parse(product.last_synced_at as string)) / HOUR;

beforeEach(() => {
  vi.stubEnv('VITE_SUPABASE_URL', 'https://db.test');
  vi.stubEnv('VITE_SUPABASE_SERVICE_ROLE_KEY', 'key');
  vi.stubEnv('DISCOGS_TOKEN', 'token');
  vi.stubEnv('YES24_API_KEY', '');
  vi.stubEnv('SHOPIFY_CATALOG_CLIENT_ID', '');
  vi.stubGlobal('fetch', vi.fn(fakeFetch));
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
  product = { id: ID, title: 'Nevermind', artist: 'Nirvana', ean: null, discogs_id: '123', created_at: hoursAgo(1000), last_synced_at: hoursAgo(48) };
  rows = [];
  isInsertBroken = false;
  vendorCalls = [];
  dbCalls = [];
  vendors = {
    yes24: async () => yes24Empty(),
    kyobo: async () => kyoboPage(),
    gimbab: async () => cafe24Page(),
    dope: async () => cafe24Page(),
    discogs: async () => json({ num_for_sale: 2, lowest_price: { value: 20, currency: 'USD' } }),
    shopify: async () => json({ result: { structuredContent: { products: [] } } }),
  };
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('국내 가격 검색', () => {
  it('한 번의 호출로 국내 판매처를 모두 조회하고 저장한다 (Discogs 제외)', async () => {
    vendors.kyobo = async () => kyoboPage(40000);
    vendors.gimbab = async () => cafe24Page(42000);
    const res = await search();
    expect(vendorCalls.sort()).toEqual(['dope', 'gimbab', 'kyobo', 'yes24']);
    expect(res.body).toMatchObject({ cached: false, failedVendors: [] });
    expect(rows.map(r => [r.channel_id, r.base_price])).toEqual([['kyobo', 40000], ['gimbab', 42000]]);
    expect(hoursUntilRetry()).toBeCloseTo(24, 1);
  });

  it('24시간 안에 다시 부르면 판매처를 조회하지 않는다. 새로고침은 조회한다', async () => {
    vendors.kyobo = async () => kyoboPage(40000);
    await search();
    vendorCalls = [];
    const again = await search();
    expect(vendorCalls).toEqual([]);
    expect(again.body).toMatchObject({ cached: true, offers: [{ channelId: 'kyobo', basePrice: 40000 }] });
    await search({ forceRefresh: true });
    expect(vendorCalls).toHaveLength(4);
  });

  it('Discogs 만 최근에 갱신됐으면 국내는 다시 조회한다', async () => {
    rows = [row('kyobo', '교보문고', 40000, 30), row('discogs', 'Discogs', 26000, 1)];
    await search();
    expect(vendorCalls).toHaveLength(4);
  });
});

describe('0건 기록', () => {
  it('정상 조회인데 0건이면 24시간 동안 다시 조회하지 않는다', async () => {
    await search();
    expect(hoursUntilRetry()).toBeCloseTo(24, 1);
    expect(product).not.toHaveProperty('updated_at');
    vendorCalls = [];
    expect((await search()).body).toMatchObject({ cached: true, offers: [] });
    expect(vendorCalls).toEqual([]);
  });

  it.each([
    ['봇 확인 페이지로 이동', challengePage],
    ['검색 모듈이 없는 페이지', () => html('<title>확인 중</title>')],
  ])('김밥·도프: %s → 판매처 오류, 1시간만 쉰다', async (_name, page) => {
    vendors.gimbab = vendors.dope = async () => page();
    expect((await search()).body.failedVendors).toEqual(['gimbab', 'dope']);
    expect(hoursUntilRetry()).toBeCloseTo(1, 1);
    vendorCalls = [];
    await search();
    expect(vendorCalls).toEqual([]);
  });

  it('일부가 실패해도 가격을 찾았으면 24시간 쉰다', async () => {
    vendors.kyobo = async () => kyoboPage(40000);
    vendors.gimbab = async () => challengePage();
    await search();
    expect(hoursUntilRetry()).toBeCloseTo(24, 1);
  });

  it('저장에 실패하면 기존 가격을 두고 1시간 뒤 다시 조회한다', async () => {
    rows = [row('kyobo', '교보문고', 39000, 48)];
    vendors.kyobo = async () => kyoboPage(40000);
    isInsertBroken = true;
    expect((await search()).body.offers).toHaveLength(1);
    expect(rows.map(r => r.base_price)).toEqual([39000]);
    expect(hoursUntilRetry()).toBeCloseTo(1, 1);
  });

  it('방금 등록한 상품의 등록 시각은 조회로 치지 않는다', async () => {
    product.last_synced_at = hoursAgo(0.1);
    product.created_at = new Date(Date.parse(product.last_synced_at as string) + 200).toISOString();
    await search();
    expect(vendorCalls).toHaveLength(4);
  });
});

describe('마감 시간과 실패', () => {
  it('늦은 판매처는 건너뛰고 그 판매처의 기존 가격을 지우지 않는다', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    rows = [row('kyobo', '교보문고', 39000, 48), row('gimbab', '김밥레코즈', 41000, 48), row('dope', '도프레코드', 43000, 48), row('aladin', '알라딘', 30000, 48)];
    vendors.kyobo = async () => kyoboPage(40000);
    vendors.gimbab = hang;
    vendors.dope = async () => json({}, 403);
    const startedAt = Date.now();
    let finishedAt = 0;
    const pending = search().then(res => { finishedAt = Date.now(); return res; });
    await vi.advanceTimersByTimeAsync(8000);
    const res = await pending;
    expect(finishedAt - startedAt).toBeLessThanOrEqual(7300);
    expect(res.body.failedVendors).toEqual(['gimbab', 'dope']);
    expect(rows.map(r => [r.channel_id, r.base_price]).sort()).toEqual([['aladin', 30000], ['dope', 43000], ['gimbab', 41000], ['kyobo', 40000]]);
  });

  it('검색어를 차례로 쓰는 판매처가 계속 늦어도 마감 안에 끝난다', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    product.ean = '0720642442517';
    vendors.yes24 = vendors.kyobo = vendors.gimbab = vendors.dope = hang;
    const startedAt = Date.now();
    let finishedAt = 0;
    const pending = search().then(() => { finishedAt = Date.now(); });
    await vi.advanceTimersByTimeAsync(10_000);
    await pending;
    expect(finishedAt - startedAt).toBeLessThanOrEqual(7300);
    expect(hoursUntilRetry()).toBeCloseTo(1, 1);
  });

  it('재시도는 일시 오류(5xx)에만 한 번', async () => {
    vendors.kyobo = async () => json({}, 503);
    vendors.gimbab = async () => json({}, 403);
    await search();
    expect(vendorCalls.filter(v => v === 'kyobo')).toHaveLength(2);
    expect(vendorCalls.filter(v => v === 'gimbab')).toHaveLength(1);
  });

  it('DB 왕복은 조회 1회와 저장뿐이다', async () => {
    await search();
    expect(dbCalls).toEqual(['GET lp_products', 'PATCH lp_products']);
  });
});

describe('해외 가격', () => {
  it('호출 한 번으로 Shopify 와 Discogs 를 조회하고 DB 는 건드리지 않는다', async () => {
    const res = await call({ mode: 'overseas', artist: 'Nirvana', title: 'Nevermind', discogsId: '123' });
    expect(vendorCalls.sort()).toEqual(['discogs', 'shopify']);
    expect(dbCalls).toEqual([]);
    expect(res.body).toMatchObject({ offers: [], failed: false, discogsOffers: [{ channelId: 'discogs', basePrice: 26000 }] });
  });

  it('실패를 "없음"과 구분한다', async () => {
    vendors.shopify = async () => json({}, 429);
    const res = await call({ mode: 'overseas', artist: 'Nirvana', title: 'Nevermind' });
    expect(vendorCalls).toEqual(['shopify']);
    expect(res.body).toMatchObject({ offers: [], failed: true });
  });
});

describe('호출 제한', () => {
  it.each([{ productId: ID }, { mode: 'overseas', artist: 'Nirvana', title: 'Nevermind' }])('봇은 조회 전에 막는다: %o', async body => {
    expect((await call(body, { 'user-agent': 'meta-externalagent/1.1' })).status).toBe(403);
    expect([...vendorCalls, ...dbCalls]).toEqual([]);
  });

  it('같은 IP 는 분당 20회까지', async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 21; i++) statuses.push((await call({}, { 'x-forwarded-for': '203.0.113.7' })).status);
    expect(statuses.slice(0, 20).every(status => status === 400)).toBe(true);
    expect(statuses[20]).toBe(429);
    expect((await call({}, { 'x-forwarded-for': '203.0.113.8' })).status).toBe(400);
  });

  it('1분이 지나면 풀린다', () => {
    expect([isRateLimited('a', 1, 0), isRateLimited('a', 1, 59_999), isRateLimited('a', 1, 60_000)]).toEqual([false, true, false]);
  });

  it('CORS 는 앱 웹뷰에만 허용한다', async () => {
    const allowed = async (origin: string) => (await call({}, { origin }, 'OPTIONS')).headers['Access-Control-Allow-Origin'];
    expect(await allowed('capacitor://localhost')).toBe('capacitor://localhost');
    expect(await allowed('https://localhost')).toBe('https://localhost');
    expect(await allowed('https://evil.test')).toBeUndefined();
  });
});

describe('홈 추천', () => {
  const lp = (id: string, channelId?: string, ageDays = 1) => ({
    id, title: id, artist: 'A', cover: 'c.jpg',
    offers: channelId ? [{ channelId, lastChecked: hoursAgo(ageDays * 24), basePrice: 30000 }] : [],
  }) as unknown as LpProduct;

  it('국내 현재가가 있는 상품을 먼저 고르고 모자라면 채운다', () => {
    const others = Array.from({ length: 30 }, (_, i) => lp(`none-${i}`));
    const mixed = [...others, lp('overseas', 'discogs'), lp('old', 'yes24', 31), lp('ended', 'aladin'), lp('a', 'yes24'), lp('b', 'kyobo')];
    const picks = getDailyLpRecommendations(mixed, 6).map(p => p.id);
    expect(picks.slice(0, 2).sort()).toEqual(['a', 'b']);
    expect(new Set(picks).size).toBe(6);
    const many = [...others, ...Array.from({ length: 10 }, (_, i) => lp(`priced-${i}`, 'yes24'))];
    expect(getDailyLpRecommendations(many, 6).every(p => p.id.startsWith('priced'))).toBe(true);
  });
});
