import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import express, { type Request, type Response } from 'express';
import { normalizeFrenchForSpeech } from '../shared/normalizeFrench.ts';
import { segmentFrenchText } from '../shared/segmentFrench.ts';
import {
  DEFAULT_RUN_CONFIG,
  type Attempt,
  type Run,
  type RunConfig,
  type SegmentState,
  type Session,
  type SessionError,
  type SourceAttribution,
  type SpeechProfile,
  type VoiceId,
  type VoicesResponse,
} from '../shared/types.ts';
import { deriveSessionTitle, validateSourceText } from '../shared/validation.ts';
import type { ServerConfig } from './config.ts';
import type { DailyQueueService } from './dailyQueue.ts';
import { GenerationService } from './generationService.ts';
import { computeSegmentContentHash, FileStorage, isValidId } from './storage.ts';
import type { SystemDesignGenerator } from './systemDesignGenerator.ts';
import { TtsProviderError, type TtsProvider } from './ttsProvider.ts';

const VALID_VOICES: VoiceId[] = ['Kore', 'Zephyr', 'Puck', 'Charon', 'Fenrir'];
const VALID_PROFILES: SpeechProfile[] = ['comprehension', 'shadowing-natural', 'challenge'];

function sendError(res: Response, status: number, err: SessionError): void {
  res.status(status).json({ error: err });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function computeRunStatus(segmentStates: Record<string, SegmentState>): Run['status'] {
  const states = Object.values(segmentStates);
  if (states.length === 0) return 'completed';
  const hasPending = states.some((s) => s === 'pending');
  return hasPending ? 'in_progress' : 'completed';
}

function parseSourceAttribution(raw: unknown): SourceAttribution | undefined {
  if (!isRecord(raw)) return undefined;
  const urlStr = typeof raw['url'] === 'string' ? raw['url'].trim() : '';
  let validHttps = false;
  try {
    const parsedUrl = new URL(urlStr);
    validHttps = parsedUrl.protocol === 'https:' || parsedUrl.protocol === 'http:';
  } catch {
    validHttps = false;
  }
  const pageId = Number(raw['pageId']);
  const revisionId = Number(raw['revisionId']);
  const title = typeof raw['title'] === 'string' ? raw['title'].trim() : '';
  const category = typeof raw['category'] === 'string' ? raw['category'].trim() : 'Informatique';
  if (!validHttps || !Number.isInteger(pageId) || pageId <= 0 || !Number.isInteger(revisionId) || revisionId <= 0 || !title) {
    return undefined;
  }
  const qualityBadge =
    raw['qualityBadge'] === 'Article de qualité' || raw['qualityBadge'] === 'Bon article'
      ? raw['qualityBadge']
      : undefined;

  return {
    provider: 'wikipedia',
    title: title.slice(0, 200),
    url: urlStr,
    pageId,
    revisionId,
    license: 'CC BY-SA 4.0',
    qualityBadge,
    category: category.slice(0, 120),
    retrievedAt:
      typeof raw['retrievedAt'] === 'number' && Number.isFinite(raw['retrievedAt'])
        ? raw['retrievedAt']
        : Date.now(),
  };
}

export interface AppDependencies {
  config: ServerConfig;
  storage: FileStorage;
  ttsProvider: TtsProvider;
  generationService: GenerationService;
  dailyQueueService?: DailyQueueService;
  systemDesignGenerator?: SystemDesignGenerator;
}

export function createApiApp(deps: AppDependencies): express.Express {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const {
    config,
    storage,
    ttsProvider,
    generationService,
    dailyQueueService,
    systemDesignGenerator,
  } = deps;

  app.get('/api/voices', (_req: Request, res: Response) => {
    const payload: VoicesResponse = {
      ttsAvailable: ttsProvider.isAvailable(),
      modelId: config.geminiTtsModel,
      voices: [
        { id: 'Kore', label: 'Kore', description: 'Warm, clear studio articulation' },
        { id: 'Zephyr', label: 'Zephyr', description: 'Light, crisp conversational tone' },
        { id: 'Puck', label: 'Puck', description: 'Energetic, expressive cadence' },
        { id: 'Charon', label: 'Charon', description: 'Measured, deep baritone timbre' },
        { id: 'Fenrir', label: 'Fenrir', description: 'Resonant, steady narrative voice' },
      ],
      profiles: [
        {
          id: 'comprehension',
          label: 'Comprehension',
          paceHint: '120–135 wpm · reinforced pauses',
        },
        {
          id: 'shadowing-natural',
          label: 'Shadowing Natural',
          paceHint: '145–165 wpm · natural liaisons',
        },
        {
          id: 'challenge',
          label: 'Challenge',
          paceHint: '165–185 wpm · brisk native pace',
        },
      ],
    };
    res.json(payload);
  });

  app.get('/api/sources/daily', async (_req: Request, res: Response) => {
    if (!dailyQueueService) {
      res.json({
        queue: {
          dateKey: new Date().toISOString().slice(0, 10),
          candidates: [],
          usedPageIds: [],
          updatedAt: Date.now(),
        },
      });
      return;
    }
    const queue = await dailyQueueService.getDailyQueue({ forceRefresh: false });
    res.json({ queue });
  });

  app.post('/api/sources/daily/refresh', async (req: Request, res: Response) => {
    if (!dailyQueueService) {
      sendError(res, 503, {
        code: 'SOURCE_UNAVAILABLE',
        message: 'Daily source service is not configured.',
        retryable: false,
      });
      return;
    }
    const useAiScoring =
      isRecord(req.body) && typeof req.body['useAiScoring'] === 'boolean'
        ? req.body['useAiScoring']
        : true;
    const queue = await dailyQueueService.getDailyQueue({
      forceRefresh: true,
      useAiScoring,
    });
    res.json({ queue });
  });

  app.post('/api/system-design/generate', async (req: Request, res: Response) => {
    if (!systemDesignGenerator || !systemDesignGenerator.isAvailable()) {
      sendError(res, 503, {
        code: 'SD_UNAVAILABLE',
        message: 'La génération System Design est indisponible : GEMINI_API_KEY n’est pas configurée côté serveur.',
        retryable: false,
      });
      return;
    }

    if (!isRecord(req.body)) {
      sendError(res, 400, {
        code: 'VALIDATION_FAILED',
        message: 'Corps de requête JSON invalide.',
        retryable: false,
      });
      return;
    }

    const weekNum = Number(req.body['week']);
    if (!Number.isInteger(weekNum) || weekNum < 1 || weekNum > 14) {
      sendError(res, 400, {
        code: 'VALIDATION_FAILED',
        message: 'La semaine doit être un entier compris entre 1 et 14.',
        retryable: false,
      });
      return;
    }

    const focusRaw = req.body['focusNote'];
    const focusNote =
      typeof focusRaw === 'string' && focusRaw.trim().length > 0
        ? focusRaw.trim().slice(0, 300)
        : undefined;

    try {
      const document = await systemDesignGenerator.generateDocument(weekNum, focusNote);
      res.status(201).json({ document });
    } catch (err) {
      if (err instanceof TtsProviderError) {
        sendError(res, err.statusCode, {
          code: err.code,
          message: err.message,
          retryable: err.retryable,
        });
        return;
      }
      sendError(res, 502, {
        code: 'SD_ERROR',
        message: err instanceof Error ? err.message : 'Erreur inattendue lors de la génération.',
        retryable: true,
      });
    }
  });

  app.get('/api/sessions', async (_req: Request, res: Response) => {
    const sessions = await storage.listSessions();
    res.json({ sessions });
  });

  app.get('/api/sessions/:id', async (req: Request, res: Response) => {
    const id = req.params['id'] ?? '';
    if (!isValidId(id)) {
      sendError(res, 404, {
        code: 'NOT_FOUND',
        message: 'Session not found.',
        retryable: false,
      });
      return;
    }
    const session = await storage.getSession(id);
    if (!session) {
      sendError(res, 404, {
        code: 'NOT_FOUND',
        message: 'Session not found.',
        retryable: false,
      });
      return;
    }
    res.json({ session });
  });

  app.post('/api/sessions', async (req: Request, res: Response) => {
    if (!isRecord(req.body)) {
      sendError(res, 400, {
        code: 'VALIDATION_FAILED',
        message: 'Invalid JSON request body.',
        retryable: false,
      });
      return;
    }

    const sourceText = req.body['sourceText'];
    if (typeof sourceText !== 'string') {
      sendError(res, 400, {
        code: 'VALIDATION_FAILED',
        message: 'sourceText must be a string.',
        retryable: false,
      });
      return;
    }

    const validation = validateSourceText(sourceText);
    if (!validation.valid && validation.error) {
      sendError(res, 400, validation.error);
      return;
    }

    const rawVoice = req.body['voiceId'];
    const voiceId: VoiceId =
      typeof rawVoice === 'string' && VALID_VOICES.includes(rawVoice as VoiceId)
        ? (rawVoice as VoiceId)
        : 'Kore';

    const rawProfile = req.body['profile'];
    const profile: SpeechProfile =
      typeof rawProfile === 'string' && VALID_PROFILES.includes(rawProfile as SpeechProfile)
        ? (rawProfile as SpeechProfile)
        : 'shadowing-natural';

    const rawTitle = typeof req.body['title'] === 'string' ? req.body['title'] : undefined;
    const title = deriveSessionTitle(sourceText, rawTitle);

    const maxRepeatCharsRaw = req.body['maxRepeatChars'];
    const maxRepeatChars =
      typeof maxRepeatCharsRaw === 'number' && maxRepeatCharsRaw >= 40 && maxRepeatCharsRaw <= 240
        ? Math.round(maxRepeatCharsRaw)
        : 120;

    const normalizedText = normalizeFrenchForSpeech(sourceText);
    const rawSegments = segmentFrenchText(sourceText, maxRepeatChars);

    const segments = rawSegments.map((seg) => ({
      id: crypto.randomUUID(),
      order: seg.order,
      paragraphIndex: seg.paragraphIndex,
      text: seg.text,
      normalizedText: seg.normalizedText,
      startChar: seg.startChar,
      endChar: seg.endChar,
      startMs: 0,
      endMs: 0,
      contentHash: computeSegmentContentHash({
        normalizedText: seg.normalizedText,
        voiceId,
        profile,
        modelId: config.geminiTtsModel,
      }),
    }));

    const source = parseSourceAttribution(req.body['source']);

    const now = Date.now();
    const session: Session = {
      id: crypto.randomUUID(),
      title,
      sourceText,
      normalizedText,
      language: 'fr-FR',
      status: 'draft',
      voice: {
        provider: 'gemini',
        modelId: config.geminiTtsModel,
        voiceId,
        profile,
      },
      source,
      segments,
      createdAt: now,
      updatedAt: now,
      schemaVersion: 1,
    };

    await storage.saveSession(session);
    if (source && dailyQueueService) {
      await dailyQueueService.markPageUsed(source.pageId);
    }
    res.status(201).json({ session });
  });

  app.post('/api/sessions/:id/generate', async (req: Request, res: Response) => {
    const id = req.params['id'] ?? '';
    const session = isValidId(id) ? await storage.getSession(id) : null;
    if (!session) {
      sendError(res, 404, {
        code: 'NOT_FOUND',
        message: 'Session not found.',
        retryable: false,
      });
      return;
    }

    if (!ttsProvider.isAvailable()) {
      sendError(res, 503, {
        code: 'TTS_UNAVAILABLE',
        message: 'Gemini TTS is unavailable because GEMINI_API_KEY is not configured on the server.',
        retryable: false,
      });
      return;
    }

    const { promise } = generationService.startGeneration(session.id);

    // Optional synchronous wait for tests or direct clients (?wait=1)
    if (req.query['wait'] === '1') {
      const result = await promise;
      if (result.status === 'failed' || result.status === 'partially_ready') {
        const statusCode =
          result.error?.code === 'TTS_RATE_LIMITED'
            ? 429
            : result.error?.code === 'TTS_UNAVAILABLE'
              ? 503
              : 502;
        res.status(statusCode).json({ session: result, error: result.error });
        return;
      }
      res.json({ session: result });
      return;
    }

    res.status(202).json({
      sessionId: session.id,
      progress: generationService.getProgress(session),
    });
  });

  app.get('/api/sessions/:id/progress', async (req: Request, res: Response) => {
    const id = req.params['id'] ?? '';
    const session = isValidId(id) ? await storage.getSession(id) : null;
    if (!session) {
      sendError(res, 404, {
        code: 'NOT_FOUND',
        message: 'Session not found.',
        retryable: false,
      });
      return;
    }
    res.json({
      progress: generationService.getProgress(session),
      session,
    });
  });

  app.post('/api/sessions/:id/cancel', async (req: Request, res: Response) => {
    const id = req.params['id'] ?? '';
    const session = isValidId(id) ? await storage.getSession(id) : null;
    if (!session) {
      sendError(res, 404, {
        code: 'NOT_FOUND',
        message: 'Session not found.',
        retryable: false,
      });
      return;
    }

    const cancelled = await generationService.cancelGeneration(id);
    const updated = await storage.getSession(id);
    res.json({ cancelled, session: updated ?? session });
  });

  app.delete('/api/sessions/:id', async (req: Request, res: Response) => {
    const id = req.params['id'] ?? '';
    if (!isValidId(id)) {
      sendError(res, 404, {
        code: 'NOT_FOUND',
        message: 'Session not found.',
        retryable: false,
      });
      return;
    }

    await generationService.cancelGeneration(id);
    const deleted = await storage.deleteSessionCascade(id);
    if (!deleted) {
      sendError(res, 404, {
        code: 'NOT_FOUND',
        message: 'Session not found.',
        retryable: false,
      });
      return;
    }
    res.status(204).end();
  });

  app.get('/api/audio/:storageKey', async (req: Request, res: Response) => {
    const storageKey = req.params['storageKey'] ?? '';
    const filePath = storage.getAudioFilePath(storageKey);
    if (!filePath) {
      sendError(res, 400, {
        code: 'VALIDATION_FAILED',
        message: 'Invalid audio storage key.',
        retryable: false,
      });
      return;
    }

    let stat;
    try {
      stat = await fs.stat(filePath);
    } catch {
      sendError(res, 404, {
        code: 'NOT_FOUND',
        message: 'Audio file not found.',
        retryable: false,
      });
      return;
    }

    const totalSize = stat.size;
    const rangeHeader = req.headers.range;

    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Type', 'audio/mpeg');
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');

    if (!rangeHeader) {
      res.status(200);
      res.setHeader('Content-Length', String(totalSize));
      const fileData = await fs.readFile(filePath);
      res.send(fileData);
      return;
    }

    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
    if (!match) {
      res.status(416);
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      res.end();
      return;
    }

    const startStr = match[1] ?? '';
    const endStr = match[2] ?? '';

    let start: number;
    let end: number;

    if (startStr === '' && endStr === '') {
      res.status(416);
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      res.end();
      return;
    } else if (startStr === '') {
      const suffixLength = Number.parseInt(endStr, 10);
      if (!Number.isFinite(suffixLength) || suffixLength <= 0) {
        res.status(416);
        res.setHeader('Content-Range', `bytes */${totalSize}`);
        res.end();
        return;
      }
      start = Math.max(0, totalSize - suffixLength);
      end = totalSize - 1;
    } else {
      start = Number.parseInt(startStr, 10);
      end = endStr === '' ? totalSize - 1 : Number.parseInt(endStr, 10);
    }

    if (
      !Number.isFinite(start) ||
      !Number.isFinite(end) ||
      start < 0 ||
      end < start ||
      start >= totalSize ||
      end >= totalSize
    ) {
      res.status(416);
      res.setHeader('Content-Range', `bytes */${totalSize}`);
      res.end();
      return;
    }

    const chunkLength = end - start + 1;
    const handle = await fs.open(filePath, 'r');
    try {
      const buf = Buffer.alloc(chunkLength);
      await handle.read(buf, 0, chunkLength, start);
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
      res.setHeader('Content-Length', String(chunkLength));
      res.send(buf);
    } finally {
      await handle.close();
    }
  });

  app.post('/api/sessions/:id/runs', async (req: Request, res: Response) => {
    const id = req.params['id'] ?? '';
    const session = isValidId(id) ? await storage.getSession(id) : null;
    if (!session) {
      sendError(res, 404, {
        code: 'NOT_FOUND',
        message: 'Session not found.',
        retryable: false,
      });
      return;
    }

    const incoming = isRecord(req.body) && isRecord(req.body['config']) ? req.body['config'] : {};
    const configPayload: RunConfig = {
      playbackRate:
        typeof incoming['playbackRate'] === 'number' &&
        [0.75, 0.85, 1, 1.1, 1.2].includes(incoming['playbackRate'])
          ? (incoming['playbackRate'] as RunConfig['playbackRate'])
          : DEFAULT_RUN_CONFIG.playbackRate,
      maxAttempts:
        typeof incoming['maxAttempts'] === 'number' &&
        incoming['maxAttempts'] >= 1 &&
        incoming['maxAttempts'] <= 10
          ? Math.round(incoming['maxAttempts'])
          : DEFAULT_RUN_CONFIG.maxAttempts,
      silenceCloseMs:
        typeof incoming['silenceCloseMs'] === 'number' &&
        incoming['silenceCloseMs'] >= 400 &&
        incoming['silenceCloseMs'] <= 5000
          ? Math.round(incoming['silenceCloseMs'])
          : DEFAULT_RUN_CONFIG.silenceCloseMs,
      minVoicedRatio:
        typeof incoming['minVoicedRatio'] === 'number' &&
        incoming['minVoicedRatio'] >= 0.1 &&
        incoming['minVoicedRatio'] <= 0.9
          ? Number(incoming['minVoicedRatio'])
          : DEFAULT_RUN_CONFIG.minVoicedRatio,
      autoAdvance:
        typeof incoming['autoAdvance'] === 'boolean'
          ? incoming['autoAdvance']
          : DEFAULT_RUN_CONFIG.autoAdvance,
      vad: isRecord(incoming['vad'])
        ? {
            noiseMultiplier: Number(incoming['vad']['noiseMultiplier'] ?? 3),
            minRmsFloor: Number(incoming['vad']['minRmsFloor'] ?? 0.008),
            frameMs: Number(incoming['vad']['frameMs'] ?? 30),
            hangoverMs: Number(incoming['vad']['hangoverMs'] ?? 150),
            minBurstMs: Number(incoming['vad']['minBurstMs'] ?? 90),
            noisyEnvironmentRms: Number(incoming['vad']['noisyEnvironmentRms'] ?? 0.03),
            clipAmplitude: Number(incoming['vad']['clipAmplitude'] ?? 0.98),
          }
        : DEFAULT_RUN_CONFIG.vad,
      whisperEnabled:
        typeof incoming['whisperEnabled'] === 'boolean'
          ? incoming['whisperEnabled']
          : DEFAULT_RUN_CONFIG.whisperEnabled,
      whisperThreshold:
        typeof incoming['whisperThreshold'] === 'number' &&
        incoming['whisperThreshold'] >= 0.4 &&
        incoming['whisperThreshold'] <= 0.95
          ? Number(incoming['whisperThreshold'])
          : DEFAULT_RUN_CONFIG.whisperThreshold,
    };

    const segmentStates: Record<string, SegmentState> = {};
    for (const seg of session.segments) {
      segmentStates[seg.id] = 'pending';
    }

    const now = Date.now();
    const run: Run = {
      id: crypto.randomUUID(),
      sessionId: session.id,
      status: 'in_progress',
      config: configPayload,
      segmentStates,
      attempts: [],
      startedAt: now,
      updatedAt: now,
    };

    await storage.saveRun(run);
    res.status(201).json({ run });
  });

  app.get('/api/sessions/:id/runs', async (req: Request, res: Response) => {
    const id = req.params['id'] ?? '';
    const session = isValidId(id) ? await storage.getSession(id) : null;
    if (!session) {
      sendError(res, 404, {
        code: 'NOT_FOUND',
        message: 'Session not found.',
        retryable: false,
      });
      return;
    }
    const runs = await storage.listRunsForSession(id);
    res.json({ runs });
  });

  app.post('/api/runs/:runId/attempts', async (req: Request, res: Response) => {
    const runId = req.params['runId'] ?? '';
    const run = isValidId(runId) ? await storage.getRun(runId) : null;
    if (!run) {
      sendError(res, 404, {
        code: 'NOT_FOUND',
        message: 'Practice run not found.',
        retryable: false,
      });
      return;
    }

    if (!isRecord(req.body)) {
      sendError(res, 400, {
        code: 'VALIDATION_FAILED',
        message: 'Invalid attempt payload.',
        retryable: false,
      });
      return;
    }

    const segmentId = req.body['segmentId'];
    const result = req.body['result'];
    const closedBy = req.body['closedBy'];

    if (
      typeof segmentId !== 'string' ||
      !(segmentId in run.segmentStates) ||
      (result !== 'spoken' &&
        result !== 'too_short' &&
        result !== 'silent' &&
        result !== 'mismatch') ||
      (closedBy !== 'silence' && closedBy !== 'manual' && closedBy !== 'timeout')
    ) {
      sendError(res, 400, {
        code: 'VALIDATION_FAILED',
        message: 'Invalid attempt fields.',
        retryable: false,
      });
      return;
    }

    const attempt: Attempt = {
      segmentId,
      attemptNumber: Number(req.body['attemptNumber'] ?? 1),
      startedAt: Number(req.body['startedAt'] ?? Date.now()),
      windowMs: Number(req.body['windowMs'] ?? 0),
      voicedMs: Number(req.body['voicedMs'] ?? 0),
      requiredVoicedMs: Number(req.body['requiredVoicedMs'] ?? 300),
      result,
      closedBy,
      clipped: Boolean(req.body['clipped']),
      transcript:
        typeof req.body['transcript'] === 'string'
          ? req.body['transcript'].slice(0, 1200)
          : undefined,
      matchRatio:
        typeof req.body['matchRatio'] === 'number' && Number.isFinite(req.body['matchRatio'])
          ? Math.max(0, Math.min(1, Number(req.body['matchRatio'])))
          : undefined,
      whisperModel:
        typeof req.body['whisperModel'] === 'string'
          ? req.body['whisperModel'].slice(0, 120)
          : undefined,
    };

    const nextSegmentStates: Record<string, SegmentState> = { ...run.segmentStates };
    if (attempt.result === 'spoken') {
      nextSegmentStates[segmentId] = 'passed';
    } else if (attempt.attemptNumber >= run.config.maxAttempts) {
      nextSegmentStates[segmentId] = 'skipped';
    }

    const nextStatus =
      run.status === 'abandoned' ? 'abandoned' : computeRunStatus(nextSegmentStates);
    const now = Date.now();
    const updatedRun: Run = {
      ...run,
      attempts: [...run.attempts, attempt],
      segmentStates: nextSegmentStates,
      status: nextStatus,
      updatedAt: now,
      endedAt: nextStatus === 'completed' ? now : run.endedAt,
    };

    await storage.saveRun(updatedRun);
    res.json({ run: updatedRun });
  });

  app.patch('/api/runs/:runId', async (req: Request, res: Response) => {
    const runId = req.params['runId'] ?? '';
    const run = isValidId(runId) ? await storage.getRun(runId) : null;
    if (!run) {
      sendError(res, 404, {
        code: 'NOT_FOUND',
        message: 'Practice run not found.',
        retryable: false,
      });
      return;
    }

    if (!isRecord(req.body)) {
      sendError(res, 400, {
        code: 'VALIDATION_FAILED',
        message: 'Invalid PATCH payload.',
        retryable: false,
      });
      return;
    }

    const nextStates: Record<string, SegmentState> = { ...run.segmentStates };
    let nextStatus = run.status;
    let nextConfig = run.config;
    const now = Date.now();
    let endedAt = run.endedAt;

    const skipSegmentId = req.body['skipSegmentId'];
    if (typeof skipSegmentId === 'string') {
      if (!(skipSegmentId in nextStates)) {
        sendError(res, 400, {
          code: 'VALIDATION_FAILED',
          message: 'Unknown segmentId in skipSegmentId.',
          retryable: false,
        });
        return;
      }
      nextStates[skipSegmentId] = 'skipped';
      if (nextStatus !== 'abandoned') {
        nextStatus = computeRunStatus(nextStates);
        if (nextStatus === 'completed') {
          endedAt = now;
        }
      }
    }

    if (req.body['status'] === 'abandoned') {
      nextStatus = 'abandoned';
      endedAt = now;
    }

    if (isRecord(req.body['config'])) {
      const cfg = req.body['config'];
      nextConfig = {
        ...nextConfig,
        playbackRate:
          typeof cfg['playbackRate'] === 'number' &&
          [0.75, 0.85, 1, 1.1, 1.2].includes(cfg['playbackRate'])
            ? (cfg['playbackRate'] as RunConfig['playbackRate'])
            : nextConfig.playbackRate,
        autoAdvance:
          typeof cfg['autoAdvance'] === 'boolean' ? cfg['autoAdvance'] : nextConfig.autoAdvance,
        silenceCloseMs:
          typeof cfg['silenceCloseMs'] === 'number' ? cfg['silenceCloseMs'] : nextConfig.silenceCloseMs,
        minVoicedRatio:
          typeof cfg['minVoicedRatio'] === 'number' ? cfg['minVoicedRatio'] : nextConfig.minVoicedRatio,
        maxAttempts:
          typeof cfg['maxAttempts'] === 'number' ? cfg['maxAttempts'] : nextConfig.maxAttempts,
        vad: isRecord(cfg['vad'])
          ? {
              noiseMultiplier: Number(cfg['vad']['noiseMultiplier'] ?? nextConfig.vad?.noiseMultiplier ?? 3),
              minRmsFloor: Number(cfg['vad']['minRmsFloor'] ?? nextConfig.vad?.minRmsFloor ?? 0.008),
              frameMs: Number(cfg['vad']['frameMs'] ?? nextConfig.vad?.frameMs ?? 30),
              hangoverMs: Number(cfg['vad']['hangoverMs'] ?? nextConfig.vad?.hangoverMs ?? 150),
              minBurstMs: Number(cfg['vad']['minBurstMs'] ?? nextConfig.vad?.minBurstMs ?? 90),
              noisyEnvironmentRms: Number(cfg['vad']['noisyEnvironmentRms'] ?? nextConfig.vad?.noisyEnvironmentRms ?? 0.03),
              clipAmplitude: Number(cfg['vad']['clipAmplitude'] ?? nextConfig.vad?.clipAmplitude ?? 0.98),
            }
          : nextConfig.vad,
        whisperEnabled:
          typeof cfg['whisperEnabled'] === 'boolean'
            ? cfg['whisperEnabled']
            : nextConfig.whisperEnabled,
        whisperThreshold:
          typeof cfg['whisperThreshold'] === 'number' &&
          cfg['whisperThreshold'] >= 0.4 &&
          cfg['whisperThreshold'] <= 0.95
            ? Number(cfg['whisperThreshold'])
            : nextConfig.whisperThreshold,
      };
    }

    const updated: Run = {
      ...run,
      segmentStates: nextStates,
      status: nextStatus,
      config: nextConfig,
      updatedAt: now,
      endedAt,
    };

    await storage.saveRun(updated);
    res.json({ run: updated });
  });

  return app;
}
