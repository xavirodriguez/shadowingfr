import { useCallback, useEffect, useRef, useState } from 'react';
import type { WhisperTranscriptionResult } from '../shared/shadowingTypes.ts';
import {
  checkWhisperCacheStatus,
  WHISPER_MODEL_ID,
  type WhisperBackend,
  type WhisperWorkerRequest,
  type WhisperWorkerResponse,
} from './whisperProtocol.ts';

export type WhisperStatus = 'idle' | 'loading' | 'ready' | 'transcribing' | 'error';

interface PendingRequest {
  resolve: (result: WhisperTranscriptionResult) => void;
  reject: (err: Error) => void;
  onProgress?: (progress: number) => void;
  timer?: ReturnType<typeof setTimeout>;
}

const SHORT_TRANSCRIBE_TIMEOUT_MS = 30000;

export function useWhisperTranscriber() {
  const [status, setStatus] = useState<WhisperStatus>('idle');
  const [loadProgress, setLoadProgress] = useState(0);
  const [loadFile, setLoadFile] = useState('');
  const [transcribeProgress, setTranscribeProgress] = useState(0);
  const [backend, setBackend] = useState<WhisperBackend | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [modelCached, setModelCached] = useState<boolean | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const pendingRef = useRef<Map<string, PendingRequest>>(new Map());
  const readyRef = useRef(false);
  const counterRef = useRef(0);

  const refreshCacheStatus = useCallback(async () => {
    const info = await checkWhisperCacheStatus();
    setModelCached(info.cached);
    return info;
  }, []);

  useEffect(() => {
    void refreshCacheStatus();
  }, [refreshCacheStatus]);

  const disposeWorker = useCallback((reason?: string) => {
    for (const pending of pendingRef.current.values()) {
      if (pending.timer) clearTimeout(pending.timer);
      pending.reject(new Error(reason ?? 'Opération annulée.'));
    }
    pendingRef.current.clear();
    if (workerRef.current) {
      workerRef.current.terminate();
      workerRef.current = null;
    }
    readyRef.current = false;
  }, []);

  const ensureWorker = useCallback((): Worker => {
    if (workerRef.current) return workerRef.current;

    const worker = new Worker(new URL('./whisper.worker.ts', import.meta.url), {
      type: 'module',
    });

    worker.onmessage = (event: MessageEvent<WhisperWorkerResponse>) => {
      const msg = event.data;
      if (!msg) return;

      if (msg.type === 'status') {
        if (msg.status === 'loading') {
          setStatus('loading');
          setErrorMessage(null);
        } else if (msg.status === 'ready') {
          readyRef.current = true;
          setStatus('ready');
          setLoadProgress(100);
          if (msg.backend) setBackend(msg.backend);
        }
        return;
      }

      if (msg.type === 'progress') {
        setStatus((prev) => (prev === 'ready' || prev === 'transcribing' ? prev : 'loading'));
        setLoadFile(msg.file);
        setLoadProgress(msg.progress);
        return;
      }

      if (msg.type === 'chunk_progress') {
        setTranscribeProgress(msg.progress);
        const pending = pendingRef.current.get(msg.id);
        pending?.onProgress?.(msg.progress);
        return;
      }

      if (msg.type === 'ready') {
        readyRef.current = true;
        setBackend(msg.backend);
        setLoadProgress(100);
        setLoadFile('');
        setErrorMessage(null);
        setModelCached(true);
        setStatus('ready');
        return;
      }

      if (msg.type === 'result') {
        const pending = pendingRef.current.get(msg.id);
        if (pending) {
          if (pending.timer) clearTimeout(pending.timer);
          pendingRef.current.delete(msg.id);
          pending.resolve({
            text: msg.text,
            chunks: msg.chunks,
            backend: msg.backend,
          });
        }
        setBackend(msg.backend);
        setTranscribeProgress(100);
        setStatus(readyRef.current ? 'ready' : 'idle');
        return;
      }

      if (msg.type === 'error') {
        if (msg.id) {
          const pending = pendingRef.current.get(msg.id);
          if (pending) {
            if (pending.timer) clearTimeout(pending.timer);
            pendingRef.current.delete(msg.id);
            pending.reject(new Error(msg.message));
          }
          setStatus(readyRef.current ? 'ready' : 'error');
        } else {
          readyRef.current = false;
          setStatus('error');
        }
        setErrorMessage(msg.message);
      }
    };

    worker.onerror = (err) => {
      const message =
        err.message || 'Le moteur local Whisper a rencontré une erreur inattendue.';
      disposeWorker(message);
      setErrorMessage(message);
      setStatus('error');
    };

    workerRef.current = worker;
    return worker;
  }, [disposeWorker]);

  useEffect(() => {
    return () => {
      disposeWorker('Worker Whisper fermé.');
    };
  }, [disposeWorker]);

  const loadModel = useCallback(() => {
    if (readyRef.current) {
      setStatus('ready');
      return;
    }
    setErrorMessage(null);
    setStatus('loading');
    const worker = ensureWorker();
    const request: WhisperWorkerRequest = { type: 'load' };
    worker.postMessage(request);
  }, [ensureWorker]);

  const transcribePhrase = useCallback(
    (pcm16k: Float32Array): Promise<string> => {
      if (pcm16k.length === 0) {
        return Promise.resolve('');
      }
      const worker = ensureWorker();
      counterRef.current += 1;
      const id = `phrase-${Date.now()}-${counterRef.current}`;
      const copy = new Float32Array(pcm16k);

      setStatus('transcribing');
      setErrorMessage(null);

      return new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => {
          pendingRef.current.delete(id);
          setStatus(readyRef.current ? 'ready' : 'error');
          reject(new Error('Délai dépassé lors de la transcription locale.'));
        }, SHORT_TRANSCRIBE_TIMEOUT_MS);

        pendingRef.current.set(id, {
          resolve: (res) => resolve(res.text),
          reject,
          timer,
        });

        const request: WhisperWorkerRequest = {
          type: 'transcribe',
          id,
          audio: copy,
          language: 'french',
        };
        worker.postMessage(request, [copy.buffer]);
      });
    },
    [ensureWorker],
  );

  const transcribeLongAudio = useCallback(
    (
      pcm16k: Float32Array,
      onProgress?: (progress: number) => void,
    ): Promise<WhisperTranscriptionResult> => {
      if (pcm16k.length === 0) {
        return Promise.resolve({ text: '', chunks: [], backend: backend ?? 'wasm' });
      }
      const worker = ensureWorker();
      counterRef.current += 1;
      const id = `long-${Date.now()}-${counterRef.current}`;
      const copy = new Float32Array(pcm16k);

      setStatus(readyRef.current ? 'transcribing' : 'loading');
      setTranscribeProgress(0);
      setErrorMessage(null);

      return new Promise<WhisperTranscriptionResult>((resolve, reject) => {
        pendingRef.current.set(id, {
          resolve,
          reject,
          onProgress,
        });

        const request: WhisperWorkerRequest = {
          type: 'transcribe_long',
          id,
          audio: copy,
          language: 'french',
          chunkLengthSec: 30,
          strideLengthSec: 5,
        };
        worker.postMessage(request, [copy.buffer]);
      });
    },
    [backend, ensureWorker],
  );

  const cancelActive = useCallback(() => {
    disposeWorker('Transcription annulée par l’utilisateur.');
    setTranscribeProgress(0);
    setStatus('idle');
  }, [disposeWorker]);

  return {
    status,
    loadProgress,
    loadFile,
    transcribeProgress,
    backend,
    errorMessage,
    modelCached,
    modelId: WHISPER_MODEL_ID,
    loadModel,
    refreshCacheStatus,
    transcribePhrase,
    transcribeLongAudio,
    cancelActive,
  };
}
