import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  FileAudio,
  Loader2,
  Lock,
  Upload,
  X,
} from 'lucide-react';
import { decodeMp3ToPcmAndPeaks, validateMp3File } from '../audio/mp3Decoder.ts';
import type { WhisperStatus } from '../audio/useWhisperTranscriber.ts';
import { formatBytes } from '../shared/segmentIntegrity.ts';
import {
  createClientId,
  type Lesson,
  type WhisperTranscriptionResult,
} from '../shared/shadowingTypes.ts';
import { buildSegmentsFromWhisperOutput } from '../shared/whisperSegmentation.ts';
import { Button } from './ui/Button.tsx';
import { InlineMessage } from './ui/InlineMessage.tsx';
import { LinearProgress } from './ui/LinearProgress.tsx';

type ImportStage =
  | 'idle'
  | 'validating'
  | 'loading_model'
  | 'transcribing'
  | 'segmenting'
  | 'error';

interface ImportLessonViewProps {
  whisperStatus: WhisperStatus;
  whisperLoadProgress: number;
  whisperTranscribeProgress: number;
  whisperCached: boolean | null;
  onTranscribeLongAudio: (
    pcm16k: Float32Array,
    onProgress?: (progress: number) => void,
  ) => Promise<WhisperTranscriptionResult>;
  onCancelTranscription: () => void;
  onSaveDraftLesson: (lesson: Lesson, audioBlob: Blob) => Promise<void>;
  onBack: () => void;
}

function deriveTitleFromFileName(name: string): string {
  const withoutExt = name.replace(/\.[^.]+$/, '');
  const cleaned = withoutExt.replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
  return cleaned || 'Nouvelle leçon';
}

function getStageLabel(stage: ImportStage): string {
  switch (stage) {
    case 'validating':
      return 'Validation et décodage du fichier MP3…';
    case 'loading_model':
      return 'Chargement du modèle local Whisper Base…';
    case 'transcribing':
      return 'Transcription locale en cours (traitement dans le navigateur)…';
    case 'segmenting':
      return 'Regroupement en mini-paragraphes (jusqu’à 50 mots) et repères temporels…';
    default:
      return '';
  }
}

export const ImportLessonView: React.FC<ImportLessonViewProps> = ({
  whisperStatus,
  whisperLoadProgress,
  whisperTranscribeProgress,
  whisperCached,
  onTranscribeLongAudio,
  onCancelTranscription,
  onSaveDraftLesson,
  onBack,
}) => {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [title, setTitle] = useState('');
  const [stage, setStage] = useState<ImportStage>('idle');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cancelledRef = useRef(false);

  const acceptFile = (file: File) => {
    setErrorMsg(null);
    const err = validateMp3File(file);
    if (err) {
      setSelectedFile(null);
      setErrorMsg(err);
      setStage('error');
      return;
    }
    setSelectedFile(file);
    setTitle((prev) => (prev.trim().length > 0 ? prev : deriveTitleFromFileName(file.name)));
    setStage('idle');
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (file) acceptFile(file);
  };

  const handleDrop = (e: React.DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) acceptFile(file);
  };

  const handleCancel = () => {
    cancelledRef.current = true;
    onCancelTranscription();
    setStage('idle');
    setErrorMsg('Importation annulée. Votre fichier MP3 reste sélectionné pour réessayer.');
  };

  const handleStartImport = async () => {
    if (!selectedFile) return;
    const cleanTitle = title.trim() || deriveTitleFromFileName(selectedFile.name);
    cancelledRef.current = false;
    setErrorMsg(null);

    const validationErr = validateMp3File(selectedFile);
    if (validationErr) {
      setErrorMsg(validationErr);
      setStage('error');
      return;
    }

    try {
      setStage('validating');
      const decoded = await decodeMp3ToPcmAndPeaks(selectedFile);
      if (cancelledRef.current) return;

      setStage(whisperStatus === 'ready' ? 'transcribing' : 'loading_model');
      const result = await onTranscribeLongAudio(decoded.pcm16k, () => {
        if (!cancelledRef.current) {
          setStage('transcribing');
        }
      });
      if (cancelledRef.current) return;

      const trimmedText = result.text.trim();
      if (!trimmedText) {
        throw new Error(
          'Aucune parole en français n’a pu être reconnue dans cet enregistrement. Vérifiez le volume et la clarté de l’audio.',
        );
      }

      setStage('segmenting');
      const segments = buildSegmentsFromWhisperOutput(
        trimmedText,
        result.chunks,
        decoded.durationMs,
      );

      if (segments.length === 0) {
        throw new Error(
          'Impossible de découper automatiquement la transcription en phrases. Veuillez réessayer.',
        );
      }

      const now = Date.now();
      const segmentStates: Record<string, 'pending' | 'practiced'> = {};
      for (const seg of segments) {
        segmentStates[seg.id] = 'pending';
      }

      const lesson: Lesson = {
        id: createClientId('les'),
        title: cleanTitle,
        language: 'fr',
        publishStatus: 'draft',
        durationMs: decoded.durationMs,
        originalFileName: selectedFile.name,
        audioMimeType: selectedFile.type || 'audio/mpeg',
        audioSizeBytes: selectedFile.size,
        transcript: trimmedText,
        waveformPeaks: decoded.waveformPeaks,
        segments,
        segmentStates,
        lastSegmentId: segments[0]?.id ?? null,
        createdAt: now,
        updatedAt: now,
        lastPracticedAt: null,
      };

      await onSaveDraftLesson(lesson, selectedFile);
    } catch (err) {
      if (cancelledRef.current) return;
      setStage('error');
      const msg =
        err instanceof Error
          ? err.message
          : 'Une erreur inattendue est survenue pendant la transcription locale.';
      setErrorMsg(
        msg.toLowerCase().includes('memory') || msg.toLowerCase().includes('oom')
          ? 'Mémoire insuffisante dans le navigateur pour ce fichier. Essayez un MP3 plus court ou fermez les autres onglets.'
          : msg,
      );
    }
  };

  const isBusy =
    stage === 'validating' ||
    stage === 'loading_model' ||
    stage === 'transcribing' ||
    stage === 'segmenting';

  const activeProgress =
    stage === 'loading_model'
      ? whisperLoadProgress
      : stage === 'transcribing'
        ? whisperTranscribeProgress
        : stage === 'segmenting'
          ? 100
          : 0;

  const modelReady = whisperCached === true || whisperStatus === 'ready';
  const cancelledNotice = errorMsg?.startsWith('Importation annulée') ?? false;

  const dropzoneStateClass = isBusy
    ? 'cursor-not-allowed border-outline-variant bg-surface-container opacity-70'
    : isDragging
      ? 'cursor-pointer border-primary bg-primary-container'
      : selectedFile
        ? 'cursor-pointer border-success/60 bg-success-container/40 hover:border-success'
        : 'cursor-pointer border-outline bg-surface-container-low hover:border-primary hover:bg-primary-container/30';

  return (
    <section className="mx-auto max-w-[820px] px-4 py-8 sm:px-6 sm:py-10">
      <Button
        variant="ghost"
        size="sm"
        disabled={isBusy}
        onClick={onBack}
        className="-ml-3 mb-4 px-3"
      >
        <ArrowLeft />
        <span>Retour à la bibliothèque</span>
      </Button>

      <div className="mb-6 border-b border-outline-variant pb-6 sm:mb-8">
        <p className="text-label-md text-primary">Étape 1 · Importation locale</p>
        <h1 className="mt-1.5 font-brand text-headline-lg text-on-surface">
          Créer une nouvelle leçon
        </h1>
        <p className="mt-2 max-w-2xl text-body-md text-on-surface-variant">
          Sélectionnez un fichier MP3 en français. Whisper Base le transcrit localement sur votre
          appareil avec des repères temporels, puis vous vérifiez et ajustez chaque phrase avant
          l’enregistrement.
        </p>
      </div>

      <div className="space-y-6 rounded-xl border border-outline-variant bg-surface-container-lowest p-5 sm:p-8">
        {/* Zone de dépôt MP3 */}
        <div
          onDragOver={(e) => {
            e.preventDefault();
            if (!isBusy) setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          onClick={() => !isBusy && fileInputRef.current?.click()}
          role="button"
          tabIndex={isBusy ? -1 : 0}
          aria-disabled={isBusy}
          aria-label="Sélectionner un fichier MP3 à importer"
          onKeyDown={(e) => {
            if (!isBusy && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={`flex flex-col items-center justify-center rounded-lg border-2 border-dashed px-6 py-10 text-center transition-colors duration-150 ${dropzoneStateClass}`}
        >
          <input
            ref={fileInputRef}
            type="file"
            accept=".mp3,audio/mpeg,audio/mp3"
            onChange={handleFileChange}
            disabled={isBusy}
            className="hidden"
          />

          {selectedFile ? (
            <>
              <FileAudio className="h-9 w-9 text-success" aria-hidden="true" />
              <p className="mt-3 text-title-md break-all text-on-surface">{selectedFile.name}</p>
              <p className="mt-1 font-mono text-body-sm text-on-surface-variant tabular-nums">
                {formatBytes(selectedFile.size)} · Français · MP3 conservé localement
              </p>
              {!isBusy && (
                <span className="mt-3 text-label-md font-semibold text-primary">
                  Changer de fichier
                </span>
              )}
            </>
          ) : (
            <>
              <span className="flex h-14 w-14 items-center justify-center rounded-full bg-secondary-container text-on-secondary-container">
                <Upload className="h-6 w-6" aria-hidden="true" />
              </span>
              <p className="mt-3 text-title-md text-on-surface">
                Glissez-déposez un fichier MP3 ou cliquez pour parcourir
              </p>
              <p className="mt-1 text-body-sm text-on-surface-variant">
                Format MP3 uniquement · Jusqu’à 50 Mo et 30 minutes recommandées
              </p>
            </>
          )}
        </div>

        {/* Métadonnées de la leçon */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label htmlFor="lesson-title" className="block text-label-lg text-on-surface">
              Titre de la leçon
            </label>
            <input
              id="lesson-title"
              type="text"
              disabled={isBusy}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex. : Entretien radio sur le climat"
              className="field mt-1.5"
            />
          </div>
          <div>
            <span className="block text-label-lg text-on-surface">Langue</span>
            <div className="field mt-1.5 flex items-center bg-surface-container text-on-surface-variant">
              Français (FR)
            </div>
          </div>
        </div>

        {/* Bandeau confidentialité & modèle */}
        <div className="flex flex-wrap items-center justify-between gap-x-5 gap-y-2 border-t border-outline-variant pt-4 text-label-md text-on-surface-variant">
          <span className="inline-flex items-center gap-1.5">
            <Lock className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
            <span>Reconnaissance 100 % locale — aucun audio n’est envoyé à un serveur.</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            {modelReady ? (
              <>
                <CheckCircle2 className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
                <span className="text-success">Whisper Base prêt hors ligne</span>
              </>
            ) : (
              <span>Whisper Base (~145 Mo au 1er lancement)</span>
            )}
          </span>
        </div>

        {/* Progression en direct */}
        {isBusy && (
          <div
            role="status"
            aria-live="polite"
            className="space-y-3 rounded-lg bg-surface-container p-4 sm:p-5"
          >
            <div className="flex items-start justify-between gap-3">
              <span className="inline-flex items-start gap-2 text-title-sm text-on-surface">
                <Loader2
                  className="mt-0.5 h-4 w-4 shrink-0 animate-spin text-primary"
                  aria-hidden="true"
                />
                <span>{getStageLabel(stage)}</span>
              </span>
              {activeProgress > 0 && (
                <span className="font-mono text-label-lg text-primary tabular-nums">
                  {activeProgress} %
                </span>
              )}
            </div>

            <LinearProgress
              label="Progression de l’import local"
              value={stage === 'validating' ? 12 : Math.max(8, activeProgress)}
              size="md"
            />

            <div className="flex flex-wrap items-center justify-between gap-2 text-body-sm text-on-surface-variant">
              <span>Ne fermez pas cet onglet pendant l’analyse.</span>
              <Button
                variant="danger-text"
                size="sm"
                onClick={handleCancel}
                className="-my-1 h-8 px-2"
              >
                <X />
                <span>Annuler</span>
              </Button>
            </div>
          </div>
        )}

        {/* Message d'erreur */}
        {errorMsg && !isBusy && (
          <InlineMessage
            tone={cancelledNotice ? 'warning' : 'error'}
            icon={<AlertTriangle />}
          >
            {errorMsg}
          </InlineMessage>
        )}

        {/* Action principale */}
        <div className="flex flex-col-reverse gap-2 pt-2 sm:flex-row sm:items-center sm:justify-end sm:gap-3">
          <Button variant="ghost" disabled={isBusy} onClick={onBack}>
            Annuler
          </Button>
          <Button
            variant="filled"
            disabled={!selectedFile || isBusy}
            onClick={() => void handleStartImport()}
          >
            <span>
              {errorMsg && selectedFile ? 'Réessayer la transcription' : 'Transcrire localement'}
            </span>
          </Button>
        </div>
      </div>
    </section>
  );
};
