import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  HardDrive,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { WhisperStatus } from '../audio/useWhisperTranscriber.ts';
import type { WhisperBackend } from '../audio/whisperProtocol.ts';
import { useOnlineStatus } from '../pwa/useOnlineStatus.ts';
import { formatBytes } from '../shared/segmentIntegrity.ts';
import { PWAInstallButton } from './PWAInstallButton.tsx';
import { Button } from './ui/Button.tsx';
import { LinearProgress } from './ui/LinearProgress.tsx';

interface OfflineCenterViewProps {
  whisperStatus: WhisperStatus;
  whisperLoadProgress: number;
  whisperBackend: WhisperBackend | null;
  whisperCached: boolean | null;
  whisperError: string | null;
  lessonCount: number;
  onLoadWhisper: () => void;
  onRefreshCache: () => Promise<{ cached: boolean; fileCount: number }>;
}

export const OfflineCenterView: React.FC<OfflineCenterViewProps> = ({
  whisperStatus,
  whisperLoadProgress,
  whisperBackend,
  whisperCached,
  whisperError,
  lessonCount,
  onLoadWhisper,
  onRefreshCache,
}) => {
  const isOnline = useOnlineStatus();
  const [swReady, setSwReady] = useState<boolean>(false);
  const [storageInfo, setStorageInfo] = useState<{
    usage: number;
    quota: number;
    persisted: boolean | null;
  } | null>(null);
  const [checking, setChecking] = useState(false);

  const inspectStorageAndSw = useCallback(async () => {
    setChecking(true);
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        setSwReady(Boolean(reg?.active));
      }
      if ('storage' in navigator && typeof navigator.storage.estimate === 'function') {
        const est = await navigator.storage.estimate();
        let persisted: boolean | null = null;
        if (typeof navigator.storage.persisted === 'function') {
          persisted = await navigator.storage.persisted();
        }
        setStorageInfo({
          usage: est.usage ?? 0,
          quota: est.quota ?? 0,
          persisted,
        });
      }
      await onRefreshCache();
    } finally {
      setChecking(false);
    }
  }, [onRefreshCache]);

  useEffect(() => {
    void inspectStorageAndSw();
  }, [inspectStorageAndSw]);

  const handleRequestPersist = async () => {
    if ('storage' in navigator && typeof navigator.storage.persist === 'function') {
      const granted = await navigator.storage.persist();
      setStorageInfo((prev) => (prev ? { ...prev, persisted: granted } : prev));
    }
  };

  const fullyOfflineReady = swReady && (whisperCached === true || whisperStatus === 'ready');

  return (
    <section className="mx-auto max-w-[980px] px-4 py-8 sm:px-6 sm:py-10">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 border-b border-outline-variant pb-6 sm:mb-8">
        <div>
          <p className="text-label-md text-primary">Préparation &amp; confidentialité</p>
          <h1 className="mt-1.5 font-brand text-headline-lg text-on-surface">
            Fonctionnement hors ligne
          </h1>
          <p className="mt-2 max-w-2xl text-body-md text-on-surface-variant">
            Une fois l’application et le modèle Whisper Base mis en cache sur cet appareil, vous
            pouvez importer, transcrire, éditer et pratiquer sans connexion Internet.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <PWAInstallButton />
          <Button
            variant="outlined"
            disabled={checking}
            aria-busy={checking}
            onClick={() => void inspectStorageAndSw()}
          >
            <RefreshCw className={checking ? 'animate-spin' : undefined} />
            <span>Vérifier</span>
          </Button>
        </div>
      </div>

      {/* Résumé global */}
      <div
        className={`mb-5 flex flex-wrap items-center justify-between gap-4 rounded-xl p-5 sm:mb-6 sm:p-6 ${
          fullyOfflineReady
            ? 'bg-success-container text-on-success-container'
            : 'bg-warning-container text-on-warning-container'
        }`}
      >
        <div className="space-y-1.5">
          <div className="flex items-center gap-2 text-title-md">
            {fullyOfflineReady ? (
              <>
                <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span>Prête pour l’utilisation hors ligne</span>
              </>
            ) : (
              <>
                <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
                <span>Préparation hors ligne incomplète</span>
              </>
            )}
          </div>
          <p className="text-body-sm">
            {isOnline ? (
              <span className="inline-flex items-center gap-1.5">
                <Wifi className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  Connexion active (utilisée uniquement pour le téléchargement initial de Whisper)
                </span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5">
                <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Actuellement hors ligne — exécution locale uniquement</span>
              </span>
            )}
          </p>
        </div>
        <div className="font-mono text-label-lg tabular-nums">
          {lessonCount} {lessonCount > 1 ? 'leçons locales' : 'leçon locale'}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2">
        {/* Modèle Whisper Base */}
        <div className="flex flex-col justify-between gap-5 rounded-xl border border-outline-variant bg-surface-container-lowest p-5 sm:p-6">
          <div>
            <p className="text-label-md text-on-surface-variant">Reconnaissance vocale locale</p>
            <h2 className="mt-1 font-brand text-headline-sm text-on-surface">
              Whisper Base (~145 Mo)
            </h2>
            <p className="mt-2 text-body-sm text-on-surface-variant">
              Transcrit vos MP3 et votre voix directement dans le navigateur (WebGPU ou WASM). Aucun
              fichier audio n’est envoyé vers un serveur.
            </p>

            <div className="mt-4 text-body-sm">
              {whisperStatus === 'loading' ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-3 text-label-lg font-medium text-primary">
                    <span className="inline-flex items-center gap-1.5">
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      <span>Téléchargement dans le cache local…</span>
                    </span>
                    <span className="font-mono tabular-nums">{whisperLoadProgress} %</span>
                  </div>
                  <LinearProgress
                    label="Téléchargement du modèle Whisper Base"
                    value={whisperLoadProgress}
                    size="md"
                  />
                </div>
              ) : whisperStatus === 'ready' || whisperCached ? (
                <p className="inline-flex items-center gap-1.5 font-medium text-success">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>
                    Disponible hors ligne
                    {whisperBackend ? ` · ${whisperBackend.toUpperCase()}` : ''}
                  </span>
                </p>
              ) : whisperStatus === 'error' ? (
                <p className="text-error">
                  {whisperError || 'Impossible de charger Whisper Base pour le moment.'}
                </p>
              ) : (
                <p className="text-warning">Non encore téléchargé dans ce navigateur.</p>
              )}
            </div>
          </div>

          {whisperStatus !== 'ready' && whisperStatus !== 'loading' && (
            <Button variant="filled" className="w-full" onClick={onLoadWhisper}>
              <Download />
              <span>
                {whisperCached ? 'Charger en mémoire' : 'Télécharger pour usage hors ligne'}
              </span>
            </Button>
          )}
        </div>

        {/* Stockage local & confidentialité */}
        <div className="flex flex-col justify-between gap-5 rounded-xl border border-outline-variant bg-surface-container-lowest p-5 sm:p-6">
          <div>
            <p className="text-label-md text-on-surface-variant">Persistance dans le navigateur</p>
            <h2 className="mt-1 font-brand text-headline-sm text-on-surface">
              Stockage local (IndexedDB)
            </h2>
            <p className="mt-2 text-body-sm text-on-surface-variant">
              Vos leçons, MP3 d’origine et résultats restent exclusivement sur cet appareil. Effacer
              les données du site ou désinstaller l’application peut les supprimer : exportez vos
              sauvegardes <span className="font-mono">.zip</span>.
            </p>

            <dl className="mt-4 space-y-2.5 border-t border-outline-variant pt-3 text-body-sm">
              <div className="flex items-center justify-between gap-3">
                <dt className="inline-flex items-center gap-1.5 text-on-surface-variant">
                  <HardDrive className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Espace utilisé</span>
                </dt>
                <dd className="font-mono text-on-surface tabular-nums">
                  {storageInfo
                    ? `${formatBytes(storageInfo.usage)} / ${formatBytes(storageInfo.quota)}`
                    : 'Indisponible'}
                </dd>
              </div>
              <div className="flex items-center justify-between gap-3">
                <dt className="inline-flex items-center gap-1.5 text-on-surface-variant">
                  <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span>Protection persistance</span>
                </dt>
                <dd className="font-medium text-on-surface">
                  {storageInfo?.persisted === true
                    ? 'Activée'
                    : storageInfo?.persisted === false
                      ? 'Standard'
                      : 'Inconnue'}
                </dd>
              </div>
            </dl>
          </div>

          {storageInfo?.persisted === false && (
            <Button
              variant="outlined"
              className="w-full"
              onClick={() => void handleRequestPersist()}
            >
              Demander un stockage persistant
            </Button>
          )}
        </div>
      </div>

      {/* Garanties de confidentialité */}
      <div className="mt-5 rounded-xl border border-outline-variant bg-surface-container-lowest p-5 sm:mt-6 sm:p-6">
        <h2 className="text-title-md text-on-surface">
          Architecture privée sans serveur externe
        </h2>
        <div className="mt-4 grid grid-cols-1 gap-5 text-body-sm text-on-surface-variant md:grid-cols-3">
          <div>
            <h3 className="text-title-sm text-on-surface">Aucun compte requis</h3>
            <p className="mt-1">
              Toutes les fonctions sont accessibles gratuitement sans inscription ni synchronisation
              cloud.
            </p>
          </div>
          <div>
            <h3 className="text-title-sm text-on-surface">Voix non conservée</h3>
            <p className="mt-1">
              Pendant le shadowing, votre voix est transcrite en mémoire vive puis immédiatement
              libérée.
            </p>
          </div>
          <div>
            <h3 className="text-title-sm text-on-surface">Sauvegarde portable</h3>
            <p className="mt-1">
              Chaque leçon s’exporte en fichier .zip avec son MP3 intact, sa transcription et votre
              progrès.
            </p>
          </div>
        </div>
      </div>
    </section>
  );
};
