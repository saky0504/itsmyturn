import { createClient } from '@supabase/supabase-js';
import { isNativeApp } from './platform';

// Support both Vite (browser) and Node.js environments
// 주의: import.meta.env 를 통째로 또는 동적 키([key])로 참조하면 Vite 가 모든 VITE_ 변수를
// 번들에 넣는다. 반드시 import.meta.env.VITE_XXX 형태로 정적으로만 참조할 것.
const getEnv = (key: string, readViteEnv: () => string | undefined) => {
  if (typeof process !== 'undefined' && process.env && process.env[key]) {
    return process.env[key];
  }
  try {
    return readViteEnv();
  } catch {
    return undefined; // Node.js: import.meta.env 없음
  }
};

const supabaseUrl = getEnv('VITE_SUPABASE_URL', () => import.meta.env.VITE_SUPABASE_URL) || 'https://placeholder.supabase.co';
const supabaseAnonKey = getEnv('VITE_SUPABASE_ANON_KEY', () => import.meta.env.VITE_SUPABASE_ANON_KEY) || 'placeholder-key';

// Supabase 클라이언트 생성
export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    persistSession: true,
    storageKey: 'imt-auth',
    autoRefreshToken: true,
    // 앱은 딥링크로 받은 code 를 직접 교환한다 (src/lib/auth.ts). 웹은 기존 방식 그대로.
    detectSessionInUrl: !isNativeApp(),
    flowType: isNativeApp() ? 'pkce' : 'implicit',
  },
});

// 데이터베이스 타입 정의
export interface Comment {
  id: string;
  author: string;
  message: string;
  created_at: string;
  likes: number;
  track_id?: string;
  track_title?: string;
  track_artist?: string;
  user_id?: string | null;
}

