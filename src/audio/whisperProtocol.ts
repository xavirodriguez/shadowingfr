import type { WhisperTimestampChunk } from '../shared/shadowingTypes.ts';

export const WHISPER_MODEL_ID = 'onnx-community/whisper-base';

export type WhisperBackend = 'webgpu' | 'wasm';

export type WhisperWorkerRequest =
  | { type: 'load' }
  | { type: 'transcribe'; id: string; audio: Float32Array; language?: string }
  | {
      type: 'transcribe_long';
      id: string;
      audio: Float32Array;
      language?: string;
      chunkLengthSec?: number;
      strideLengthSec?: number;
    };

export type WhisperWorkerResponse =
  | { type: 'status'; status: 'loading' | 'ready'; backend?: WhisperBackend }
  | { type: 'progress'; file: string; progress: number; status: string }
  | { type: 'chunk_progress'; id: string; progress: number; textPreview: string }
  | { type: 'ready'; backend: WhisperBackend; modelId: string }
  | {
      type: 'result';
      id: string;
      text: string;
      chunks: WhisperTimestampChunk[];
      backend: WhisperBackend;
    }
  | { type: 'error'; id?: string; message: string };

/**
 * Inspect browser Cache API to see whether Whisper Base ONNX weights are already
 * persisted locally for offline execution.
 */
export async function checkWhisperCacheStatus(): Promise<{
  cached: boolean;
  fileCount: number;
}> {
  if (typeof caches === 'undefined') {
    return { cached: false, fileCount: 0 };
  }
  try {
    const names = await caches.keys();
    let matchedFiles = 0;
    for (const name of names) {
      if (!name.includes('transformers')) continue;
      const cache = await caches.open(name);
      const keys = await cache.keys();
      for (const req of keys) {
        if (req.url.includes('whisper-base')) {
          matchedFiles += 1;
        }
      }
    }
    return { cached: matchedFiles >= 2, fileCount: matchedFiles };
  } catch {
    return { cached: false, fileCount: 0 };
  }
}
