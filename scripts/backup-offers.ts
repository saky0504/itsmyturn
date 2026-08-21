/**
 * lp_offers 전량 백업
 *
 * 네이버 쇼핑 검색 API가 2026-07-31 종료되면서 naver 채널 offer는
 * 재수집이 불가능해졌다. 유실 시 복구할 출처가 없으므로 스냅샷을 남긴다.
 *
 * 사용법: npx tsx scripts/backup-offers.ts [출력경로]
 */

import { createClient } from '@supabase/supabase-js';
import * as dotenv from 'dotenv';
import * as fs from 'fs';
import * as path from 'path';

dotenv.config({ path: ['.env.local', '.env'] });

const supabaseUrl = process.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
const supabaseKey =
  process.env.VITE_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY;

if (!supabaseUrl || !supabaseKey) {
  console.error('[백업] SUPABASE URL/SERVICE_ROLE_KEY 없음 (.env.local 확인)');
  process.exit(1);
}

const supabase = createClient(supabaseUrl, supabaseKey);

const PAGE = 1000;

async function main() {
  const stamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  const outPath =
    process.argv[2] || path.join('data', 'backups', `lp_offers-${stamp}.json`);

  fs.mkdirSync(path.dirname(outPath), { recursive: true });

  const rows: Record<string, unknown>[] = [];
  for (let offset = 0; ; offset += PAGE) {
    const { data, error } = await supabase
      .from('lp_offers')
      .select('*')
      .order('id', { ascending: true })
      .range(offset, offset + PAGE - 1);

    if (error) {
      console.error('[백업] 조회 실패:', error.message);
      process.exit(1);
    }
    if (!data || data.length === 0) break;

    rows.push(...data);
    console.log(`[백업] ${rows.length}건 수집...`);
    if (data.length < PAGE) break;
  }

  // 부분 백업으로 기존 스냅샷을 덮어쓰는 사고 방지
  if (fs.existsSync(outPath)) {
    const prev = JSON.parse(fs.readFileSync(outPath, 'utf-8')) as unknown[];
    if (rows.length < prev.length) {
      console.error(
        `[백업] 중단: 기존 스냅샷(${prev.length}건)보다 적음(${rows.length}건). 덮어쓰지 않음.`
      );
      process.exit(1);
    }
  }

  fs.writeFileSync(outPath, JSON.stringify(rows, null, 0), 'utf-8');

  const byChannel = new Map<string, number>();
  for (const r of rows) {
    const ch = String(r.channel_id ?? 'null');
    byChannel.set(ch, (byChannel.get(ch) ?? 0) + 1);
  }

  console.log(`\n[백업] 완료: ${outPath} (${rows.length}건)`);
  for (const [ch, n] of [...byChannel].sort((a, b) => b[1] - a[1])) {
    console.log(`  ${ch}: ${n}`);
  }
}

main();
