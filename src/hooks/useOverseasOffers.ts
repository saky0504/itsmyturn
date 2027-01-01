import { useCallback, useEffect, useRef, useState } from 'react';
import { isAutomatedBrowser } from '../lib/bot-ua';
import { webUrl } from '../lib/platform';
import type { OverseasOffer } from '../lib/offerRules';
import type { PriceOffer } from './useOnDemandPriceSearch';

interface OverseasResult {
  status: 'idle' | 'loading' | 'done' | 'error';
  offers: OverseasOffer[];
  discogsOffers: PriceOffer[];
  checkedAt: Date | null;
}

const IDLE: OverseasResult = { status: 'idle', offers: [], discogsOffers: [], checkedAt: null };

/**
 * 사용자가 해외 가격을 펼쳤을 때만 조회한다. 결과는 이 화면의 상태로만 둔다(저장·캐시 금지).
 * 화면을 떠나면 진행 중인 요청을 취소한다.
 */
export function useOverseasOffers() {
  const [result, setResult] = useState<OverseasResult>(IDLE);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => () => controllerRef.current?.abort(), []);

  const load = useCallback(async (album: { artist: string; title: string; discogsId?: string }) => {
    // 봇·자동화 브라우저는 조회를 유발하지 않는다
    if (isAutomatedBrowser()) return;

    controllerRef.current?.abort();
    const controller = new AbortController();
    controllerRef.current = controller;
    setResult({ ...IDLE, status: 'loading' });

    try {
      const res = await fetch(webUrl('/api/search-prices'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'overseas', ...album }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      if (controller.signal.aborted) return;
      setResult({
        status: data.failed ? 'error' : 'done',
        offers: data.offers ?? [],
        discogsOffers: data.discogsOffers ?? [],
        checkedAt: new Date(),
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      console.error('[해외 가격] 조회 실패:', err);
      setResult({ ...IDLE, status: 'error' });
    }
  }, []);

  return { ...result, load };
}
