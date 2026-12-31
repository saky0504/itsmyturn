import { ChevronDown } from 'lucide-react';
import { formatCurrency, type LpOffer } from '../../data/lpMarket';
import { vendorLabel } from '../../lib/offerRules';

const formatDate = (lastChecked: string) =>
  lastChecked ? `${new Date(lastChecked).toLocaleDateString('ko-KR')} 확인` : '확인 날짜 없음';

export function StaleOffers({ offers }: { offers: LpOffer[] }) {
  if (offers.length === 0) return null;
  return (
    <details className="group rounded-xl border border-border bg-card">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 md:px-6 text-sm font-medium text-muted-foreground [&::-webkit-details-marker]:hidden">
        <span>확인된 지 오래된 가격 ({offers.length})</span>
        <ChevronDown className="w-4 h-4 transition-transform group-open:rotate-180" />
      </summary>
      <div className="border-t border-border">
        <p className="px-4 py-3 md:px-6 text-xs text-muted-foreground">
          지금 가격·재고와 다를 수 있어 최저가 계산에서 제외했습니다.
        </p>
        <ul className="divide-y divide-border">
          {offers.map(offer => (
            <li key={offer.id}>
              <a
                href={offer.url}
                target="_blank"
                rel="noopener"
                className="flex items-center justify-between gap-3 px-4 py-3 md:px-6 text-sm hover:bg-muted/30 transition-colors"
              >
                <span className="min-w-0">
                  <span className="text-foreground">{vendorLabel(offer.vendorName)}</span>
                  {offer.badge === 'used' && <span className="ml-2 text-xs text-muted-foreground">중고</span>}
                  <span className="block text-xs text-muted-foreground mt-0.5">{formatDate(offer.lastChecked)}</span>
                </span>
                <span className="shrink-0 text-muted-foreground">{formatCurrency(offer.basePrice)}</span>
              </a>
            </li>
          ))}
        </ul>
      </div>
    </details>
  );
}
