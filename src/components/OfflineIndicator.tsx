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
      className="fixed bottom-4 left-4 z-50 flex items-center gap-2 rounded-lg border border-[#F59E0B]/40 bg-[#FFFBEB] px-3.5 py-2 text-xs font-medium text-[#92400E]"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0 text-[#B45309]" />
      <span>Mode hors ligne — leçons locales et audio disponibles</span>
    </div>
  );
};
