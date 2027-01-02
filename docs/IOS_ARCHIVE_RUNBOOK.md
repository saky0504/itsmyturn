# iOS Archive·업로드 순서서

Mac 에서 위에서 아래로 실행한다. **코드는 고치지 않는다.** 빌드·서명·업로드만 한다. 배경 설명은 [IOS_APP_SETUP.md](./IOS_APP_SETUP.md).

> ## ⛔ 번들 ID 가 정해지기 전에는 Archive·업로드하지 않는다
> 현재 값은 `ios/App/AppConfig.xcconfig` 의 `APP_BUNDLE_ID = com.vinylplayer.app` 이고 **미정**이다.
> 소유자가 App Store Connect 를 확인해 `app.itsmyturn` 또는 현재 값 중에서 정한다.

표시: **[미검증]** = 문서를 쓴 환경이 Linux 라 돌려 보지 않았다.
이 문서의 Xcode·`pod`·`cap sync ios`·App Store Connect 단계는 **전부 Mac 에서 미검증**이다.

## 0. 번들 ID 가 정해지면 바꿀 곳

| 곳 | 값 | 누가 |
|---|---|---|
| `ios/App/AppConfig.xcconfig` → `APP_BUNDLE_ID` | 확정 ID. **iOS 에서 바꾸는 파일은 이것 하나** | 저장소에 커밋 (Mac 빌드 세션이 아닌 코드 작업에서) |
| Apple Developer → App ID | 확정 ID | 소유자 |
| App Store Connect → 앱의 번들 ID | 확정 ID | 소유자 |
| Supabase → Apple provider → Client IDs | 확정 ID | 소유자 |
| Vercel `APPLE_CLIENT_ID` (바꾸면 재배포) | 확정 ID | 소유자 |

확정 ID 가 현재 값 그대로면 파일은 바꾸지 않는다.

**바꾸지 않는 곳** (확정 ID 가 `app.itsmyturn` 이면 iOS 와 Android 의 ID 가 달라지는데, 의도된 상태다):

- `capacitor.config.ts` 의 `appId: 'com.vinylplayer.app'` — Android 용. iOS 번들 ID 는 여기서 읽지 않는다.
- `android/app/build.gradle` 의 `namespace`·`applicationId`
- `android/app/src/main/res/values/strings.xml` 의 `package_name`·`custom_url_scheme`
- `android/app/src/main/java/com/vinylplayer/app/MainActivity.java` 의 패키지
- `ios/App/App.xcodeproj/project.pbxproj` — `PRODUCT_BUNDLE_IDENTIFIER = "$(APP_BUNDLE_ID)"` 로 xcconfig 를 따른다.
- `ios/App/App/Info.plist` — URL 스킴 `itsmyturn` 은 번들 ID 와 무관하다.
- Xcode 의 Signing & Capabilities 에서 Bundle Identifier 를 **고치지 않는다** (타깃 설정이 xcconfig 를 덮어쓴다).
- `npx cap add ios` 를 **다시 실행하지 않는다** (설정이 사라진다).

값이 적힌 문서(바뀌면 같이 고칠 것): `README.md`, `docs/IOS_APP_SETUP.md`, 이 문서.

## 1. 시작 전 확인

### 1-1. 선행 조건

**A. 출시 빌드 (받을 브랜치: `main`)** — 순서대로:

- [ ] ① 보안 PR 2(`claude/fix-admin-secret-exposure`)가 `main` 에 병합·배포됨
      (PR 2 본문대로 Vercel 에 `ADMIN_PASSWORD` 등을 먼저 넣어야 한다)
- [ ] ② Supabase **운영** DB 에 `supabase/migrations/20261231000000_account_delete_and_comment_reports.sql` 적용
- [ ] ③ PR 1(`claude/hopeful-brown-h7lz51`) 병합, Vercel Production 배포 완료
- [ ] ④ Mac 에서 `main` 을 받는다

**B. PR 1 병합 전 시험 빌드 (받을 브랜치: `claude/hopeful-brown-h7lz51`)** — 업로드하지 않고 실기기 확인까지만:

- [ ] ②의 마이그레이션 적용 (안 하면 계정 삭제·댓글 신고가 실패한다)
- 앱은 운영 서버 `https://itsmyturn.app` 을 부른다. PR 1 이 배포되기 전에는 다음이 **정상적으로 실패**한다:
  - "LP 추가"(`/api/lp-submit`) — 앱 origin 의 CORS 허용이 없다
  - Apple 토큰 취소(`/api/apple-revoke`) — 엔드포인트가 없다. 계정 삭제 자체는 된다
- PR 2 가 반영되지 않은 상태에서는 빌드가 **모든 `VITE_` 값**을 번들에 넣는다. 3-2 를 반드시 통과시킨다.

### 1-2. 번들 ID

- [ ] 소유자가 번들 ID 를 확정했다 → `grep APP_BUNDLE_ID ios/App/AppConfig.xcconfig` 결과가 그 값이다 (3-1 뒤에 확인)
- [ ] 미확정이면 **3-8 까지만** 한다

### 1-3. 도구

```bash
node -v              # v22 이상 (@capacitor/cli 8.7.2 요구. package.json 에는 engines 가 없어 자동으로 막히지 않는다)
xcodebuild -version  # Xcode 26 또는 27
pod --version        # 버전이 나오면 된다. 없으면: brew install cocoapods
```

- [ ] 세 명령 모두 통과 (앱은 iOS 15 이상에서 실행된다)

## 2. 소유자가 콘솔에서 미리 해 둘 것

값은 이 문서·저장소·채팅에 적지 않는다.

| 어디서 | 무엇을 | 넣을 값 이름 |
|---|---|---|
| Apple Developer → Identifiers | App ID 생성, **Sign in with Apple** capability 켜기 | 번들 ID |
| Apple Developer → Keys | Sign in with Apple 키 생성(위 App ID 지정), `.p8` 내려받기(**한 번만** 받을 수 있다) | Key ID, `.p8` |
| Apple Developer → Membership | Team ID 확인 | Team ID |
| App Store Connect → 앱 | 앱 레코드 생성(iOS, 위 번들 ID) | 이름, 기본 언어, SKU |
| Supabase → Authentication → URL Configuration | Redirect URLs 에 추가 | `itsmyturn://auth/callback` |
| Supabase → Authentication → Providers → Apple | 켜기. 네이티브 로그인만 쓰므로 Services ID·Secret Key 불필요 | Client IDs = 번들 ID |
| Supabase → SQL Editor | 위 마이그레이션 파일 실행 | — |
| Vercel → 환경변수 (Production). 넣은 뒤 **재배포** | 계정 삭제 시 Apple revoke 용 | `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY`(.p8 내용), `APPLE_CLIENT_ID`(번들 ID) |
| Google Cloud OAuth | 변경 없음 | — |

마이그레이션 확인 (SQL Editor, 두 칸 모두 비어 있지 않아야 한다):

```sql
select to_regclass('public.comment_reports'), to_regprocedure('public.delete_my_account()');
```

Apple 환경변수 확인 (PR 1 배포 뒤, **[미검증]**):

```bash
curl -s -X POST https://itsmyturn.app/api/apple-revoke -H 'Content-Type: application/json' -d '{"code":""}'
# {"ok":false,"reason":"invalid"}        → 네 값이 모두 있다 (값이 맞는지는 4장에서 확인)
# {"ok":false,"reason":"server-config"}  → 빠진 값이 있다
```

## 3. 빌드

저장소 루트에서 실행한다.

### 3-1. 저장소 받기

```bash
git clone https://github.com/saky0504/itsmyturn.git && cd itsmyturn   # 이미 있으면 cd 만
git fetch origin
git switch main && git pull --ff-only                                  # 시험 빌드: git switch claude/hopeful-brown-h7lz51
git status --short && git log -1 --oneline
```

성공: 로컬 변경 없음. 커밋 한 줄이 보인다(기록해 둔다).

출시 빌드 확인:

```bash
git cat-file -e origin/main:api-lib/admin-auth.ts && echo "PR2 병합됨"
git cat-file -e origin/main:ios/App/AppConfig.xcconfig && echo "PR1 병합됨"
```

성공: 두 줄 모두 나온다.

### 3-2. `.env.local` 확인

있어야 하는 이름: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` (값은 웹 배포와 같은 것).
**없어야 하는 이름: 그 밖의 모든 `VITE_`** — 특히 `VITE_ADMIN_PASSWORD`, `VITE_DISCOGS_TOKEN`, `VITE_SUPABASE_SERVICE_ROLE_KEY`.
빌드 결과물에 들어가 앱 번들로 나간다.

이름만 출력한다 (값은 출력하지 않는다):

```bash
# 파일
grep -ohE '^[[:space:]]*(export[[:space:]]+)?VITE_[A-Z0-9_]+' .env .env.local .env.production .env.production.local 2>/dev/null | sed -E 's/^[[:space:]]*(export[[:space:]]+)?//' | sort -u
# 셸 환경
env | cut -d= -f1 | grep '^VITE_'
```

성공: 첫 명령은 `VITE_SUPABASE_ANON_KEY`, `VITE_SUPABASE_URL` **두 줄만**, 둘째 명령은 **아무것도 없음**.
다른 이름이 나오면 그 줄을 파일에서 빼고(다른 곳에 보관) `unset` 한 뒤 다시 확인한다.

### 3-3. 설치

```bash
npm ci
```

성공: 오류 없이 끝나고 `node_modules/` 가 생긴다.

### 3-4. 웹 빌드 **[Mac 에서 미검증]**

```bash
npm run build
```

성공: `tsc` 오류 없이 Vite 가 `dist/` 를 만든다.

### 3-5. iOS 로 복사 **[미검증]**

```bash
npx cap sync ios
```

성공: copy·update 가 ✔ 로 끝나고 `ios/App/App/public/index.html` 이 있다. `admin.html` 은 없다.
`cap sync` 는 `pod install` 도 실행하고, 끝에 `scripts/clean-native-web-assets.mjs` 가 돈다.
`❌ … 서버용 비밀 값이 들어 있습니다` 가 나오면 3-2 로 돌아가 **3-4 부터 다시** 한다.

(3-4 와 3-5 를 한 번에: `npm run ios:sync`)

### 3-6. pod install **[미검증]**

3-5 에서 `Pod installation complete!` 가 보였으면 건너뛴다.

```bash
(cd ios/App && pod install)
```

성공: `Pod installation complete!`, `ios/App/Pods/` 생성. `node_modules` 가 없으면 실패한다(3-3 먼저).
`Podfile.lock` 은 저장소에 없으므로 새 파일로 생긴다. **커밋하지 않는다.**

### 3-7. Xcode 열기와 서명 **[미검증]**

```bash
npx cap open ios     # ios/App/App.xcworkspace 가 열려야 한다. App.xcodeproj 로 열지 않는다
```

Xcode → 좌측 App 프로젝트 → 타깃 **App** → Signing & Capabilities:

- [ ] Automatically manage signing 켜짐
- [ ] Team 선택 (Apple ID 는 Xcode → Settings → Accounts 에서 먼저 로그인)
- [ ] Bundle Identifier 가 확정 ID 로 표시됨 (**수정 금지**)
- [ ] Sign in with Apple, Background Modes(Audio) 항목에 오류 없음

Team 을 고르면 `project.pbxproj` 가 로컬에서 바뀐다. 커밋하지 않는다.

### 3-8. 실기기 실행 **[미검증]**

iPhone 연결 → 상단에서 기기 선택 → ▶ (처음이면 기기에서 개발자 모드 켜기).
성공: 앱이 뜨고 플레이어 화면이 나온다. **4장 확인 목록을 끝낸 뒤** 3-9 로 간다.

### 3-9. Archive **[미검증]** — 번들 ID 확정 + `main` 빌드일 때만

상단 대상: **Any iOS Device (arm64)** → Product → Archive.
성공: Organizer 창에 새 아카이브(버전 1.0, 빌드 1)가 보인다.

빌드 번호: 같은 버전으로 다시 올릴 때는 더 큰 번호여야 한다. 현재 `CURRENT_PROJECT_VERSION = 1`, `MARKETING_VERSION = 1.0`.
파일을 고치지 않으려면 3-10 의 업로드 화면에서 "Manage Version and Build Number" 를 켜 두거나, 명령줄에서 `CURRENT_PROJECT_VERSION=2` 를 덧붙인다.

### 3-10. 업로드 **[미검증]**

Organizer → Distribute App → App Store Connect → Upload → 자동 서명.
성공: "Upload Successful". 몇 분~수십 분 뒤 App Store Connect → TestFlight 에 빌드가 나타난다.
수출 규정 질문은 `ITSAppUsesNonExemptEncryption = false` 가 Info.plist 에 있어 묻지 않는 것이 정상이다.

### 대안: 명령줄 **[전부 미검증]** (3-9·3-10 대신)

저장소에 공유 스킴 파일이 없다. 먼저 Xcode 로 한 번 연 뒤 스킴 `App` 이 보이는지 확인한다.

```bash
xcodebuild -list -workspace ios/App/App.xcworkspace        # Schemes 에 App

xcodebuild -workspace ios/App/App.xcworkspace -scheme App -configuration Release \
  -destination 'generic/platform=iOS' -archivePath "$HOME/imt-build/App.xcarchive" \
  DEVELOPMENT_TEAM=<Team ID> -allowProvisioningUpdates archive
# 성공: ** ARCHIVE SUCCEEDED **

mkdir -p "$HOME/imt-build"
cat > "$HOME/imt-build/ExportOptions.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>method</key><string>app-store-connect</string>
  <key>destination</key><string>upload</string>
  <key>signingStyle</key><string>automatic</string>
  <key>teamID</key><string>TEAM_ID_HERE</string>
</dict>
</plist>
PLIST
# TEAM_ID_HERE 를 Team ID 로 바꾼 뒤

xcodebuild -exportArchive -archivePath "$HOME/imt-build/App.xcarchive" \
  -exportOptionsPlist "$HOME/imt-build/ExportOptions.plist" \
  -exportPath "$HOME/imt-build/export" -allowProvisioningUpdates
# 성공: ** EXPORT SUCCEEDED ** (업로드까지 된다)
```

## 4. 실기기 확인 목록

- [ ] **Google 로그인, 앱이 켜진 상태**: LP 마켓 우상단 사용자 아이콘 → "Google로 로그인" → 로그인 → 앱으로 돌아와 로그인 상태
- [ ] **Google 복귀, 앱이 꺼진 상태**: "Google로 로그인" 을 눌러 브라우저가 뜨면 → 앱을 완전히 종료 → Safari 주소창에 `itsmyturn://auth/callback?error_description=test` 입력
      → 앱이 켜지고 "로그인에 실패했습니다" 알림이 뜨면 콜드 스타트 수신 정상. 이어서 로그인을 다시 해 성공하는지 확인
- [ ] **Apple 로그인**: "Apple로 로그인" → 시스템 시트 → 로그인. 시트에서 취소하면 오류 없이 돌아온다
- [ ] **계정 삭제** (버릴 시험 계정으로. 되돌릴 수 없다): LP 마켓 → 사용자 아이콘 → Profile → 맨 아래 "계정 삭제" → "영구 삭제"
      - Apple 계정이면 Apple 확인 시트가 한 번 더 뜬다
      - "계정이 삭제되었습니다" 만 뜨면 정상. **"기기 설정 > Apple 계정 … 연결을 해제해주세요" 가 붙으면 revoke 실패** → Vercel 로그에서 `[apple-revoke]` 확인 (출시 빌드에서는 실패 상태로 제출하지 않는다)
- [ ] **댓글 신고**: LP 상세의 댓글(한글)과 플레이어 화면의 커뮤니티 보드(영문) 각각 깃발 아이콘 → 사유 선택 → 댓글이 숨고 접수 알림. 관리자 화면의 "댓글 신고" 에 보인다
- [ ] **작성자 차단**: 깃발 → "이 작성자 차단" → 그 작성자 댓글이 사라진다. 앱 재실행 후에도 유지. LP 댓글 아래 "숨긴 댓글 N개 다시 보기 (차단 해제)" 동작
- [ ] **가격 조회**: LP 상세에서 가격이 표시·갱신된다 (비행기 모드가 아닌데 계속 실패하면 `/api/search-prices` 확인)
- [ ] **LP 추가**: 검색 결과가 나온다 (PR 1 배포 전에는 실패가 정상)
- [ ] **음악 재생**: 재생된다. 무음 스위치를 켜도 소리가 난다
- [ ] **백그라운드 재생**: 홈으로 나가거나 화면을 잠가도 계속 재생되는지, 곡이 끝난 뒤 **다음 곡으로 넘어가는지** 각각 기록
- [ ] **외부 링크**: 판매처·약관·처리방침 링크가 열리고 앱으로 돌아올 수 있다

## 5. 자주 막히는 곳

| 증상 | 대처 |
|---|---|
| `No profiles for '…' were found`, `Failed to register bundle identifier` | Team 이 맞는지, App ID 가 그 팀에 있는지 확인. 다른 팀이 쓰는 ID 면 소유자에게 알린다 |
| `Provisioning profile doesn't include the Sign in with Apple capability` | App ID 에 Sign in with Apple 켠 뒤 Team 을 다시 선택 (`App/App.entitlements` 는 이미 있다) |
| `pod install` 이 `pods_helpers` 를 못 찾음 | `npm ci` 먼저 |
| `pod install` 의 의존성·버전 오류 | `(cd ios/App && pod install --repo-update)`. CocoaPods 업데이트: `brew upgrade cocoapods` |
| Xcode `The sandbox is not in sync with the Podfile.lock` | `pod install` 다시. `.xcworkspace` 로 열었는지 확인 |
| `No such module 'Capacitor'` | `.xcodeproj` 가 아니라 `.xcworkspace` 로 연다 |
| `cap` 명령이 Node 버전 오류 | `node -v` 확인. 22 이상으로 바꾼 뒤 `rm -rf node_modules && npm ci` |
| Google 로그인 후 앱으로 안 돌아옴 | Supabase Redirect URLs 에 `itsmyturn://auth/callback` 이 **글자 그대로** 있는지. 없으면 웹사이트(Site URL)로 빠진다. Info.plist 스킴 `itsmyturn`, `SceneDelegate.swift` 는 이미 있다 |
| 로그인·데이터가 전부 안 됨 | `.env.local` 없이 빌드했다(placeholder 주소가 들어간다). 3-2 → 3-4 → 3-5 |
| Apple 로그인 시트가 안 뜨거나 빌드 오류 | 플러그인 `@capacitor-community/apple-sign-in` **7.1.0** 은 Capacitor 7 시절 버전이다(peer 는 `@capacitor/core >=7.0.0`, SPM 설정은 7 고정이라 CocoaPods 를 쓴다). Capacitor 8 실기기 동작은 확인 전. **코드를 고치지 말고** 오류 전문을 소유자에게 보고 |
| 시트는 뜨는데 로그인 실패 | Supabase Apple provider 의 Client IDs 가 번들 ID 와 같은지 |
| 업로드 때 빌드 번호 중복 | 3-9 의 빌드 번호 참고 |

## 6. 심사 제출 때

심사용 메모(App Review Information → Notes)에 적을 것:

- [ ] **계정 삭제 위치**: LP 마켓 → 우상단 사용자 아이콘 → Profile → 하단 "계정 삭제"
- [ ] **신고·차단 위치**: 댓글의 깃발 아이콘 (LP 상세 댓글, 플레이어 화면 커뮤니티 보드). 신고 즉시 숨김, 운영자 검토
- [ ] **로그인 없이 되는 것**: 음악 재생, LP 가격 탐색, 닉네임 댓글 작성, 댓글 신고·차단, LP 추가
- [ ] **로그인이 필요한 것**: 별점, 프로필·평판·업적
- [ ] 로그인 수단: Google, Apple

App Privacy(개인정보 라벨)의 수집 항목은 [`public/privacy-policy.html`](../public/privacy-policy.html) 을 기준으로 입력한다.
개인정보처리방침 URL: `https://itsmyturn.app/privacy-policy.html`

참고: 타깃이 iPhone·iPad(`TARGETED_DEVICE_FAMILY = "1,2"`)라 **iPad 스크린샷도 필요하고 iPad 에서도 심사**될 수 있다.

## 7. 미검증 목록

- `npm ci`·`npm run build` 의 Mac 실행
- `cap sync ios`, `pod install`, Xcode 26/27 빌드·서명·Archive·업로드
- 명령줄 `xcodebuild` 경로, `ExportOptions.plist`, 스킴 `App` 자동 생성
- 4장의 실기기 동작 전부 (특히 Apple 로그인 플러그인 7.1.0 + Capacitor 8, 백그라운드 곡 전환, 콜드 스타트 딥링크)
- 2장의 SQL·`curl` 확인 명령, 콘솔 화면의 메뉴 이름
