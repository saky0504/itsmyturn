// 앱에서만 쓰는 Capacitor 플러그인 래퍼. useNativeFeatures 가 동적으로 불러온다.
import { Haptics, ImpactStyle } from '@capacitor/haptics';
import { Preferences } from '@capacitor/preferences';
import { InAppReview } from '@capacitor-community/in-app-review';
import { Browser } from '@capacitor/browser';

const haptic = async (style: ImpactStyle) => {
  try {
    await Haptics.impact({ style });
  } catch (error) {
    console.warn('Haptic feedback not available:', error);
  }
};

export const hapticMedium = () => haptic(ImpactStyle.Medium);
export const hapticHeavy = () => haptic(ImpactStyle.Heavy);

const REVIEW_REQUEST_KEY = 'lastReviewRequestDate';
const REVIEW_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;

/** 스토어 평가 요청. 7일에 한 번까지만 요청하고, 실제 표시 여부는 OS 가 정한다. */
export const requestReview = async () => {
  try {
    const { value } = await Preferences.get({ key: REVIEW_REQUEST_KEY });
    if (value && Date.now() - new Date(value).getTime() < REVIEW_INTERVAL_MS) return;
    await Preferences.set({ key: REVIEW_REQUEST_KEY, value: new Date().toISOString() });
    await InAppReview.requestReview();
  } catch (error) {
    console.error('Review request failed:', error);
  }
};

export const openInAppBrowser = async (url: string) => {
  try {
    await Browser.open({ url });
  } catch (error) {
    console.error('Browser open failed:', error);
  }
};
