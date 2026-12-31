import { useState } from 'react';
import { Link } from 'react-router-dom';
import { UserMenu } from '../auth/UserMenu';
import { SubmitLpModal } from './SubmitLpModal';
import { isIosApp } from '../../lib/platform';

export function MarketHeader() {
  const [showSubmit, setShowSubmit] = useState(false);
  return (
    <div className="safe-top sticky top-0 z-50 bg-background border-b border-border shadow-sm">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-4" style={{ paddingRight: 'calc(var(--scrollbar-width, 0px) + clamp(1rem, 4vw, 2rem))' }}>
        <div className="flex items-center justify-between gap-6">
          <Link to="/" className="flex items-center gap-2 hover:opacity-80 transition-opacity">
            <img
              src="/images/back.png"
              alt="itsmyturn"
              className="h-10 w-auto object-contain"
              onError={(e) => {
                const target = e.target as HTMLImageElement;
                target.style.display = 'none';
              }}
            />
            <img
              src="/images/itsmyturn-logo.svg"
              alt="itsmyturn"
              className="h-8 w-auto object-contain"
              onError={(e) => {
                const target = e.target as HTMLImageElement;
                target.style.display = 'none';
              }}
            />
          </Link>
          <div className="flex items-center gap-3">
            <button
              onClick={() => setShowSubmit(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-medium rounded-full bg-foreground text-background hover:opacity-90 active:scale-95 transition-all shadow-sm"
              aria-label="없는 앨범"
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round">
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              <span className="hidden sm:inline">없는 앨범</span>
            </button>
            {/* 개발자 후원은 iOS 에서 인앱결제만 허용된다 (지침 3.1.1) */}
            {!isIosApp() && <a
              href="https://buymeacoffee.com/mtfbwy"
              target="_blank"
              rel="noopener noreferrer"
              className="block hover:opacity-80 transition-opacity"
              aria-label="도네이션"
            >
              <img
                src="/images/bymeacoffee.jpg"
                alt="Buy me a Coffee"
                className="h-8 w-auto object-contain rounded-sm"
                onError={(e) => {
                  const target = e.target as HTMLImageElement;
                  target.style.display = 'none';
                  const parent = target.parentElement;
                  if (parent) {
                    parent.classList.add('p-2', 'rounded-lg', 'text-muted-foreground', 'hover:text-foreground', 'hover:bg-accent', 'transition-colors');
                    parent.innerHTML = '💝';
                  }
                }}
              />
            </a>}
            <UserMenu />
          </div>
        </div>
      </div>
      {showSubmit && <SubmitLpModal onClose={() => setShowSubmit(false)} />}
    </div>
  );
}
