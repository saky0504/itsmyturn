import { useCallback } from 'react';
import { isNativeApp } from '../lib/platform';

// 네이티브 앱에서만 Capacitor 플러그인을 동적으로 불러온다.
// 웹에서는 플러그인 코드가 로드되지 않으므로 웹 번들/빌드에 영향이 없다.
const plugins = () => import('../lib/capacitor-plugins');

export function useNativeFeatures() {
    const hapticMedium = useCallback(async () => {
        if (!isNativeApp()) return;
        (await plugins()).hapticMedium();
    }, []);

    const hapticHeavy = useCallback(async () => {
        if (!isNativeApp()) return;
        (await plugins()).hapticHeavy();
    }, []);

    // 푸시는 APNs/Firebase 설정이 없어 아직 켜지 않는다 (권한 팝업만 뜨고 동작하지 않으면 심사 감점).
    const initPushNotifications = useCallback(async () => {}, []);

    const initAppStateListeners = useCallback(() => {}, []);

    const requestReview = useCallback(async () => {
        if (!isNativeApp()) return;
        (await plugins()).requestReview();
    }, []);

    const isNativePlatform = useCallback(() => isNativeApp(), []);

    const openInAppBrowser = useCallback(async (url: string) => {
        if (isNativeApp()) {
            (await plugins()).openInAppBrowser(url);
            return;
        }
        window.open(url, '_blank', 'noopener,noreferrer');
    }, []);

    return {
        hapticMedium,
        hapticHeavy,
        initPushNotifications,
        initAppStateListeners,
        requestReview,
        isNativePlatform,
        openInAppBrowser
    };
}
