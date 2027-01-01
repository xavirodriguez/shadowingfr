import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Edit3,
  Loader2,
  Mic,
  MicOff,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Square,
  XCircle,
} from 'lucide-react';
import type { MicDiagnostic } from '../audio/micPermissionDiagnostics.ts';
import { useMicrophoneSession } from '../audio/useMicrophoneSession.ts';
import type { WhisperStatus } from '../audio/useWhisperTranscriber.ts';
import type { WhisperBackend } from '../audio/whisperProtocol.ts';
import {
  computeLessonProgress,
  formatTimestamp,
} from '../shared/segmentIntegrity.ts';
import {
  createEvaluationErrorResult,
  evaluateShadowingAttempt,
  type ShadowingEvaluationResult,
} from '../shared/shadowingEvaluation.ts';
import {
  createClientId,
  PLAYBACK_SPEEDS,
  type Lesson,
  type PlaybackSpeed,
  type PracticeAttempt,
  type ShadowingPreferences,
} from '../shared/shadowingTypes.ts';
import { DEFAULT_VAD_THRESHOLDS } from '../shared/types.ts';

interface ShadowingStudioProps {
  lesson: Lesson;
  audioBlob: Blob | null;
  preferences: ShadowingPreferences;
  whisperStatus: WhisperStatus;
  whisperLoadProgress: number;
  whisperBackend: WhisperBackend | null;
  whisperCached: boolean | null;
  whisperModelId: string;
  onLoadWhisper: () => void;
  onTranscribePhrase: (pcm16k: Float32Array) => Promise<string>;
  onRecordAttempt: (attempt: PracticeAttempt, markPracticed: boolean) => Promise<void>;
  onUpdatePreferences: (partial: Partial<ShadowingPreferences>) => void;
  onOpenEditor: () => void;
  onBack: () => void;
}

function getInitialSegmentIndex(lesson: Lesson): number {
  if (lesson.lastSegmentId) {
    const idx = lesson.segments.findIndex((s) => s.id === lesson.lastSegmentId);
    if (idx >= 0) return idx;
  }
  const firstPending = lesson.segments.findIndex(
    (s) => lesson.segmentStates[s.id] !== 'practiced',
  );
  return firstPending >= 0 ? firstPending : 0;
}

export const ShadowingStudio: React.FC<ShadowingStudioProps> = ({
  lesson,
  audioBlob,
  preferences,
  whisperStatus,
  whisperLoadProgress,
  whisperBackend,
  whisperCached,
  whisperModelId,
  onLoadWhisper,
  onTranscribePhrase,
  onRecordAttempt,
  onUpdatePreferences,
  onOpenEditor,
  onBack,
}) => {
  const [currentIndex, setCurrentIndex] = useState<number>(() =>
    getInitialSegmentIndex(lesson),
  );
  const [isPlayingModel, setIsPlayingModel] = useState(false);
  const [loopEnabled, setLoopEnabled] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [isEvaluating, setIsEvaluating] = useState(false);
  const [recordingVoicedMs, setRecordingVoicedMs] = useState(0);
  const [micError, setMicError] = useState<MicDiagnostic | null>(null);
  const [evaluation, setEvaluation] = useState<ShadowingEvaluationResult | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const loopRef = useRef(loopEnabled);
  const captureStopRef = useRef<
    (() => { voicedMs: number; pcm16k: Float32Array }) | null
  >(null);
  const noiseFloorRef = useRef(0.004);
  const genRef = useRef(0);

  loopRef.current = loopEnabled;

  const { liveRms, ensureMicConnected, measureNoiseFloor, startCaptureWindow, teardownMic } =
    useMicrophoneSession();

  const currentSegment = lesson.segments[currentIndex];
  const progress = useMemo(() => computeLessonProgress(lesson), [lesson]);

  useEffect(() => {
    if (!audioBlob) {
      setAudioUrl(null);
      return;
    }
    const url = URL.createObjectURL(audioBlob);
    setAudioUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [audioBlob]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = preferences.playbackSpeed;
    const pitchAudio = audio as HTMLAudioElement & {
      preservesPitch?: boolean;
      mozPreservesPitch?: boolean;
      webkitPreservesPitch?: boolean;
    };
    pitchAudio.preservesPitch = true;
    pitchAudio.mozPreservesPitch = true;
    pitchAudio.webkitPreservesPitch = true;
  }, [preferences.playbackSpeed]);

  const stopModelPlayback = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const audio = audioRef.current;
    if (audio && !audio.paused) {
      audio.pause();
    }
    setIsPlayingModel(false);
  }, []);

  const stopRecordingRaw = useCallback(() => {
    if (captureStopRef.current) {
      const summary = captureStopRef.current();
      captureStopRef.current = null;
      return summary;
    }
    return null;
  }, []);

  useEffect(() => {
    return () => {
      genRef.current += 1;
      stopModelPlayback();
      stopRecordingRaw();
      teardownMic();
    };
  }, [stopModelPlayback, stopRecordingRaw, teardownMic]);

  const playSegment = useCallback(
    async (indexOverride?: number) => {
      const seg = lesson.segments[indexOverride ?? currentIndex];
      const audio = audioRef.current;
      if (!seg || !audio) return;
      stopModelPlayback();
      if (isRecording) {
        stopRecordingRaw();
        setIsRecording(false);
      }

      const startSec = seg.startMs / 1000;
      const endSec = seg.endMs / 1000;
      audio.playbackRate = preferences.playbackSpeed;

      try {
        audio.currentTime = startSec;
        await audio.play();
        setIsPlayingModel(true);

        const watch = () => {
          if (audio.paused || audio.ended) {
            setIsPlayingModel(false);
            return;
          }
          if (audio.currentTime >= endSec - 0.015) {
            if (loopRef.current) {
              audio.currentTime = startSec;
            } else {
              stopModelPlayback();
              return;
            }
          }
          rafRef.current = requestAnimationFrame(watch);
        };
        rafRef.current = requestAnimationFrame(watch);
      } catch {
        setIsPlayingModel(false);
      }
    },
    [currentIndex, isRecording, lesson.segments, preferences.playbackSpeed, stopModelPlayback, stopRecordingRaw],
  );

  const handleTogglePlayModel = () => {
    if (isPlayingModel) {
      stopModelPlayback();
    } else {
      void playSegment();
    }
  };

  const handleStartRecording = async () => {
    if (!currentSegment || isEvaluating) return;
    setMicError(null);
    setEvaluation(null);
    stopModelPlayback();

    const diag = await ensureMicConnected();
    if (diag) {
      setMicError(diag);
      return;
    }

    // Calibrage rapide du silence ambiant au 1er enregistrement
    if (noiseFloorRef.current === 0.004) {
      const floor = await measureNoiseFloor(350);
      noiseFloorRef.current = Math.max(0.001, Math.min(0.05, floor));
    }

    setRecordingVoicedMs(0);
    setIsRecording(true);
    const handle = startCaptureWindow(noiseFloorRef.current, DEFAULT_VAD_THRESHOLDS, (snap) => {
      setRecordingVoicedMs(snap.voicedMs);
    });
    captureStopRef.current = handle.stop;
  };

  const handleStopAndEvaluate = async () => {
    if (!isRecording || !currentSegment) return;
    const gen = genRef.current;
    const summary = stopRecordingRaw();
    setIsRecording(false);
    setIsEvaluating(true);

    const voicedMs = summary?.voicedMs ?? 0;
    const pcm16k = summary?.pcm16k ?? new Float32Array(0);
    const now = Date.now();

    let evalResult: ShadowingEvaluationResult;
    if (pcm16k.length < 3200 || voicedMs < 150) {
      evalResult = evaluateShadowingAttempt(
        currentSegment.text,
        '',
        preferences.matchThreshold,
      );
    } else {
      try {
        const transcript = await onTranscribePhrase(pcm16k);
        if (genRef.current !== gen) return;
        evalResult = evaluateShadowingAttempt(
          currentSegment.text,
          transcript,
          preferences.matchThreshold,
        );
      } catch (err) {
        if (genRef.current !== gen) return;
        evalResult = createEvaluationErrorResult(
          preferences.matchThreshold,
          err instanceof Error
            ? err.message
            : 'Whisper local n’a pas pu traiter cet essai (vérifiez la disponibilité du modèle hors ligne).',
        );
      }
    }

    setEvaluation(evalResult);
    setIsEvaluating(false);

    // Enregistre uniquement le résultat textuel — jamais le flux audio vocal
    const attempt: PracticeAttempt = {
      id: createClientId('att'),
      lessonId: lesson.id,
      segmentId: currentSegment.id,
      createdAt: now,
      voicedMs,
      transcript: evalResult.transcript,
      matchRatio: evalResult.matchRatio,
      threshold: evalResult.threshold,
      status: evalResult.status,
      whisperModel: whisperModelId,
      ...(evalResult.errorMessage ? { errorMessage: evalResult.errorMessage } : {}),
    };

    const markPracticed = evalResult.status === 'matched';
    await onRecordAttempt(attempt, markPracticed);
  };

  const handleJump = (nextIdx: number) => {
    if (nextIdx < 0 || nextIdx >= lesson.segments.length) return;
    genRef.current += 1;
    stopModelPlayback();
    stopRecordingRaw();
    setIsRecording(false);
    setIsEvaluating(false);
    setEvaluation(null);
    setMicError(null);
    setCurrentIndex(nextIdx);
  };

  const handleMarkManualPracticed = async () => {
    if (!currentSegment) return;
    const attempt: PracticeAttempt = {
      id: createClientId('att'),
      lessonId: lesson.id,
      segmentId: currentSegment.id,
      createdAt: Date.now(),
      voicedMs: 0,
      transcript: evaluation?.transcript ?? '',
      matchRatio: evaluation?.matchRatio ?? null,
      threshold: preferences.matchThreshold,
      status: evaluation?.status ?? 'partial',
      whisperModel: whisperModelId,
    };
    await onRecordAttempt(attempt, true);
    if (currentIndex < lesson.segments.length - 1) {
      handleJump(currentIndex + 1);
    }
  };

  const rmsPercent = Math.min(100, Math.round((liveRms / 0.15) * 100));

  if (!currentSegment) {
    return (
      <section className="mx-auto max-w-[780px] px-6 py-12 text-center">
        <p className="font-serif text-xl font-semibold text-[#18181B]">
          Cette leçon ne contient aucune phrase exploitable.
        </p>
        <button
          type="button"
          onClick={onOpenEditor}
          className="mt-4 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1E40AF] cursor-pointer"
        >
          Ouvrir l’éditeur de segmentation
        </button>
      </section>
    );
  }

  const segState = lesson.segmentStates[currentSegment.id] === 'practiced';

  return (
    <section className="mx-auto max-w-[1320px] px-6 py-8">
      {audioUrl && <audio ref={audioRef} src={audioUrl} preload="auto" className="hidden" />}

      {/* En-tête de session */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-[#E4E4E7] pb-5">
        <div>
          <button
            type="button"
            onClick={onBack}
            className="mb-1 inline-flex items-center gap-1.5 text-xs font-medium text-[#52525B] hover:text-[#18181B] cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Bibliothèque</span>
          </button>
          <h1 className="font-serif text-2xl font-semibold text-[#18181B]">{lesson.title}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#52525B]">
            <span>Français</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {progress.practicedCount} / {progress.totalCount} phrases pratiquées ({progress.percent} %)
            </span>
          </div>
        </div>

        <button
          type="button"
          onClick={onOpenEditor}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-3.5 py-2 text-xs font-medium text-[#18181B] whitespace-nowrap hover:bg-[#F4F4F5] transition-colors cursor-pointer"
        >
          <Edit3 className="h-3.5 w-3.5" />
          <span>Modifier la segmentation</span>
        </button>
      </div>

      {/* Leçon terminée */}
      {progress.status === 'completed' && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#047857]/30 bg-[#ECFDF5] px-5 py-3.5 text-xs text-[#065F46]">
          <span className="inline-flex items-center gap-2 font-medium">
            <CheckCircle2 className="h-4 w-4 text-[#047857]" />
            <span>
              Leçon terminée ! Vous pouvez réécouter et répéter librement n’importe quelle phrase.
            </span>
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
        {/* Scène de shadowing (gauche) */}
        <div className="space-y-6 lg:col-span-8">
          <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-6 sm:p-8 space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-[#52525B]">
              <span className="font-mono tabular-nums">
                Phrase {currentIndex + 1} sur {lesson.segments.length} ·{' '}
                {formatTimestamp(currentSegment.startMs)} → {formatTimestamp(currentSegment.endMs)}
              </span>
              <span
                className={`inline-flex items-center gap-1 font-medium ${
                  segState ? 'text-[#047857]' : 'text-[#52525B]'
                }`}
              >
                {segState ? (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    <span>Pratiquée</span>
                  </>
                ) : (
                  <span>À pratiquer</span>
                )}
              </span>
            </div>

            {/* Phrase cible */}
            <div className="rounded-lg border border-[#E4E4E7] bg-[#FAF9F6] px-6 py-6">
              <p className="font-serif text-2xl sm:text-3xl leading-relaxed text-[#18181B]">
                {currentSegment.text}
              </p>
            </div>

            {/* Contrôles d'écoute de la phrase originale */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!audioUrl}
                  onClick={handleTogglePlayModel}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#18181B] px-4 py-2.5 text-xs font-medium text-white whitespace-nowrap hover:bg-[#27272A] disabled:opacity-50 transition-colors cursor-pointer"
                >
                  {isPlayingModel ? (
                    <>
                      <Pause className="h-3.5 w-3.5" />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play className="h-3.5 w-3.5" />
                      <span>Écouter l’original</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  disabled={!audioUrl}
                  onClick={() => void playSegment()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-2.5 text-xs font-medium text-[#18181B] whitespace-nowrap hover:bg-[#F4F4F5] transition-colors cursor-pointer"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Répéter</span>
                </button>
                <button
                  type="button"
                  aria-pressed={loopEnabled}
                  onClick={() => setLoopEnabled((v) => !v)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2.5 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                    loopEnabled
                      ? 'border-[#1D4ED8] bg-[#EFF6FF] text-[#1D4ED8]'
                      : 'border-[#E4E4E7] bg-[#FFFFFF] text-[#52525B] hover:text-[#18181B]'
                  }`}
                >
                  <Repeat className="h-3.5 w-3.5" />
                  <span>Boucle</span>
                </button>
              </div>

              <div className="flex items-center gap-1 rounded-lg bg-[#F4F4F5] p-1">
                {PLAYBACK_SPEEDS.map((spd: PlaybackSpeed) => (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => onUpdatePreferences({ playbackSpeed: spd })}
                    className={`rounded-md px-2 py-1 font-mono text-xs tabular-nums transition-colors cursor-pointer ${
                      preferences.playbackSpeed === spd
                        ? 'bg-[#FFFFFF] text-[#18181B] shadow-xs'
                        : 'text-[#52525B] hover:text-[#18181B]'
                    }`}
                  >
                    {spd}×
                  </button>
                ))}
              </div>
            </div>

            {/* Capture micro locale & évaluation Whisper */}
            <div className="border-t border-[#E4E4E7] pt-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-xs text-[#52525B]">
                  {isRecording ? (
                    <>
                      <Mic className="h-4 w-4 text-[#1D4ED8]" />
                      <span className="font-medium text-[#1D4ED8]">
                        Enregistrement local actif (en mémoire vive uniquement)
                      </span>
                    </>
                  ) : isEvaluating ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin text-[#1D4ED8]" />
                      <span className="font-medium text-[#1D4ED8]">
                        Analyse locale avec Whisper Base…
                      </span>
                    </>
                  ) : (
                    <>
                      <MicOff className="h-4 w-4 text-[#71717A]" />
                      <span>Votre voix n’est jamais envoyée ni conservée après évaluation.</span>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {!isRecording ? (
                    <button
                      type="button"
                      disabled={isEvaluating}
                      onClick={() => void handleStartRecording()}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2.5 text-xs font-medium text-white whitespace-nowrap hover:bg-[#1E40AF] disabled:opacity-60 transition-colors cursor-pointer"
                    >
                      <Mic className="h-3.5 w-3.5" />
                      <span>{evaluation ? 'Réessayer' : 'Enregistrer ma voix'}</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleStopAndEvaluate()}
                      className="inline-flex items-center gap-2 rounded-lg bg-[#BE123C] px-4 py-2.5 text-xs font-medium text-white whitespace-nowrap hover:bg-[#9F1239] transition-colors cursor-pointer"
                    >
                      <Square className="h-3 w-3 fill-current" />
                      <span>Arrêter et évaluer</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Niveau sonore */}
              <div className="space-y-1">
                <div className="h-2 w-full overflow-hidden rounded-full bg-[#E4E4E7]">
                  <div
                    className={`h-full transition-all duration-75 ${
                      isRecording ? 'bg-[#1D4ED8]' : 'bg-[#D4D4D8]'
                    }`}
                    style={{ width: `${isRecording ? rmsPercent : 0}%` }}
                  />
                </div>
                {isRecording && (
                  <p className="font-mono text-[11px] text-[#52525B] tabular-nums">
                    Parole détectée : {(recordingVoicedMs / 1000).toFixed(1)} s
                  </p>
                )}
              </div>

              {micError && (
                <div className="flex items-start gap-2 rounded-lg border border-[#BE123C]/30 bg-[#FFF1F2] p-3 text-xs text-[#9F1239]">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#BE123C]" />
                  <div>
                    <p className="font-semibold">{micError.title}</p>
                    <p className="mt-0.5">{micError.message}</p>
                  </div>
                </div>
              )}

              {/* Résultat détaillé 5 états */}
              {evaluation && (
                <div className="rounded-lg border border-[#E4E4E7] bg-[#FAF9F6] p-5 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span
                      className={`inline-flex items-center gap-1.5 font-semibold ${
                        evaluation.status === 'matched'
                          ? 'text-[#047857]'
                          : evaluation.status === 'partial'
                            ? 'text-[#B45309]'
                            : 'text-[#BE123C]'
                      }`}
                    >
                      {evaluation.status === 'matched' && <CheckCircle2 className="h-4 w-4" />}
                      {evaluation.status === 'partial' && <AlertCircle className="h-4 w-4" />}
                      {(evaluation.status === 'mismatch' ||
                        evaluation.status === 'no_speech' ||
                        evaluation.status === 'error') && <XCircle className="h-4 w-4" />}
                      <span>
                        {evaluation.status === 'matched' && 'Correspondance suffisante'}
                        {evaluation.status === 'partial' && 'Correspondance partielle'}
                        {evaluation.status === 'mismatch' && 'Différences importantes'}
                        {evaluation.status === 'no_speech' && 'Aucune parole reconnue'}
                        {evaluation.status === 'error' && 'Erreur de traitement Whisper'}
                      </span>
                    </span>

                    {evaluation.matchRatio !== null && (
                      <span className="font-mono text-[#52525B] tabular-nums">
                        {Math.round(evaluation.matchRatio * 100)} % (seuil{' '}
                        {Math.round(evaluation.threshold * 100)} %)
                      </span>
                    )}
                  </div>

                  {evaluation.status === 'error' && evaluation.errorMessage && (
                    <p className="text-xs text-[#9F1239]">
                      {evaluation.errorMessage} Cet essai n’est pas comptabilisé comme réussi.
                    </p>
                  )}

                  {evaluation.wordEval && evaluation.wordEval.words.length > 0 && (
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1.5 font-serif text-lg leading-relaxed">
                      {evaluation.wordEval.words.map((w, idx) => (
                        <span
                          key={`${w.normalized}-${idx}`}
                          title={
                            w.status === 'matched'
                              ? 'Mot reconnu'
                              : w.heard
                                ? `Entendu : ${w.heard}`
                                : 'Mot non reconnu'
                          }
                          className={
                            w.status === 'matched'
                              ? 'text-[#047857]'
                              : 'text-[#BE123C] underline decoration-[#BE123C] decoration-dashed underline-offset-4'
                          }
                        >
                          {w.display}
                          {w.status === 'substituted' && w.heard && (
                            <span className="ml-0.5 font-sans text-[11px] text-[#71717A] no-underline">
                              ({w.heard})
                            </span>
                          )}
                        </span>
                      ))}
                    </div>
                  )}

                  {evaluation.status !== 'error' && (
                    <p className="text-xs text-[#52525B]">
                      Entendu :{' '}
                      <span className="text-[#18181B]">
                        {evaluation.transcript
                          ? `« ${evaluation.transcript} »`
                          : '(aucun mot détecté)'}
                      </span>
                    </p>
                  )}

                  <p className="border-t border-[#E4E4E7] pt-2.5 text-[11px] leading-relaxed text-[#52525B]">
                    Note : Whisper vérifie la correspondance textuelle des mots reconnus. Un score
                    élevé ne garantit pas à lui seul la justesse phonétique de l’accent ou de
                    l’intonation.
                  </p>
                </div>
              )}
            </div>

            {/* Navigation libre entre phrases */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E4E4E7] pt-4">
              <button
                type="button"
                disabled={currentIndex === 0}
                onClick={() => handleJump(currentIndex - 1)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-3.5 py-2 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] disabled:opacity-40 transition-colors cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Précédente</span>
              </button>

              <div className="flex items-center gap-2">
                {!segState && (
                  <button
                    type="button"
                    onClick={() => void handleMarkManualPracticed()}
                    className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-3.5 py-2 text-xs font-medium text-[#52525B] hover:text-[#18181B] transition-colors cursor-pointer"
                  >
                    Marquer pratiquée
                  </button>
                )}
                <button
                  type="button"
                  disabled={currentIndex >= lesson.segments.length - 1}
                  onClick={() => handleJump(currentIndex + 1)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#18181B] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#27272A] disabled:opacity-40 transition-colors cursor-pointer"
                >
                  <span>Suivante</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Panneau latéral : progression, Whisper & liste des phrases */}
        <aside className="space-y-5 lg:col-span-4 lg:self-start">
          <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5 space-y-4">
            <h2 className="text-sm font-semibold text-[#18181B]">Réglages locaux</h2>

            <div>
              <div className="flex justify-between text-xs">
                <label htmlFor="match-threshold" className="font-medium text-[#18181B]">
                  Seuil de correspondance
                </label>
                <span className="font-mono text-[#52525B] tabular-nums">
                  {Math.round(preferences.matchThreshold * 100)} %
                </span>
              </div>
              <input
                id="match-threshold"
                type="range"
                min={0.5}
                max={0.9}
                step={0.05}
                value={preferences.matchThreshold}
                onChange={(e) =>
                  onUpdatePreferences({ matchThreshold: Number(e.target.value) })
                }
                className="mt-1.5 w-full accent-[#1D4ED8]"
              />
            </div>

            <div className="border-t border-[#E4E4E7] pt-3 text-xs text-[#52525B]">
              {whisperStatus === 'ready' ? (
                <p className="inline-flex items-center gap-1.5 text-[#047857] font-medium">
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  <span>
                    Whisper Base prêt ({whisperBackend?.toUpperCase() ?? 'WASM'})
                  </span>
                </p>
              ) : whisperStatus === 'loading' ? (
                <div className="space-y-1.5">
                  <div className="flex justify-between text-[#1D4ED8]">
                    <span>Chargement Whisper Base…</span>
                    <span className="font-mono tabular-nums">{whisperLoadProgress} %</span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E4E4E7]">
                    <div
                      className="h-full bg-[#1D4ED8]"
                      style={{ width: `${whisperLoadProgress}%` }}
                    />
                  </div>
                </div>
              ) : whisperStatus === 'transcribing' ? (
                <p className="inline-flex items-center gap-1.5 text-[#1D4ED8]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  <span>Transcription en cours…</span>
                </p>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <span>
                    {whisperCached
                      ? 'Modèle en cache, prêt à charger.'
                      : 'Modèle non chargé (~145 Mo).'}
                  </span>
                  <button
                    type="button"
                    onClick={onLoadWhisper}
                    className="font-medium text-[#1D4ED8] hover:underline whitespace-nowrap cursor-pointer"
                  >
                    Charger
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Liste des phrases de la leçon */}
          <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF]">
            <div className="flex items-center justify-between border-b border-[#E4E4E7] px-5 py-3.5">
              <h2 className="text-sm font-semibold text-[#18181B]">Phrases de la leçon</h2>
              <span className="font-mono text-xs text-[#52525B] tabular-nums">
                {progress.practicedCount}/{progress.totalCount}
              </span>
            </div>
            <div className="max-h-[420px] divide-y divide-[#E4E4E7] overflow-y-auto">
              {lesson.segments.map((seg, idx) => {
                const isCurrent = idx === currentIndex;
                const done = lesson.segmentStates[seg.id] === 'practiced';
                return (
                  <button
                    key={seg.id}
                    type="button"
                    onClick={() => handleJump(idx)}
                    className={`flex w-full items-start gap-3 px-5 py-3 text-left text-xs transition-colors cursor-pointer ${
                      isCurrent
                        ? 'bg-[#EFF6FF] text-[#1D4ED8]'
                        : 'hover:bg-[#FAF9F6] text-[#18181B]'
                    }`}
                  >
                    <span className="mt-0.5 font-mono text-[11px] tabular-nums shrink-0 opacity-75">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <span className="min-w-0 flex-1 line-clamp-2 font-serif text-sm leading-snug">
                      {seg.text}
                    </span>
                    {done && (
                      <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#047857]" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </aside>
      </div>
    </section>
  );
};
