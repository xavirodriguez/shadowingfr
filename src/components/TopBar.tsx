import React from 'react';
import { PWAInstallButton } from './PWAInstallButton.tsx';

export type AppView = 'library' | 'compose' | 'studio' | 'history' | 'system-design';

interface TopBarProps {
  activeView: AppView;
  hasActiveSession: boolean;
  onNavigate: (view: AppView) => void;
}

export const TopBar: React.FC<TopBarProps> = ({
  activeView,
  hasActiveSession,
  onNavigate,
}) => {
  return (
    <header className="border-b border-[#E4E4E7] bg-[#FFFFFF]">
      <div className="mx-auto flex max-w-[1320px] items-center justify-between gap-8 px-6 py-4">
        <button
          type="button"
          onClick={() => onNavigate('library')}
          className="font-serif text-xl font-semibold tracking-tight text-[#18181B] whitespace-nowrap shrink-0 hover:opacity-80 transition-opacity"
        >
          Parlons Français
        </button>

        <nav
          aria-label="Primary"
          className="flex items-center gap-6 text-sm font-medium text-[#52525B]"
        >
          <button
            type="button"
            onClick={() => onNavigate('library')}
            className={`whitespace-nowrap shrink-0 border-b-2 py-1 transition-colors ${
              activeView === 'library'
                ? 'border-[#1D4ED8] text-[#18181B]'
                : 'border-transparent hover:text-[#18181B]'
            }`}
          >
            Sessions
          </button>
          <button
            type="button"
            onClick={() => onNavigate('studio')}
            disabled={!hasActiveSession}
            className={`whitespace-nowrap shrink-0 border-b-2 py-1 transition-colors ${
              activeView === 'studio'
                ? 'border-[#1D4ED8] text-[#18181B]'
                : hasActiveSession
                  ? 'border-transparent hover:text-[#18181B]'
                  : 'border-transparent text-[#A1A1AA] cursor-not-allowed'
            }`}
          >
            Practice Studio
          </button>
          <button
            type="button"
            onClick={() => onNavigate('history')}
            disabled={!hasActiveSession}
            className={`whitespace-nowrap shrink-0 border-b-2 py-1 transition-colors ${
              activeView === 'history'
                ? 'border-[#1D4ED8] text-[#18181B]'
                : hasActiveSession
                  ? 'border-transparent hover:text-[#18181B]'
                  : 'border-transparent text-[#A1A1AA] cursor-not-allowed'
            }`}
          >
            Round History
          </button>
          <button
            type="button"
            onClick={() => onNavigate('system-design')}
            className={`whitespace-nowrap shrink-0 border-b-2 py-1 transition-colors ${
              activeView === 'system-design'
                ? 'border-[#1D4ED8] text-[#18181B]'
                : 'border-transparent hover:text-[#18181B]'
            }`}
          >
            System Design
          </button>
        </nav>

        <div className="flex shrink-0 items-center gap-2.5">
          <PWAInstallButton />
          <button
            type="button"
            onClick={() => onNavigate('compose')}
            className="rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#1E40AF] transition-colors"
          >
            New Session
          </button>
        </div>
      </div>
    </header>
  );
};
