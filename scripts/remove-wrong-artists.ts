/**
 * 특정 아티스트 이름으로 검색했을 때 섞여 들어온 엉뚱한 아티스트 삭제
 * 사용법: npx tsx scripts/remove-wrong-artists.ts "Queen"
 */
import { createClient } from '@supabase/supabase-js';
import * as dotenv from 'dotenv';
dotenv.config({ path: ['.env.local', '.env'] });

const supabase = createClient(
  process.env.VITE_SUPABASE_URL!,
  process.env.VITE_SUPABASE_SERVICE_ROLE_KEY!
);

const ARTIST = process.argv[2] || 'Queen';

async function run() {
  const { data } = await supabase
    .from('lp_products')
    .select('id, title, artist')
    .ilike('artist', `%${ARTIST}%`);

  const wrong = (data || []).filter(r => {
    const a = r.artist.toLowerCase().trim();
    const target = ARTIST.toLowerCase().trim();
    // 정확히 일치하거나 "Queen," "Queen +" 등으로 시작하면 OK
    return a !== target && !a.startsWith(target + ',') && !a.startsWith(target + ' ');
  });

  if (wrong.length === 0) {
    console.log('엉뚱한 아티스트 없음');
    return;
  }

  for (const r of wrong) console.log(`삭제: ${r.artist} - ${r.title}`);

  const { error } = await supabase.from('lp_products').delete().in('id', wrong.map(r => r.id));
  if (error) console.error('삭제 실패:', error);
  else console.log(`\n✅ ${wrong.length}개 삭제 완료`);
}

run().catch(console.error);
