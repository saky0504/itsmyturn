/**
 * 특정 아티스트의 중복 LP 삭제
 * 사용법: npx tsx scripts/cleanup-dupes.ts "Pink Floyd"
 */
import { createClient } from '@supabase/supabase-js';
import * as dotenv from 'dotenv';
dotenv.config({ path: ['.env.local', '.env'] });

const supabase = createClient(
  process.env.VITE_SUPABASE_URL!,
  process.env.VITE_SUPABASE_SERVICE_ROLE_KEY!
);

const ARTIST = process.argv[2] || 'Pink Floyd';

const norm = (t: string) => t.toLowerCase().replace(/[=＝].*$/, '').replace(/[^a-z0-9\s]/g, '').replace(/\s+/g, ' ').trim();
const normArtist = (a: string) => {
  const parts = a.split(',').map(s => s.trim().toLowerCase());
  return norm([...new Set(parts)].join(', '));
};

async function run() {
  const { data, error } = await supabase
    .from('lp_products')
    .select('id, title, artist, discogs_id, created_at')
    .ilike('artist', `%${ARTIST}%`)
    .order('created_at', { ascending: true });

  if (error) { console.error('조회 실패:', error); return; }
  console.log(`${ARTIST} 전체: ${data!.length}개\n`);

  const groups: Record<string, any[]> = {};
  for (const r of data || []) {
    const key = normArtist(r.artist) + ':::' + norm(r.title);
    if (!groups[key]) groups[key] = [];
    groups[key].push(r);
  }

  const dupes = Object.entries(groups).filter(([, v]) => v.length > 1);
  console.log(`중복 그룹: ${dupes.length}개\n`);

  const toDelete: string[] = [];
  for (const [key, items] of dupes) {
    console.log(`${key}:`);
    for (const i of items) console.log(`  ${i.id.slice(0, 8)} | ${i.title}`);
    for (let i = 1; i < items.length; i++) toDelete.push(items[i].id);
  }

  if (toDelete.length > 0) {
    console.log(`\n삭제할 중복: ${toDelete.length}개`);
    const { error: delErr } = await supabase.from('lp_products').delete().in('id', toDelete);
    if (delErr) console.error('삭제 실패:', delErr);
    else console.log(`✅ ${toDelete.length}개 삭제 완료`);
  } else {
    console.log('삭제할 중복 없음');
  }
}

run().catch(console.error);
