import React from 'react';

export type AppView = 'library' | 'import' | 'editor' | 'practice' | 'offline';

interface TopBarProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
}

export const TopBar: React.FC<TopBarProps> = ({ activeView, onNavigate }) => {
  const linkClass = (isActive: boolean) =>
    `text-sm font-medium whitespace-nowrap shrink-0 transition-colors pb-0.5 border-b ${
      isActive
        ? 'text-[#18181B] border-[#1D4ED8]'
        : 'text-[#52525B] border-transparent hover:text-[#18181B]'
    }`;

  return (
    <header className="sticky top-0 z-40 border-b border-[#E4E4E7] bg-[#FAF9F6]/95 backdrop-blur-xs">
      <div className="mx-auto flex h-16 max-w-[1360px] items-center justify-between gap-8 px-6">
        {/* Zone 1 : Marque seule */}
        <button
          type="button"
          onClick={() => onNavigate('library')}
          className="font-serif text-xl font-semibold tracking-tight text-[#18181B] whitespace-nowrap shrink-0 cursor-pointer"
        >
          ShadowingFR
        </button>

        {/* Zone 2 : Navigation épurée */}
        <nav className="flex items-center gap-6" aria-label="Navigation principale">
          <button
            type="button"
            onClick={() => onNavigate('library')}
            className={linkClass(activeView === 'library' || activeView === 'practice' || activeView === 'editor')}
          >
            Bibliothèque
          </button>
          <button
            type="button"
            onClick={() => onNavigate('import')}
            className={linkClass(activeView === 'import')}
          >
            Importer
          </button>
          <button
            type="button"
            onClick={() => onNavigate('offline')}
            className={linkClass(activeView === 'offline')}
          >
            Hors ligne
          </button>
        </nav>

        {/* Zone 3 : Action principale unique */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('import')}
            className="rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#1E40AF] transition-colors cursor-pointer"
          >
            Nouvelle leçon
          </button>
        </div>
      </div>
    </header>
  );
};
