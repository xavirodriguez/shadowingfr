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
    <section className="mx-auto max-w-[980px] px-6 py-10">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-[#E4E4E7] pb-6">
        <div>
          <p className="text-xs font-medium text-[#52525B]">Préparation &amp; confidentialité</p>
          <h1 className="mt-1 font-serif text-3xl font-semibold text-[#18181B]">
            Fonctionnement hors ligne
          </h1>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#52525B]">
            Une fois l’application et le modèle Whisper Base mis en cache sur cet appareil, vous
            pouvez importer, transcrire, éditer et pratiquer sans connexion Internet.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <PWAInstallButton />
          <button
            type="button"
            disabled={checking}
            onClick={() => void inspectStorageAndSw()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-4 py-2 text-xs font-medium text-[#18181B] whitespace-nowrap hover:bg-[#F4F4F5] disabled:opacity-60 transition-colors cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${checking ? 'animate-spin' : ''}`} />
            <span>Vérifier</span>
          </button>
        </div>
      </div>

      {/* Résumé global */}
      <div className="mb-6 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-sm font-semibold">
              {fullyOfflineReady ? (
                <>
                  <CheckCircle2 className="h-4 w-4 text-[#047857]" />
                  <span className="text-[#047857]">Prête pour l’utilisation hors ligne</span>
                </>
              ) : (
                <>
                  <AlertTriangle className="h-4 w-4 text-[#B45309]" />
                  <span className="text-[#B45309]">Préparation hors ligne incomplète</span>
                </>
              )}
            </div>
            <p className="text-xs text-[#52525B]">
              {isOnline ? (
                <span className="inline-flex items-center gap-1.5">
                  <Wifi className="h-3.5 w-3.5 text-[#18181B]" />
                  <span>Connexion active (utilisée uniquement pour le téléchargement initial de Whisper)</span>
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5">
                  <WifiOff className="h-3.5 w-3.5 text-[#B45309]" />
                  <span>Actuellement hors ligne — exécution locale uniquement</span>
                </span>
              )}
            </p>
          </div>
          <div className="font-mono text-xs text-[#52525B] tabular-nums">
            {lessonCount} {lessonCount > 1 ? 'leçons locales' : 'leçon locale'}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        {/* Modèle Whisper Base */}
        <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-6 flex flex-col justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#52525B]">Reconnaissance vocale locale</p>
            <h2 className="mt-1 font-serif text-xl font-semibold text-[#18181B]">
              Whisper Base (~145 Mo)
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[#52525B]">
              Transcrit vos MP3 et votre voix directement dans le navigateur (WebGPU ou WASM). Aucun
              fichier audio n’est envoyé vers un serveur.
            </p>

            <div className="mt-4 text-xs font-medium">
              {whisperStatus === 'loading' ? (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[#1D4ED8]">
                    <span className="inline-flex items-center gap-1.5">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Téléchargement dans le cache local…</span>
                    </span>
                    <span className="font-mono tabular-nums">{whisperLoadProgress} %</span>
                  </div>
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#E4E4E7]">
                    <div
                      className="h-full bg-[#1D4ED8] transition-all duration-150"
                      style={{ width: `${whisperLoadProgress}%` }}
                    />
                  </div>
                </div>
              ) : whisperStatus === 'ready' || whisperCached ? (
                <p className="inline-flex items-center gap-1.5 text-[#047857]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>
                    Disponible hors ligne
                    {whisperBackend ? ` · ${whisperBackend.toUpperCase()}` : ''}
                  </span>
                </p>
              ) : whisperStatus === 'error' ? (
                <p className="text-[#BE123C]">
                  {whisperError || 'Impossible de charger Whisper Base pour le moment.'}
                </p>
              ) : (
                <p className="text-[#B45309]">Non encore téléchargé dans ce navigateur.</p>
              )}
            </div>
          </div>

          {whisperStatus !== 'ready' && whisperStatus !== 'loading' && (
            <button
              type="button"
              onClick={onLoadWhisper}
              className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2.5 text-xs font-medium text-white hover:bg-[#1E40AF] transition-colors cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>{whisperCached ? 'Charger en mémoire' : 'Télécharger pour usage hors ligne'}</span>
            </button>
          )}
        </div>

        {/* Stockage local & confidentialité */}
        <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-6 flex flex-col justify-between gap-4">
          <div>
            <p className="text-xs font-medium text-[#52525B]">Persistance dans le navigateur</p>
            <h2 className="mt-1 font-serif text-xl font-semibold text-[#18181B]">
              Stockage local (IndexedDB)
            </h2>
            <p className="mt-2 text-xs leading-relaxed text-[#52525B]">
              Vos leçons, MP3 d’origine et résultats restent exclusivement sur cet appareil. Effacer
              les données du site ou désinstaller l’application peut les supprimer : exportez vos
              sauvegardes <span className="font-mono">.zip</span>.
            </p>

            <dl className="mt-4 space-y-2 border-t border-[#E4E4E7] pt-3 text-xs">
              <div className="flex items-center justify-between">
                <dt className="inline-flex items-center gap-1.5 text-[#52525B]">
                  <HardDrive className="h-3.5 w-3.5" />
                  <span>Espace utilisé</span>
                </dt>
                <dd className="font-mono text-[#18181B] tabular-nums">
                  {storageInfo
                    ? `${formatBytes(storageInfo.usage)} / ${formatBytes(storageInfo.quota)}`
                    : 'Indisponible'}
                </dd>
              </div>
              <div className="flex items-center justify-between">
                <dt className="inline-flex items-center gap-1.5 text-[#52525B]">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  <span>Protection persistance</span>
                </dt>
                <dd className="font-medium text-[#18181B]">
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
            <button
              type="button"
              onClick={() => void handleRequestPersist()}
              className="rounded-lg border border-[#E4E4E7] bg-[#FAF9F6] px-4 py-2.5 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] transition-colors cursor-pointer"
            >
              Demander un stockage persistant
            </button>
          )}
        </div>
      </div>

      {/* Garanties de confidentialité */}
      <div className="mt-6 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-6">
        <h3 className="text-sm font-semibold text-[#18181B]">
          Architecture privée sans serveur externe
        </h3>
        <div className="mt-3 grid grid-cols-1 gap-4 text-xs leading-relaxed text-[#52525B] md:grid-cols-3">
          <div>
            <p className="font-medium text-[#18181B]">Aucun compte requis</p>
            <p className="mt-1">Toutes les fonctions sont accessibles gratuitement sans inscription ni synchronisation cloud.</p>
          </div>
          <div>
            <p className="font-medium text-[#18181B]">Voix non conservée</p>
            <p className="mt-1">Pendant le shadowing, votre voix est transcrite en mémoire vive puis immédiatement libérée.</p>
          </div>
          <div>
            <p className="font-medium text-[#18181B]">Sauvegarde portable</p>
            <p className="mt-1">Chaque leçon s’exporte en fichier .zip avec son MP3 intact, sa transcription et votre progrès.</p>
          </div>
        </div>
      </div>
    </section>
  );
};
