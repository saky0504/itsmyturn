import React from 'react'
import ReactDOM from 'react-dom/client'
import App from './App.tsx'
import '../styles/globals.css'
import { SpeedInsights } from "@vercel/speed-insights/react"
import { Analytics } from "@vercel/analytics/react"
import { isNativeApp } from './lib/platform'

if (isNativeApp()) {
  // 노치·홈 인디케이터 여백은 앱에서만 적용한다 (globals.css 의 .native-app)
  document.documentElement.classList.add('native-app');
  const viewport = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (viewport) viewport.content += ', viewport-fit=cover';
}

// Vercel 분석 스크립트는 상대 경로(/_vercel/...)라 앱에서는 로드할 수 없다
const vercelAnalytics = isNativeApp() ? null : (
  <>
    <SpeedInsights />
    <Analytics />
  </>
);

// StrictMode는 개발 환경에서만 활성화 (프로덕션 성능 향상)
const isDev = import.meta.env.DEV;

const root = ReactDOM.createRoot(document.getElementById('root')!);

if (isDev) {
  root.render(
    <React.StrictMode>
      <App />
      {vercelAnalytics}
    </React.StrictMode>
  );
} else {
  root.render(
    <>
      <App />
      {vercelAnalytics}
    </>
  );
}
