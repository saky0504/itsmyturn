/**
 * 특정 아티스트의 정식 앨범만 남기고 나머지 삭제
 * 사용법: npx tsx scripts/keep-official-only.ts
 */
import { createClient } from '@supabase/supabase-js';
import * as dotenv from 'dotenv';
dotenv.config({ path: ['.env.local', '.env'] });

const supabase = createClient(
  process.env.VITE_SUPABASE_URL!,
  process.env.VITE_SUPABASE_SERVICE_ROLE_KEY!
);

// Oasis 정식 앨범 master_id 목록
const OFFICIAL_MASTERS = new Set([
  '52255',   // Definitely Maybe
  '52220',   // (What's The Story) Morning Glory?
  '52240',   // Be Here Now
  '52313',   // Standing On The Shoulder Of Giants
  '52277',   // Heathen Chemistry
  '52262',   // Don't Believe The Truth
  '52257',   // Dig Out Your Soul
  '52344',   // The Masterplan
  '52271',   // Familiar To Millions
  '52317',   // Stop The Clocks
  '254937',  // Time Flies... 1994-2009
  '2388514', // Knebworth 1996
]);

async function run() {
  const { data } = await supabase
    .from('lp_products')
    .select('id, title, artist, discogs_id')
    .ilike('artist', '%Oasis%');

  if (!data) { console.error('조회 실패'); return; }
  console.log(`Oasis 전체: ${data.length}개\n`);

  const headers = {
    'User-Agent': 'itsmyturn/1.0',
    'Accept': 'application/json',
    'Authorization': `Discogs token=${process.env.VITE_DISCOGS_TOKEN || process.env.DISCOGS_TOKEN}`,
  };
  const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

  const toKeep: string[] = [];
  const toDelete: string[] = [];

  for (const r of data) {
    if (!r.discogs_id) { toDelete.push(r.id); console.log(`삭제 (no discogs_id): ${r.title}`); continue; }

    await sleep(1200);
    const res = await fetch(`https://api.discogs.com/releases/${r.discogs_id}`, { headers });
    if (!res.ok) {
      if (res.status === 429) await sleep(30000);
      console.log(`⚠️ API 실패 ${r.discogs_id}, 일단 유지: ${r.title}`);
      continue;
    }
    const d = await res.json();
    const mid = d.master_id ? String(d.master_id) : null;

    if (mid && OFFICIAL_MASTERS.has(mid)) {
      toKeep.push(r.id);
      console.log(`✅ 유지: ${r.title} (master: ${mid})`);
    } else {
      toDelete.push(r.id);
      console.log(`❌ 삭제: ${r.title} (master: ${mid || 'none'})`);
    }
  }

  console.log(`\n유지: ${toKeep.length}개, 삭제: ${toDelete.length}개`);

  if (toDelete.length > 0) {
    // 50개씩 나눠서 삭제
    for (let i = 0; i < toDelete.length; i += 50) {
      const batch = toDelete.slice(i, i + 50);
      const { error } = await supabase.from('lp_products').delete().in('id', batch);
      if (error) console.error('삭제 실패:', error);
    }
    console.log(`✅ ${toDelete.length}개 삭제 완료`);
  }
}

run().catch(console.error);
