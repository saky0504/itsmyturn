import { useCallback } from 'react';
import { isNativeApp } from '../lib/platform';

// Capacitor 플러그인은 앱에서만 불러온다. 웹에서는 이 청크가 로드되지 않는다.
const plugins = () => import('../lib/capacitor-plugins');

export function useNativeFeatures() {
    // 햅틱은 기다리지 않는다. 호출부가 await 하므로 기다리면 재생 버튼 반응이 늦어진다.
    const hapticMedium = useCallback(async () => {
        if (isNativeApp()) void plugins().then(p => p.hapticMedium());
    }, []);

    const hapticHeavy = useCallback(async () => {
        if (isNativeApp()) void plugins().then(p => p.hapticHeavy());
    }, []);

    const requestReview = useCallback(async () => {
        if (isNativeApp()) await (await plugins()).requestReview();
    }, []);

    const openInAppBrowser = useCallback(async (url: string) => {
        if (isNativeApp()) {
            await (await plugins()).openInAppBrowser(url);
            return;
        }
        window.open(url, '_blank', 'noopener,noreferrer');
    }, []);

    return { hapticMedium, hapticHeavy, requestReview, openInAppBrowser };
}
