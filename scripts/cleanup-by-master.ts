/**
 * Discogs master_id 기반 중복 삭제
 * 같은 앨범의 다국어/에디션 전부 잡아냄
 * 사용법: npx tsx scripts/cleanup-by-master.ts "Pink Floyd"
 */
import { createClient } from '@supabase/supabase-js';
import * as dotenv from 'dotenv';
dotenv.config({ path: ['.env.local', '.env'] });

const supabase = createClient(
  process.env.VITE_SUPABASE_URL!,
  process.env.VITE_SUPABASE_SERVICE_ROLE_KEY!
);
const DISCOGS_TOKEN = process.env.VITE_DISCOGS_TOKEN || process.env.DISCOGS_TOKEN || process.env.DISCOGS_ACCESS_TOKEN!;
const headers = {
  'User-Agent': 'itsmyturn/1.0',
  'Accept': 'application/json',
  'Authorization': `Discogs token=${DISCOGS_TOKEN}`,
};
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

const ARTIST = process.argv[2] || 'Pink Floyd';

async function run() {
  const { data, error } = await supabase
    .from('lp_products')
    .select('id, title, artist, discogs_id, created_at')
    .ilike('artist', `%${ARTIST}%`)
    .order('created_at', { ascending: true });

  if (error || !data) { console.error('조회 실패:', error); return; }
  console.log(`${ARTIST} 전체: ${data.length}개\n`);

  const masterGroups: Record<string, any[]> = {};

  for (const r of data) {
    if (!r.discogs_id) continue;
    await sleep(1200);
    const res = await fetch(`https://api.discogs.com/releases/${r.discogs_id}`, { headers });
    if (!res.ok) {
      if (res.status === 429) await sleep(30000);
      console.log(`  ⚠️ API 실패: ${r.discogs_id} (${res.status})`);
      continue;
    }
    const d = await res.json();
    const mid = d.master_id ? String(d.master_id) : `no-master-${r.id}`;
    if (!masterGroups[mid]) masterGroups[mid] = [];
    masterGroups[mid].push({ ...r, masterTitle: d.title });
    console.log(`  ${r.title} → master: ${mid}`);
  }

  const dupes = Object.entries(masterGroups).filter(([, v]) => v.length > 1);
  console.log(`\n중복 master 그룹: ${dupes.length}개`);

  const toDelete: string[] = [];
  for (const [mid, items] of dupes) {
    console.log(`\n[master ${mid}] ${items[0].masterTitle}:`);
    for (const i of items) console.log(`  ${i.id.slice(0, 8)} | ${i.title}`);
    // 첫 번째(가장 오래된) 유지, 나머지 삭제
    for (let i = 1; i < items.length; i++) toDelete.push(items[i].id);
  }

  if (toDelete.length > 0) {
    console.log(`\n삭제 대상: ${toDelete.length}개`);
    const { error: delErr } = await supabase.from('lp_products').delete().in('id', toDelete);
    if (delErr) console.error('삭제 실패:', delErr);
    else console.log(`✅ ${toDelete.length}개 삭제 완료`);
  } else {
    console.log('\n삭제할 중복 없음');
  }
}

run().catch(console.error);
