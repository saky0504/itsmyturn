import { useEffect, useState } from 'react';
import { webUrl } from '../lib/platform';
import type { OverseasOffer } from '../lib/offerRules';

interface OverseasResult {
  offers: OverseasOffer[];
  isLoading: boolean;
  checkedAt: Date | null;
}

const EMPTY: OverseasResult = { offers: [], isLoading: false, checkedAt: null };

/**
 * 상품 상세를 연 순간에만 해외 가격을 조회한다. 결과는 이 화면의 상태로만 둔다(저장·캐시 금지).
 * 실패하면 조용히 비운다. refreshKey 가 바뀌면 다시 조회한다.
 */
export function useOverseasOffers(artist: string | undefined, title: string | undefined, refreshKey: number): OverseasResult {
  const [result, setResult] = useState<OverseasResult>(EMPTY);

  useEffect(() => {
    if (!artist || !title) {
      setResult(EMPTY);
      return;
    }
    const controller = new AbortController();
    setResult({ ...EMPTY, isLoading: true });

    fetch(webUrl('/api/search-prices'), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'overseas', artist, title }),
      signal: controller.signal,
    })
      .then(res => (res.ok ? res.json() : { offers: [] }))
      .then(data => {
        if (controller.signal.aborted) return;
        setResult({ offers: Array.isArray(data?.offers) ? data.offers : [], isLoading: false, checkedAt: new Date() });
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult(EMPTY);
      });

    return () => controller.abort();
  }, [artist, title, refreshKey]);

  return result;
}
