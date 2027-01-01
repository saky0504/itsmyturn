/**
 * Vercel Serverless Function for On-Demand Price Search
 * 
 * Edge Function 대신 Vercel Serverless Function 사용
 * 더 간단하고 안정적인 배포
 */

import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import * as cheerio from 'cheerio';
import { getKrwRate } from '../api-lib/fx.js';
import { searchOverseasOffers } from '../api-lib/shopify-catalog.js';
import { searchYes24Api } from '../api-lib/yes24-api.js';
import {
  DOMESTIC_VENDORS,
  decodeBadge,
  decodeShippingPolicy,
  describeShipping,
  encodeShippingPolicy,
  isWithinTtl,
  needsDomesticSearch,
  partitionOffers,
  searchedAtStamp,
  sellersToReplace,
} from '../src/lib/offerRules.js';


// CORS 헤더는 jsonResponse 함수에서 처리

// 자동화 클라이언트(수집 봇, 헤드리스 브라우저)는 가격 검색을 돌리지 않는다.
// 상품 페이지를 렌더링하는 봇이 페이지마다 이 함수를 불러 판매처 조회와 DB 쓰기를 유발했다.
// src/lib/bot-ua.ts 의 AUTOMATED_UA 와 같은 목록 — 바꿀 때 함께 바꾼다.
const AUTOMATED_UA = /bot\b|bot\/|crawl|spider|externalagent|externalhit|exauser|yeti|daumoa|scrap|headless|lighthouse|prerender|python-requests|curl\/|wget|axios|node-fetch|go-http-client/i;

export default async function handler(
  request: VercelRequest,
  response: VercelResponse,
) {
  const startedAt = Date.now();

  // CORS preflight 처리
  if (request.method === 'OPTIONS') {
    return response.status(200).setHeader('Access-Control-Allow-Origin', '*').setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS').setHeader('Access-Control-Allow-Headers', 'Content-Type').json({ ok: true });
  }

  // POST만 허용
  if (request.method !== 'POST') {
    return response.status(405).setHeader('Access-Control-Allow-Origin', '*').json({ error: 'Method not allowed' });
  }

  const userAgent = String(request.headers['user-agent'] || '');
  if (!userAgent || AUTOMATED_UA.test(userAgent)) {
    return response.status(403)
      .setHeader('Access-Control-Allow-Origin', '*')
      .setHeader('Cache-Control', 'no-store')
      .json({ error: 'Automated clients are not allowed' });
  }

  // 모든 응답에 CORS 헤더 추가하는 헬퍼
  const jsonResponse = (status: number, data: Record<string, unknown>) => {
    return response.status(status)
      .setHeader('Access-Control-Allow-Origin', '*')
      .setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS')
      .setHeader('Access-Control-Allow-Headers', 'Content-Type')
      .json(data);
  };

  // 해외 가격(Shopify)은 약관상 저장할 수 없다. Supabase 클라이언트를 만들기 전에 끝내서 저장 경로에 닿지 않게 한다.
  if (request.body?.mode === 'overseas') {
    const { artist, title, discogsId } = request.body;
    const isValid = (value: unknown): value is string =>
      typeof value === 'string' && value.trim().length > 0 && value.length <= 200;
    if (!isValid(artist) || !isValid(title)) {
      return jsonResponse(400, { error: 'artist 와 title 이 필요합니다.' });
    }
    response.setHeader('Cache-Control', 'no-store');
    // 화면에 보여줄 Discogs 가격이 없을 때만 discogsId 가 온다. 호출을 늘리지 않게 여기서 같이 조회하고 저장은 하지 않는다.
    const discogsVendors = /^\d{1,10}$/.test(String(discogsId ?? '')) ? ['discogs'] : [];
    const [offers, discogs] = await Promise.all([
      searchOverseasOffers({ artist, title }),
      searchVendors({ artist, title, discogsId: String(discogsId) }, discogsVendors, SEARCH_DEADLINE_MS),
    ]);
    return jsonResponse(200, {
      offers: offers ?? [],
      discogsOffers: discogs.offers,
      failed: offers === null || discogs.failedVendors.length > 0,
    });
  }

  try {
    // Vercel Serverless Function 환경 변수 가져오기
    // 🚨 중요: 기존 SUPABASE_URL이 잘못된 옛날 프로젝트 DB를 가리키고 있어서 VITE_ 변수를 최우선으로 선언합니다.
    const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
    const supabaseKey = process.env.VITE_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!supabaseUrl || !supabaseKey) {
      // 서버 로그에만 디버깅 정보 기록 (클라이언트에 노출하지 않음)
      console.error('[가격 검색 API] ❌ Supabase 환경 변수 없음:', {
        hasUrl: !!process.env.SUPABASE_URL,
        hasViteUrl: !!process.env.VITE_SUPABASE_URL,
        hasKey: !!process.env.SUPABASE_SERVICE_ROLE_KEY,
        hasViteKey: !!process.env.VITE_SUPABASE_SERVICE_ROLE_KEY,
      });

      return jsonResponse(500, {
        error: 'Supabase credentials not configured',
        hint: 'Vercel 대시보드 > Settings > Environment Variables에서 설정이 필요합니다.',
      });
    }

    // Service Role Key로 Supabase 클라이언트 생성 (RLS 우회)
    const supabase = createClient(supabaseUrl, supabaseKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
      },
    });

    const { productId, artist, title, ean, discogsId, forceRefresh, vendor } = request.body;

    // 파라미터 검증
    if (!productId && (!artist || !title)) {
      return jsonResponse(400, {
        error: 'productId 또는 (artist + title)이 필요합니다.'
      });
    }

    // vendor 가 없으면 국내 판매처 전체를 한 번에 조회한다 (화면이 쓰는 방식)
    if (vendor && !Object.keys(VENDOR_FETCHERS).includes(vendor)) {
      return jsonResponse(400, { error: '지원하지 않는 판매처입니다.' });
    }
    const vendors: string[] = vendor ? [vendor] : [...DOMESTIC_VENDORS];

    // 1. 상품과 저장된 가격을 한 번에 읽는다. 못 읽어도 artist/title 로 조회는 하고 저장만 하지 않는다.
    let product: StoredProduct | null = null;
    if (productId) {
      const { data, error } = await supabase
        .from('lp_products')
        .select('id, ean, discogs_id, title, artist, created_at, last_synced_at, offers:lp_offers(*)')
        .eq('id', productId)
        .abortSignal(AbortSignal.timeout(DB_READ_TIMEOUT_MS))
        .maybeSingle();
      if (error) console.warn('[가격 검색 API] ⚠️ 제품 조회 실패 (저장 없이 진행):', error.message);
      product = data as StoredProduct | null;
    }

    const identifier: ProductIdentifier = {
      ean: product?.ean || ean,
      discogsId: product?.discogs_id || discogsId,
      title: product?.title || title,
      artist: product?.artist || artist,
    };

    // 2. 최근에 조회했으면 판매처를 부르지 않는다 (결과가 0건이었던 경우도 포함)
    if (product && !forceRefresh) {
      const stored = product.offers.map(row => ({ ...row, channelId: row.channel_id, lastChecked: row.last_checked }));
      const isFresh = vendor
        ? stored.some(o => o.channelId === vendor && isWithinTtl(vendor, o.lastChecked))
        : !needsDomesticSearch({ offers: stored, lastSyncedAt: product.last_synced_at, createdAt: product.created_at });
      if (isFresh) {
        const { domestic, overseas } = partitionOffers(stored);
        const offers = (vendor ? [...domestic, ...overseas].filter(o => o.channelId === vendor) : domestic)
          .sort((a, b) => a.base_price - b.base_price)
          .map(o => ({
            vendorName: o.vendor_name,
            channelId: o.channel_id,
            basePrice: o.base_price,
            shippingFee: o.shipping_fee || 0,
            shippingPolicy: decodeShippingPolicy(o.shipping_policy),
            shippingKnown: describeShipping(o.shipping_fee || 0, o.shipping_policy, o.base_price).known,
            url: o.url,
            inStock: o.is_stock_available,
            badge: decodeBadge(o),
            affiliateCode: o.affiliate_code,
            affiliateParamKey: o.affiliate_param_key,
          }));
        return jsonResponse(200, { offers, cached: true, searchTime: 0, productId });
      }
    }

    // 3. 실시간 가격 검색
    if (!identifier.artist || !identifier.title) {
      return jsonResponse(400, {
        error: 'Missing required fields',
        message: 'artist and title are required for price search',
      });
    }

    const searchStartTime = Date.now();
    const result = await searchVendors(identifier, vendors, SEARCH_DEADLINE_MS - (searchStartTime - startedAt));
    const { failedVendors } = result;
    const offers = result.offers.map(offer => ({
      ...offer,
      shippingKnown: describeShipping(offer.shippingFee, offer.shippingPolicy, offer.basePrice).known,
    }));
    const searchTime = parseFloat(((Date.now() - searchStartTime) / 1000).toFixed(2));
    console.log(`[가격 검색 API] ${identifier.artist} - ${identifier.title}: ${offers.length}개, 실패 [${failedVendors.join(', ')}] (${searchTime}초)`);

    // 4. 저장
    if (product) {
      try {
        // 응답하지 못했거나 0건인 판매처의 기존 가격은 건드리지 않는다.
        // 지워버리면 재수집 경로가 없는 채널(naver 등)은 데이터가 영구 유실된다.
        const checkedAt = new Date().toISOString();
        const isSaved = offers.length > 0 && await replaceOffers(supabase, product.id, offers, checkedAt);
        const patch = {
          ...(isSaved && { updated_at: checkedAt }),
          // 판매처 하나만 조회한 것을 "조회함"으로 적으면 나머지가 24시간 동안 갱신되지 않는다
          ...(!vendor && { last_synced_at: searchedAtStamp(isSaved || (offers.length === 0 && failedVendors.length === 0)) }),
        };
        if (Object.keys(patch).length > 0) {
          const { error } = await supabase.from('lp_products').update(patch).eq('id', product.id);
          if (error) console.error('[가격 검색 API] ⚠️ 조회 시각 기록 오류:', error.message);
        }
      } catch (saveErr: unknown) {
        // 저장 실패해도 검색 결과는 반환
        console.warn('[가격 검색 API] ⚠️ DB 저장 실패 (결과는 반환):', errorText(saveErr));
      }
    }

    return jsonResponse(200, {
      offers,
      cached: false,
      failedVendors,
      searchTime,
      productId: productId || null,
    });

  } catch (error: unknown) {
    const err = error instanceof Error ? error : new Error(String(error));
    console.error('[가격 검색 오류]', err);
    return jsonResponse(500, {
      error: err.message || 'Unknown error',
      details: process.env.NODE_ENV === 'development' ? err.stack : undefined,
    });
  }
}


interface StoredProduct {
  id: string;
  ean: string | null;
  discogs_id: string | null;
  title: string | null;
  artist: string | null;
  created_at: string | null;
  last_synced_at: string | null;
  offers: {
    vendor_name: string;
    channel_id: string;
    base_price: number;
    shipping_fee: number | null;
    shipping_policy: string | null;
    url: string;
    is_stock_available: boolean;
    last_checked: string | null;
    badge?: string | null;
    affiliate_code?: string | null;
    affiliate_param_key?: string | null;
  }[];
}

/** 새 가격을 넣은 뒤 같은 "채널+판매처"의 옛 행을 지운다. 반대로 하면 삽입이 실패했을 때 기존 가격까지 사라진다. */
async function replaceOffers(supabase: SupabaseClient, productId: string, offers: VendorOffer[], checkedAt: string): Promise<boolean> {
  const { error: insertError } = await supabase
    .from('lp_offers')
    .insert(offers.map(offer => ({
      product_id: productId,
      vendor_name: offer.vendorName,
      channel_id: offer.channelId,
      price: offer.basePrice,
      base_price: offer.basePrice,
      currency: 'KRW',
      shipping_fee: offer.shippingFee || 0,
      shipping_policy: encodeShippingPolicy(offer.shippingPolicy || '', offer.badge),
      url: offer.url,
      affiliate_url: null,
      is_stock_available: offer.inStock ?? true,
      last_checked: checkedAt,
      // CHECK 제약이 'used' 를 거부한다. 중고·절판 표시는 shipping_policy 에 붙인다.
      badge: null,
    })));
  if (insertError) {
    console.error('[가격 검색 API] ⚠️ 새 오퍼 삽입 오류 (기존 오퍼 유지):', insertError);
    return false;
  }

  await Promise.all(sellersToReplace(offers).map(async ({ channelId, vendorName }) => {
    const { error } = await supabase
      .from('lp_offers')
      .delete()
      .eq('product_id', productId)
      .eq('channel_id', channelId)
      .eq('vendor_name', vendorName)
      .lt('last_checked', checkedAt);
    if (error) console.error('[가격 검색 API] ⚠️ 기존 오퍼 삭제 오류:', error);
  }));
  return true;
}

// --- INLINED LIB ---

export interface ProductIdentifier {
  ean?: string;
  discogsId?: string;
  title?: string;
  artist?: string;
}

export interface VendorOffer {
  vendorName: string;
  channelId: string;
  basePrice: number;
  shippingFee: number;
  shippingPolicy: string;
  /** false 면 shippingFee 0 은 "무료"가 아니라 "모름" */
  shippingKnown?: boolean;
  url: string;
  inStock: boolean;
  badge?: 'fresh' | 'lowest' | 'exclusive' | 'used' | 'out-of-print';
  affiliateCode?: string;
  affiliateParamKey?: string;
  notes?: string;
}

const USER_AGENT = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

/**
 * 시간 배분. 함수는 10초(vercel.json maxDuration)에 잘리므로 저장까지 8초 안팎에 끝나야 한다.
 * SEARCH_DEADLINE_MS 는 함수 시작부터 재며, 그때까지 응답하지 못한 판매처는 건너뛴다.
 */
const SEARCH_DEADLINE_MS = 7000;
const DB_READ_TIMEOUT_MS = 2000;
const REQUEST_TIMEOUT_MS = 4000;
/** 부가 정보(중고 배송비, 환율) */
const SUB_REQUEST_TIMEOUT_MS = 2000;
const RETRY_DELAY_MS = 300;
/** 마감에 중단 신호를 받은 판매처가 이미 얻은 결과를 돌려줄 틈 */
const DEADLINE_GRACE_MS = 200;

const errorText = (err: unknown): string => (err instanceof Error ? err.message : String(err));

/** "결과 없음"이 아니라 조회 자체가 실패한 경우 */
class VendorError extends Error {
  constructor(message: string, readonly isTransient = false) {
    super(message);
  }
}

/** signal(전체 마감)과 ms(요청 하나의 제한) 중 먼저 오는 쪽에 중단한다. 본문 읽기까지 run 안에서 끝내야 한다. */
async function withTimeout<T>(signal: AbortSignal, ms: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort(new VendorError('시간 초과'));
  if (signal.aborted) abort();
  signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, ms);
  try {
    return await run(controller.signal);
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}

/** 봇 확인 페이지는 다른 사이트로 넘긴 뒤 200 을 준다 (Cafe24: veritas-hub.cafe24.com/challenge) */
const isSameSite = (finalUrl: string, requestedUrl: string): boolean => {
  if (!finalUrl) return true;
  const site = new URL(requestedUrl).hostname.replace(/^www\./, '');
  const host = new URL(finalUrl).hostname;
  return host === site || host.endsWith(`.${site}`);
};

/** 실패하면 예외. 빨리 끝난 일시 오류(연결 실패, 5xx)만 한 번 더 시도한다. */
async function fetchHtml(url: string, signal: AbortSignal): Promise<string> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await withTimeout(signal, REQUEST_TIMEOUT_MS, async timeoutSignal => {
        const response = await fetch(url, {
          headers: {
            'User-Agent': USER_AGENT,
            'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,image/apng,*/*;q=0.8',
            'Accept-Language': 'ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7',
            'Cache-Control': 'no-cache',
            'Sec-Ch-Ua': '"Google Chrome";v="131", "Chromium";v="131", "Not_A Brand";v="24"',
            'Sec-Ch-Ua-Mobile': '?0',
            'Sec-Ch-Ua-Platform': '"Windows"',
            'Sec-Fetch-Dest': 'document',
            'Sec-Fetch-Mode': 'navigate',
            'Sec-Fetch-Site': 'none',
            'Sec-Fetch-User': '?1',
            'Upgrade-Insecure-Requests': '1'
          },
          signal: timeoutSignal,
        });
        if (!response.ok) throw new VendorError(`HTTP ${response.status}`, response.status >= 500);
        if (!isSameSite(response.url, url)) throw new VendorError(`다른 사이트로 이동: ${new URL(response.url).hostname}`);
        const html = await response.text();
        if (!html) throw new VendorError('빈 응답');
        return html;
      });
    } catch (err) {
      const isTransient = err instanceof TypeError || (err instanceof VendorError && err.isTransient);
      if (attempt > 0 || !isTransient || signal.aborted) throw err;
      await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS));
    }
  }
}

/** Cafe24 쇼핑몰은 검색 결과가 0건이어도 모듈 클래스(xans-)가 있다. 없으면 봇 확인·오류 페이지다. */
async function fetchCafe24Html(url: string, signal: AbortSignal): Promise<string> {
  const html = await fetchHtml(url, signal);
  if (!html.includes('xans-')) throw new VendorError('검색 페이지가 아님 (봇 확인 페이지)');
  return html;
}

/** 결과가 나온 검색어에서 멈춘다. 끝까지 0건인데 실패한 요청이 있었으면 "없음"이 아니라 오류로 본다. */
async function searchInTurn(queries: string[], search: (query: string) => Promise<VendorOffer[]>): Promise<VendorOffer[]> {
  let failure: unknown = null;
  for (const query of queries) {
    try {
      const offers = await search(query);
      if (offers.length > 0) return offers;
    } catch (err) {
      failure ??= err;
    }
  }
  if (failure) throw failure;
  return [];
}

function extractNumber(text: string): number {
  return parseInt(text.replace(/[^0-9]/g, ''), 10) || 0;
}

function tokenize(str: string): string[] {
  return str.toLowerCase().replace(/[^a-z0-9가-힣]/g, ' ').split(/\s+/).filter(w => w.length > 1);
}

// 영한 음차 매핑 (토큰 매칭 시 사용)
const TRANSLIT_MAP: Record<string, string[]> = {
  'monkey': ['몽키'], 'hotel': ['호텔'], 'love': ['러브'], 'story': ['스토리'],
  'dream': ['드림'], 'life': ['라이프'], 'night': ['나이트'], 'star': ['스타'],
  'fantasy': ['판타지'], 'world': ['월드'], 'heart': ['하트'], 'angel': ['엔젤'],
  'blue': ['블루'], 'pink': ['핑크'], 'gold': ['골드'], 'silver': ['실버'],
  'summer': ['썸머'], 'winter': ['윈터'], 'spring': ['스프링'],
  'rock': ['록'], 'jazz': ['재즈'], 'soul': ['소울'], 'funk': ['펑크'],
  'baby': ['베이비'], 'honey': ['허니'], 'sugar': ['슈가'], 'butter': ['버터'],
  'super': ['슈퍼'], 'power': ['파워'], 'magic': ['매직'], 'happy': ['해피'],
  'best': ['베스트'], 'special': ['스페셜'], 'classic': ['클래식'],
  '몽키': ['monkey'], '호텔': ['hotel'], '러브': ['love'], '스토리': ['story'],
  '판타지': ['fantasy'], '월드': ['world'], '하트': ['heart'],
  '베스트': ['best'], '스페셜': ['special'], '클래식': ['classic'],
};

function tokenMatchesWithTranslit(searchToken: string, targetToken: string): boolean {
  if (targetToken.includes(searchToken)) return true;
  const variants = TRANSLIT_MAP[searchToken];
  if (variants) {
    return variants.some(v => targetToken.includes(v));
  }
  return false;
}

export function isValidLpMatch(foundTitle: string, identifier: ProductIdentifier, skipLpKeyword = false): boolean {
  if (!foundTitle) return false;

  const lowerTitle = foundTitle.toLowerCase();

  // 1. Strict Blacklist
  const blackListExact = ['cd', 'dvd', 'mp3', 'wav', 'flac'];
  const blackListIncludes = [
    '디지털', '오디오', 'cassette', '카세트', 'tape', '테이프', 'blu-ray', '블루레이',
    '포스터', 'poster', '티셔츠', '의류', '굿즈', '잡지', 'magazine', '액자',
    '키링', 'keyring', '체중계', 'scale', '저울', '달력', 'calendar',
    '보호', '슬리브', '클리너', '브러쉬'
  ];

  // 영어 단어(cd, dvd 등)는 독립된 단어일 때만 필터링 (e.g. MacDemarco에서 cd가 걸리는 것 방지)
  for (const word of blackListExact) {
    const rx = new RegExp(`\\b${word}\\b`);
    if (rx.test(lowerTitle)) return false;
  }

  // 한글/그 외 단어는 부분 일치로 필터링
  if (blackListIncludes.some(k => lowerTitle.includes(k))) return false;

  // 2. Token Matching with Consumption
  const titleTokens = tokenize(lowerTitle);
  const artistTokens = identifier.artist ? tokenize(identifier.artist) : [];
  const albumTokens = identifier.title ? tokenize(identifier.title) : [];

  if (artistTokens.length === 0 && albumTokens.length === 0) return true;

  let artistMatchCount = 0;
  for (const token of artistTokens) {
    const idx = titleTokens.findIndex(t => tokenMatchesWithTranslit(token, t));
    if (idx !== -1) {
      artistMatchCount++;
      // Consume the matched token from the scraped title pool so it can't be reused
      titleTokens.splice(idx, 1);
    }
  }

  let albumMatchCount = 0;
  for (const token of albumTokens) {
    const idx = titleTokens.findIndex(t => tokenMatchesWithTranslit(token, t));
    if (idx !== -1) {
      albumMatchCount++;
      // Consume
      titleTokens.splice(idx, 1);
    }
  }

  // 앨범 제목의 숫자가 결과에도 있어야 함 (92 ≠ 93)
  const STOP_WORDS = new Set(['the', 'of', 'and', 'in', 'a', 'to', 'for', 'with', 'on', 'at', 'by', 'is', 'it']);
  if (albumTokens.length > 0) {
    // 숫자 토큰 엄격 매칭: 앨범 제목의 숫자가 결과 제목에도 존재해야 함
    const albumNumbers = albumTokens.filter(t => !isNaN(Number(t)));
    if (albumNumbers.length > 0) {
      const foundTitleFull = tokenize(lowerTitle);
      for (const num of albumNumbers) {
        if (!foundTitleFull.some(t => t === num)) return false;
      }
    }

    // stop word 제외한 실질 매치 계산
    const substantiveAlbumTokens = albumTokens.filter(t => !STOP_WORDS.has(t) && isNaN(Number(t)));
    const requiredAlbumMatches = Math.max(1, Math.floor(albumTokens.length * 0.5));
    if (albumMatchCount < requiredAlbumMatches) {
      const squishAlbum = albumTokens.join('');
      const squishTitle = tokenize(lowerTitle).join('');
      if (!squishTitle.includes(squishAlbum)) return false;
      albumMatchCount = albumTokens.length;
    }

    // stop word만으로 매치된 경우 거부 (실질 토큰이 하나도 안 맞으면 탈락)
    if (substantiveAlbumTokens.length > 0) {
      const substantiveMatched = albumTokens.filter(t => !STOP_WORDS.has(t) && isNaN(Number(t)));
      // 원본 타이틀에서 실질 토큰이 매치되는지 재확인
      const origTitleTokens = tokenize(lowerTitle);
      let realMatch = 0;
      for (const token of substantiveMatched) {
        if (origTitleTokens.some(t => tokenMatchesWithTranslit(token, t))) realMatch++;
      }
      if (realMatch === 0) return false;
    }
  }

  const totalTokens = artistTokens.length + albumTokens.length;
  const matchCount = artistMatchCount + albumMatchCount;
  const requiredMatches = Math.max(1, Math.floor(totalTokens * 0.5));

  if (matchCount < requiredMatches) {
    return false;
  }

  // 타이틀에 LP/vinyl 관련 키워드가 하나라도 있어야 통과 (CD 등 필터링)
  // skipLpKeyword: 번개장터처럼 쿼리에 이미 LP가 포함된 경우 면제
  if (!skipLpKeyword) {
    const hasLpKeyword = ['lp', 'vinyl', '바이닐'].some(k => lowerTitle.includes(k));
    if (!hasLpKeyword) return false;
  }

  // Find extra un-matched tokens to penalize completely different albums in a franchise
  const allowedExtraTokens = new Set([
    'lp', 'vinyl', '바이닐', '비닐', 'ost', 'soundtrack', '사운드트랙', '오에스티', 'gatefold', 'remastered', 'edition', 'anniversary',
    'color', 'coloured', 'colored', '컬러', '음반', '수입', '수입반', '한정반', '투명', '블랙', '화이트', '레드', '블루', '한정',
    '투명컬러', '2lp', '3lp', '180g', '140g', '레코드', 'record', 'records', 'vol', 'pt', 'part', 'the', 'of', 'and', 'in', 'a', 'to', 'for', 'with', 'on', 'at', 'by', 'original', 'motion', 'picture', 'score',
    '영화', '미국', '발송', '해외', '배송', '정품', '미개봉', '새상품', 'music', '뮤직', '앨범', 'album', 'sealed', 'new', 'mint',
    '오리지널', 'composer', '작곡', '지휘',
    'kpop', 'k-pop', 'signed', 'hand', 'd2c', 'in',
    '초판', '중고', '미개봉',
    // 컬러/변형 관련
    'clear', 'splatter', 'mix', '클리어', '옐로우', '그린', '핑크', '오렌지', '퍼플', '골드', '실버', '마블',
    'yellow', 'green', 'pink', 'orange', 'purple', 'gold', 'silver', 'marble', 'marbled', 'blue', 'red', 'white', 'black',
    // 판매 사이트 문구
    '주문', '당일', '출고', '주문당일출고', '이전', '15시이전', '3집', '4집', '5집', '6집', '7집', '1집', '2집', '정규',
    'limited', 'deluxe', 'special', 'standard', 'pressing', 'repress', 'reissue', 'import',
  ]);

  let extraSubstantiveCount = 0;
  for (const token of titleTokens) {
    if (!allowedExtraTokens.has(token) && isNaN(Number(token))) {
      extraSubstantiveCount++;
    }
  }

  // Extra token penalty: 원래 엄격한 수준으로 복원
  const maxAllowedExtra = Math.max(1, Math.floor(albumTokens.length * 0.5));
  if (extraSubstantiveCount > maxAllowedExtra) {
    return false;
  }

  return true;
}

function parseStatusFlags(title: string): { badge?: 'used' | 'out-of-print' } {
  const lowerTitle = title.toLowerCase();

  // 1. 중고 (Used) - 중고가 절판보다 상태정보로서 우선순위가 높음
  if (lowerTitle.includes('중고') || lowerTitle.includes('used')) {
    return { badge: 'used' };
  }

  // 2. 절판 (Out of Print)
  if (lowerTitle.includes('절판') || lowerTitle.includes('out of print')) {
    return { badge: 'out-of-print' };
  }

  return {};
}

function isValidPrice(price: number): boolean {
  return price >= 15000;
}

// 네이버 쇼핑 검색 API(/v1/search/shop.json)는 2026-07-31 종료됐고 공식 대체가 없다.
// (NAVER API HUB 미이관, 쇼핑인사이트는 트렌드 비율만 반환, 커머스 API는 자사 스토어 전용)
// 호출해도 404 SE05만 돌아오므로 막아둔다. 상용 스크래핑 API로 되살릴 때
// 아래 매칭/필터 로직을 그대로 재사용할 수 있도록 함수는 남겨둔다.
const NAVER_SHOP_API_DISCONTINUED = true;

async function fetchNaverPrice(identifier: ProductIdentifier): Promise<VendorOffer[]> {
  if (NAVER_SHOP_API_DISCONTINUED) return [];

  const NAVER_CLIENT_ID = process.env.NAVER_CLIENT_ID;
  const NAVER_CLIENT_SECRET = process.env.NAVER_CLIENT_SECRET;
  if (!NAVER_CLIENT_ID || !NAVER_CLIENT_SECRET) return [];

  const searchNaver = async (query: string) => {
    try {
      const res = await fetch(`https://openapi.naver.com/v1/search/shop.json?query=${encodeURIComponent(query)}&display=20`, {
        headers: { 'X-Naver-Client-Id': NAVER_CLIENT_ID, 'X-Naver-Client-Secret': NAVER_CLIENT_SECRET }
      });
      if (!res.ok) return [];
      const data = await res.json();

      const offers: VendorOffer[] = [];
      const allowedDomains = ['smartstore.naver.com', 'brand.naver.com', 'shopping.naver.com', 'yes24.com', 'aladin.co.kr', 'kyobobook.co.kr'];

      for (const item of data.items || []) {
        const cleanTitle = (item.title || '').replace(/<[^>]+>/g, '').trim();
        const price = parseInt(item.lprice, 10);
        if (!isValidPrice(price)) continue;

        let domain = '';
        try { domain = new URL(item.link).hostname; } catch (e) { }
        if (!allowedDomains.some(d => domain.includes(d))) continue;

        // 네이버 카탈로그 페이지 (가격비교) 제외
        if (item.link.includes('search.shopping.naver.com/catalog')) continue;

        if (!isValidLpMatch(cleanTitle, identifier)) continue;

        const status = parseStatusFlags(cleanTitle);
        // Naver API does not specify OOS natively. Strict check only for explicitly bracketed labels to avoid "품절임박"
        const isExplicitlySoldOut = cleanTitle.includes('[품절]') || cleanTitle.includes('(품절)') || cleanTitle.includes('품절된');

        offers.push({
          vendorName: item.mallName || '네이버 쇼핑', // 실제 쇼핑몰 이름을 바로 사용
          channelId: 'naver',
          basePrice: price,
          shippingFee: 0, // 네이버 검색 API는 배송비를 정확히 반환하지 않음
          shippingPolicy: '상세정보 확인',
          url: item.link,
          inStock: !isExplicitlySoldOut,
          badge: status.badge,
        });
      }
      return offers;
    } catch (e) {
      return [];
    }
  };

  const cleanEan = identifier.ean ? identifier.ean.replace(/[^0-9]/g, '') : '';
  let offers: VendorOffer[] = [];
  if (cleanEan) {
    offers = await searchNaver(cleanEan);
  }

  if (offers.length === 0) {
    const keywordQuery = `${identifier.artist} ${identifier.title} LP`;
    offers = await searchNaver(keywordQuery);
  }

  // fallback: 타이틀에 괄호가 있으면, 괄호 제거 후 재검색
  // "잔나비 환상의 나라 LP"로 검색 (아티스트명의 괄호는 건드리지 않음)
  if (offers.length === 0 && identifier.title && /\(.*\)/.test(identifier.title)) {
    const cleanTitle = identifier.title.replace(/\s*\([^)]*\)/g, '').trim();
    if (cleanTitle && cleanTitle !== identifier.title) {
      const fallbackQuery = `${identifier.artist} ${cleanTitle} LP`;
      offers = await searchNaver(fallbackQuery);
    }
  }

  return offers;
}

// 알라딘 OpenAPI 는 2026-10-30 완전 종료됐다 (https://blog.aladin.co.kr/openapi/17486624).
const ALADIN_API_DISCONTINUED = true;

async function fetchAladinPrice(identifier: ProductIdentifier): Promise<VendorOffer[]> {
  if (ALADIN_API_DISCONTINUED) return [];

  const aladinTtbKey = process.env.ALADIN_TTB_KEY;
  if (!aladinTtbKey) return [];

  const searchAladin = async (query: string, target: 'Music' | 'Used' = 'Music') => {
    try {
      const url = `http://www.aladin.co.kr/ttb/api/ItemSearch.aspx?ttbkey=${aladinTtbKey}&QueryType=Keyword&Query=${encodeURIComponent(query)}&MaxResults=5&start=1&SearchTarget=${target}&OptResult=usedList&Output=JS&Version=20131101`;
      const res = await fetch(url);
      if (!res.ok) {
        const body = (await res.text()).substring(0, 200);
        console.error(`[가격 검색 API] ❌ 알라딘 HTTP ${res.status} (${target}): ${body}`);
        return [];
      }
      const data = await res.json();

      const offers: VendorOffer[] = [];
      for (const item of data.item || []) {
        const title = item.title;
        const price = item.priceSales || item.priceStandard;
        if (!isValidPrice(price)) continue;
        if (!isValidLpMatch(title, identifier)) continue;

        const status = parseStatusFlags(title);
        // Aladin stockStatus: '' means Normal, '품절'/'절판' means out of stock
        const isAladinOos = item.stockStatus === '품절' || item.stockStatus === '절판';
        if (item.stockStatus === '절판') status.badge = 'out-of-print';

        offers.push({
          vendorName: '알라딘',
          channelId: 'aladin',
          basePrice: price,
          shippingFee: 0,
          shippingPolicy: '조건부 무료',
          url: item.link,
          inStock: !isAladinOos,
          badge: status.badge,
        });

        // 회원 중고 매물 (usedList.userUsed) — 새 상품과 별도 offer로 노출
        const userUsed = item.subInfo?.usedList?.userUsed;
        if (userUsed?.itemCount > 0 && isValidPrice(userUsed.minPrice)) {
          offers.push({
            vendorName: '알라딘 중고',
            channelId: 'aladin',
            basePrice: userUsed.minPrice,
            shippingFee: 0,
            shippingPolicy: `중고 ${userUsed.itemCount}건`,
            url: (userUsed.link || item.link).replace(/&amp;/g, '&'),
            inStock: true,
            badge: 'used',
          });
        }
      }
      return offers;
    } catch (e) { return []; }
  };

  const cleanEan = identifier.ean ? identifier.ean.replace(/[^0-9]/g, '') : '';
  const keywordQuery = `${identifier.artist} ${identifier.title} LP`;

  let newOffers: VendorOffer[] = [];
  if (cleanEan) {
    newOffers = await searchAladin(cleanEan, 'Music');
  }
  if (newOffers.length === 0) {
    newOffers = await searchAladin(keywordQuery, 'Music');
  }

  let usedOffers: VendorOffer[] = [];
  if (cleanEan) {
    usedOffers = await searchAladin(cleanEan, 'Used');
  }
  if (usedOffers.length === 0) {
    usedOffers = await searchAladin(keywordQuery, 'Used');
  }

  return [...newOffers, ...usedOffers];
}

/** 공식 API 를 쓸 수 없으면(키 없음·오류·형태 다름) null */
async function fetchYes24Official(identifier: ProductIdentifier, queries: string[]): Promise<VendorOffer[] | null> {
  for (const query of queries) {
    const items = await searchYes24Api(
      query,
      (title, isLpKnown) => isValidLpMatch(title, identifier, isLpKnown),
    );
    if (!items) return null;
    const offers = items.filter(item => isValidPrice(item.price)).map((item): VendorOffer => ({
      vendorName: 'YES24',
      channelId: 'yes24',
      basePrice: item.price,
      shippingFee: 0,
      shippingPolicy: '5만원 무료',
      url: item.url,
      inStock: item.inStock,
      badge: item.isOutOfPrint ? 'out-of-print' : parseStatusFlags(item.title).badge,
    }));
    if (offers.length > 0) return offers;
  }
  return [];
}

async function fetchYes24Price(identifier: ProductIdentifier, signal: AbortSignal): Promise<VendorOffer[]> {
  const searchYes24 = async (query: string) => {
    const url = `https://www.yes24.com/Product/Search?domain=ALL&query=${encodeURIComponent(query)}`;

    const USER_AGENT = 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1';

    const html = await withTimeout(signal, REQUEST_TIMEOUT_MS, async timeoutSignal => {
      const response = await fetch(url, {
        redirect: 'manual', // DO NOT follow the 302 redirect for EANs!
        headers: {
          'User-Agent': USER_AGENT,
          'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'ko-KR,ko;q=0.9',
          'Cache-Control': 'no-cache',
          'Sec-Fetch-Dest': 'document',
          'Sec-Fetch-Mode': 'navigate',
          'Sec-Fetch-Site': 'none',
          'Upgrade-Insecure-Requests': '1'
        },
        signal: timeoutSignal,
      });
      if (response.status === 302) return null; // 302 means NO RESULTS
      if (!response.ok) throw new VendorError(`HTTP ${response.status}`);
      return (await response.text()) || Promise.reject(new VendorError('빈 응답'));
    });
    if (html === null) return [];

    const $ = cheerio.load(html);
    const rawOffers: { title: string; link: string; price: number; status: any; inStock: boolean; isUsed: boolean }[] = [];

    $('.itemUnit').slice(0, 5).each((_, el) => {
      const item = $(el);
      const title = item.find('a.gd_name').text().trim() || item.find('.gd_name').text().trim() || item.find('.goods_name a').first().text().trim();
      const link = item.find('a').first().attr('href');
      const priceText = item.find('.yes_price, .price, .yes_b').first().text();
      const price = extractNumber(priceText);

      if (!title || !link || !isValidPrice(price)) return;
      if (!isValidLpMatch(title, identifier)) return;

      const status = parseStatusFlags(title);
      const tagsRaw = item.find('.icon_line, .icon_tag, .yes_tag, .yes_b').text();
      if (tagsRaw.includes('절판')) status.badge = 'out-of-print';

      const isYes24Oos = item.find('.soldOut, .shortV').length > 0;
      const inStock = price > 0 && !isYes24Oos;
      const isUsed = link.includes('UsedShopHub') || link.includes('used');
      if (isUsed) status.badge = 'used';

      rawOffers.push({ title, link: link.startsWith('http') ? link : `https://www.yes24.com${link}`, price, status, inStock, isUsed });
    });

    // 중고 허브 페이지에서 배송비 + 직접 구매 링크 추출. 실패하면 기본값을 쓴다.
    return Promise.all(rawOffers.map(async (raw): Promise<VendorOffer> => {
      const offer: VendorOffer = {
        vendorName: 'YES24',
        channelId: 'yes24',
        basePrice: raw.price,
        shippingFee: 0,
        shippingPolicy: raw.isUsed ? '상세정보 확인' : '5만원 무료',
        url: raw.link,
        inStock: raw.inStock,
        badge: raw.status.badge,
      };
      if (!raw.isUsed || !raw.link.includes('UsedShopHub')) return offer;

      try {
        const hubHtml = await withTimeout(signal, SUB_REQUEST_TIMEOUT_MS, async timeoutSignal => {
          const hubRes = await fetch(raw.link, {
            headers: { 'User-Agent': USER_AGENT, 'Accept': 'text/html', 'Accept-Language': 'ko-KR,ko;q=0.9' },
            signal: timeoutSignal,
          });
          return hubRes.ok ? hubRes.text() : '';
        });
        const topSeller = cheerio.load(hubHtml)('.hGLi li').first();
        const shipMatch = topSeller.text().replace(/\s+/g, ' ').match(/배송비\s*[:\s]\s*([\d,]+)/);
        if (shipMatch) {
          offer.shippingFee = extractNumber(shipMatch[1]);
          offer.shippingPolicy = '택배';
        }
        // 직접 구매 링크 (goods 페이지)
        const goodsLink = topSeller.find('a[href*="/product/goods/"]').first().attr('href');
        if (goodsLink) offer.url = goodsLink.startsWith('http') ? goodsLink : `https://www.yes24.com${goodsLink}`;
      } catch { /* 기본값 유지 */ }
      return offer;
    }));
  };

  const cleanEan = identifier.ean ? identifier.ean.replace(/[^0-9]/g, '') : '';
  const keywordQuery = `${identifier.artist} ${identifier.title} LP`;

  const queries = [cleanEan, keywordQuery].filter(Boolean);
  const officialOffers = await fetchYes24Official(identifier, queries);
  if (officialOffers) return officialOffers;

  return searchInTurn(queries, searchYes24);
}

async function fetchKyoboPrice(identifier: ProductIdentifier, signal: AbortSignal): Promise<VendorOffer[]> {
  const searchKyobo = async (query: string) => {
    const url = `https://search.kyobobook.co.kr/search?keyword=${encodeURIComponent(query)}&gbCode=TOT&target=total`;
    const html = await fetchHtml(url, signal);

    const $ = cheerio.load(html);
    const offers: VendorOffer[] = [];

    $('.prod_item').slice(0, 5).each((_, el) => {
      const item = $(el);
      const titleSpan = item.find('a.prod_info span[id^="cmdtName"]');
      const title = titleSpan.length ? titleSpan.text().trim() : item.find('.prod_info').text().replace(/\s+/g, ' ').trim();
      const link = item.find('a.prod_info').attr('href');
      const priceText = item.find('.price .val').text();
      const price = extractNumber(priceText);

      if (!title || !link || !isValidPrice(price)) return;
      if (!isValidLpMatch(title, identifier)) return;

      // In Kyobo, if there is a price it usually means it can be bought, but they have a state div just in case
      const status = parseStatusFlags(title);

      const kyoboStateDiv = item.find('.prod_purchase_state, .badge_inner span').text();
      const isKyoboOos = kyoboStateDiv.includes('품절') || kyoboStateDiv.includes('절판');
      if (kyoboStateDiv.includes('절판')) status.badge = 'out-of-print';

      const inStock = price > 0 && !isKyoboOos;

      offers.push({
        vendorName: '교보문고',
        channelId: 'kyobo',
        basePrice: price,
        shippingFee: 0,
        shippingPolicy: '조건부 무료',
        url: link.startsWith('http') ? link : `https://product.kyobobook.co.kr${link}`,
        inStock,
        badge: status.badge,
      });
    });
    return offers;
  };

  const cleanEan = identifier.ean ? identifier.ean.replace(/[^0-9]/g, '') : '';
  return searchInTurn([cleanEan, `${identifier.artist} ${identifier.title} LP`].filter(Boolean), searchKyobo);
}

async function fetchGimbabPrice(identifier: ProductIdentifier, signal: AbortSignal): Promise<VendorOffer[]> {
  const searchGimbab = async (query: string) => {
    const url = `https://gimbabrecords.com/product/search.html?keyword=${encodeURIComponent(query)}`;
    const html = await fetchCafe24Html(url, signal);

    const $ = cheerio.load(html);
    const offers: VendorOffer[] = [];

    $('.prdList > li, .xans-search-list > li').slice(0, 5).each((_, el) => {
      const item = $(el);
      const title = item.find('strong.name a').text().trim() || item.find('.name a').text().trim() || item.find('.name').text().trim();

      let priceText = item.find('li[rel="판매가"] span').text().trim();
      if (!priceText) priceText = item.find('ul.spec li span').first().text().trim();
      if (!priceText) priceText = item.find('.price').text().trim();

      const price = extractNumber(priceText);
      const link = item.find('a').attr('href');

      if (!title || !link || !isValidPrice(price)) return;
      if (!isValidLpMatch(title, identifier)) return;

      const status = parseStatusFlags(title);
      const isGimbabOos = item.find('img[alt="품절"]').length > 0 || item.find('.icon_img img[alt="품절"]').length > 0;
      const inStock = price > 0 && !isGimbabOos;

      offers.push({
        vendorName: '김밥레코즈',
        channelId: 'gimbab',
        basePrice: price,
        shippingFee: 0,
        shippingPolicy: '조건부 무료',
        url: link.startsWith('http') ? link : `https://gimbabrecords.com${link}`,
        inStock,
        badge: status.badge,
      });
    });
    return offers;
  };

  const keywordQuery = `${identifier.artist} ${identifier.title} LP`;
  return await searchGimbab(keywordQuery);
}

// 번개장터는 api.bunjang.co.kr/robots.txt 가 전체 차단(Disallow: /)이고 기존 검색 주소도 404 다.
const BUNJANG_API_BLOCKED = true;

async function fetchBunjangPrice(identifier: ProductIdentifier): Promise<VendorOffer[]> {
  if (BUNJANG_API_BLOCKED) return [];

  try {
    const query = `${identifier.artist} ${identifier.title} LP`;
    const url = `https://api.bunjang.co.kr/api/1/find_v2.json?q=${encodeURIComponent(query)}&order=score&page=0&n=30&stat_device=w&stat_category_required=1&req_ref=search&version=5`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
        'Accept': 'application/json, text/plain, */*',
        'Accept-Language': 'ko-KR,ko;q=0.9',
        'Origin': 'https://m.bunjang.co.kr',
        'Referer': 'https://m.bunjang.co.kr/',
      },
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    if (!res.ok) {
      console.error(`[가격 검색 API] ❌ 번개장터 HTTP ${res.status}`);
      return [];
    }
    const data = await res.json();
    const items: any[] = data.list || [];

    // 1단계: 검색 결과 필터링
    const validItems: any[] = [];
    for (const item of items) {
      const title = item.name || '';
      const price = parseInt(item.price, 10);
      if (!isValidPrice(price)) continue;
      if (item.status !== '0') continue; // 0 = 판매중
      if (['구매', '구함', '구합', '삽니다', '구인', '구해요'].some(k => title.includes(k))) continue;
      if (!isValidLpMatch(title, identifier, true)) continue;
      validItems.push(item);
      if (validItems.length >= 8) break; // 상위 8개만 상세 조회
    }

    // 2단계: 상세 API로 상점명 + 배송비 가져오기 (병렬, 최대 8개)
    const detailHeaders = {
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Safari/537.36',
      'Accept': 'application/json, text/plain, */*',
      'Origin': 'https://m.bunjang.co.kr',
      'Referer': 'https://m.bunjang.co.kr/',
    };

    const offers: VendorOffer[] = [];

    const detailPromises = validItems.map(async (item) => {
      const price = parseInt(item.price, 10);
      let shopName = '번개장터';
      let shippingFee = 0;
      let shippingText = item.free_shipping ? '무료배송' : '상세정보 확인';
      let condition: 'used' | null = 'used'; // 기본값: 중고

      try {
        const detailCtrl = new AbortController();
        const detailTimeout = setTimeout(() => detailCtrl.abort(), 4000);
        const detailRes = await fetch(
          `https://api.bunjang.co.kr/api/pms/v3/products-detail/${item.pid}?viewerUid=-1`,
          { headers: detailHeaders, signal: detailCtrl.signal }
        );
        clearTimeout(detailTimeout);

        if (detailRes.ok) {
          const detail = await detailRes.json();
          const d = detail.data;

          // 상점명
          if (d?.shop?.name) {
            shopName = d.shop.name;
          }

          // 배송비
          const trade = d?.product?.trade;
          if (trade) {
            if (trade.freeShipping) {
              shippingFee = 0;
              shippingText = '무료배송';
            } else if (trade.shippingSpecs?.DEFAULT?.fee) {
              shippingFee = parseInt(trade.shippingSpecs.DEFAULT.fee, 10) || 0;
              shippingText = '택배';
            }
          }

          // 상품 상태 (NEW이면 중고 뱃지 제거)
          if (d?.product?.condition === 'NEW') {
            condition = null;
          }
        }
      } catch {
        // 상세 조회 실패 시 검색 결과의 기본값 사용
      }

      return {
        vendorName: shopName,
        channelId: 'bunjang' as const,
        basePrice: price,
        shippingFee,
        shippingPolicy: shippingText,
        url: `https://bunjang.co.kr/products/${item.pid}`,
        inStock: true,
        ...(condition && { badge: condition }),
      };
    });

    const results = await Promise.allSettled(detailPromises);
    for (const result of results) {
      if (result.status === 'fulfilled') {
        offers.push(result.value as VendorOffer);
      }
    }

    return offers;
  } catch (e) { return []; }
}

async function fetchDiscogsPrice(identifier: ProductIdentifier, signal: AbortSignal): Promise<VendorOffer[]> {
  const token = process.env.DISCOGS_TOKEN;
  const releaseId = identifier.discogsId;
  if (!token || !releaseId) return [];

  const stats = await withTimeout(signal, REQUEST_TIMEOUT_MS, async timeoutSignal => {
    const res = await fetch(`https://api.discogs.com/marketplace/stats/${releaseId}?curr_abbr=USD`, {
      headers: {
        'Authorization': `Discogs token=${token}`,
        'User-Agent': 'itsmyturn/1.0 +https://itsmyturn.app',
      },
      signal: timeoutSignal,
    });
    // 404는 마켓플레이스 미등록 릴리즈로 정상 케이스
    if (res.status === 404) return null;
    if (!res.ok) throw new VendorError(`HTTP ${res.status} (release ${releaseId})`);
    return res.json();
  });

  const numForSale: number = stats?.num_for_sale || 0;
  const lowest = stats?.lowest_price;
  if (stats?.blocked_from_sale || numForSale === 0 || !lowest?.value) return [];

  const rate = await getKrwRate(lowest.currency || 'USD', SUB_REQUEST_TIMEOUT_MS);
  if (!rate) throw new VendorError('환율 조회 실패');

  // 100원 단위 반올림 — 환율 소수점 노이즈 제거
  const krwPrice = Math.round((lowest.value * rate) / 100) * 100;
  if (!isValidPrice(krwPrice)) return [];

  return [{
    vendorName: 'Discogs',
    channelId: 'discogs',
    basePrice: krwPrice,
    shippingFee: 0,
    shippingPolicy: `해외배송 별도 · 판매 ${numForSale}건`,
    url: `https://www.discogs.com/sell/release/${releaseId}`,
    inStock: true,
    badge: 'used',
  }];
}

async function fetchDopePrice(identifier: ProductIdentifier, signal: AbortSignal): Promise<VendorOffer[]> {
  const searchDope = async (query: string) => {
    const url = `https://doperecord.com/product/search.html?keyword=${encodeURIComponent(query)}`;
    const html = await fetchCafe24Html(url, signal);

    const $ = cheerio.load(html);
    const offers: VendorOffer[] = [];

    $('.prdList > li').slice(0, 5).each((_, el) => {
      const item = $(el);
      // 상품명은 썸네일 img alt가 가장 깨끗함 ("상품명 :" 접두어 없음)
      const title = (item.find('.thumbnail img').attr('alt') || item.find('.name a').text().replace(/상품명\s*:/, '')).trim();

      // 가격은 ec-data-price 속성이 정본 (스펙 리스트는 "판매가" 라벨 span과 섞여 있음)
      let priceText = item.find('.description').attr('ec-data-price') || '';
      if (!priceText) {
        priceText = item.find('ul.spec li span').filter((_, s) => $(s).text().includes('원')).first().text();
      }

      const price = extractNumber(priceText);
      const link = item.find('.name a').attr('href') || item.find('a').attr('href');

      if (!title || !link || !isValidPrice(price)) return;
      if (!isValidLpMatch(title, identifier)) return;

      const status = parseStatusFlags(title);
      const isDopeOos = item.find('img[alt="품절"]').length > 0;
      const inStock = price > 0 && !isDopeOos;

      offers.push({
        vendorName: '도프레코드',
        channelId: 'dope',
        basePrice: price,
        shippingFee: 0,
        shippingPolicy: '조건부 무료',
        url: link.startsWith('http') ? link : `https://doperecord.com${link}`,
        inStock,
        badge: status.badge,
      });
    });
    return offers;
  };

  // 도프 검색은 "LP" 접미어가 들어가면 매칭 실패가 잦음 (타이틀이 "3xLP" 형태)
  return await searchDope(`${identifier.artist} ${identifier.title}`);
}

type VendorFetcher = (identifier: ProductIdentifier, signal: AbortSignal) => Promise<VendorOffer[]>;

const VENDOR_FETCHERS: Record<string, VendorFetcher> = {
  naver: fetchNaverPrice,
  aladin: fetchAladinPrice,
  yes24: fetchYes24Price,
  kyobo: fetchKyoboPrice,
  gimbab: fetchGimbabPrice,
  bunjang: fetchBunjangPrice,
  discogs: fetchDiscogsPrice,
  dope: fetchDopePrice,
};

/** 판매처를 동시에 조회한다. deadlineMs 안에 끝난 결과만 쓰고, 실패하거나 늦은 판매처는 failedVendors 로 알린다. */
async function searchVendors(
  identifier: ProductIdentifier,
  vendors: string[],
  deadlineMs: number,
): Promise<{ offers: VendorOffer[]; failedVendors: string[] }> {
  const controller = new AbortController();
  const abortTimer = setTimeout(() => controller.abort(), Math.max(0, deadlineMs));
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    deadlineTimer = setTimeout(() => reject(new VendorError('마감 시간 초과')), Math.max(0, deadlineMs) + DEADLINE_GRACE_MS);
  });

  const results = await Promise.allSettled(
    vendors.map(vendor => Promise.race([VENDOR_FETCHERS[vendor](identifier, controller.signal), deadline])),
  );
  clearTimeout(abortTimer);
  clearTimeout(deadlineTimer);

  const offers: VendorOffer[] = [];
  const failedVendors: string[] = [];
  results.forEach((result, i) => {
    if (result.status === 'fulfilled') {
      offers.push(...result.value);
    } else {
      failedVendors.push(vendors[i]);
      // 조용히 넘기면 판매처가 죽어도 아무도 모른다 (네이버 쇼핑 API 3주 방치 사례)
      console.error(`[가격 검색 API] ❌ ${vendors[i]} 조회 실패: ${errorText(result.reason)}`);
    }
  });
  return { offers, failedVendors };
}
