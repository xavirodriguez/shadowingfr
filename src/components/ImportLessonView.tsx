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

  return (
    <section className="mx-auto max-w-[820px] px-6 py-10">
      <button
        type="button"
        disabled={isBusy}
        onClick={onBack}
        className="mb-6 inline-flex items-center gap-1.5 text-xs font-medium text-[#52525B] hover:text-[#18181B] disabled:opacity-50 transition-colors cursor-pointer"
      >
        <ArrowLeft className="h-3.5 w-3.5" />
        <span>Retour à la bibliothèque</span>
      </button>

      <div className="mb-8 border-b border-[#E4E4E7] pb-6">
        <p className="text-xs font-medium text-[#52525B]">Étape 1 · Importation locale</p>
        <h1 className="mt-1 font-serif text-3xl font-semibold text-[#18181B]">
          Créer une nouvelle leçon
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-[#52525B]">
          Sélectionnez un fichier MP3 en français. Whisper Base le transcrit localement sur votre
          appareil avec des repères temporels, puis vous vérifiez et ajustez chaque phrase avant
          l’enregistrement.
        </p>
      </div>

      <div className="space-y-6 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-6 sm:p-8">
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
          onKeyDown={(e) => {
            if (!isBusy && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              fileInputRef.current?.click();
            }
          }}
          className={`flex flex-col items-center justify-center rounded-lg border border-dashed px-6 py-10 text-center transition-colors ${
            isBusy
              ? 'cursor-not-allowed border-[#E4E4E7] bg-[#FAF9F6] opacity-70'
              : isDragging
                ? 'cursor-pointer border-[#1D4ED8] bg-[#EFF6FF]'
                : selectedFile
                  ? 'cursor-pointer border-[#047857]/50 bg-[#ECFDF5]/40'
                  : 'cursor-pointer border-[#D4D4D8] bg-[#FAF9F6] hover:border-[#1D4ED8]'
          }`}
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
              <FileAudio className="h-8 w-8 text-[#047857]" />
              <p className="mt-3 font-medium text-sm text-[#18181B]">{selectedFile.name}</p>
              <p className="mt-1 font-mono text-xs text-[#52525B] tabular-nums">
                {formatBytes(selectedFile.size)} · Français · MP3 conservé localement
              </p>
              {!isBusy && (
                <span className="mt-3 text-xs font-medium text-[#1D4ED8] hover:underline">
                  Changer de fichier
                </span>
              )}
            </>
          ) : (
            <>
              <Upload className="h-8 w-8 text-[#52525B]" />
              <p className="mt-3 text-sm font-medium text-[#18181B]">
                Glissez-déposez un fichier MP3 ou cliquez pour parcourir
              </p>
              <p className="mt-1 text-xs text-[#52525B]">
                Format MP3 uniquement · Jusqu’à 50 Mo et 30 minutes recommandées
              </p>
            </>
          )}
        </div>

        {/* Métadonnées de la leçon */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <div className="sm:col-span-2">
            <label htmlFor="lesson-title" className="block text-xs font-medium text-[#18181B]">
              Titre de la leçon
            </label>
            <input
              id="lesson-title"
              type="text"
              disabled={isBusy}
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex. : Entretien radio sur le climat"
              className="mt-1.5 w-full rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-3.5 py-2.5 text-sm text-[#18181B] placeholder:text-[#A1A1AA] focus:border-[#1D4ED8] focus:outline-none disabled:bg-[#FAF9F6]"
            />
          </div>
          <div>
            <span className="block text-xs font-medium text-[#18181B]">Langue</span>
            <div className="mt-1.5 rounded-lg border border-[#E4E4E7] bg-[#FAF9F6] px-3.5 py-2.5 text-sm text-[#52525B]">
              Français (FR)
            </div>
          </div>
        </div>

        {/* Bandeau confidentialité & modèle */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E4E4E7] pt-4 text-xs text-[#52525B]">
          <span className="inline-flex items-center gap-1.5">
            <Lock className="h-3.5 w-3.5 text-[#047857]" />
            <span>Reconnaissance 100 % locale — aucun audio n’est envoyé à un serveur.</span>
          </span>
          <span className="inline-flex items-center gap-1.5">
            {whisperCached || whisperStatus === 'ready' ? (
              <>
                <CheckCircle2 className="h-3.5 w-3.5 text-[#047857]" />
                <span className="text-[#047857]">Whisper Base prêt hors ligne</span>
              </>
            ) : (
              <span>Whisper Base (~145 Mo au 1er lancement)</span>
            )}
          </span>
        </div>

        {/* Progression en direct */}
        {isBusy && (
          <div className="space-y-3 rounded-lg border border-[#E4E4E7] bg-[#FAF9F6] p-5">
            <div className="flex items-center justify-between text-xs font-medium text-[#18181B]">
              <span className="inline-flex items-center gap-2">
                <Loader2 className="h-4 w-4 animate-spin text-[#1D4ED8]" />
                <span>
                  {stage === 'validating' && 'Validation et décodage du fichier MP3…'}
                  {stage === 'loading_model' && 'Chargement du modèle local Whisper Base…'}
                  {stage === 'transcribing' && 'Transcription locale en cours (traitement dans le navigateur)…'}
                  {stage === 'segmenting' && 'Génération des phrases et des intervalles temporels…'}
                </span>
              </span>
              {activeProgress > 0 && (
                <span className="font-mono tabular-nums text-[#1D4ED8]">{activeProgress} %</span>
              )}
            </div>

            <div className="h-2 w-full overflow-hidden rounded-full bg-[#E4E4E7]">
              <div
                className="h-full bg-[#1D4ED8] transition-all duration-200"
                style={{
                  width: `${stage === 'validating' ? 12 : Math.max(8, activeProgress)}%`,
                }}
              />
            </div>

            <div className="flex items-center justify-between text-xs text-[#52525B]">
              <span>Ne fermez pas cet onglet pendant l’analyse.</span>
              <button
                type="button"
                onClick={handleCancel}
                className="inline-flex items-center gap-1 font-medium text-[#BE123C] hover:underline cursor-pointer"
              >
                <X className="h-3.5 w-3.5" />
                <span>Annuler</span>
              </button>
            </div>
          </div>
        )}

        {/* Message d'erreur */}
        {errorMsg && !isBusy && (
          <div
            role="alert"
            className="flex items-start gap-2.5 rounded-lg border border-[#BE123C]/30 bg-[#FFF1F2] p-4 text-xs leading-relaxed text-[#9F1239]"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#BE123C]" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Action principale */}
        <div className="flex flex-wrap items-center justify-end gap-3 pt-2">
          <button
            type="button"
            disabled={isBusy}
            onClick={onBack}
            className="rounded-lg border border-[#E4E4E7] px-4 py-2.5 text-sm font-medium text-[#18181B] hover:bg-[#F4F4F5] disabled:opacity-50 transition-colors cursor-pointer"
          >
            Annuler
          </button>
          <button
            type="button"
            disabled={!selectedFile || isBusy}
            onClick={() => void handleStartImport()}
            className="inline-flex items-center gap-2 rounded-lg bg-[#1D4ED8] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:bg-[#93C5FD] transition-colors cursor-pointer"
          >
            <span>
              {errorMsg && selectedFile ? 'Réessayer la transcription' : 'Transcrire localement'}
            </span>
          </button>
        </div>
      </div>
    </section>
  );
};
