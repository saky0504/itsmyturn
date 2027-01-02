// 환율 캐시 (통화별 1시간). ECB 고시 환율이라 결제 환율과는 다르다.
const fxCache = new Map<string, { rate: number; ts: number }>();
const FX_TTL_MS = 60 * 60 * 1000;

export async function getKrwRate(currency: string, timeoutMs = 5000): Promise<number | null> {
  if (currency === 'KRW') return 1;
  const cached = fxCache.get(currency);
  if (cached && Date.now() - cached.ts < FX_TTL_MS) return cached.rate;

  try {
    const res = await fetch(`https://api.frankfurter.dev/v1/latest?base=${currency}&symbols=KRW`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) {
      console.error(`[가격 검색 API] ❌ 환율 조회 HTTP ${res.status} (${currency})`);
      return cached?.rate ?? null;
    }
    const data = await res.json();
    const rate = data?.rates?.KRW;
    if (typeof rate !== 'number' || rate <= 0) return cached?.rate ?? null;
    fxCache.set(currency, { rate, ts: Date.now() });
    return rate;
  } catch {
    return cached?.rate ?? null;
  }
}
