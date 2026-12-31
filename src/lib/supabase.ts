import { createClient } from '@supabase/supabase-js';
import { isNativeApp } from './platform';

// Support both Vite (browser) and Node.js environments
const getEnv = (key: string) => {
  if (typeof process !== 'undefined' && process.env && process.env[key]) {
    return process.env[key];
  }
  if (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env[key]) {
    return import.meta.env[key];
  }
  return undefined;
};

const supabaseUrl = getEnv('VITE_SUPABASE_URL') || 'https://placeholder.supabase.co';
const supabaseAnonKey = getEnv('VITE_SUPABASE_ANON_KEY') || 'placeholder-key';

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

