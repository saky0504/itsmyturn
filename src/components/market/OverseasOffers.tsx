import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { formatCurrency, type LpOffer } from '../../data/lpMarket';
import { useOverseasOffers } from '../../hooks/useOverseasOffers';
import { needsDiscogsSearch, sortOverseasOffers, type OverseasOffer } from '../../lib/offerRules';

const formatLocal = (price: number, currency: string) =>
  new Intl.NumberFormat('ko-KR', { style: 'currency', currency, currencyDisplay: 'code' }).format(price);

type DiscogsOffer = Pick<LpOffer, 'vendorName' | 'shippingPolicy' | 'url' | 'basePrice'> & { badge?: string };

/** Discogs 는 최저가만 알려주고 한국 배송비는 주지 않는다 */
const fromDiscogs = (offer: DiscogsOffer): OverseasOffer => ({
  seller: offer.vendorName,
  title: offer.shippingPolicy.match(/판매 \d+건/)?.[0] ?? '',
  url: offer.url,
  isUsed: offer.badge === 'used',
  price: offer.basePrice,
  currency: 'KRW',
  priceKrw: offer.basePrice,
  shippingKrw: null,
  totalKrw: null,
});

const shippingText = (offer: OverseasOffer) =>
  offer.shippingKrw === null ? '배송비 미확인' : offer.shippingKrw === 0 ? '무료배송' : formatCurrency(offer.shippingKrw);

const priceText = (offer: OverseasOffer) =>
  offer.priceKrw === null ? formatLocal(offer.price, offer.currency) : formatCurrency(offer.priceKrw);

function UsedBadge() {
  return (
    <span className="shrink-0 inline-flex items-center px-2 py-0.5 rounded text-[11px] font-medium bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400">
      중고
    </span>
  );
}

function LocalPrice({ offer }: { offer: OverseasOffer }) {
  if (offer.currency === 'KRW' || offer.priceKrw === null) return null;
  return <div className="text-xs text-muted-foreground mt-0.5">{formatLocal(offer.price, offer.currency)}</div>;
}

interface OverseasOffersProps {
  artist: string;
  title: string;
  discogsId: string | null;
  /** 저장돼 있는 Discogs 가격 (보여줄 수 있는 시간 안의 것만) */
  storedDiscogsOffers: LpOffer[];
}

/** 접어 두었다가 사용자가 펼칠 때 한 번만 조회한다. 상품이 바뀌면 key 로 새로 만든다. */
export function OverseasOffers({ artist, title, discogsId, storedDiscogsOffers }: OverseasOffersProps) {
  const [isOpen, setIsOpen] = useState(false);
  const { status, offers, discogsOffers: loadedDiscogsOffers, checkedAt, load } = useOverseasOffers();

  const loadOffers = () =>
    load({ artist, title, discogsId: discogsId && needsDiscogsSearch(storedDiscogsOffers) ? discogsId : undefined });

  const toggle = () => {
    if (!isOpen && status === 'idle') loadOffers();
    setIsOpen(!isOpen);
  };

  const discogsOffers: DiscogsOffer[] = loadedDiscogsOffers.length > 0 ? loadedDiscogsOffers : storedDiscogsOffers;
  const rows = status === 'loading' ? [] : sortOverseasOffers([...offers, ...discogsOffers.map(fromDiscogs)]);

  return (
    <section className="space-y-6">
      <div className="flex items-center justify-between gap-3 border-b border-border pb-6">
        <h2 className="text-xl font-bold text-foreground">
          해외 구매
          {isOpen && rows.length > 0 && (
            <span className="text-sm font-normal text-muted-foreground ml-2">({rows.length}개 판매처)</span>
          )}
        </h2>
        <button
          type="button"
          onClick={toggle}
          aria-expanded={isOpen}
          className="shrink-0 flex items-center gap-1.5 rounded-full border border-border/60 bg-card/60 px-2.5 py-1.5 text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted hover:border-border transition-all duration-200 shadow-sm"
        >
          <span>{isOpen ? '접기' : '해외 가격 보기'}</span>
          <ChevronDown className={`w-3 h-3 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
        </button>
      </div>

      {isOpen && status === 'error' && (
        <p className="text-center text-sm text-muted-foreground">
          일부 해외 가격을 확인하지 못했습니다.{' '}
          <button type="button" onClick={loadOffers} className="underline hover:text-foreground">다시 시도</button>
        </p>
      )}

      {!isOpen ? null : rows.length === 0 ? (
        status !== 'error' && (
          <p className="text-center py-8 text-sm text-muted-foreground">
            {status === 'loading' ? '해외 판매처 확인 중...' : '현재 확인된 해외 판매 가격이 없습니다.'}
          </p>
        )
      ) : (
        <>
          {/* 데스크탑 테이블 */}
          <div className="hidden md:block overflow-hidden rounded-xl border border-border">
            <table className="w-full table-fixed text-sm text-foreground">
              <thead className="bg-muted/50 text-xs uppercase tracking-wider text-muted-foreground font-semibold">
                <tr>
                  <th className="w-[46%] px-6 py-4 text-left">판매처</th>
                  <th className="px-6 py-4 text-right">상품가</th>
                  <th className="px-6 py-4 text-right">한국 배송비</th>
                  <th className="px-6 py-4 text-right">예상 합계</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border bg-card">
                {rows.map(offer => (
                  <tr key={offer.url} className="hover:bg-muted/30 transition-colors duration-200 group">
                    <td className="px-6 py-4">
                      <a href={offer.url} target="_blank" rel="noopener" className="flex items-center justify-between gap-3">
                        <span className="min-w-0">
                          <span className="block text-base font-semibold text-foreground group-hover:text-primary transition-colors">{offer.seller}</span>
                          <span className="block truncate text-xs text-muted-foreground mt-0.5">{offer.title}</span>
                        </span>
                        {offer.isUsed && <UsedBadge />}
                      </a>
                    </td>
                    <td className="px-6 py-4 text-right">
                      <div className="font-medium">{priceText(offer)}</div>
                      <LocalPrice offer={offer} />
                    </td>
                    <td className={`px-6 py-4 text-right ${offer.shippingKrw === null ? 'text-muted-foreground' : 'font-medium'}`}>
                      {shippingText(offer)}
                    </td>
                    <td className="px-6 py-4 text-right">
                      {offer.totalKrw !== null ? (
                        <span className="text-lg font-bold text-primary">{formatCurrency(offer.totalKrw)}</span>
                      ) : (
                        <span className="text-muted-foreground" aria-label="합계 알 수 없음">–</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* 모바일 카드 */}
          <div className="md:hidden space-y-4">
            {rows.map(offer => (
              <a
                key={offer.url}
                href={offer.url}
                target="_blank"
                rel="noopener"
                className="block rounded-xl border border-border bg-card p-4 space-y-3 active:scale-[0.99] transition-transform duration-200 shadow-sm"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-base font-bold text-foreground leading-tight">{offer.seller}</div>
                    <div className="truncate text-xs text-muted-foreground mt-1">{offer.title}</div>
                  </div>
                  {offer.isUsed && <UsedBadge />}
                </div>
                <div className="flex items-end justify-between gap-3 pt-3 border-t border-border/60">
                  <div>
                    <div className="text-[11px] font-medium text-muted-foreground mb-0.5">
                      {offer.totalKrw !== null ? '예상 합계' : '상품가'}
                    </div>
                    <div className="text-2xl font-bold text-foreground tracking-tight leading-none">
                      {offer.totalKrw !== null ? formatCurrency(offer.totalKrw) : priceText(offer)}
                    </div>
                    {offer.totalKrw === null && <LocalPrice offer={offer} />}
                  </div>
                  <div className="text-xs text-muted-foreground text-right space-y-1">
                    {offer.totalKrw !== null && (
                      <div>
                        상품가 {priceText(offer)}
                        <LocalPrice offer={offer} />
                      </div>
                    )}
                    <div>{offer.shippingKrw ? `배송비 ${shippingText(offer)}` : shippingText(offer)}</div>
                  </div>
                </div>
              </a>
            ))}
          </div>

          <ul className="space-y-1 text-xs leading-relaxed text-muted-foreground">
            {checkedAt && offers.length > 0 && (
              <li>{checkedAt.toLocaleTimeString('ko-KR', { hour: '2-digit', minute: '2-digit' })}에 조회한 가격입니다.</li>
            )}
            <li>환율 기준 환산가이며 결제액은 다를 수 있습니다. 배송비는 예상치이며 결제 단계에서 확정됩니다.</li>
            <li>수입 시 관부가세가 붙을 수 있습니다.</li>
            {offers.length > 0 && <li>해외 판매처 상품 정보: Shopify Catalog</li>}
            {discogsOffers.length > 0 && (
              <li>
                가격 정보 출처:{' '}
                <a href={discogsOffers[0].url} target="_blank" rel="noopener" className="underline">Discogs</a>
              </li>
            )}
          </ul>
        </>
      )}
    </section>
  );
}
