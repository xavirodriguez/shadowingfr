import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, X } from 'lucide-react';
import { usePWAInstall } from '../pwa/usePWAInstall.ts';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, isInIframe, standaloneUrl, install } =
    usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!showGuide) {
      setCopied(false);
      return;
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setShowGuide(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showGuide]);

  if (isInstalled) {
    return null;
  }

  const handleClick = () => {
    if (!isInIframe && isInstallable) {
      void install();
    } else {
      setShowGuide(true);
    }
  };

  const handleCopyUrl = async () => {
    if (!standaloneUrl) return;
    try {
      await navigator.clipboard.writeText(standaloneUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      const input = document.getElementById('standalone-app-url') as HTMLInputElement | null;
      input?.select();
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={handleClick}
        className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-4 py-2 text-xs font-medium text-[#18181B] whitespace-nowrap shrink-0 hover:border-[#1D4ED8] hover:text-[#1D4ED8] transition-colors cursor-pointer"
      >
        <Download className="h-3.5 w-3.5 shrink-0" />
        <span>Installer l’application</span>
      </button>

      {showGuide && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="pwa-install-guide-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#18181B]/40 p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-md rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-6"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-medium text-[#52525B]">
                  {isInIframe ? 'Fenêtre d’aperçu détectée' : 'Application autonome'}
                </p>
                <h2
                  id="pwa-install-guide-title"
                  className="mt-1 font-serif text-xl font-semibold text-[#18181B]"
                >
                  {isInIframe
                    ? 'Ouvrir l’URL autonome pour installer'
                    : isIOS
                      ? 'Ajouter sur iPhone ou iPad'
                      : 'Installer ShadowingFR sur votre ordinateur'}
                </h2>
              </div>
              <button
                type="button"
                aria-label="Fermer le guide d’installation"
                onClick={() => setShowGuide(false)}
                className="rounded-lg p-1 text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#18181B] transition-colors"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {isInIframe ? (
              <div className="mt-4 space-y-3 text-sm leading-relaxed text-[#52525B]">
                <p>
                  Cet aperçu s’exécute dans un cadre intégré. Ouvrez l’URL autonome dans un nouvel
                  onglet puis cliquez sur{' '}
                  <strong className="font-medium text-[#18181B]">Installer l’application</strong>.
                </p>
                {standaloneUrl && (
                  <div className="flex items-center gap-2 pt-1">
                    <input
                      id="standalone-app-url"
                      type="text"
                      readOnly
                      value={standaloneUrl}
                      aria-label="URL autonome de l’application"
                      className="min-w-0 flex-1 rounded-lg border border-[#E4E4E7] bg-[#FAF9F6] px-3 py-2 font-mono text-xs text-[#18181B]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleCopyUrl()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-2 text-xs font-medium text-[#18181B] whitespace-nowrap shrink-0 hover:border-[#1D4ED8] hover:text-[#1D4ED8] transition-colors"
                    >
                      {copied ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-[#047857]" />
                          <span className="text-[#047857]">Copié</span>
                        </>
                      ) : (
                        <>
                          <Copy className="h-3.5 w-3.5" />
                          <span>Copier</span>
                        </>
                      )}
                    </button>
                  </div>
                )}
              </div>
            ) : isIOS ? (
              <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-[#52525B]">
                <li>
                  Touchez <strong className="font-medium text-[#18181B]">Partager</strong> dans
                  Safari.
                </li>
                <li>
                  Sélectionnez{' '}
                  <strong className="font-medium text-[#18181B]">Sur l’écran d’accueil</strong>.
                </li>
                <li>
                  Lancez <strong className="font-medium text-[#18181B]">ShadowingFR</strong> en
                  mode autonome.
                </li>
              </ol>
            ) : (
              <div className="mt-4 space-y-3 text-sm leading-relaxed text-[#52525B]">
                <p>
                  Dans Edge ou Chrome, utilisez l’icône d’installation dans la barre d’adresse (ou
                  menu → <strong className="font-medium text-[#18181B]">Applications</strong> →{' '}
                  <strong className="font-medium text-[#18181B]">
                    Installer ce site comme application
                  </strong>
                  ).
                </p>
              </div>
            )}

            <div className="mt-5 flex justify-end">
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-medium text-white hover:bg-[#1E40AF] transition-colors"
              >
                Fermer
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
