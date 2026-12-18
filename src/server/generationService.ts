import crypto from 'node:crypto';
import type {
  GenerationProgress,
  GenerationStage,
  Segment,
  Session,
  SessionError,
} from '../shared/types.ts';
import { assembleSegmentsToMp3 } from './audio.ts';
import type { FileStorage } from './storage.ts';
import {
  sleepWithAbort,
  synthesizeSegmentWithRetry,
  TtsProviderError,
  type TtsProvider,
} from './ttsProvider.ts';

interface ActiveJob {
  controller: AbortController;
  progress: GenerationProgress;
  promise: Promise<Session>;
}

export interface GenerationOptions {
  concurrency: number;
  unitDelayMs: number;
  maxRetries?: number;
}

export class GenerationService {
  private readonly storage: FileStorage;
  private readonly provider: TtsProvider;
  private readonly options: GenerationOptions;
  private readonly jobs = new Map<string, ActiveJob>();

  constructor(
    storage: FileStorage,
    provider: TtsProvider,
    options: GenerationOptions,
  ) {
    this.storage = storage;
    this.provider = provider;
    this.options = options;
  }

  getProgress(session: Session): GenerationProgress {
    const active = this.jobs.get(session.id);
    if (active) {
      return { ...active.progress };
    }
    const stage: GenerationStage =
      session.status === 'ready'
        ? 'done'
        : session.status === 'failed' || session.status === 'partially_ready'
          ? 'error'
          : 'idle';
    return {
      sessionId: session.id,
      status: session.status,
      stage,
      completedUnits: session.status === 'ready' ? session.segments.length : 0,
      totalUnits: session.segments.length,
      cachedUnits: 0,
      error: session.error,
    };
  }

  startGeneration(sessionId: string): { accepted: boolean; promise: Promise<Session> } {
    const existing = this.jobs.get(sessionId);
    if (existing) {
      return { accepted: false, promise: existing.promise };
    }

    const controller = new AbortController();
    const initialProgress: GenerationProgress = {
      sessionId,
      status: 'generating',
      stage: 'validating',
      completedUnits: 0,
      totalUnits: 0,
      cachedUnits: 0,
    };

    const promise = this.executeGeneration(sessionId, controller, initialProgress).finally(() => {
      // Keep completed progress visible briefly? Once saved to disk, getProgress reads session.
      this.jobs.delete(sessionId);
    });

    this.jobs.set(sessionId, {
      controller,
      progress: initialProgress,
      promise,
    });

    return { accepted: true, promise };
  }

  async cancelGeneration(sessionId: string): Promise<boolean> {
    const job = this.jobs.get(sessionId);
    if (!job) return false;
    job.controller.abort();
    try {
      await job.promise;
    } catch {
      // Ignore cancellation error
    }
    return true;
  }

  private async executeGeneration(
    sessionId: string,
    controller: AbortController,
    progress: GenerationProgress,
  ): Promise<Session> {
    const session = await this.storage.getSession(sessionId);
    if (!session) {
      throw new TtsProviderError('NOT_FOUND', 'Session not found.', false, 404);
    }

    if (!this.provider.isAvailable()) {
      const err: SessionError = {
        code: 'TTS_UNAVAILABLE',
        message: 'Gemini TTS is unavailable because GEMINI_API_KEY is not configured.',
        retryable: false,
      };
      const updated: Session = {
        ...session,
        status: 'failed',
        error: err,
        updatedAt: Date.now(),
      };
      await this.storage.saveSession(updated);
      progress.status = 'failed';
      progress.stage = 'error';
      progress.error = err;
      return updated;
    }

    const total = session.segments.length;
    progress.totalUnits = total;
    progress.stage = 'preparing_text';

    const generatingSession: Session = {
      ...session,
      status: 'generating',
      error: undefined,
      updatedAt: Date.now(),
    };
    await this.storage.saveSession(generatingSession);

    progress.stage = 'segmenting';

    // Determine which segments are already cached by contentHash
    const wavMap = new Map<string, Buffer>();
    const missingSegments: Segment[] = [];

    for (const seg of generatingSession.segments) {
      const cached = await this.storage.getCachedSegment(seg.contentHash);
      if (cached) {
        wavMap.set(seg.id, cached);
        progress.cachedUnits += 1;
        progress.completedUnits += 1;
      } else {
        missingSegments.push(seg);
      }
    }

    progress.stage = 'generating_audio';

    const workerState: {
      fatalError: TtsProviderError | null;
      cancelled: boolean;
      synthesizedCount: number;
    } = {
      fatalError: null,
      cancelled: false,
      synthesizedCount: 0,
    };

    // Worker pool over missing segments respecting concurrency & unit delay
    let cursor = 0;
    const workerCount = Math.min(
      Math.max(1, this.options.concurrency),
      Math.max(1, missingSegments.length),
    );

    const runWorker = async (): Promise<void> => {
      while (!controller.signal.aborted && workerState.fatalError === null) {
        const idx = cursor;
        cursor += 1;
        const seg = missingSegments[idx];
        if (!seg) break;

        if (workerState.synthesizedCount > 0 && this.options.unitDelayMs > 0) {
          try {
            await sleepWithAbort(this.options.unitDelayMs, controller.signal);
          } catch (err) {
            if (err instanceof TtsProviderError && err.code === 'CANCELLED') {
              workerState.cancelled = true;
            }
            break;
          }
        }

        if (controller.signal.aborted) {
          workerState.cancelled = true;
          break;
        }

        try {
          workerState.synthesizedCount += 1;
          const wavBuffer = await synthesizeSegmentWithRetry(
            this.provider,
            {
              text: seg.normalizedText,
              voiceId: generatingSession.voice.voiceId,
              profile: generatingSession.voice.profile,
              modelId: generatingSession.voice.modelId,
              signal: controller.signal,
            },
            this.options.maxRetries ?? 5,
          );

          await this.storage.putCachedSegment(seg.contentHash, wavBuffer);
          wavMap.set(seg.id, wavBuffer);
          progress.completedUnits += 1;
        } catch (err) {
          if (err instanceof TtsProviderError && err.code === 'CANCELLED') {
            workerState.cancelled = true;
          } else if (err instanceof TtsProviderError) {
            workerState.fatalError = err;
          } else {
            workerState.fatalError = new TtsProviderError(
              'TTS_ERROR',
              err instanceof Error ? err.message : 'Unexpected TTS failure',
              true,
              500,
            );
          }
          controller.abort();
          break;
        }
      }
    };

    if (missingSegments.length > 0) {
      await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
    }

    if (workerState.cancelled || controller.signal.aborted) {
      if (workerState.fatalError !== null) {
        const errObj: SessionError = {
          code: workerState.fatalError.code,
          message: workerState.fatalError.message,
          retryable: workerState.fatalError.retryable,
        };
        const hasAnyCached = wavMap.size > 0;
        const nextStatus = hasAnyCached ? 'partially_ready' : 'failed';
        const saved: Session = {
          ...generatingSession,
          status: nextStatus,
          error: errObj,
          updatedAt: Date.now(),
        };
        await this.storage.saveSession(saved);
        progress.status = nextStatus;
        progress.stage = 'error';
        progress.error = errObj;
        return saved;
      }

      const nextStatus = wavMap.size > 0 ? 'partially_ready' : 'draft';
      const saved: Session = {
        ...generatingSession,
        status: nextStatus,
        error: {
          code: 'CANCELLED',
          message: 'Audio generation was cancelled. Cached segments were kept.',
          retryable: true,
        },
        updatedAt: Date.now(),
      };
      await this.storage.saveSession(saved);
      progress.status = nextStatus;
      progress.stage = 'cancelled';
      return saved;
    }

    // All segments present: assemble PCM + encode 96 kbps MP3
    progress.stage = 'preparing_session';
    const orderedWavs = generatingSession.segments.map((seg) => {
      const buf = wavMap.get(seg.id);
      if (!buf) {
        throw new Error(`Missing WAV buffer for segment ${seg.id}`);
      }
      return { segmentId: seg.id, wavBuffer: buf };
    });

    const assembled = assembleSegmentsToMp3(orderedWavs, 150, 96);
    const timingById = new Map(assembled.timings.map((t) => [t.segmentId, t]));

    const updatedSegments = generatingSession.segments.map((seg) => {
      const timing = timingById.get(seg.id);
      return {
        ...seg,
        startMs: timing?.startMs ?? 0,
        endMs: timing?.endMs ?? 0,
      };
    });

    const storageKey = `${generatingSession.id}-${crypto.randomBytes(6).toString('hex')}.mp3`;
    await this.storage.saveAudioFile(storageKey, assembled.mp3Buffer);

    const readySession: Session = {
      ...generatingSession,
      status: 'ready',
      segments: updatedSegments,
      audio: {
        url: `/api/audio/${storageKey}`,
        durationMs: assembled.durationMs,
        mimeType: 'audio/mpeg',
        bitrateKbps: 96,
        storageKey,
      },
      error: undefined,
      updatedAt: Date.now(),
    };

    await this.storage.saveSession(readySession);
    progress.status = 'ready';
    progress.stage = 'done';
    return readySession;
  }
}
