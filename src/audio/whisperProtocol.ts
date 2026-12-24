export const WHISPER_MODEL_ID = 'onnx-community/whisper-base';

export type WhisperBackend = 'webgpu' | 'wasm';

export type WhisperWorkerRequest =
  | { type: 'load' }
  | { type: 'transcribe'; id: string; audio: Float32Array; language?: string };

export type WhisperWorkerResponse =
  | { type: 'status'; status: 'loading' | 'ready'; backend?: WhisperBackend }
  | { type: 'progress'; file: string; progress: number; status: string }
  | { type: 'ready'; backend: WhisperBackend; modelId: string }
  | { type: 'result'; id: string; text: string; backend: WhisperBackend }
  | { type: 'error'; id?: string; message: string };
