# iOS 앱 빌드·출시 설정

> Mac 에서 Archive·업로드하는 순서: [IOS_ARCHIVE_RUNBOOK.md](./IOS_ARCHIVE_RUNBOOK.md)

`ios/` 는 Capacitor 8 템플릿(CocoaPods, UIScene 방식)으로 만든 프로젝트다. 웹 빌드 결과(`dist`)를 앱 안에 담아 실행한다.

## 1. Mac 에서 빌드

필요한 것: Xcode 26 또는 27, Node 22 이상, CocoaPods(`brew install cocoapods`). 앱은 iOS 15 이상에서 실행된다.

- Xcode 25 이하는 쓸 수 없다. Capacitor 8 과 App Store 업로드 모두 Xcode 26 이상을 요구한다.
- Xcode 27(iOS 27 SDK)로 빌드한 앱은 UIScene 방식이 아니면 실행되지 않는다. 그래서 `SceneDelegate.swift` 와
  Info.plist 의 `UIApplicationSceneManifest` 가 필요하다. 지우지 않는다.
- CocoaPods 를 쓰는 이유: `@capacitor-community/apple-sign-in` 7.1.0 의 SPM 설정이 Capacitor 7 에 고정되어 있다.

```bash
npm ci
# .env.local 에 VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY 가 있어야 한다 (없으면 로그인·데이터가 동작하지 않는다)
# VITE_ADMIN_PASSWORD, VITE_DISCOGS_TOKEN, VITE_SUPABASE_SERVICE_ROLE_KEY 는 .env.local 과 .env 에서 빼고 빌드한다
npm run ios:sync      # 웹 빌드 → ios 로 복사 → pod install
npx cap open ios      # 반드시 App.xcworkspace 로 연다
```

Xcode: App 타깃 → Signing & Capabilities → Team 선택 → 실기기 실행 → Product > Archive.
업로드할 때마다 `CURRENT_PROJECT_VERSION`(빌드 번호)을 올린다.

`cap sync` 뒤에는 `scripts/clean-native-web-assets.mjs` 가 자동 실행되어 관리자 화면 등 웹 전용 파일을 빼고,
서버용 키가 번들에 섞였으면 중단한다. (서버용 키는 `VITE_` 로 시작하면 번들에 들어갈 수 있다)

## 2. 번들 ID (미확정)

`ios/App/AppConfig.xcconfig` 의 `APP_BUNDLE_ID` **한 줄만** 바꾼다. 현재 값은 `com.vinylplayer.app`.
Xcode 의 Signing & Capabilities 화면에서 고치면 타깃 설정이 이 값을 덮어쓰므로 쓰지 않는다.

- `capacitor.config.ts` 의 `appId` 와 Android `applicationId` 는 Android 용이라 바꾸지 않는다.
- `npx cap add ios` 를 다시 실행하면 이 설정이 사라진다. `cap sync` 는 건드리지 않는다.

저장소 밖에서 같은 값으로 맞출 곳: Apple Developer 의 App ID, App Store Connect 의 앱,
Supabase Apple provider 의 Client IDs, Vercel 환경변수 `APPLE_CLIENT_ID`.

## 3. 외부 설정

| 곳 | 할 일 |
|---|---|
| Supabase → Authentication → URL Configuration | Redirect URLs 에 `itsmyturn://auth/callback` 추가 |
| Supabase → Authentication → Providers → Apple | 켜고 Client IDs 에 번들 ID 입력. 네이티브 로그인만 쓰므로 Services ID 와 Secret Key 는 필요 없다 |
| Supabase → SQL Editor | `supabase/migrations/20261231000000_account_delete_and_comment_reports.sql` 적용 |
| Apple Developer → Identifiers | App ID 에 Sign in with Apple 켜기 |
| Apple Developer → Keys | Sign in with Apple 키(.p8) 발급. 계정 삭제 시 토큰 취소에만 쓴다 |
| Vercel 환경변수 | `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY`(.p8 내용), `APPLE_CLIENT_ID`(번들 ID) |
| Google Cloud OAuth | 변경 없음. 기존 웹 클라이언트와 Supabase 콜백 주소를 그대로 쓴다 |

## 4. 로그인 구조

- **Google**: 앱 웹뷰에서는 막히므로 시스템 브라우저로 열고 `itsmyturn://auth/callback?code=...` 로 돌아온다(PKCE).
  iOS 는 이 주소를 `SceneDelegate` 로 받아 Capacitor 의 `appUrlOpen` / `getLaunchUrl` 로 넘기고,
  `src/lib/auth.ts` 의 `completeNativeLogin` 이 처리한다.
- **Apple**: iOS 네이티브 시트로 받은 토큰을 `signInWithIdToken` 에 넘긴다. iOS 앱에서만 보인다.
- 웹은 기존 방식 그대로다.

## 5. 아이콘·스플래시

원본은 `resources/ios/icon.png`(1024×1024), `resources/ios/splash.png`(2732×2732).
바꾼 뒤 `npm run ios:assets` 를 실행한다.

## 6. 푸시 알림

APNs·Firebase 설정과 서버 발송이 없어 플러그인을 뺐다. 추가할 때는 `@capacitor/push-notifications` 설치,
`AppDelegate` 의 토큰 전달, Push Notifications capability, 토큰 저장·발송 서버를 함께 만든다.

## 7. Android 변경 사항

iOS 때문에 Capacitor 8 로 올리면서 Android 요구 버전도 바뀌었다. `applicationId` 는 그대로다.

- minSdk 24(Android 7.0), compileSdk·targetSdk 36, Android Gradle Plugin 8.13.0, Gradle 8.14.3
- Android Studio 2025.2.1 이상, JDK 21
- 평문(http) 통신 허용 설정을 제거했다. 앱이 쓰는 주소는 모두 https 다.
