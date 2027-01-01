import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../pwa/useOnlineStatus.ts';

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-4 left-1/2 z-50 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-2.5 rounded-lg bg-inverse-surface px-4 py-3 text-label-lg text-inverse-on-surface shadow-e3 sm:left-4 sm:translate-x-0"
    >
      <WifiOff className="h-4 w-4 shrink-0 text-inverse-primary" aria-hidden="true" />
      <span>Mode hors ligne — leçons locales et audio disponibles</span>
    </div>
  );
};
