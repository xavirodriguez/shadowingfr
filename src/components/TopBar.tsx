import React from 'react';
import { CloudOff, Library, Moon, Plus, Sun, Upload } from 'lucide-react';
import { useTheme } from '../appearance/useTheme.ts';
import { Button } from './ui/Button.tsx';
import { IconButton } from './ui/IconButton.tsx';

export type AppView = 'library' | 'import' | 'editor' | 'practice' | 'offline';

interface TopBarProps {
  activeView: AppView;
  onNavigate: (view: AppView) => void;
}

interface NavItem {
  view: AppView;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  activeOn: AppView[];
}

const NAV_ITEMS: NavItem[] = [
  {
    view: 'library',
    label: 'Bibliothèque',
    icon: Library,
    activeOn: ['library', 'editor', 'practice'],
  },
  { view: 'import', label: 'Importer', icon: Upload, activeOn: ['import'] },
  { view: 'offline', label: 'Hors ligne', icon: CloudOff, activeOn: ['offline'] },
];

export const TopBar: React.FC<TopBarProps> = ({ activeView, onNavigate }) => {
  const { theme, toggleTheme } = useTheme();
  const nextThemeLabel = theme === 'dark' ? 'Activer le thème clair' : 'Activer le thème sombre';

  return (
    <header className="sticky top-0 z-40 border-b border-outline-variant/70 bg-surface/90 backdrop-blur-md">
      <div className="mx-auto flex max-w-[1360px] flex-wrap items-center justify-between gap-x-3 px-4 sm:px-6">
        <button
          type="button"
          onClick={() => onNavigate('library')}
          className="state-layer order-1 inline-flex h-16 shrink-0 cursor-pointer items-center rounded-md font-brand text-xl font-semibold tracking-tight text-on-surface"
        >
          ShadowingFR
        </button>

        <nav
          aria-label="Navigation principale"
          className="order-3 -mx-1 flex w-full items-center gap-1 overflow-x-auto px-1 pb-2 md:order-2 md:mx-0 md:w-auto md:overflow-visible md:p-0"
        >
          {NAV_ITEMS.map((item) => {
            const isActive = item.activeOn.includes(activeView);
            const Icon = item.icon;
            return (
              <button
                key={item.view}
                type="button"
                aria-current={isActive ? 'page' : undefined}
                onClick={() => onNavigate(item.view)}
                className={`state-layer inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-label-md whitespace-nowrap transition-colors sm:h-10 sm:gap-2 sm:px-4 sm:text-label-lg ${
                  isActive
                    ? 'bg-secondary-container font-semibold text-on-secondary-container'
                    : 'text-on-surface-variant hover:text-on-surface'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0 sm:h-4 sm:w-4" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="order-2 flex h-16 shrink-0 items-center gap-1 sm:gap-2 md:order-3">
          <IconButton aria-label={nextThemeLabel} title={nextThemeLabel} onClick={toggleTheme}>
            {theme === 'dark' ? <Sun /> : <Moon />}
          </IconButton>
          <Button
            variant="filled"
            size="md"
            onClick={() => onNavigate('import')}
            className="px-3 sm:px-4"
            aria-label="Nouvelle leçon"
          >
            <Plus />
            <span className="hidden sm:inline">Nouvelle leçon</span>
          </Button>
        </div>
      </div>
    </header>
  );
};
