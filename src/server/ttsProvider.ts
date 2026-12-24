import { GoogleGenAI } from '@google/genai';
import type { SpeechProfile, VoiceId } from '../shared/types.ts';

export class TtsProviderError extends Error {
  readonly code: string;
  readonly retryable: boolean;
  readonly statusCode: number;

  constructor(code: string, message: string, retryable: boolean, statusCode: number) {
    super(message);
    this.name = 'TtsProviderError';
    this.code = code;
    this.retryable = retryable;
    this.statusCode = statusCode;
  }
}

export interface TtsSynthesisRequest {
  text: string;
  voiceId: VoiceId;
  profile: SpeechProfile;
  modelId: string;
  signal?: AbortSignal;
}

export interface TtsProvider {
  isAvailable(): boolean;
  synthesizeSegment(req: TtsSynthesisRequest): Promise<Buffer>;
}

function buildStyleInstruction(profile: SpeechProfile): string {
  switch (profile) {
    case 'comprehension':
      return 'Read the French text verbatim in standard metropolitan French. Do not add, omit, or paraphrase any words. Speak at a calm comprehension pace of roughly 120 to 135 words per minute with clear pauses at sentence endings and paragraph breaks.';
    case 'challenge':
      return 'Read the French text verbatim in standard metropolitan French. Do not add, omit, or paraphrase any words. Speak fluently and briskly at roughly 165 to 185 words per minute with brief natural pauses at sentence endings and paragraph breaks.';
    case 'shadowing-natural':
    default:
      return 'Read the French text verbatim in standard metropolitan French. Do not add, omit, or paraphrase any words. Speak at a natural conversational pace of roughly 145 to 165 words per minute with natural French liaisons and brief pauses at sentence endings and paragraph breaks.';
  }
}

function classifyProviderError(err: unknown): TtsProviderError {
  if (err instanceof TtsProviderError) {
    return err;
  }

  const record =
    typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : {};
  const statusVal =
    typeof record['status'] === 'number'
      ? record['status']
      : typeof record['statusCode'] === 'number'
        ? record['statusCode']
        : undefined;
  const message =
    err instanceof Error
      ? err.message
      : typeof record['message'] === 'string'
        ? record['message']
        : 'Unknown TTS provider error';

  const lower = message.toLowerCase();

  if (
    statusVal === 429 ||
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('quota')
  ) {
    return new TtsProviderError(
      'TTS_RATE_LIMITED',
      'Gemini TTS rate limit reached. You can retry missing segments shortly.',
      true,
      429,
    );
  }

  if (
    statusVal === 401 ||
    statusVal === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('permission_denied')
  ) {
    return new TtsProviderError(
      'TTS_UNAVAILABLE',
      'Gemini TTS authentication failed. Check the server GEMINI_API_KEY configuration.',
      false,
      503,
    );
  }

  if (
    (statusVal !== undefined && statusVal >= 500) ||
    lower.includes('500') ||
    lower.includes('502') ||
    lower.includes('503') ||
    lower.includes('504') ||
    lower.includes('unavailable') ||
    lower.includes('timeout') ||
    lower.includes('econnreset')
  ) {
    return new TtsProviderError(
      'TTS_UPSTREAM_ERROR',
      'Temporary Gemini TTS service interruption. Retry remaining segments.',
      true,
      502,
    );
  }

  return new TtsProviderError('TTS_ERROR', message, false, 500);
}

// Shared module-scope client configured for v1beta TTS Interactions API
const globalAudioAi = process.env['GEMINI_API_KEY']?.trim()
  ? new GoogleGenAI({
      apiKey: process.env['GEMINI_API_KEY'].trim(),
      apiVersion: 'v1beta',
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

export class GeminiTtsProvider implements TtsProvider {
  private readonly client: GoogleGenAI | null;

  constructor(apiKey?: string) {
    const trimmed = apiKey?.trim();
    if (trimmed && trimmed !== process.env['GEMINI_API_KEY']?.trim()) {
      this.client = new GoogleGenAI({
        apiKey: trimmed,
        apiVersion: 'v1beta',
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
    } else {
      this.client = trimmed ? globalAudioAi : null;
    }
  }

  isAvailable(): boolean {
    return this.client !== null;
  }

  async synthesizeSegment(req: TtsSynthesisRequest): Promise<Buffer> {
    if (!this.client) {
      throw new TtsProviderError(
        'TTS_UNAVAILABLE',
        'Gemini TTS is unavailable because GEMINI_API_KEY is not configured on the server.',
        false,
        503,
      );
    }

    if (req.signal?.aborted) {
      throw new TtsProviderError('CANCELLED', 'Generation cancelled by user.', false, 499);
    }

    try {
      const interactionPromise = this.client.interactions.create({
        model: req.modelId,
        input: [
          {
            type: 'text',
            text: req.text,
            annotations: [
              {
                type: 'speech_metadata',
                style: buildStyleInstruction(req.profile),
              },
            ],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [
            {
              language: 'fr-FR',
              voice: req.voiceId,
            },
          ],
        },
        store: false,
      });

      const interaction = await raceWithAbort(interactionPromise, req.signal);
      const audio = interaction.output_audio;
      if (!audio?.data) {
        throw new TtsProviderError(
          'TTS_UPSTREAM_ERROR',
          'Gemini TTS returned an empty audio payload.',
          true,
          502,
        );
      }

      return Buffer.from(audio.data, 'base64');
    } catch (err) {
      throw classifyProviderError(err);
    }
  }
}

async function raceWithAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) {
    return promise;
  }
  if (signal.aborted) {
    throw new TtsProviderError('CANCELLED', 'Generation cancelled by user.', false, 499);
  }
  return await new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      reject(new TtsProviderError('CANCELLED', 'Generation cancelled by user.', false, 499));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (val) => {
        signal.removeEventListener('abort', onAbort);
        resolve(val);
      },
      (err: unknown) => {
        signal.removeEventListener('abort', onAbort);
        reject(err);
      },
    );
  });
}

export async function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  if (signal?.aborted) {
    throw new TtsProviderError('CANCELLED', 'Generation cancelled by user.', false, 499);
  }
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new TtsProviderError('CANCELLED', 'Generation cancelled by user.', false, 499));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function synthesizeSegmentWithRetry(
  provider: TtsProvider,
  req: TtsSynthesisRequest,
  maxAttempts = 5,
): Promise<Buffer> {
  let lastError: TtsProviderError | null = null;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    if (req.signal?.aborted) {
      throw new TtsProviderError('CANCELLED', 'Generation cancelled by user.', false, 499);
    }

    try {
      return await provider.synthesizeSegment(req);
    } catch (err) {
      const classified = classifyProviderError(err);
      lastError = classified;

      if (classified.code === 'CANCELLED' || !classified.retryable || attempt === maxAttempts - 1) {
        throw classified;
      }

      const baseDelay = classified.code === 'TTS_RATE_LIMITED' ? 4000 : 1600;
      const jitter = Math.floor(Math.random() * 400);
      const waitMs = baseDelay * Math.pow(2, attempt) + jitter;
      await sleepWithAbort(waitMs, req.signal);
    }
  }

  throw lastError ?? new TtsProviderError('TTS_ERROR', 'TTS synthesis failed.', false, 500);
}
