# It's My Turn

A turntable-style music player and a vinyl LP price comparison market. Web and Capacitor (iOS/Android) from one codebase.

Live: [itsmyturn.app](https://itsmyturn.app)

## Features

**Player (`/`)**
- Turntable UI streaming vintage music from the [Internet Archive](https://archive.org)
- Native app: haptic feedback, background audio (iOS), share, in-app review prompt, in-app browser

**LP market (`/market`)**
- LP catalogue, list and detail pages (`/market/list`, `/market/lp/:productId`, `/market/channels/:channelId`)
- Price comparison across record shops, with on-demand price search (`/api/search-prices`)
- "Add an LP" form backed by Discogs (`/api/lp-submit`), rate-limited per IP

**Accounts and community**
- Sign in with Google; Sign in with Apple in the iOS app (Supabase Auth)
- LP ratings (1-10), comments (signed-in or nickname), comment votes, reputation and achievements
- Profile page (`/profile`): display name, avatar, account deletion
- Comment reporting and author blocking (hidden on that device), and a small prohibited-word filter

**Admin (`/admin.html`)**
- Comments, comment reports, LP ratings, members (reputation, protected flag, deletion) and LP market management

Push notifications are not included: there is no APNs/Firebase setup and the plugin is not installed.

## Tech stack

React 18, TypeScript, Vite 5, Tailwind CSS v4, React Router, Supabase (Auth, Postgres, Realtime), Vercel (hosting, functions, cron, Analytics, Speed Insights), Google Tag Manager and Google Analytics, Capacitor 8.

## Project structure

```
src/                 App, pages (market, profile, auth callback), auth, hooks, lib
components/          Player, community board, admin screens, ui/
api/                 Vercel functions
api-lib/             Code shared by the functions (price search, DB ingest)
scripts/             Data collection and cleanup, local API server
supabase/            SQL migrations and edge functions
middleware.ts        Meta tags for crawlers on /market/lp/*
android/, ios/       Capacitor native projects
public/              Static files, privacy policy, terms of service
index.html, admin.html   Vite entry points
.github/workflows/   hourly-sync
```

## Local development

Requires Node.js 20 (the version used in CI). The Capacitor CLI (`npx cap ...`) needs Node.js 22 or later.

```bash
git clone https://github.com/saky0504/itsmyturn.git
cd itsmyturn
npm install
# create .env (see "Environment variables")
npm run dev
```

- Web app: `http://localhost:7777`
- `npm run dev` also starts `scripts/local-api-server.ts` on port 3001 (proxied at `/api`). It reads `.env` only and serves only `/api/search-prices` and `/api/admin/db`. Other functions, including `/api/lp-submit` and `/api/admin/auth`, do not run locally.

| Command | Purpose |
|---|---|
| `npm run dev` | Vite and the local API server |
| `npm run build` | Type check and production build into `dist/` |
| `npm run preview` | Serve the build |
| `npm run type-check` | TypeScript only |
| `npm run lint` / `lint:fix` | ESLint |
| `npm test` | Unit tests (vitest) |
| `npm run test:blocked-words` | Check the comment word filter |
| `npm run test:price-sources` | Check price source logic (no network or DB) |
| `npm run hourly-sync` | Run the data sync job |
| `npm run fetch-lp-data` | Fetch LP data |
| `npm run sync-lp-prices` | Sync prices |

## Environment variables

Names only. Never commit values. `VITE_*` variables end up in the public JavaScript bundle, so never put a secret in one.

**Client (build time)**
- `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`

**Server only (Vercel functions and middleware). Never add a `VITE_` prefix to these.**
- `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`
- `ADMIN_PASSWORD` (admin sign-in)
- `CRON_SECRET` (cron endpoints)
- `DISCOGS_TOKEN`, `DISCOGS_ACCESS_TOKEN`, `DISCOGS_USER_AGENT`
- `ALADIN_TTB_KEY`
- `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET` (the on-demand Naver fetcher is disabled)
- `YES24_API_KEY` (optional; without it YES24 prices come from the search page)
- `SHOPIFY_CATALOG_CLIENT_ID`, `SHOPIFY_CATALOG_CLIENT_SECRET` (optional; higher rate limit for overseas prices), `SHOPIFY_AGENT_PROFILE_URL` (optional; defaults to `public/ucp/agent-profile.json` on the live site)
- `SPOTIFY_CLIENT_ID`, `SPOTIFY_CLIENT_SECRET` (new-release cron only)
- `INDEXNOW_KEY`
- `APPLE_TEAM_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY`, `APPLE_CLIENT_ID` (revoking Sign in with Apple on account deletion)
- Set by the platform: `VERCEL_URL`, `NODE_ENV`

Some server code and scripts still accept these older names as fallbacks. Do not set the secret ones in Vercel or before building the web or mobile app: `VITE_SUPABASE_URL`, `VITE_SUPABASE_SERVICE_ROLE_KEY`, `VITE_ADMIN_PASSWORD`, `VITE_DISCOGS_TOKEN`, `VITE_DISCOGS_PAT`, `VITE_ALADIN_TTB_KEY`, `VITE_SPOTIFY_CLIENT_ID`, `VITE_SPOTIFY_CLIENT_SECRET`.

**Scripts** (`.env` / `.env.local`)
- Supabase URL and service role key, Discogs token, Aladin and Naver keys as above
- `DISCOGS_CONSUMER_KEY`, `DISCOGS_CONSUMER_SECRET`
- `API_PORT` (local API server; the Vite proxy expects 3001)

Scripts that need the service role key should load both files: `dotenv.config({ path: ['.env.local', '.env'] })`.

**GitHub Actions secrets** (`hourly-sync`): `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `DISCOGS_TOKEN`, `NAVER_CLIENT_ID`, `NAVER_CLIENT_SECRET`, `ALADIN_TTB_KEY`, `INDEXNOW_KEY`

## Server functions and scheduled jobs

| Path | Purpose |
|---|---|
| `/api/search-prices` | On-demand price search |
| `/api/lp-submit` | Search Discogs and add an LP |
| `/api/apple-revoke` | Revoke Sign in with Apple on account deletion |
| `/api/admin/auth`, `/api/admin/db` | Admin sign-in and database actions |
| `/api/cron/sync-all` | Daily job that calls the sync endpoints in turn |
| `/api/hourly-sync` | Korean LP discovery and cleanup |
| `/api/cron/sync-{aladin,discogs,spotify,juno,metacritic}` | New and upcoming release collection |
| `/api/sitemap` | Dynamic sitemap (`/sitemap.xml`) |
| `/api/og`, `/api/og/lp/[id]` | Social share images |
| `/api/test-env` | Reports which environment variables are set |

Scheduling:
- **Vercel cron** (`vercel.json`): `/api/cron/sync-all` daily at 00:00 UTC. Functions are limited to 10 seconds.
- **GitHub Actions** (`.github/workflows/hourly-sync.yml`): runs `npm run hourly-sync` daily at 00:00 UTC (despite the name) and on manual dispatch. It opens an issue on failure.

`scripts/hourly-sync.ts` imports `fetch-real-lp-data`, `sync-lp-data`, `cleanup`, `discover-korean-lps` and `notify-search-engines`. Do not delete any of them. Rules for Discogs scraping and cleanup are in [CLAUDE.md](./CLAUDE.md).

## Database and auth setup

1. Apply the files in `supabase/migrations/` in name order. They assume the base tables (such as `lp_products`, `lp_offers`, `comments`) already exist.
2. Supabase Auth: enable Google (and Apple for iOS).
3. Add redirect URLs: `https://itsmyturn.app/**`, `http://localhost:7777/**`, `itsmyturn://auth/callback`.

## Deployment

**Web:** Vercel builds from GitHub. Quick successive pushes cancel earlier builds.

**Mobile:** build the web assets with production `VITE_*` values, then sync. Native OAuth returns to the app through `itsmyturn://auth/callback`, and API calls go to `https://itsmyturn.app`.

iOS (macOS with Node.js 22+, Xcode 26 or 27, and CocoaPods; deployment target 15.0). The bundle ID is set only in `ios/App/AppConfig.xcconfig`; it is currently `com.vinylplayer.app` and not final. Full steps and dashboard settings: [docs/IOS_APP_SETUP.md](./docs/IOS_APP_SETUP.md).

```bash
npm ci
npm run ios:sync
npx cap open ios   # opens App.xcworkspace
```

In Xcode, select the signing team, check the version and build number, then Product > Archive and upload.

Android (Node.js 22+, Android Studio 2025.2.1 or later with JDK 21; min SDK 24, target SDK 36; application ID `com.vinylplayer.app`):

```bash
npm ci
npm run build
npx cap sync android
npx cap open android
```

Use Build > Generate Signed Bundle/APK.

Note: `appId` in `capacitor.config.ts` is the Android application ID. Do not change it for iOS.

## Documentation

- [Capacitor implementation notes](./CAPACITOR_IMPLEMENTATION.md) (older; push and in-app wiring have changed since)
- [iOS app setup](./docs/IOS_APP_SETUP.md)
- [LP market guide](./docs/LP_MARKET_GUIDE.md)
- [Hourly sync setup](./docs/HOURLY_SYNC_SETUP.md)
- [TODO](./TODO.md)

## Legal

- [Privacy Policy](https://itsmyturn.app/privacy-policy.html)
- [Terms of Service](https://itsmyturn.app/terms-of-service.html)
- Contact: ux@leesangkyun.com

Music streamed by the player comes from the Internet Archive; rights depend on each item's license there.

## License

MIT (as declared in `package.json`)
