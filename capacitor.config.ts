import type { CapacitorConfig } from '@capacitor/cli';

// server.* (cleartext, allowNavigation, androidScheme), allowMixedContent,
// webContentsDebuggingEnabled 는 일부러 두지 않는다.
//  - 앱은 번들된 dist 를 열고, 외부 통신은 전부 https 라서 평문/혼합 콘텐츠 허용이 필요 없다.
//  - allowNavigation 이 비어 있으면 외부 링크는 앱 웹뷰가 아니라 시스템 브라우저로 열린다.
//  - 웹뷰 디버깅은 Capacitor 가 디버그 빌드에서만 자동으로 켠다.
const config: CapacitorConfig = {
  // Android applicationId 와 같은 값. iOS 번들 ID 는 여기가 아니라 ios/App/AppConfig.xcconfig 에서 정한다.
  appId: 'com.vinylplayer.app',
  appName: "It's My Turn",
  webDir: 'dist',
  ios: {
    // 화면이 밝은 테마 하나뿐이라, 웹뷰가 뜨기 전 배경도 흰색으로 맞춘다.
    backgroundColor: '#ffffff',
  },
  android: {
    captureInput: true,
  },
};

export default config;
