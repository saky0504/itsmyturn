// `cap copy` / `cap sync` 직후 Capacitor CLI 가 자동 실행한다 (package.json 의 capacitor:copy:after).
// 1) 앱에 필요 없는 웹 전용 파일(관리자 화면 등)을 뺀다.
// 2) 번들에 서버용 비밀 값이 섞였으면 중단한다. 앱은 누구나 풀어 볼 수 있다.
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

const root = process.env.CAPACITOR_ROOT_DIR || process.cwd();
const publicDir = path.join(
  root,
  process.env.CAPACITOR_PLATFORM_NAME === 'android' ? 'android/app/src/main/assets/public' : 'ios/App/App/public',
);
if (!existsSync(publicDir)) process.exit(0);

const WEB_ONLY = /^(admin\.html|load-products\.html|og-image\.jpg|robots\.txt|google[0-9a-f]+\.html|naver[0-9a-f]+\.html|[0-9a-f]{32}\.txt)$/;
readdirSync(publicDir).filter(f => WEB_ONLY.test(f)).forEach(f => rmSync(path.join(publicDir, f)));

const assetsDir = path.join(publicDir, 'assets');
const assets = existsSync(assetsDir) ? readdirSync(assetsDir) : [];
assets.filter(f => /^admin-.*\.(js|css)$/.test(f)).forEach(f => rmSync(path.join(assetsDir, f)));

const isServiceRoleJwt = token => {
  try {
    return JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString()).role === 'service_role';
  } catch {
    return false;
  }
};

for (const file of assets.filter(f => f.endsWith('.js') && existsSync(path.join(assetsDir, f)))) {
  const code = readFileSync(path.join(assetsDir, file), 'utf8');
  const jwts = code.match(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g) ?? [];
  const leaked =
    /VITE_\w*(SERVICE_ROLE|PASSWORD|TOKEN|SECRET)/.test(code) || /sb_secret_/.test(code) || jwts.some(isServiceRoleJwt);
  if (leaked) {
    console.error(`❌ ${file} 에 서버용 비밀 값이 들어 있습니다. .env.local 에서 VITE_ADMIN_PASSWORD, VITE_DISCOGS_TOKEN, VITE_SUPABASE_SERVICE_ROLE_KEY 등을 빼고 다시 빌드하세요.`);
    rmSync(publicDir, { recursive: true });
    process.exit(1);
  }
}
