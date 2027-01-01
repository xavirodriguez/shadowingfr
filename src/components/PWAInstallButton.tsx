import React, { useEffect, useState } from 'react';
import { Check, Copy, Download, X } from 'lucide-react';
import { usePWAInstall } from '../pwa/usePWAInstall.ts';
import { Button } from './ui/Button.tsx';
import { Dialog } from './ui/Dialog.tsx';
import { IconButton } from './ui/IconButton.tsx';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, isInIframe, standaloneUrl, install } =
    usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!showGuide) {
      setCopied(false);
    }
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

  const closeGuide = () => setShowGuide(false);

  return (
    <>
      <Button variant="tonal" onClick={handleClick}>
        <Download />
        <span>Installer l’application</span>
      </Button>

      <Dialog
        open={showGuide}
        onClose={closeGuide}
        labelledBy="pwa-install-guide-title"
        size="sm"
      >
        <div className="flex items-start justify-between gap-4 px-6 pt-6">
          <div className="min-w-0">
            <p className="text-label-md text-on-surface-variant">
              {isInIframe ? 'Fenêtre d’aperçu détectée' : 'Application autonome'}
            </p>
            <h2
              id="pwa-install-guide-title"
              className="mt-1 font-brand text-headline-sm text-on-surface"
            >
              {isInIframe
                ? 'Ouvrir l’URL autonome pour installer'
                : isIOS
                  ? 'Ajouter sur iPhone ou iPad'
                  : 'Installer ShadowingFR sur votre ordinateur'}
            </h2>
          </div>
          <IconButton
            aria-label="Fermer le guide d’installation"
            size="sm"
            onClick={closeGuide}
          >
            <X />
          </IconButton>
        </div>

        <div className="overflow-y-auto px-6 py-4">
          {isInIframe ? (
            <div className="space-y-3 text-body-md text-on-surface-variant">
              <p>
                Cet aperçu s’exécute dans un cadre intégré. Ouvrez l’URL autonome dans un nouvel
                onglet puis cliquez sur{' '}
                <strong className="font-semibold text-on-surface">
                  Installer l’application
                </strong>
                .
              </p>
              {standaloneUrl && (
                <div className="flex items-center gap-2 pt-1">
                  <input
                    id="standalone-app-url"
                    type="text"
                    readOnly
                    value={standaloneUrl}
                    aria-label="URL autonome de l’application"
                    className="field min-w-0 flex-1 font-mono text-label-md"
                  />
                  <Button
                    variant={copied ? 'tonal' : 'outlined'}
                    size="sm"
                    onClick={() => void handleCopyUrl()}
                  >
                    {copied ? (
                      <>
                        <Check />
                        <span>Copié</span>
                      </>
                    ) : (
                      <>
                        <Copy />
                        <span>Copier</span>
                      </>
                    )}
                  </Button>
                </div>
              )}
            </div>
          ) : isIOS ? (
            <ol className="list-decimal space-y-2 pl-5 text-body-md text-on-surface-variant marker:text-primary">
              <li>
                Touchez <strong className="font-semibold text-on-surface">Partager</strong> dans
                Safari.
              </li>
              <li>
                Sélectionnez{' '}
                <strong className="font-semibold text-on-surface">Sur l’écran d’accueil</strong>.
              </li>
              <li>
                Lancez <strong className="font-semibold text-on-surface">ShadowingFR</strong> en
                mode autonome.
              </li>
            </ol>
          ) : (
            <div className="space-y-3 text-body-md text-on-surface-variant">
              <p>
                Dans Edge ou Chrome, utilisez l’icône d’installation dans la barre d’adresse (ou
                menu → <strong className="font-semibold text-on-surface">Applications</strong> →{' '}
                <strong className="font-semibold text-on-surface">
                  Installer ce site comme application
                </strong>
                ).
              </p>
            </div>
          )}
        </div>

        <div className="flex justify-end px-6 pt-2 pb-6">
          <Button variant="filled" onClick={closeGuide}>
            Fermer
          </Button>
        </div>
      </Dialog>
    </>
  );
};
