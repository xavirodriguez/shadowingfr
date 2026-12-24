import { env, pipeline, type ProgressInfo } from '@huggingface/transformers';
import {
  WHISPER_MODEL_ID,
  type WhisperBackend,
  type WhisperWorkerRequest,
  type WhisperWorkerResponse,
} from './whisperProtocol.ts';

// Always load quantized ONNX weights from Hugging Face CDN and cache via the browser Cache API.
env.allowLocalModels = false;

interface AsrOutputObject {
  text?: string;
}

type AsrPipelineCallable = (
  audio: Float32Array,
  options?: { language?: string; task?: string },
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
    const file = 'file' in info && typeof info.file === 'string' ? info.file : 'model';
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
    const file = info.file || 'model';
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
    const file = info.file || 'model';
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
        // Fall through cleanly to WASM backend when WebGPU initialization fails.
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

function extractText(output: AsrOutputObject | AsrOutputObject[]): string {
  if (Array.isArray(output)) {
    return output
      .map((item) => (typeof item.text === 'string' ? item.text.trim() : ''))
      .filter((part) => part.length > 0)
      .join(' ')
      .trim();
  }
  return typeof output.text === 'string' ? output.text.trim() : '';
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
            : 'Unable to load the local Whisper model.',
      });
    });
    return;
  }

  if (msg.type === 'transcribe') {
    void (async () => {
      try {
        const backend = await ensureModelLoaded();
        if (!transcriber) {
          throw new Error('Whisper model failed to initialize.');
        }
        const output = await transcriber(msg.audio, {
          language: msg.language ?? 'french',
          task: 'transcribe',
        });
        emit({
          type: 'result',
          id: msg.id,
          text: extractText(output),
          backend,
        });
      } catch (err: unknown) {
        emit({
          type: 'error',
          id: msg.id,
          message:
            err instanceof Error
              ? err.message
              : 'Local Whisper transcription failed.',
        });
      }
    })();
  }
});
