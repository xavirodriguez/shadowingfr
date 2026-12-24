import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  FastForward,
  Loader2,
  Mic,
  MicOff,
  Pause,
  Play,
  RotateCcw,
  SkipForward,
  SlidersHorizontal,
  Volume2,
  XCircle,
} from 'lucide-react';
import { evaluateCompliance } from '../audio/AdaptiveEnergyVad.ts';
import type { MicDiagnostic } from '../audio/micPermissionDiagnostics.ts';
import { useMicrophoneSession } from '../audio/useMicrophoneSession.ts';
import { useWhisperTranscriber } from '../audio/useWhisperTranscriber.ts';
import {
  DEFAULT_RUN_CONFIG,
  DEFAULT_VAD_THRESHOLDS,
  type Attempt,
  type AttemptResult,
  type PlaybackRate,
  type Run,
  type RunConfig,
  type Segment,
  type Session,
  type VadThresholds,
  type WindowClosedBy,
} from '../shared/types.ts';
import {
  evaluateTranscriptMatch,
  type WordMatchEvaluation,
} from '../shared/wordMatch.ts';

interface PracticeStudioProps {
  session: Session;
  localAudioBlob?: Blob | null;
  existingRuns: Run[];
  onStartRun: (config: RunConfig) => Promise<Run>;
  onRecordAttempt: (runId: string, attempt: Attempt) => Promise<Run>;
  onPatchRun: (
    runId: string,
    patch: { skipSegmentId?: string; status?: 'abandoned'; config?: Partial<RunConfig> },
  ) => Promise<Run>;
  onBackToLibrary: () => void;
}

type StudioPhase =
  | 'mic_gate'
  | 'ready_to_play'
  | 'playing_model'
  | 'awaiting_response'
  | 'evaluating'
  | 'feedback'
  | 'paused'
  | 'round_complete';

type MicGateStep = 'idle' | 'measuring_noise' | 'testing_speech' | 'passed' | 'error';

const PLAYBACK_RATES: PlaybackRate[] = [0.75, 0.85, 1, 1.1, 1.2];

function findFirstPendingIndex(segments: Segment[], run: Run): number {
  const idx = segments.findIndex((seg) => run.segmentStates[seg.id] === 'pending');
  return idx >= 0 ? idx : 0;
}

export const PracticeStudio: React.FC<PracticeStudioProps> = ({
  session,
  localAudioBlob,
  existingRuns,
  onStartRun,
  onRecordAttempt,
  onPatchRun,
  onBackToLibrary,
}) => {
  const resumableRun = useMemo(
    () => existingRuns.find((r) => r.status === 'in_progress') ?? null,
    [existingRuns],
  );

  const [activeRun, setActiveRun] = useState<Run | null>(resumableRun);
  const [config, setConfig] = useState<RunConfig>(
    resumableRun?.config ?? DEFAULT_RUN_CONFIG,
  );
  const [vadThresholds, setVadThresholds] = useState<VadThresholds>(
    resumableRun?.config.vad ?? DEFAULT_VAD_THRESHOLDS,
  );
  const [calibrationOpen, setCalibrationOpen] = useState(false);

  const [phase, setPhase] = useState<StudioPhase>('mic_gate');
  const [pausedFromPhase, setPausedFromPhase] = useState<StudioPhase>('ready_to_play');
  const [currentIndex, setCurrentIndex] = useState<number>(() =>
    resumableRun ? findFirstPendingIndex(session.segments, resumableRun) : 0,
  );

  // Mic calibration state
  const [micStep, setMicStep] = useState<MicGateStep>('idle');
  const [micDiagnostic, setMicDiagnostic] = useState<MicDiagnostic | null>(null);
  const [noiseFloorRms, setNoiseFloorRms] = useState(0.004);
  const [noisyWarning, setNoisyWarning] = useState(false);

  // Active segment attempt state
  const [attemptCountForSeg, setAttemptCountForSeg] = useState(0);
  const [windowLiveVoicedMs, setWindowLiveVoicedMs] = useState(0);
  const [windowClipped, setWindowClipped] = useState(false);
  const [lastAttempt, setLastAttempt] = useState<Attempt | null>(null);
  const [lastEvaluation, setLastEvaluation] = useState<WordMatchEvaluation | null>(null);
  const [whisperNotice, setWhisperNotice] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string>('');

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rafPlaybackRef = useRef<number | null>(null);
  const captureStopRef = useRef<
    | (() => {
        voicedMs: number;
        hasDetectedVoice: boolean;
        trailingSilenceMs: number;
        clipped: boolean;
        pcm16k?: Float32Array;
      })
    | null
  >(null);
  const windowTimerRef = useRef<number | null>(null);
  const windowStartRef = useRef<number>(0);
  const windowClosedRef = useRef<boolean>(false);
  const autoAdvanceTimerRef = useRef<number | null>(null);
  const attemptGenRef = useRef<number>(0);
  const runRef = useRef<Run | null>(activeRun);

  runRef.current = activeRun;

  const [localAudioUrl, setLocalAudioUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!localAudioBlob) {
      setLocalAudioUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(localAudioBlob);
    setLocalAudioUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [localAudioBlob]);

  const effectiveAudioSrc = localAudioUrl ?? session.audio?.url ?? null;

  const {
    liveRms,
    ensureMicConnected,
    measureNoiseFloor,
    testSpeechPresence,
    startCaptureWindow,
    teardownMic,
  } = useMicrophoneSession();

  const whisper = useWhisperTranscriber();
  const whisperEnabled = config.whisperEnabled ?? DEFAULT_RUN_CONFIG.whisperEnabled ?? true;
  const whisperThreshold = config.whisperThreshold ?? DEFAULT_RUN_CONFIG.whisperThreshold ?? 0.7;

  const currentSegment = session.segments[currentIndex];
  const refDurationMs = currentSegment
    ? Math.max(100, currentSegment.endMs - currentSegment.startMs)
    : 1000;
  const requiredVoicedMs = Math.max(300, Math.round(config.minVoicedRatio * refDurationMs));

  const stopPlayback = useCallback(() => {
    if (rafPlaybackRef.current !== null) {
      cancelAnimationFrame(rafPlaybackRef.current);
      rafPlaybackRef.current = null;
    }
    const audio = audioRef.current;
    if (audio && !audio.paused) {
      audio.pause();
    }
  }, []);

  const stopCapture = useCallback(() => {
    if (windowTimerRef.current !== null) {
      clearTimeout(windowTimerRef.current);
      windowTimerRef.current = null;
    }
    if (captureStopRef.current) {
      const summary = captureStopRef.current();
      captureStopRef.current = null;
      return summary;
    }
    return null;
  }, []);

  useEffect(() => {
    return () => {
      stopPlayback();
      stopCapture();
      if (autoAdvanceTimerRef.current !== null) {
        clearTimeout(autoAdvanceTimerRef.current);
      }
      teardownMic();
    };
  }, [stopPlayback, stopCapture, teardownMic]);

  // Keep preservesPitch & playbackRate synced on audio element
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = config.playbackRate;
    const pitchAudio = audio as HTMLAudioElement & {
      preservesPitch?: boolean;
      mozPreservesPitch?: boolean;
      webkitPreservesPitch?: boolean;
    };
    pitchAudio.preservesPitch = true;
    pitchAudio.mozPreservesPitch = true;
    pitchAudio.webkitPreservesPitch = true;
  }, [config.playbackRate]);

  // Group segments by paragraphIndex for literary display
  const paragraphs = useMemo(() => {
    const map = new Map<number, Segment[]>();
    for (const seg of session.segments) {
      const list = map.get(seg.paragraphIndex) ?? [];
      list.push(seg);
      map.set(seg.paragraphIndex, list);
    }
    return Array.from(map.entries()).sort((a, b) => a[0] - b[0]);
  }, [session.segments]);

  const counts = useMemo(() => {
    const states = activeRun ? Object.values(activeRun.segmentStates) : [];
    return {
      passed: states.filter((s) => s === 'passed').length,
      skipped: states.filter((s) => s === 'skipped').length,
      pending: states.filter((s) => s === 'pending').length,
    };
  }, [activeRun]);

  const roundSummary = useMemo(() => {
    if (!activeRun) return null;
    const totalVoicedMs = activeRun.attempts.reduce((acc, a) => acc + a.voicedMs, 0);
    return {
      passed: counts.passed,
      skipped: counts.skipped,
      attempts: activeRun.attempts.length,
      totalVoicedMs,
      startedAt: activeRun.startedAt,
      endedAt: activeRun.endedAt ?? Date.now(),
    };
  }, [activeRun, counts]);

  const closeResponseWindow = useCallback(
    async (
      closedBy: WindowClosedBy,
      segment: Segment,
      currentAttemptNum: number,
      shouldAdvanceOnFail: boolean,
    ) => {
      if (windowClosedRef.current) return;
      windowClosedRef.current = true;
      const gen = attemptGenRef.current;

      const summary = stopCapture();
      const voicedMs = summary?.voicedMs ?? 0;
      const clipped = summary?.clipped ?? false;
      const windowMs = Math.max(0, Date.now() - windowStartRef.current);
      const segDuration = Math.max(100, segment.endMs - segment.startMs);
      const { requiredVoicedMs: reqMs, result } = evaluateCompliance(
        voicedMs,
        segDuration,
        config.minVoicedRatio,
      );

      setPhase('evaluating');
      setWhisperNotice(null);

      let finalResult: AttemptResult = result;
      let evaluation: WordMatchEvaluation | null = null;
      let transcript: string | undefined;
      let matchRatio: number | undefined;
      let whisperModel: string | undefined;

      if (result === 'spoken' && whisperEnabled) {
        if (whisper.status === 'ready' && summary?.pcm16k && summary.pcm16k.length >= 3200) {
          setStatusMessage('Transcribing locally with Whisper…');
          try {
            const recognized = await whisper.transcribe(summary.pcm16k);
            if (attemptGenRef.current !== gen) return;
            evaluation = evaluateTranscriptMatch(segment.text, recognized, whisperThreshold);
            transcript = evaluation.transcript;
            matchRatio = evaluation.matchRatio;
            whisperModel = whisper.modelId;
            if (!evaluation.passed) {
              finalResult = 'mismatch';
            }
          } catch {
            if (attemptGenRef.current !== gen) return;
            setWhisperNotice(
              'Local Whisper could not transcribe this attempt — falling back to voice activity check.',
            );
          }
        } else if (whisper.status === 'error') {
          setWhisperNotice(
            'Local Whisper is unavailable offline — continuing with voice activity check only.',
          );
        } else if (whisper.status === 'loading') {
          setWhisperNotice(
            'Whisper model is still downloading — this attempt used voice activity check only.',
          );
        }
      }

      if (attemptGenRef.current !== gen) return;
      setLastEvaluation(evaluation);

      const attempt: Attempt = {
        segmentId: segment.id,
        attemptNumber: currentAttemptNum,
        startedAt: windowStartRef.current,
        windowMs,
        voicedMs,
        requiredVoicedMs: reqMs,
        result: finalResult,
        closedBy,
        clipped,
        ...(transcript !== undefined ? { transcript } : {}),
        ...(matchRatio !== undefined ? { matchRatio } : {}),
        ...(whisperModel !== undefined ? { whisperModel } : {}),
      };
      setLastAttempt(attempt);

      const run = runRef.current;
      if (!run) return;

      const updatedRun = await onRecordAttempt(run.id, attempt);
      if (attemptGenRef.current !== gen) return;
      setActiveRun(updatedRun);

      if (updatedRun.status === 'completed') {
        setPhase('round_complete');
        setStatusMessage('Round complete.');
        return;
      }

      if (finalResult === 'spoken') {
        setPhase('feedback');
        setStatusMessage(
          evaluation
            ? `Speech confirmed (${Math.round(evaluation.matchRatio * 100)}% word match).`
            : 'Speech confirmed.',
        );
        if (config.autoAdvance) {
          const advanceDelay = evaluation ? 1200 : 650;
          autoAdvanceTimerRef.current = window.setTimeout(() => {
            const nextIdx = session.segments.findIndex(
              (s, idx) => idx > currentIndex && updatedRun.segmentStates[s.id] === 'pending',
            );
            const fallbackIdx =
              nextIdx >= 0 ? nextIdx : findFirstPendingIndex(session.segments, updatedRun);
            setCurrentIndex(fallbackIdx);
            setAttemptCountForSeg(0);
            setLastAttempt(null);
            setLastEvaluation(null);
            void playSegmentAndCapture(fallbackIdx, 1, true);
          }, advanceDelay);
        }
        return;
      }

      // Word mismatch: keep diff visible so learner can inspect missed/substituted words
      if (finalResult === 'mismatch' && evaluation) {
        const pct = Math.round(evaluation.matchRatio * 100);
        const reqPct = Math.round(evaluation.threshold * 100);
        setPhase('feedback');
        if (currentAttemptNum >= config.maxAttempts) {
          setStatusMessage(
            `Maximum ${config.maxAttempts} attempts reached (${pct}% match, need ${reqPct}%) — segment marked skipped.`,
          );
          if (config.autoAdvance && shouldAdvanceOnFail) {
            autoAdvanceTimerRef.current = window.setTimeout(() => {
              const nextIdx = session.segments.findIndex(
                (s, idx) => idx > currentIndex && updatedRun.segmentStates[s.id] === 'pending',
              );
              const fallbackIdx =
                nextIdx >= 0 ? nextIdx : findFirstPendingIndex(session.segments, updatedRun);
              setCurrentIndex(fallbackIdx);
              setAttemptCountForSeg(0);
              setLastAttempt(null);
              setLastEvaluation(null);
              void playSegmentAndCapture(fallbackIdx, 1, true);
            }, 2200);
          }
          return;
        }
        setStatusMessage(
          `Blocked: ${pct}% of words matched (need ${reqPct}%). Review highlighted words and retry (${currentAttemptNum}/${config.maxAttempts}).`,
        );
        return;
      }

      // Failed attempt (silent or too_short)
      if (currentAttemptNum >= config.maxAttempts) {
        setPhase('feedback');
        setStatusMessage(
          `Maximum ${config.maxAttempts} attempts reached — segment marked skipped.`,
        );
        if (config.autoAdvance && shouldAdvanceOnFail) {
          autoAdvanceTimerRef.current = window.setTimeout(() => {
            const nextIdx = session.segments.findIndex(
              (s, idx) => idx > currentIndex && updatedRun.segmentStates[s.id] === 'pending',
            );
            const fallbackIdx =
              nextIdx >= 0 ? nextIdx : findFirstPendingIndex(session.segments, updatedRun);
            setCurrentIndex(fallbackIdx);
            setAttemptCountForSeg(0);
            setLastAttempt(null);
            setLastEvaluation(null);
            void playSegmentAndCapture(fallbackIdx, 1, true);
          }, 1100);
        }
        return;
      }

      // Retry same segment automatically
      setPhase('feedback');
      setStatusMessage(
        finalResult === 'silent'
          ? `No voice detected (${voicedMs} ms). Replaying model…`
          : `Voice too brief (${voicedMs} ms of ${reqMs} ms needed). Replaying model…`,
      );

      autoAdvanceTimerRef.current = window.setTimeout(() => {
        void playSegmentAndCapture(currentIndex, currentAttemptNum + 1, true);
      }, 950);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      config.autoAdvance,
      config.maxAttempts,
      config.minVoicedRatio,
      currentIndex,
      onRecordAttempt,
      session.segments,
      stopCapture,
      whisper,
      whisperEnabled,
      whisperThreshold,
    ],
  );

  const openResponseWindow = useCallback(
    (segment: Segment, attemptNumber: number) => {
      // RF-31: Ensure model audio is completely stopped before opening mic capture
      stopPlayback();
      windowClosedRef.current = false;
      windowStartRef.current = Date.now();
      setWindowLiveVoicedMs(0);
      setWindowClipped(false);
      setPhase('awaiting_response');
      setStatusMessage('Your turn — repeat the phrase aloud.');

      const segDuration = Math.max(100, segment.endMs - segment.startMs);
      const maxWindowMs = Math.max(4000, 3 * segDuration);

      const handle = startCaptureWindow(noiseFloorRms, vadThresholds, (snapshot) => {
        setWindowLiveVoicedMs(snapshot.voicedMs);
        if (snapshot.clipped) {
          setWindowClipped(true);
        }

        // RF-32(a): close on silenceCloseMs of continuous silence after voice detected
        if (
          !windowClosedRef.current &&
          snapshot.hasDetectedVoice &&
          snapshot.trailingSilenceMs >= config.silenceCloseMs
        ) {
          void closeResponseWindow('silence', segment, attemptNumber, true);
        }
      });

      captureStopRef.current = handle.stop;

      // RF-32(c): max window timeout
      windowTimerRef.current = window.setTimeout(() => {
        if (!windowClosedRef.current) {
          void closeResponseWindow('timeout', segment, attemptNumber, true);
        }
      }, maxWindowMs);
    },
    [
      closeResponseWindow,
      config.silenceCloseMs,
      noiseFloorRms,
      startCaptureWindow,
      stopPlayback,
      vadThresholds,
    ],
  );

  const playSegmentAndCapture = useCallback(
    async (segIndex: number, attemptNum: number, openCaptureAfter: boolean) => {
      if (autoAdvanceTimerRef.current !== null) {
        clearTimeout(autoAdvanceTimerRef.current);
        autoAdvanceTimerRef.current = null;
      }
      attemptGenRef.current += 1;
      stopCapture();
      stopPlayback();

      const seg = session.segments[segIndex];
      const audio = audioRef.current;
      if (!seg || !audio) return;

      setCurrentIndex(segIndex);
      if (openCaptureAfter) {
        setAttemptCountForSeg(attemptNum);
        setLastEvaluation(null);
        setWhisperNotice(null);
      }
      setPhase('playing_model');
      setStatusMessage(
        openCaptureAfter
          ? `Listening to model (attempt ${attemptNum} of ${config.maxAttempts})…`
          : 'Replaying model (does not count as an attempt)…',
      );

      const startSec = seg.startMs / 1000;
      const endSec = seg.endMs / 1000;

      audio.playbackRate = config.playbackRate;
      const pitchAudio = audio as HTMLAudioElement & {
        preservesPitch?: boolean;
        mozPreservesPitch?: boolean;
        webkitPreservesPitch?: boolean;
      };
      pitchAudio.preservesPitch = true;
      pitchAudio.mozPreservesPitch = true;
      pitchAudio.webkitPreservesPitch = true;

      const seekAndPlay = async () => {
        audio.currentTime = startSec;
        await audio.play();
      };

      const finishPlayback = () => {
        if (rafPlaybackRef.current !== null) {
          cancelAnimationFrame(rafPlaybackRef.current);
          rafPlaybackRef.current = null;
        }
        audio.removeEventListener('ended', onEnded);
        if (!audio.paused) {
          audio.pause();
        }
        if (openCaptureAfter) {
          openResponseWindow(seg, attemptNum);
        } else {
          setPhase('ready_to_play');
          setStatusMessage('Replay finished. Ready when you are.');
        }
      };

      const onEnded = () => {
        finishPlayback();
      };

      audio.addEventListener('ended', onEnded);

      try {
        if (audio.readyState < 1) {
          await new Promise<void>((resolve) => {
            audio.addEventListener('loadedmetadata', () => resolve(), { once: true });
          });
        }
        await seekAndPlay();

        const watchProgress = () => {
          if (audio.paused || audio.ended) {
            return;
          }
          // Stop cleanly right at segment endMs
          if (audio.currentTime >= endSec - 0.015) {
            finishPlayback();
            return;
          }
          rafPlaybackRef.current = requestAnimationFrame(watchProgress);
        };
        rafPlaybackRef.current = requestAnimationFrame(watchProgress);
      } catch (err) {
        audio.removeEventListener('ended', onEnded);
        setPhase('ready_to_play');
        setStatusMessage(
          err instanceof Error
            ? `Audio playback failed: ${err.message}`
            : 'Click Play Segment to listen.',
        );
      }
    },
    [
      config.maxAttempts,
      config.playbackRate,
      openResponseWindow,
      session.segments,
      stopCapture,
      stopPlayback,
    ],
  );

  const handleRunMicTest = async () => {
    setMicDiagnostic(null);
    setNoisyWarning(false);
    setMicStep('measuring_noise');

    const diag = await ensureMicConnected();
    if (diag) {
      setMicDiagnostic(diag);
      setMicStep('error');
      return;
    }

    const measuredNoise = await measureNoiseFloor(1500);
    setNoiseFloorRms(measuredNoise);
    if (measuredNoise > vadThresholds.noisyEnvironmentRms) {
      setNoisyWarning(true);
    }

    setMicStep('testing_speech');
    const speechRes = await testSpeechPresence(measuredNoise, vadThresholds, 5000);
    if (!speechRes.detected) {
      setMicDiagnostic({
        code: 'TOO_QUIET',
        title: 'No voice detected during microphone test',
        message:
          'We measured room silence, but could not hear a clear spoken word. Check your input device volume, move closer to the microphone, and try again.',
        blocking: true,
      });
      setMicStep('error');
      return;
    }

    setMicStep('passed');

    if (whisperEnabled && whisper.status === 'idle') {
      whisper.loadModel();
    }

    let runToUse = activeRun;
    if (!runToUse || runToUse.status !== 'in_progress') {
      runToUse = await onStartRun({ ...config, vad: vadThresholds });
      setActiveRun(runToUse);
    }
    const startIdx = findFirstPendingIndex(session.segments, runToUse);
    setCurrentIndex(startIdx);
    setPhase('ready_to_play');
    setStatusMessage('Microphone verified. Ready to begin.');
  };

  const handleManualDone = () => {
    if (phase !== 'awaiting_response' || !currentSegment) return;
    void closeResponseWindow('manual', currentSegment, attemptCountForSeg || 1, true);
  };

  const handleReplayFree = () => {
    if (phase === 'mic_gate' || phase === 'round_complete') return;
    void playSegmentAndCapture(currentIndex, attemptCountForSeg, false);
  };

  const handlePlayCurrentAttempt = () => {
    if (phase === 'mic_gate' || phase === 'round_complete') return;
    const isRetryAfterMismatch =
      lastAttempt?.result === 'mismatch' && attemptCountForSeg < config.maxAttempts;
    const nextAttempt = isRetryAfterMismatch
      ? attemptCountForSeg + 1
      : attemptCountForSeg > 0
        ? attemptCountForSeg
        : 1;
    void playSegmentAndCapture(currentIndex, nextAttempt, true);
  };

  const handlePauseToggle = () => {
    if (phase === 'paused') {
      setPhase(pausedFromPhase === 'awaiting_response' ? 'ready_to_play' : pausedFromPhase);
      setStatusMessage('Resumed. Click Start Segment when ready.');
      return;
    }
    if (
      phase === 'playing_model' ||
      phase === 'awaiting_response' ||
      phase === 'evaluating' ||
      phase === 'feedback'
    ) {
      if (autoAdvanceTimerRef.current !== null) {
        clearTimeout(autoAdvanceTimerRef.current);
        autoAdvanceTimerRef.current = null;
      }
      attemptGenRef.current += 1;
      stopPlayback();
      stopCapture();
      setPausedFromPhase(phase === 'evaluating' ? 'ready_to_play' : phase);
      setPhase('paused');
      setStatusMessage('Practice paused.');
    }
  };

  const handleSkipSegment = async () => {
    if (!activeRun || !currentSegment) return;
    if (autoAdvanceTimerRef.current !== null) {
      clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
    attemptGenRef.current += 1;
    stopPlayback();
    stopCapture();

    const updated = await onPatchRun(activeRun.id, { skipSegmentId: currentSegment.id });
    setActiveRun(updated);
    setAttemptCountForSeg(0);
    setLastAttempt(null);
    setLastEvaluation(null);
    setWhisperNotice(null);

    if (updated.status === 'completed') {
      setPhase('round_complete');
      setStatusMessage('Round complete.');
      return;
    }

    const nextIdx = session.segments.findIndex(
      (s, idx) => idx > currentIndex && updated.segmentStates[s.id] === 'pending',
    );
    const fallbackIdx =
      nextIdx >= 0 ? nextIdx : findFirstPendingIndex(session.segments, updated);
    setCurrentIndex(fallbackIdx);
    setPhase('ready_to_play');
    setStatusMessage('Segment skipped.');
  };

  const handleJumpToSegment = (idx: number) => {
    if (phase === 'mic_gate' || phase === 'round_complete') return;
    if (autoAdvanceTimerRef.current !== null) {
      clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
    attemptGenRef.current += 1;
    stopPlayback();
    stopCapture();
    setCurrentIndex(idx);
    setAttemptCountForSeg(0);
    setLastAttempt(null);
    setLastEvaluation(null);
    setWhisperNotice(null);
    setPhase('ready_to_play');
    setStatusMessage('Selected segment ready.');
  };

  const handleAbandonRound = async () => {
    attemptGenRef.current += 1;
    if (!activeRun) {
      onBackToLibrary();
      return;
    }
    stopPlayback();
    stopCapture();
    const updated = await onPatchRun(activeRun.id, { status: 'abandoned' });
    setActiveRun(updated);
    onBackToLibrary();
  };

  const handleStartFreshRound = async () => {
    attemptGenRef.current += 1;
    const newRun = await onStartRun({ ...config, vad: vadThresholds });
    setActiveRun(newRun);
    setCurrentIndex(0);
    setAttemptCountForSeg(0);
    setLastAttempt(null);
    setLastEvaluation(null);
    setWhisperNotice(null);
    setPhase('ready_to_play');
    setStatusMessage('New round started.');
  };

  const updateConfigAndSync = (partial: Partial<RunConfig>) => {
    const next = { ...config, ...partial };
    setConfig(next);
    if (activeRun && activeRun.status === 'in_progress') {
      void onPatchRun(activeRun.id, { config: next }).then(setActiveRun);
    }
  };

  const updateVadAndSync = (partial: Partial<VadThresholds>) => {
    const nextVad = { ...vadThresholds, ...partial };
    setVadThresholds(nextVad);
    const nextConfig = { ...config, vad: nextVad };
    setConfig(nextConfig);
    if (activeRun && activeRun.status === 'in_progress') {
      void onPatchRun(activeRun.id, { config: nextConfig }).then(setActiveRun);
    }
  };

  const thresholdDisplay = Math.max(
    vadThresholds.noiseMultiplier * noiseFloorRms,
    vadThresholds.minRmsFloor,
  );
  const rmsBarPercent = Math.min(100, Math.round((liveRms / 0.15) * 100));
  const thresholdMarkerPercent = Math.min(
    95,
    Math.round((thresholdDisplay / 0.15) * 100),
  );

  return (
    <section className="mx-auto max-w-[1320px] px-6 py-8">
      {/* Hidden audio element serving the synthesized 96kbps MP3 (Dexie Blob or server stream) */}
      {effectiveAudioSrc && (
        <audio ref={audioRef} src={effectiveAudioSrc} preload="auto" className="hidden" />
      )}

      {/* Session header metadata */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-[#E4E4E7] pb-5">
        <div>
          <h1 className="font-serif text-2xl font-semibold text-[#18181B]">
            {session.title}
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-[#52525B]">
            <span>{session.voice.voiceId}</span>
            <span aria-hidden="true">·</span>
            <span>{session.voice.profile}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{session.segments.length} segments</span>
            {activeRun && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  {counts.passed} passed / {counts.skipped} skipped / {counts.pending} pending
                </span>
              </>
            )}
            {session.source && (
              <>
                <span aria-hidden="true">·</span>
                <a
                  href={session.source.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-[#1D4ED8] hover:underline"
                >
                  <span>
                    Wikipedia rev #{session.source.revisionId} · {session.source.license}
                  </span>
                  <ExternalLink className="h-3 w-3" />
                </a>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          {activeRun && activeRun.status === 'in_progress' && phase !== 'mic_gate' && (
            <button
              type="button"
              onClick={() => void handleAbandonRound()}
              className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-2 text-xs font-medium text-[#52525B] whitespace-nowrap hover:text-[#BE123C] transition-colors"
            >
              Abandon Round
            </button>
          )}
          <button
            type="button"
            onClick={onBackToLibrary}
            className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-2 text-xs font-medium text-[#18181B] whitespace-nowrap hover:bg-[#F4F4F5] transition-colors"
          >
            All Sessions
          </button>
        </div>
      </div>

      {/* Round Completion Summary */}
      {phase === 'round_complete' && roundSummary && (
        <div className="mx-auto max-w-2xl rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-8">
          <div className="flex items-center gap-2 text-sm font-medium text-[#047857]">
            <CheckCircle2 className="h-5 w-5 shrink-0" />
            <span>Practice round completed</span>
          </div>
          <h2 className="mt-2 font-serif text-2xl font-semibold text-[#18181B]">
            Measured Round Summary
          </h2>
          <p className="mt-1 text-sm text-[#52525B]">
            Every figure below comes from your measured voice-activity windows.
          </p>

          <dl className="mt-6 grid grid-cols-2 gap-4 border-y border-[#E4E4E7] py-5 sm:grid-cols-4">
            <div>
              <dt className="text-xs text-[#52525B]">Passed</dt>
              <dd className="mt-1 font-mono text-2xl font-semibold text-[#18181B] tabular-nums">
                {roundSummary.passed}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#52525B]">Skipped</dt>
              <dd className="mt-1 font-mono text-2xl font-semibold text-[#18181B] tabular-nums">
                {roundSummary.skipped}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#52525B]">Total attempts</dt>
              <dd className="mt-1 font-mono text-2xl font-semibold text-[#18181B] tabular-nums">
                {roundSummary.attempts}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#52525B]">Total speech time</dt>
              <dd className="mt-1 font-mono text-2xl font-semibold text-[#18181B] tabular-nums">
                {(roundSummary.totalVoicedMs / 1000).toFixed(1)}s
              </dd>
            </div>
          </dl>

          <div className="mt-4 flex flex-wrap items-center gap-4 text-xs text-[#52525B] font-mono tabular-nums">
            <span>Started: {new Date(roundSummary.startedAt).toLocaleString('en-US')}</span>
            <span>Ended: {new Date(roundSummary.endedAt).toLocaleString('en-US')}</span>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => void handleStartFreshRound()}
              className="rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1E40AF] transition-colors"
            >
              Start Another Round
            </button>
            <button
              type="button"
              onClick={onBackToLibrary}
              className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-4 py-2 text-sm font-medium text-[#18181B] hover:bg-[#F4F4F5] transition-colors"
            >
              Return to Sessions
            </button>
          </div>
        </div>
      )}

      {/* Microphone Calibration Gate */}
      {phase === 'mic_gate' && (
        <div className="mx-auto max-w-2xl rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-8">
          <div className="flex items-center gap-2 text-xs font-medium text-[#1D4ED8]">
            <Mic className="h-4 w-4 shrink-0" />
            <span>Step 1 · Local Microphone Verification</span>
          </div>
          <h2 className="mt-2 font-serif text-2xl font-semibold text-[#18181B]">
            {resumableRun ? 'Verify microphone to resume round' : 'Verify your microphone before starting'}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-[#52525B]">
            We first listen to 1.5 seconds of room silence to measure your background noise floor,
            then ask you to say one word aloud. Audio stays strictly inside your browser.
          </p>

          <div className="mt-6 space-y-4 rounded-lg border border-[#E4E4E7] bg-[#FAF9F6] p-5">
            <div className="flex items-center justify-between text-xs font-medium text-[#52525B]">
              <span>
                {micStep === 'idle' && 'Ready to test microphone'}
                {micStep === 'measuring_noise' && 'Stay quiet for 1.5 seconds (measuring room noise)…'}
                {micStep === 'testing_speech' && 'Now say a French word aloud (e.g., « Bonjour »)…'}
                {micStep === 'error' && 'Microphone check did not pass'}
              </span>
              <span className="font-mono tabular-nums">
                Floor: {noiseFloorRms.toFixed(4)} RMS
              </span>
            </div>

            <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-[#E4E4E7]">
              <div
                className="h-full bg-[#1D4ED8] transition-all duration-75"
                style={{ width: `${rmsBarPercent}%` }}
              />
            </div>

            {noisyWarning && (
              <div className="flex items-start gap-2 text-xs text-[#B45309]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Noisy environment detected (noise floor {noiseFloorRms.toFixed(3)} &gt;{' '}
                  {vadThresholds.noisyEnvironmentRms}). Voice verification may be less reliable;
                  using headphones or a quieter room helps.
                </span>
              </div>
            )}

            {micDiagnostic && (
              <div className="flex items-start gap-2.5 rounded-md border border-[#BE123C]/30 bg-[#FFF1F2] p-3 text-xs text-[#9F1239]">
                <MicOff className="mt-0.5 h-4 w-4 shrink-0 text-[#BE123C]" />
                <div>
                  <p className="font-semibold">{micDiagnostic.title}</p>
                  <p className="mt-0.5 leading-relaxed">{micDiagnostic.message}</p>
                </div>
              </div>
            )}
          </div>

          <div className="mt-6 flex items-center gap-3">
            <button
              type="button"
              disabled={micStep === 'measuring_noise' || micStep === 'testing_speech'}
              onClick={() => void handleRunMicTest()}
              className="inline-flex items-center gap-2 rounded-lg bg-[#1D4ED8] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:bg-[#93C5FD] transition-colors"
            >
              <Mic className="h-4 w-4 shrink-0" />
              <span>
                {micStep === 'measuring_noise'
                  ? 'Measuring silence…'
                  : micStep === 'testing_speech'
                    ? 'Listening for voice…'
                    : micStep === 'error'
                      ? 'Retry Microphone Test'
                      : 'Run Microphone Test'}
              </span>
            </button>

            {resumableRun && (
              <span className="text-xs text-[#52525B]">
                Resuming at segment {findFirstPendingIndex(session.segments, resumableRun) + 1} of{' '}
                {session.segments.length}
              </span>
            )}
          </div>
        </div>
      )}

      {/* Main Two-Zone Practice Studio */}
      {phase !== 'mic_gate' && phase !== 'round_complete' && (
        <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
          {/* Left Stage: Active Status + Interactive French Passage */}
          <div className="space-y-6 lg:col-span-8">
            {/* Live Phase & Speech Meter Card */}
            <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-6">
              <div className="flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-xs font-medium text-[#52525B]">
                    Segment {currentIndex + 1} of {session.segments.length} ·{' '}
                    <span className="font-mono tabular-nums">
                      Model {(refDurationMs / 1000).toFixed(2)}s
                    </span>{' '}
                    ·{' '}
                    <span className="font-mono tabular-nums">
                      Need {(requiredVoicedMs / 1000).toFixed(2)}s voiced
                    </span>
                  </div>
                  <p className="mt-1 text-base font-semibold text-[#18181B]">
                    {statusMessage || 'Ready to listen.'}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {(phase === 'ready_to_play' || phase === 'paused' || phase === 'feedback') && (
                    <button
                      type="button"
                      onClick={handlePlayCurrentAttempt}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white whitespace-nowrap hover:bg-[#1E40AF] transition-colors"
                    >
                      <Play className="h-4 w-4 shrink-0" />
                      <span>
                        {phase === 'feedback' &&
                        lastAttempt?.result === 'mismatch' &&
                        attemptCountForSeg < config.maxAttempts
                          ? 'Retry Segment'
                          : 'Start Segment'}
                      </span>
                    </button>
                  )}

                  {phase === 'evaluating' && (
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1D4ED8]">
                      <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                      <span>Checking words…</span>
                    </span>
                  )}

                  {phase === 'awaiting_response' && (
                    <button
                      type="button"
                      onClick={handleManualDone}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#047857] px-4 py-2 text-sm font-medium text-white whitespace-nowrap hover:bg-[#065F46] transition-colors"
                    >
                      <Check className="h-4 w-4 shrink-0" />
                      <span>Done Speaking</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Active segment isolated large display */}
              {currentSegment && (
                <div className="mt-5 rounded-lg border border-[#E4E4E7] bg-[#FAF9F6] px-5 py-4">
                  <p className="font-serif text-2xl leading-relaxed text-[#18181B]">
                    {currentSegment.text}
                  </p>

                  {lastEvaluation &&
                    phase !== 'awaiting_response' &&
                    phase !== 'playing_model' && (
                      <div className="mt-4 border-t border-[#E4E4E7] pt-3">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span
                            className={`font-medium ${
                              lastEvaluation.passed ? 'text-[#047857]' : 'text-[#BE123C]'
                            }`}
                          >
                            {lastEvaluation.passed
                              ? 'Word check passed'
                              : 'Word check blocked — review missed words'}
                          </span>
                          <span className="font-mono text-[#52525B] tabular-nums">
                            {lastEvaluation.matchedCount}/{lastEvaluation.totalCount} words ·{' '}
                            {Math.round(lastEvaluation.matchRatio * 100)}% (need{' '}
                            {Math.round(lastEvaluation.threshold * 100)}%)
                          </span>
                        </div>

                        <div className="mt-2.5 flex flex-wrap items-baseline gap-x-2 gap-y-1.5 font-serif text-lg leading-relaxed">
                          {lastEvaluation.words.map((word, wIdx) => (
                            <span
                              key={`${word.normalized}-${wIdx}`}
                              title={
                                word.status === 'matched'
                                  ? 'Matched'
                                  : word.status === 'substituted' && word.heard
                                    ? `Heard: ${word.heard}`
                                    : 'Missed word'
                              }
                              className={
                                word.status === 'matched'
                                  ? 'text-[#047857]'
                                  : 'text-[#BE123C] underline decoration-[#BE123C] decoration-dashed underline-offset-4'
                              }
                            >
                              {word.display}
                              {word.status === 'substituted' && word.heard && (
                                <span className="ml-0.5 font-sans text-[11px] text-[#71717A] no-underline">
                                  ({word.heard})
                                </span>
                              )}
                            </span>
                          ))}
                        </div>

                        <p className="mt-2 text-xs text-[#52525B]">
                          Heard:{' '}
                          <span className="text-[#18181B]">
                            {lastEvaluation.transcript ? `« ${lastEvaluation.transcript} »` : '(no words recognized)'}
                          </span>
                        </p>
                      </div>
                    )}
                </div>
              )}

              {/* Capture indicator vs muted model indicator */}
              <div className="mt-5 space-y-2">
                <div className="flex items-center justify-between text-xs text-[#52525B]">
                  <span className="inline-flex items-center gap-1.5">
                    {phase === 'awaiting_response' ? (
                      <>
                        <Mic className="h-3.5 w-3.5 text-[#1D4ED8]" />
                        <span className="font-medium text-[#1D4ED8]">
                          Microphone listening (local RAM only)
                        </span>
                      </>
                    ) : phase === 'playing_model' ? (
                      <>
                        <Volume2 className="h-3.5 w-3.5 text-[#18181B]" />
                        <span>Model audio playing · microphone muted</span>
                      </>
                    ) : (
                      <>
                        <MicOff className="h-3.5 w-3.5 text-[#71717A]" />
                        <span>Microphone idle</span>
                      </>
                    )}
                  </span>

                  <span className="font-mono tabular-nums">
                    Voiced: {phase === 'awaiting_response' ? windowLiveVoicedMs : (lastAttempt?.voicedMs ?? 0)} ms / {requiredVoicedMs} ms
                  </span>
                </div>

                {/* Live RMS meter with threshold marker */}
                <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-[#E4E4E7]">
                  <div
                    className={`h-full transition-all duration-75 ${
                      phase === 'awaiting_response' ? 'bg-[#1D4ED8]' : 'bg-[#A1A1AA]'
                    }`}
                    style={{ width: `${phase === 'awaiting_response' ? rmsBarPercent : 0}%` }}
                  />
                  <div
                    title={`Voice threshold (${thresholdDisplay.toFixed(4)} RMS)`}
                    className="absolute top-0 bottom-0 w-0.5 bg-[#18181B]/60"
                    style={{ left: `${thresholdMarkerPercent}%` }}
                  />
                </div>

                {(windowClipped || lastAttempt?.clipped) && (
                  <p className="flex items-center gap-1.5 text-xs text-[#B45309]">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>Input signal clipped (peak ≥ 0.98). Consider lowering mic gain.</span>
                  </p>
                )}

                {/* Compact local Whisper engine status */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-[#52525B]">
                  {!whisperEnabled ? (
                    <span>Whisper word check off · voice activity check only</span>
                  ) : whisper.status === 'idle' ? (
                    <>
                      <span>Local Whisper not loaded yet (cached once in browser, 0 audio uploaded)</span>
                      <button
                        type="button"
                        onClick={() => whisper.loadModel()}
                        className="font-medium text-[#1D4ED8] hover:underline"
                      >
                        Load Whisper model
                      </button>
                    </>
                  ) : whisper.status === 'loading' ? (
                    <div className="flex w-full items-center gap-3">
                      <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-[#1D4ED8]" />
                        <span>Downloading local Whisper…</span>
                      </span>
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[#E4E4E7]">
                        <div
                          className="h-full bg-[#1D4ED8] transition-all duration-150"
                          style={{ width: `${whisper.loadProgress}%` }}
                        />
                      </div>
                      <span className="font-mono tabular-nums">{whisper.loadProgress}%</span>
                    </div>
                  ) : whisper.status === 'transcribing' ? (
                    <span className="inline-flex items-center gap-1.5 text-[#1D4ED8]">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Transcribing locally in browser…</span>
                    </span>
                  ) : whisper.status === 'ready' ? (
                    <span>
                      Whisper local ready · {whisper.backend?.toUpperCase() ?? 'WASM'} · 0 audio uploaded · need{' '}
                      <span className="font-mono tabular-nums">{Math.round(whisperThreshold * 100)}%</span>
                    </span>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2 text-[#B45309]">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        Whisper unavailable — falling back to VAD only.
                      </span>
                      <button
                        type="button"
                        onClick={() => whisper.loadModel()}
                        className="font-medium text-[#1D4ED8] hover:underline"
                      >
                        Retry
                      </button>
                    </div>
                  )}
                </div>

                {whisperNotice && (
                  <p className="flex items-center gap-1.5 text-xs text-[#B45309]">
                    <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                    <span>{whisperNotice}</span>
                  </p>
                )}

                {lastAttempt && phase !== 'awaiting_response' && (
                  <div className="flex flex-wrap items-center gap-2 pt-1 text-xs">
                    {lastAttempt.result === 'spoken' && (
                      <span className="inline-flex items-center gap-1 font-medium text-[#047857]">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        <span>
                          Spoken
                          {lastAttempt.matchRatio !== undefined
                            ? ` (${Math.round(lastAttempt.matchRatio * 100)}%)`
                            : ''}
                        </span>
                      </span>
                    )}
                    {lastAttempt.result === 'mismatch' && (
                      <span className="inline-flex items-center gap-1 font-medium text-[#BE123C]">
                        <XCircle className="h-3.5 w-3.5" />
                        <span>
                          Word mismatch
                          {lastAttempt.matchRatio !== undefined
                            ? ` (${Math.round(lastAttempt.matchRatio * 100)}%)`
                            : ''}
                        </span>
                      </span>
                    )}
                    {lastAttempt.result === 'too_short' && (
                      <span className="inline-flex items-center gap-1 font-medium text-[#B45309]">
                        <AlertCircle className="h-3.5 w-3.5" />
                        <span>Too short</span>
                      </span>
                    )}
                    {lastAttempt.result === 'silent' && (
                      <span className="inline-flex items-center gap-1 font-medium text-[#BE123C]">
                        <XCircle className="h-3.5 w-3.5" />
                        <span>Silent</span>
                      </span>
                    )}
                    <span className="text-[#71717A] font-mono tabular-nums">
                      · attempt #{lastAttempt.attemptNumber} · closed by {lastAttempt.closedBy} · window{' '}
                      {lastAttempt.windowMs} ms
                    </span>
                  </div>
                )}
              </div>
            </div>

            {/* Full Passage Navigation View */}
            <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-6">
              <div className="mb-4 flex items-center justify-between border-b border-[#E4E4E7] pb-3">
                <h2 className="text-sm font-semibold text-[#18181B]">
                  Passage Segments
                </h2>
                <span className="text-xs text-[#52525B]">
                  Click any segment to jump directly
                </span>
              </div>

              <div className="space-y-5 font-serif text-lg leading-relaxed text-[#18181B]">
                {paragraphs.map(([pIdx, segs]) => (
                  <p key={pIdx} className="flex flex-wrap items-baseline gap-x-1.5 gap-y-2">
                    {segs.map((seg) => {
                      const idx = session.segments.findIndex((s) => s.id === seg.id);
                      const isCurrent = idx === currentIndex;
                      const segState = activeRun?.segmentStates[seg.id] ?? 'pending';

                      return (
                        <button
                          key={seg.id}
                          type="button"
                          onClick={() => handleJumpToSegment(idx)}
                          className={`inline rounded px-1.5 py-0.5 text-left transition-colors ${
                            isCurrent
                              ? 'bg-[#EFF6FF] text-[#1D4ED8] ring-1 ring-[#1D4ED8]/40'
                              : segState === 'passed'
                                ? 'text-[#047857] hover:bg-[#ECFDF5]'
                                : segState === 'skipped'
                                  ? 'text-[#71717A] line-through decoration-[#A1A1AA] hover:bg-[#F4F4F5]'
                                  : 'text-[#18181B] hover:bg-[#F4F4F5]'
                          }`}
                        >
                          {seg.text}
                        </button>
                      );
                    })}
                  </p>
                ))}
              </div>
            </div>
          </div>

          {/* Right Deck: Core Practice Controls + Collapsible VAD Calibration Drawer */}
          <aside className="space-y-5 lg:col-span-4 lg:self-start">
            <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5 space-y-5">
              <h2 className="text-sm font-semibold text-[#18181B]">Practice Controls</h2>

              {/* Transport buttons */}
              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={handleReplayFree}
                  className="flex flex-col items-center justify-center gap-1 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-2 py-2.5 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] transition-colors"
                >
                  <RotateCcw className="h-4 w-4" />
                  <span className="whitespace-nowrap">Replay</span>
                </button>

                <button
                  type="button"
                  onClick={handlePauseToggle}
                  className="flex flex-col items-center justify-center gap-1 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-2 py-2.5 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] transition-colors"
                >
                  {phase === 'paused' ? (
                    <>
                      <Play className="h-4 w-4" />
                      <span className="whitespace-nowrap">Resume</span>
                    </>
                  ) : (
                    <>
                      <Pause className="h-4 w-4" />
                      <span className="whitespace-nowrap">Pause</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => void handleSkipSegment()}
                  className="flex flex-col items-center justify-center gap-1 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-2 py-2.5 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] transition-colors"
                >
                  <SkipForward className="h-4 w-4" />
                  <span className="whitespace-nowrap">Skip</span>
                </button>
              </div>

              {/* Playback Rate (pitch preserved) */}
              <div>
                <div className="mb-2 flex items-center justify-between text-xs">
                  <span className="font-medium text-[#52525B]">Playback Speed (pitch-locked)</span>
                  <span className="font-mono text-[#18181B] tabular-nums">
                    {config.playbackRate.toFixed(2)}×
                  </span>
                </div>
                <div className="grid grid-cols-5 gap-1 rounded-lg bg-[#F4F4F5] p-1">
                  {PLAYBACK_RATES.map((rate) => {
                    const active = config.playbackRate === rate;
                    return (
                      <button
                        key={rate}
                        type="button"
                        onClick={() => updateConfigAndSync({ playbackRate: rate })}
                        className={`rounded-md py-1.5 font-mono text-xs font-medium tabular-nums transition-colors ${
                          active
                            ? 'bg-[#FFFFFF] text-[#18181B] shadow-xs'
                            : 'text-[#52525B] hover:text-[#18181B]'
                        }`}
                      >
                        {rate}×
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Auto-advance toggle */}
              <div className="flex items-center justify-between border-t border-[#E4E4E7] pt-4">
                <div className="flex items-center gap-2 text-xs font-medium text-[#18181B]">
                  <FastForward className="h-4 w-4 text-[#52525B]" />
                  <span>Auto-advance after pass</span>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={config.autoAdvance}
                  onClick={() => updateConfigAndSync({ autoAdvance: !config.autoAdvance })}
                  className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors ${
                    config.autoAdvance ? 'bg-[#1D4ED8]' : 'bg-[#D4D4D8]'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                      config.autoAdvance ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>

            {/* Collapsible VAD Calibration Drawer */}
            <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF]">
              <button
                type="button"
                aria-expanded={calibrationOpen}
                onClick={() => setCalibrationOpen((v) => !v)}
                className="flex w-full items-center justify-between px-5 py-4 text-left text-sm font-semibold text-[#18181B] hover:bg-[#FAF9F6] transition-colors"
              >
                <span className="inline-flex items-center gap-2">
                  <SlidersHorizontal className="h-4 w-4 text-[#52525B]" />
                  <span>VAD Calibration Drawer</span>
                </span>
                {calibrationOpen ? (
                  <ChevronUp className="h-4 w-4 text-[#52525B]" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-[#52525B]" />
                )}
              </button>

              {calibrationOpen && (
                <div className="space-y-4 border-t border-[#E4E4E7] px-5 py-4 text-xs">
                  <p className="leading-relaxed text-[#52525B]">
                    Adjust voice detection thresholds for your microphone and room acoustics.
                    Changes take effect on the next response window.
                  </p>

                  <div>
                    <div className="flex justify-between">
                      <label htmlFor="vad-ratio" className="font-medium text-[#18181B]">
                        Min voiced ratio
                      </label>
                      <span className="font-mono tabular-nums text-[#52525B]">
                        {config.minVoicedRatio.toFixed(2)}
                      </span>
                    </div>
                    <input
                      id="vad-ratio"
                      type="range"
                      min={0.15}
                      max={0.8}
                      step={0.05}
                      value={config.minVoicedRatio}
                      onChange={(e) =>
                        updateConfigAndSync({ minVoicedRatio: Number(e.target.value) })
                      }
                      className="mt-1 w-full accent-[#1D4ED8]"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between">
                      <label htmlFor="vad-silence" className="font-medium text-[#18181B]">
                        Silence close delay
                      </label>
                      <span className="font-mono tabular-nums text-[#52525B]">
                        {config.silenceCloseMs} ms
                      </span>
                    </div>
                    <input
                      id="vad-silence"
                      type="range"
                      min={500}
                      max={3000}
                      step={100}
                      value={config.silenceCloseMs}
                      onChange={(e) =>
                        updateConfigAndSync({ silenceCloseMs: Number(e.target.value) })
                      }
                      className="mt-1 w-full accent-[#1D4ED8]"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between">
                      <label htmlFor="vad-attempts" className="font-medium text-[#18181B]">
                        Max attempts per segment
                      </label>
                      <span className="font-mono tabular-nums text-[#52525B]">
                        {config.maxAttempts}
                      </span>
                    </div>
                    <input
                      id="vad-attempts"
                      type="range"
                      min={1}
                      max={6}
                      step={1}
                      value={config.maxAttempts}
                      onChange={(e) =>
                        updateConfigAndSync({ maxAttempts: Number(e.target.value) })
                      }
                      className="mt-1 w-full accent-[#1D4ED8]"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between">
                      <label htmlFor="vad-mult" className="font-medium text-[#18181B]">
                        Noise floor multiplier
                      </label>
                      <span className="font-mono tabular-nums text-[#52525B]">
                        {vadThresholds.noiseMultiplier.toFixed(1)}×
                      </span>
                    </div>
                    <input
                      id="vad-mult"
                      type="range"
                      min={1.5}
                      max={6}
                      step={0.5}
                      value={vadThresholds.noiseMultiplier}
                      onChange={(e) =>
                        updateVadAndSync({ noiseMultiplier: Number(e.target.value) })
                      }
                      className="mt-1 w-full accent-[#1D4ED8]"
                    />
                  </div>

                  <div>
                    <div className="flex justify-between">
                      <label htmlFor="vad-floor" className="font-medium text-[#18181B]">
                        Minimum RMS floor
                      </label>
                      <span className="font-mono tabular-nums text-[#52525B]">
                        {vadThresholds.minRmsFloor.toFixed(3)}
                      </span>
                    </div>
                    <input
                      id="vad-floor"
                      type="range"
                      min={0.002}
                      max={0.03}
                      step={0.002}
                      value={vadThresholds.minRmsFloor}
                      onChange={(e) =>
                        updateVadAndSync({ minRmsFloor: Number(e.target.value) })
                      }
                      className="mt-1 w-full accent-[#1D4ED8]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label htmlFor="vad-hangover" className="block font-medium text-[#18181B]">
                        Hangover (ms)
                      </label>
                      <input
                        id="vad-hangover"
                        type="number"
                        min={0}
                        max={500}
                        step={30}
                        value={vadThresholds.hangoverMs}
                        onChange={(e) =>
                          updateVadAndSync({ hangoverMs: Number(e.target.value) })
                        }
                        className="mt-1 w-full rounded border border-[#E4E4E7] px-2.5 py-1.5 font-mono text-xs tabular-nums"
                      />
                    </div>
                    <div>
                      <label htmlFor="vad-burst" className="block font-medium text-[#18181B]">
                        Min burst (ms)
                      </label>
                      <input
                        id="vad-burst"
                        type="number"
                        min={30}
                        max={300}
                        step={30}
                        value={vadThresholds.minBurstMs}
                        onChange={(e) =>
                          updateVadAndSync({ minBurstMs: Number(e.target.value) })
                        }
                        className="mt-1 w-full rounded border border-[#E4E4E7] px-2.5 py-1.5 font-mono text-xs tabular-nums"
                      />
                    </div>
                  </div>

                  <div className="space-y-3 border-t border-[#E4E4E7] pt-3">
                    <div className="flex items-center justify-between">
                      <span className="font-medium text-[#18181B]">Local Whisper word check</span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={whisperEnabled}
                        onClick={() => {
                          const next = !whisperEnabled;
                          updateConfigAndSync({ whisperEnabled: next });
                          if (next && whisper.status === 'idle') {
                            whisper.loadModel();
                          }
                        }}
                        className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                          whisperEnabled ? 'bg-[#1D4ED8]' : 'bg-[#D4D4D8]'
                        }`}
                      >
                        <span
                          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                            whisperEnabled ? 'translate-x-5' : 'translate-x-0.5'
                          }`}
                        />
                      </button>
                    </div>

                    <div>
                      <div className="flex justify-between">
                        <label htmlFor="whisper-threshold" className="font-medium text-[#18181B]">
                          Word match threshold
                        </label>
                        <span className="font-mono tabular-nums text-[#52525B]">
                          {Math.round(whisperThreshold * 100)}%
                        </span>
                      </div>
                      <input
                        id="whisper-threshold"
                        type="range"
                        min={0.5}
                        max={0.9}
                        step={0.05}
                        disabled={!whisperEnabled}
                        value={whisperThreshold}
                        onChange={(e) =>
                          updateConfigAndSync({ whisperThreshold: Number(e.target.value) })
                        }
                        className="mt-1 w-full accent-[#1D4ED8] disabled:opacity-50"
                      />
                    </div>

                    {whisperEnabled && whisper.status !== 'ready' && whisper.status !== 'transcribing' && (
                      <button
                        type="button"
                        disabled={whisper.status === 'loading'}
                        onClick={() => whisper.loadModel()}
                        className="w-full rounded-md border border-[#E4E4E7] bg-[#FAF9F6] px-3 py-1.5 font-medium text-[#18181B] hover:bg-[#F4F4F5] disabled:opacity-60 transition-colors"
                      >
                        {whisper.status === 'loading'
                          ? `Loading Whisper (${whisper.loadProgress}%)…`
                          : whisper.status === 'error'
                            ? 'Retry Whisper Model Download'
                            : 'Load Whisper Model Now'}
                      </button>
                    )}
                  </div>

                  <div className="flex items-center justify-between border-t border-[#E4E4E7] pt-3">
                    <span className="font-mono text-[#52525B] tabular-nums">
                      Room floor: {noiseFloorRms.toFixed(4)}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setVadThresholds(DEFAULT_VAD_THRESHOLDS);
                        updateConfigAndSync({
                          minVoicedRatio: DEFAULT_RUN_CONFIG.minVoicedRatio,
                          silenceCloseMs: DEFAULT_RUN_CONFIG.silenceCloseMs,
                          maxAttempts: DEFAULT_RUN_CONFIG.maxAttempts,
                          whisperEnabled: DEFAULT_RUN_CONFIG.whisperEnabled,
                          whisperThreshold: DEFAULT_RUN_CONFIG.whisperThreshold,
                          vad: DEFAULT_VAD_THRESHOLDS,
                        });
                      }}
                      className="font-medium text-[#1D4ED8] hover:underline"
                    >
                      Reset Defaults
                    </button>
                  </div>
                </div>
              )}
            </div>
          </aside>
        </div>
      )}
    </section>
  );
};
