import { env, pipeline, type ProgressInfo } from '@huggingface/transformers';
import type { WhisperTimestampChunk } from '../shared/shadowingTypes.ts';
import {
  WHISPER_MODEL_ID,
  type WhisperBackend,
  type WhisperWorkerRequest,
  type WhisperWorkerResponse,
} from './whisperProtocol.ts';

// Always load quantized ONNX weights from Hugging Face CDN once and cache locally via Cache API.
env.allowLocalModels = false;

interface AsrChunkRaw {
  text?: unknown;
  timestamp?: unknown;
}

interface AsrOutputObject {
  text?: string;
  chunks?: AsrChunkRaw[];
}

interface AsrOptions {
  language?: string;
  task?: string;
  return_timestamps?: boolean;
  chunk_length_s?: number;
  stride_length_s?: number;
  chunk_callback?: (chunk: { tokens?: number[]; stride?: number[] }) => void;
}

type AsrPipelineCallable = (
  audio: Float32Array,
  options?: AsrOptions,
) => Promise<AsrOutputObject | AsrOutputObject[]>;

interface MaybeGpuNavigator {
  gpu?: {
    requestAdapter?: () => Promise<unknown | null>;
  };
}

let transcriber: AsrPipelineCallable | null = null;
let activeBackend: WhisperBackend | null = null;
let loadingPromise: Promise<WhisperBackend> | null = null;

const fileProgressMap = new Map<string, { loaded: number; total: number; done: boolean }>();

function emit(message: WhisperWorkerResponse): void {
  self.postMessage(message);
}

function handleProgress(info: ProgressInfo): void {
  if (info.status === 'initiate' || info.status === 'download') {
    const file = 'file' in info && typeof info.file === 'string' ? info.file : 'modèle';
    if (!fileProgressMap.has(file)) {
      fileProgressMap.set(file, { loaded: 0, total: 1, done: false });
    }
    emit({
      type: 'progress',
      file,
      progress: computeAggregateProgress(),
      status: info.status,
    });
    return;
  }

  if (info.status === 'progress') {
    const file = info.file || 'modèle';
    const loaded = typeof info.loaded === 'number' ? info.loaded : 0;
    const total = typeof info.total === 'number' && info.total > 0 ? info.total : 100;
    fileProgressMap.set(file, { loaded, total, done: loaded >= total });
    emit({
      type: 'progress',
      file,
      progress: computeAggregateProgress(),
      status: 'downloading',
    });
    return;
  }

  if (info.status === 'done') {
    const file = info.file || 'modèle';
    const prev = fileProgressMap.get(file);
    fileProgressMap.set(file, {
      loaded: prev ? prev.total : 1,
      total: prev ? prev.total : 1,
      done: true,
    });
    emit({
      type: 'progress',
      file,
      progress: computeAggregateProgress(),
      status: 'ready',
    });
  }
}

function computeAggregateProgress(): number {
  if (fileProgressMap.size === 0) return 0;
  let totalBytes = 0;
  let loadedBytes = 0;
  for (const entry of fileProgressMap.values()) {
    totalBytes += entry.total;
    loadedBytes += entry.done ? entry.total : entry.loaded;
  }
  if (totalBytes <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((loadedBytes / totalBytes) * 100)));
}

async function detectWebGpuAvailable(): Promise<boolean> {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as unknown as MaybeGpuNavigator;
  if (!nav.gpu || typeof nav.gpu.requestAdapter !== 'function') return false;
  try {
    const adapter = await nav.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

async function createWhisperPipeline(backend: WhisperBackend): Promise<AsrPipelineCallable> {
  const created = await pipeline('automatic-speech-recognition', WHISPER_MODEL_ID, {
    device: backend,
    dtype: {
      encoder_model: 'fp32',
      decoder_model_merged: 'q8',
    },
    progress_callback: handleProgress,
  });
  return created as unknown as AsrPipelineCallable;
}

async function ensureModelLoaded(): Promise<WhisperBackend> {
  if (transcriber && activeBackend) {
    return activeBackend;
  }
  if (loadingPromise) {
    return loadingPromise;
  }

  loadingPromise = (async () => {
    fileProgressMap.clear();
    emit({ type: 'status', status: 'loading' });

    const preferWebGpu = await detectWebGpuAvailable();
    if (preferWebGpu) {
      try {
        transcriber = await createWhisperPipeline('webgpu');
        activeBackend = 'webgpu';
        emit({ type: 'ready', backend: 'webgpu', modelId: WHISPER_MODEL_ID });
        return 'webgpu';
      } catch {
        fileProgressMap.clear();
      }
    }

    transcriber = await createWhisperPipeline('wasm');
    activeBackend = 'wasm';
    emit({ type: 'ready', backend: 'wasm', modelId: WHISPER_MODEL_ID });
    return 'wasm';
  })();

  try {
    return await loadingPromise;
  } catch (err) {
    loadingPromise = null;
    transcriber = null;
    activeBackend = null;
    throw err;
  }
}

function extractTextAndChunks(output: AsrOutputObject | AsrOutputObject[]): {
  text: string;
  chunks: WhisperTimestampChunk[];
} {
  if (Array.isArray(output)) {
    const text = output
      .map((item) => (typeof item.text === 'string' ? item.text.trim() : ''))
      .filter((part) => part.length > 0)
      .join(' ')
      .trim();
    return { text, chunks: [] };
  }

  const text = typeof output.text === 'string' ? output.text.trim() : '';
  const rawChunks = Array.isArray(output.chunks) ? output.chunks : [];
  const chunks: WhisperTimestampChunk[] = [];

  for (const item of rawChunks) {
    if (typeof item.text !== 'string') continue;
    const chunkText = item.text.trim();
    if (!chunkText) continue;

    let start: number | null = null;
    let end: number | null = null;
    if (Array.isArray(item.timestamp)) {
      const s = item.timestamp[0];
      const e = item.timestamp[1];
      start = typeof s === 'number' && Number.isFinite(s) ? s : null;
      end = typeof e === 'number' && Number.isFinite(e) ? e : null;
    }

    chunks.push({
      text: chunkText,
      timestamp: [start, end],
    });
  }

  return { text, chunks };
}

self.addEventListener('message', (event: MessageEvent<WhisperWorkerRequest>) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === 'load') {
    void ensureModelLoaded().catch((err: unknown) => {
      emit({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : 'Impossible de charger le modèle local Whisper Base.',
      });
    });
    return;
  }

  if (msg.type === 'transcribe') {
    void (async () => {
      try {
        const backend = await ensureModelLoaded();
        if (!transcriber) {
          throw new Error('Le modèle Whisper ne s’est pas initialisé correctement.');
        }
        const output = await transcriber(msg.audio, {
          language: msg.language ?? 'french',
          task: 'transcribe',
          return_timestamps: false,
        });
        const parsed = extractTextAndChunks(output);
        emit({
          type: 'result',
          id: msg.id,
          text: parsed.text,
          chunks: [],
          backend,
        });
      } catch (err: unknown) {
        emit({
          type: 'error',
          id: msg.id,
          message:
            err instanceof Error
              ? err.message
              : 'Échec de la transcription locale Whisper.',
        });
      }
    })();
    return;
  }

  if (msg.type === 'transcribe_long') {
    void (async () => {
      try {
        const backend = await ensureModelLoaded();
        if (!transcriber) {
          throw new Error('Le modèle Whisper ne s’est pas initialisé correctement.');
        }

        const totalSec = msg.audio.length / 16000;
        const chunkLen = msg.chunkLengthSec ?? 30;
        const strideLen = msg.strideLengthSec ?? 5;
        const effectiveStep = Math.max(10, chunkLen - strideLen * 2);
        const estimatedChunks = Math.max(1, Math.ceil(totalSec / effectiveStep));
        let completedChunks = 0;

        emit({
          type: 'chunk_progress',
          id: msg.id,
          progress: 5,
          textPreview: '',
        });

        const output = await transcriber(msg.audio, {
          language: msg.language ?? 'french',
          task: 'transcribe',
          return_timestamps: true,
          chunk_length_s: chunkLen,
          stride_length_s: strideLen,
          chunk_callback: () => {
            completedChunks += 1;
            const pct = Math.min(96, Math.round((completedChunks / estimatedChunks) * 95));
            emit({
              type: 'chunk_progress',
              id: msg.id,
              progress: Math.max(5, pct),
              textPreview: '',
            });
          },
        });

        const parsed = extractTextAndChunks(output);
        emit({
          type: 'chunk_progress',
          id: msg.id,
          progress: 100,
          textPreview: parsed.text.slice(0, 120),
        });
        emit({
          type: 'result',
          id: msg.id,
          text: parsed.text,
          chunks: parsed.chunks,
          backend,
        });
      } catch (err: unknown) {
        emit({
          type: 'error',
          id: msg.id,
          message:
            err instanceof Error
              ? err.message
              : 'Échec de la transcription locale du fichier MP3.',
        });
      }
    })();
  }
});
