import { next } from '@vercel/edge';
import { isCurrentPrice } from './src/lib/offer-freshness';
import { isOverseasChannel } from './src/lib/offer-region';

export const config = {
  matcher: ['/market/lp/:id*'],
};

const CRAWLER_PATTERN =
  /(facebookexternalhit|Facebot|Twitterbot|LinkedInBot|Slackbot|TelegramBot|WhatsApp|Discordbot|kakaotalk-scrap|KAKAOTALK|Line|Daum|NaverBot|Yeti|Pinterest|redditbot|Applebot|bingbot|Googlebot)/i;

const BASE_URL = 'https://itsmyturn.app';

interface ProductMeta {
  id: string;
  title: string;
  artist: string | null;
  cover: string | null;
  /** 현재가로 볼 수 있는(isCurrentPrice) 국내 offer 중 최저가와 그 개수 */
  lowestPrice: number | null;
  offerCount: number;
  /**
   * lowestPrice가 없는 이유를 구분한다.
   * none: 판매처 없음 / outdated: 국내 판매처는 있으나 가격이 오래됨
   * overseas: 해외 판매처만 있음 / unknown: 조회 실패
   */
  offerState: 'current' | 'outdated' | 'overseas' | 'none' | 'unknown';
  releaseDate: string | null;
  label: string | null;
  genres: string[];
  styles: string[];
  trackList: Array<{ position?: string; title?: string; duration?: string }>;
  description: string | null;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatKrw(value: number): string {
  return new Intl.NumberFormat('ko-KR').format(value) + '원';
}

/**
 * not-found: 조회에 성공했고 그 상품이 없다 → 410
 * error: 키 누락·DB 장애 등으로 존재 여부를 모른다 → 절대 410을 주면 안 된다
 */
export type ProductLookup =
  | { status: 'found'; product: ProductMeta }
  | { status: 'not-found' }
  | { status: 'error'; reason: string };

const LOOKUP_TIMEOUT_MS = 5000;

export async function fetchProduct(id: string): Promise<ProductLookup> {
  const supabaseUrl = (
    process.env.VITE_SUPABASE_URL ||
    process.env.SUPABASE_URL ||
    ''
  ).trim();
  const supabaseKey = (
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    process.env.VITE_SUPABASE_SERVICE_ROLE_KEY ||
    process.env.VITE_SUPABASE_ANON_KEY ||
    ''
  ).trim();

  if (!supabaseUrl || !supabaseKey) return { status: 'error', reason: 'missing Supabase env' };

  const query = (path: string) =>
    fetch(`${supabaseUrl}/rest/v1/${path}`, {
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    });

  try {
    const productRes = await query(
      `lp_products?id=eq.${encodeURIComponent(id)}&select=id,title,artist,cover,release_date,label,genres,styles,track_list,description`
    );
    if (!productRes.ok) {
      const body = (await productRes.json().catch(() => null)) as { code?: string } | null;
      // 22P02: id가 UUID 형식이 아님 → 그런 상품은 있을 수 없다
      if (productRes.status === 400 && body?.code === '22P02') return { status: 'not-found' };
      return { status: 'error', reason: `lp_products HTTP ${productRes.status}` };
    }
    const products = (await productRes.json()) as Array<{
      id: string;
      title: string;
      artist: string | null;
      cover: string | null;
      release_date: string | null;
      label: string | null;
      genres: string[] | null;
      styles: string[] | null;
      track_list: Array<{ position?: string; title?: string; duration?: string }> | null;
      description: string | null;
    }>;
    const product = products[0];
    if (!product) {
      // RLS 변경이나 엉뚱한 DB 연결도 "성공 + 0행"으로 보인다.
      // 테이블에서 다른 상품이 읽힐 때만 정말 없는 것으로 판단한다.
      const probeRes = await query('lp_products?select=id&limit=1');
      const probe = probeRes.ok ? ((await probeRes.json()) as unknown[]) : [];
      return probe.length > 0
        ? { status: 'not-found' }
        : { status: 'error', reason: 'lp_products unreadable or empty' };
    }

    const offersRes = await query(
      `lp_offers?product_id=eq.${encodeURIComponent(id)}&select=base_price,shipping_fee,is_stock_available,channel_id,last_checked`
    ).catch(() => null);
    let lowestPrice: number | null = null;
    let offerCount = 0;
    let offerState: ProductMeta['offerState'] = 'unknown';
    if (offersRes?.ok) {
      const offers = (await offersRes.json()) as Array<{
        base_price: number | null;
        shipping_fee: number | null;
        is_stock_available: boolean | null;
        channel_id: string | null;
        last_checked: string | null;
      }>;
      const available = offers.filter((o) => o.is_stock_available !== false && o.base_price);
      const domestic = available.filter((o) => !isOverseasChannel(o.channel_id));
      const current = domestic.filter((o) => isCurrentPrice(o));
      offerCount = current.length;
      offerState =
        current.length > 0 ? 'current'
        : domestic.length > 0 ? 'outdated'
        : available.length > 0 ? 'overseas'
        : 'none';
      if (current.length > 0) {
        lowestPrice = Math.min(
          ...current.map((o) => (o.base_price || 0) + (o.shipping_fee || 0))
        );
      }
    }

    return {
      status: 'found',
      product: {
        id: product.id,
        title: product.title,
        artist: product.artist,
        cover: product.cover,
        lowestPrice,
        offerCount,
        offerState,
        releaseDate: product.release_date,
        label: product.label,
        genres: product.genres || [],
        styles: product.styles || [],
        trackList: product.track_list || [],
        description: product.description,
      },
    };
  } catch (error) {
    return { status: 'error', reason: error instanceof Error ? error.message : String(error) };
  }
}

function buildBodyContent(product: ProductMeta, url: string): string {
  const fullTitle = product.artist
    ? `${product.artist} - ${product.title}`
    : product.title;

  const subtitle = [
    product.releaseDate,
    product.label,
    ...(product.genres || []),
  ].filter(Boolean).join(' · ');

  const tracksHtml = (product.trackList || [])
    .filter((t) => t && (t.title || t.position))
    .slice(0, 50)
    .map((t) => {
      const pos = t.position ? `${escapeHtml(t.position)}. ` : '';
      const dur = t.duration ? ` <span>(${escapeHtml(t.duration)})</span>` : '';
      return `<li>${pos}${escapeHtml(t.title || '')}${dur}</li>`;
    })
    .join('');

  const descHtml = product.description
    ? `<section><h2>앨범 소개</h2><p>${escapeHtml(product.description).slice(0, 2000)}</p></section>`
    : '';

  const priceHtml = product.lowestPrice
    ? `<p><strong>최저가: ${formatKrw(product.lowestPrice)}</strong> · ${product.offerCount}개 판매처 비교</p>`
    : {
        current: '',
        outdated: '<p>최근 확인된 가격이 없습니다. 판매처에서 현재 가격을 확인해 주세요.</p>',
        overseas: '<p>현재 확인된 국내 판매 가격이 없습니다. 해외 구매 정보는 상품 화면에서 확인해 주세요.</p>',
        none: '<p>현재 등록된 판매처가 없습니다.</p>',
        unknown: '',
      }[product.offerState];

  const coverHtml = product.cover
    ? `<img src="${escapeHtml(product.cover)}" alt="${escapeHtml(fullTitle)} 앨범 커버" width="400" height="400" />`
    : '';

  return `
<main>
  <article>
    <header>
      <h1>${escapeHtml(fullTitle)}</h1>
      ${subtitle ? `<p>${escapeHtml(subtitle)}</p>` : ''}
    </header>
    ${coverHtml}
    ${priceHtml}
    ${tracksHtml ? `<section><h2>수록곡</h2><ol>${tracksHtml}</ol></section>` : ''}
    ${descHtml}
    <p><a href="${escapeHtml(url)}">${escapeHtml(fullTitle)} LP 최저가 비교</a></p>
  </article>
</main>`.trim();
}

function buildJsonLd(product: ProductMeta, url: string): string {
  const name = product.artist ? `${product.artist} - ${product.title}` : product.title;
  const offers = product.lowestPrice
    ? {
        '@type': 'AggregateOffer',
        lowPrice: product.lowestPrice,
        priceCurrency: 'KRW',
        offerCount: product.offerCount,
        availability: 'https://schema.org/InStock',
      }
    : undefined;
  const data: Record<string, unknown> = {
    '@context': 'https://schema.org',
    '@type': 'MusicAlbum',
    name,
    url,
    byArtist: product.artist ? { '@type': 'MusicGroup', name: product.artist } : undefined,
    image: product.cover || undefined,
    datePublished: product.releaseDate || undefined,
    recordLabel: product.label || undefined,
    genre: product.genres.length ? product.genres : undefined,
    numTracks: product.trackList.length || undefined,
    offers,
  };
  // undefined 제거
  Object.keys(data).forEach((k) => data[k] === undefined && delete data[k]);
  return `<script type="application/ld+json">${JSON.stringify(data)}</script>`;
}

function buildNotFoundHtml(url: string): string {
  return `<!doctype html>
<html lang="ko">
<head>
  <meta charset="utf-8" />
  <title>페이지를 찾을 수 없습니다 | it's my turn</title>
  <meta name="robots" content="noindex" />
  <link rel="canonical" href="https://itsmyturn.app/market" />
</head>
<body>
  <main>
    <h1>이 LP는 더 이상 제공되지 않습니다</h1>
    <p>요청하신 페이지(${escapeHtml(url)})는 삭제되었거나 잘못된 주소입니다.</p>
    <p><a href="https://itsmyturn.app/market">전체 LP 둘러보기</a></p>
  </main>
</body>
</html>`;
}

function buildMetaTags(product: ProductMeta, url: string): string {
  const ogTitle = product.artist
    ? `${product.artist} - ${product.title}`
    : product.title;
  const pageTitle = `${ogTitle} | it's my turn`;
  const description = product.lowestPrice
    ? `It's My Turn 최저가 ${formatKrw(product.lowestPrice)}`
    : `It's My Turn · LP 가격 비교`;

  const ogImage = `${BASE_URL}/og-image.jpg`;
  const fallbackImage = ogImage;

  return `
    <meta property="og:title" content="${escapeHtml(ogTitle)}" data-dynamic="1" />
    <meta property="og:description" content="${escapeHtml(description)}" data-dynamic="1" />
    <meta property="og:type" content="product" data-dynamic="1" />
    <meta property="og:url" content="${escapeHtml(url)}" data-dynamic="1" />
    <meta property="og:image" content="${escapeHtml(ogImage)}" data-dynamic="1" />
    <meta property="og:image:secure_url" content="${escapeHtml(ogImage)}" data-dynamic="1" />
    <meta property="og:image:width" content="1200" data-dynamic="1" />
    <meta property="og:image:height" content="630" data-dynamic="1" />
    <meta property="og:image:alt" content="${escapeHtml(ogTitle)}" data-dynamic="1" />
    <meta property="og:site_name" content="It's My Turn" data-dynamic="1" />
    <meta property="og:locale" content="ko_KR" data-dynamic="1" />
    <meta name="twitter:card" content="summary_large_image" data-dynamic="1" />
    <meta name="twitter:title" content="${escapeHtml(ogTitle)}" data-dynamic="1" />
    <meta name="twitter:description" content="${escapeHtml(description)}" data-dynamic="1" />
    <meta name="twitter:image" content="${escapeHtml(ogImage)}" data-dynamic="1" />
    <meta name="twitter:image:alt" content="${escapeHtml(ogTitle)}" data-dynamic="1" />
    <meta property="og:image:fallback" content="${escapeHtml(fallbackImage)}" data-dynamic="1" />
    <title>${escapeHtml(pageTitle)}</title>
  `.trim();
}

export default async function middleware(request: Request) {
  const userAgent = request.headers.get('user-agent') || '';
  if (!CRAWLER_PATTERN.test(userAgent)) {
    return next();
  }

  const url = new URL(request.url);
  const match = url.pathname.match(/^\/market\/lp\/([^/?#]+)/);
  if (!match) return next();

  let productId = match[1];
  try {
    productId = decodeURIComponent(productId);
  } catch {
    // 깨진 퍼센트 인코딩 — 원문 그대로 조회한다
  }
  const lookup = await fetchProduct(productId);

  // 존재 여부를 모름 → 캐시 없는 503. 봇은 색인을 유지한 채 나중에 다시 온다.
  if (lookup.status === 'error') {
    console.error(`[middleware] 상품 조회 실패 (${productId}): ${lookup.reason}`);
    return new Response('Service Unavailable', {
      status: 503,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'Retry-After': '600',
        'x-og-injected': 'error',
      },
    });
  }

  // 조회에 성공했고 정말 없는 LP → 봇에게 410 Gone (영구 삭제 신호로 색인 제거)
  if (lookup.status === 'not-found') {
    return new Response(buildNotFoundHtml(url.toString()), {
      status: 410,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'public, max-age=0, s-maxage=86400',
        'x-og-injected': 'gone',
      },
    });
  }

  const { product } = lookup;

  const htmlRes = await fetch(new URL('/index.html', url.origin), {
    headers: { 'x-middleware-request': '1' },
  });

  if (!htmlRes.ok) return next();

  let html = await htmlRes.text();
  const metaTags = buildMetaTags(product, url.toString());
  const canonical = `<link rel="canonical" href="${escapeHtml(url.toString())}" data-dynamic="1" />`;
  const jsonLd = buildJsonLd(product, url.toString());
  const bodyContent = buildBodyContent(product, url.toString());

  html = html.replace(
    /<meta\s+property="og:(title|description|type|url|image|image:secure_url|image:width|image:height|image:alt|site_name|locale)"[^>]*>/gi,
    ''
  );
  html = html.replace(
    /<meta\s+name="twitter:(card|title|description|image|image:alt)"[^>]*>/gi,
    ''
  );
  html = html.replace(/<title>[^<]*<\/title>/i, '');
  html = html.replace(/<link\s+rel="canonical"[^>]*>/gi, '');

  // <head> 에 메타+canonical+JSON-LD 삽입
  html = html.replace('</head>', `${metaTags}\n${canonical}\n${jsonLd}\n</head>`);

  // <div id="root"></div> 안에 봇용 본문 주입 — 실유저는 SPA가 즉시 덮어씀
  html = html.replace(
    /<div\s+id="root"\s*>\s*<\/div>/i,
    `<div id="root">${bodyContent}</div>`
  );

  return new Response(html, {
    status: 200,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': product.offerState === 'unknown'
        ? 'no-store'
        : 'public, max-age=0, s-maxage=300, stale-while-revalidate=3600',
      'x-og-injected': '1',
    },
  });
}
