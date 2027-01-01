import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Edit3,
  FileAudio,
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
import { Button } from './ui/Button.tsx';
import { InlineMessage } from './ui/InlineMessage.tsx';
import { LinearProgress } from './ui/LinearProgress.tsx';
import { SegmentedControl, type SegmentedOption } from './ui/SegmentedControl.tsx';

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

function getEvaluationTone(status: ShadowingEvaluationResult['status']): string {
  if (status === 'matched') return 'text-success';
  if (status === 'partial') return 'text-warning';
  return 'text-error';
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

  const speedOptions = useMemo<ReadonlyArray<SegmentedOption<PlaybackSpeed>>>(
    () =>
      PLAYBACK_SPEEDS.map((spd: PlaybackSpeed) => ({
        value: spd,
        label: `${spd}×`,
        ariaLabel: `Vitesse ${spd} fois`,
      })),
    [],
  );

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
      <section className="mx-auto flex max-w-[780px] flex-col items-center px-4 py-14 text-center sm:px-6">
        <span className="flex h-16 w-16 items-center justify-center rounded-full bg-primary-container text-on-primary-container">
          <FileAudio className="h-7 w-7" />
        </span>
        <p className="mt-5 font-brand text-headline-sm text-on-surface">
          Cette leçon ne contient aucune phrase exploitable.
        </p>
        <Button variant="filled" className="mt-5" onClick={onOpenEditor}>
          Ouvrir l’éditeur de segmentation
        </Button>
      </section>
    );
  }

  const segState = lesson.segmentStates[currentSegment.id] === 'practiced';
  const evaluationTone = evaluation ? getEvaluationTone(evaluation.status) : '';

  return (
    <section className="mx-auto max-w-[1320px] px-4 py-6 sm:px-6 sm:py-8">
      {audioUrl && <audio ref={audioRef} src={audioUrl} preload="auto" className="hidden" />}

      {/* En-tête de session */}
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4 border-b border-outline-variant pb-5 sm:mb-6">
        <div className="min-w-0">
          <Button variant="ghost" size="sm" onClick={onBack} className="-ml-3 mb-0.5 px-3">
            <ArrowLeft />
            <span>Bibliothèque</span>
          </Button>
          <h1 className="font-brand text-headline-md text-on-surface sm:text-headline-lg">
            {lesson.title}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-body-sm text-on-surface-variant">
            <span>Français</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {progress.practicedCount} / {progress.totalCount} phrases pratiquées ({progress.percent} %)
            </span>
          </div>
        </div>

        <Button variant="outlined" size="sm" onClick={onOpenEditor}>
          <Edit3 />
          <span>Modifier la segmentation</span>
        </Button>
      </div>

      {/* Leçon terminée */}
      {progress.status === 'completed' && (
        <InlineMessage tone="success" icon={<CheckCircle2 />} className="mb-5 sm:mb-6">
          <span className="font-medium">
            Leçon terminée ! Vous pouvez réécouter et répéter librement n’importe quelle phrase.
          </span>
        </InlineMessage>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:gap-8">
        {/* Scène de shadowing (gauche) */}
        <div className="space-y-5 lg:col-span-8 lg:space-y-6">
          <div className="space-y-5 rounded-xl border border-outline-variant bg-surface-container-lowest p-4 sm:space-y-6 sm:p-6 lg:p-8">
            <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-label-md text-on-surface-variant">
              <span className="font-mono tabular-nums">
                Phrase {currentIndex + 1} sur {lesson.segments.length} ·{' '}
                {formatTimestamp(currentSegment.startMs)} → {formatTimestamp(currentSegment.endMs)}
              </span>
              <span
                className={`inline-flex items-center gap-1.5 font-medium ${
                  segState ? 'text-success' : 'text-on-surface-variant'
                }`}
              >
                {segState ? (
                  <>
                    <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    <span>Pratiquée</span>
                  </>
                ) : (
                  <span>À pratiquer</span>
                )}
              </span>
            </div>

            {/* Phrase cible */}
            <div className="rounded-lg border border-outline-variant bg-surface-container-low px-5 py-6 sm:px-7 sm:py-8">
              <p className="font-brand text-phrase text-pretty text-on-surface sm:text-phrase-lg">
                {currentSegment.text}
              </p>
            </div>

            {/* Contrôles d'écoute de la phrase originale */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="tonal"
                  disabled={!audioUrl}
                  onClick={handleTogglePlayModel}
                >
                  {isPlayingModel ? (
                    <>
                      <Pause />
                      <span>Pause</span>
                    </>
                  ) : (
                    <>
                      <Play />
                      <span>Écouter l’original</span>
                    </>
                  )}
                </Button>
                <Button
                  variant="outlined-neutral"
                  disabled={!audioUrl}
                  onClick={() => void playSegment()}
                >
                  <RotateCcw />
                  <span>Répéter</span>
                </Button>
                <Button
                  variant={loopEnabled ? 'tonal' : 'outlined-neutral'}
                  aria-pressed={loopEnabled}
                  onClick={() => setLoopEnabled((v) => !v)}
                >
                  <Repeat />
                  <span>Boucle</span>
                </Button>
              </div>

              <SegmentedControl
                label="Vitesse de lecture"
                value={preferences.playbackSpeed}
                options={speedOptions}
                onChange={(spd) => onUpdatePreferences({ playbackSpeed: spd })}
              />
            </div>

            {/* Capture micro locale & évaluation Whisper */}
            <div className="space-y-4 border-t border-outline-variant pt-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-body-sm text-on-surface-variant">
                  {isRecording ? (
                    <>
                      <Mic className="h-4 w-4 text-primary" aria-hidden="true" />
                      <span className="font-medium text-primary">
                        Enregistrement local actif (en mémoire vive uniquement)
                      </span>
                    </>
                  ) : isEvaluating ? (
                    <>
                      <Loader2
                        className="h-4 w-4 animate-spin text-primary"
                        aria-hidden="true"
                      />
                      <span className="font-medium text-primary">
                        Analyse locale avec Whisper Base…
                      </span>
                    </>
                  ) : (
                    <>
                      <MicOff className="h-4 w-4 text-on-surface-variant" aria-hidden="true" />
                      <span>Votre voix n’est jamais envoyée ni conservée après évaluation.</span>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {!isRecording ? (
                    <Button
                      variant="filled"
                      className="px-5"
                      disabled={isEvaluating}
                      onClick={() => void handleStartRecording()}
                    >
                      <Mic />
                      <span>{evaluation ? 'Réessayer' : 'Enregistrer ma voix'}</span>
                    </Button>
                  ) : (
                    <Button
                      variant="danger"
                      className="px-5"
                      onClick={() => void handleStopAndEvaluate()}
                    >
                      <Square className="fill-current" />
                      <span>Arrêter et évaluer</span>
                    </Button>
                  )}
                </div>
              </div>

              {/* Niveau sonore */}
              <div className="space-y-1.5">
                <div
                  className="h-2 w-full overflow-hidden rounded-full bg-surface-container-highest"
                  aria-hidden="true"
                >
                  <div
                    className={`h-full rounded-full transition-all duration-75 ${
                      isRecording ? 'bg-primary' : 'bg-transparent'
                    }`}
                    style={{ width: `${isRecording ? rmsPercent : 0}%` }}
                  />
                </div>
                {isRecording && (
                  <p className="font-mono text-label-sm text-on-surface-variant tabular-nums">
                    Parole détectée : {(recordingVoicedMs / 1000).toFixed(1)} s
                  </p>
                )}
              </div>

              {micError && (
                <InlineMessage tone="error" icon={<AlertTriangle />}>
                  <p className="font-semibold">{micError.title}</p>
                  <p className="mt-0.5">{micError.message}</p>
                </InlineMessage>
              )}

              {/* Résultat détaillé 5 états */}
              {evaluation && (
                <div className="space-y-3 rounded-lg border border-outline-variant bg-surface-container-low p-4 sm:p-5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 text-title-sm ${evaluationTone}`}
                    >
                      {evaluation.status === 'matched' && (
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      )}
                      {evaluation.status === 'partial' && (
                        <AlertCircle className="h-4 w-4" aria-hidden="true" />
                      )}
                      {(evaluation.status === 'mismatch' ||
                        evaluation.status === 'no_speech' ||
                        evaluation.status === 'error') && (
                        <XCircle className="h-4 w-4" aria-hidden="true" />
                      )}
                      <span>
                        {evaluation.status === 'matched' && 'Correspondance suffisante'}
                        {evaluation.status === 'partial' && 'Correspondance partielle'}
                        {evaluation.status === 'mismatch' && 'Différences importantes'}
                        {evaluation.status === 'no_speech' && 'Aucune parole reconnue'}
                        {evaluation.status === 'error' && 'Erreur de traitement Whisper'}
                      </span>
                    </span>

                    {evaluation.matchRatio !== null && (
                      <span className="font-mono text-label-md text-on-surface-variant tabular-nums">
                        {Math.round(evaluation.matchRatio * 100)} % (seuil{' '}
                        {Math.round(evaluation.threshold * 100)} %)
                      </span>
                    )}
                  </div>

                  {evaluation.status === 'error' && evaluation.errorMessage && (
                    <p className="text-body-sm text-error">
                      {evaluation.errorMessage} Cet essai n’est pas comptabilisé comme réussi.
                    </p>
                  )}

                  {evaluation.wordEval && evaluation.wordEval.words.length > 0 && (
                    <div className="flex flex-wrap items-baseline gap-x-2 gap-y-1.5 font-brand text-title-lg leading-relaxed">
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
                              ? 'text-success'
                              : 'text-error underline decoration-error decoration-dashed underline-offset-4'
                          }
                        >
                          {w.display}
                          {w.status === 'substituted' && w.heard && (
                            <span className="ml-0.5 font-sans text-label-sm text-on-surface-variant no-underline">
                              ({w.heard})
                            </span>
                          )}
                        </span>
                      ))}
                    </div>
                  )}

                  {evaluation.status !== 'error' && (
                    <p className="text-body-sm text-on-surface-variant">
                      Entendu :{' '}
                      <span className="text-on-surface">
                        {evaluation.transcript
                          ? `« ${evaluation.transcript} »`
                          : '(aucun mot détecté)'}
                      </span>
                    </p>
                  )}

                  <p className="border-t border-outline-variant pt-2.5 text-label-sm leading-relaxed text-on-surface-variant">
                    Note : Whisper vérifie la correspondance textuelle des mots reconnus. Un score
                    élevé ne garantit pas à lui seul la justesse phonétique de l’accent ou de
                    l’intonation.
                  </p>
                </div>
              )}
            </div>

            {/* Navigation libre entre phrases */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-outline-variant pt-4">
              <Button
                variant="outlined-neutral"
                disabled={currentIndex === 0}
                onClick={() => handleJump(currentIndex - 1)}
              >
                <ArrowLeft />
                <span>Précédente</span>
              </Button>

              <div className="flex flex-wrap items-center gap-2">
                {!segState && (
                  <Button
                    variant="ghost"
                    onClick={() => void handleMarkManualPracticed()}
                  >
                    Marquer pratiquée
                  </Button>
                )}
                <Button
                  variant="filled"
                  disabled={currentIndex >= lesson.segments.length - 1}
                  onClick={() => handleJump(currentIndex + 1)}
                >
                  <span>Suivante</span>
                  <ArrowRight />
                </Button>
              </div>
            </div>
          </div>
        </div>

        {/* Panneau latéral : progression, Whisper & liste des phrases */}
        <aside className="space-y-5 lg:col-span-4 lg:self-start">
          <div className="space-y-4 rounded-xl border border-outline-variant bg-surface-container-lowest p-5">
            <h2 className="text-title-sm text-on-surface">Réglages locaux</h2>

            <div>
              <div className="flex items-center justify-between gap-3">
                <label htmlFor="match-threshold" className="text-label-lg text-on-surface">
                  Seuil de correspondance
                </label>
                <span className="font-mono text-label-md text-on-surface-variant tabular-nums">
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
                className="slider mt-2"
              />
            </div>

            <div className="border-t border-outline-variant pt-3 text-body-sm text-on-surface-variant">
              {whisperStatus === 'ready' ? (
                <p className="inline-flex items-center gap-1.5 font-medium text-success">
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  <span>
                    Whisper Base prêt ({whisperBackend?.toUpperCase() ?? 'WASM'})
                  </span>
                </p>
              ) : whisperStatus === 'loading' ? (
                <div className="space-y-1.5">
                  <div className="flex justify-between gap-2 text-primary">
                    <span>Chargement Whisper Base…</span>
                    <span className="font-mono tabular-nums">{whisperLoadProgress} %</span>
                  </div>
                  <LinearProgress
                    label="Chargement du modèle Whisper Base"
                    value={whisperLoadProgress}
                  />
                </div>
              ) : whisperStatus === 'transcribing' ? (
                <p className="inline-flex items-center gap-1.5 text-primary">
                  <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  <span>Transcription en cours…</span>
                </p>
              ) : (
                <div className="flex items-center justify-between gap-2">
                  <span>
                    {whisperCached
                      ? 'Modèle en cache, prêt à charger.'
                      : 'Modèle non chargé (~145 Mo).'}
                  </span>
                  <Button variant="text" size="sm" onClick={onLoadWhisper} className="px-2">
                    Charger
                  </Button>
                </div>
              )}
            </div>
          </div>

          {/* Liste des phrases de la leçon */}
          <div className="overflow-hidden rounded-xl border border-outline-variant bg-surface-container-lowest">
            <div className="flex items-center justify-between gap-3 border-b border-outline-variant px-5 py-3.5">
              <h2 className="text-title-sm text-on-surface">Phrases de la leçon</h2>
              <span className="font-mono text-label-md text-on-surface-variant tabular-nums">
                {progress.practicedCount}/{progress.totalCount}
              </span>
            </div>
            <div className="max-h-96 divide-y divide-outline-variant overflow-y-auto">
              {lesson.segments.map((seg, idx) => {
                const isCurrent = idx === currentIndex;
                const done = lesson.segmentStates[seg.id] === 'practiced';
                return (
                  <button
                    key={seg.id}
                    type="button"
                    aria-current={isCurrent ? 'true' : undefined}
                    onClick={() => handleJump(idx)}
                    className={`flex w-full cursor-pointer items-start gap-3 px-5 py-3 text-left transition-colors duration-150 ${
                      isCurrent
                        ? 'bg-secondary-container text-on-secondary-container'
                        : 'text-on-surface hover:bg-surface-container-low'
                    }`}
                  >
                    <span className="mt-0.5 shrink-0 font-mono text-label-sm tabular-nums opacity-80">
                      {String(idx + 1).padStart(2, '0')}
                    </span>
                    <span className="line-clamp-2 min-w-0 flex-1 font-brand text-body-md leading-snug">
                      {seg.text}
                    </span>
                    {done && (
                      <>
                        <CheckCircle2
                          className={`mt-0.5 h-4 w-4 shrink-0 ${
                            isCurrent ? 'text-on-secondary-container' : 'text-success'
                          }`}
                          aria-hidden="true"
                        />
                        <span className="sr-only">Phrase pratiquée</span>
                      </>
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
