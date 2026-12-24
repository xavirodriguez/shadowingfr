import { useCallback, useEffect, useRef, useState } from 'react';
import {
  WHISPER_MODEL_ID,
  type WhisperBackend,
  type WhisperWorkerRequest,
  type WhisperWorkerResponse,
} from './whisperProtocol.ts';

export type WhisperStatus = 'idle' | 'loading' | 'ready' | 'transcribing' | 'error';

interface PendingRequest {
  resolve: (text: string) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

const TRANSCRIBE_TIMEOUT_MS = 25000;

export function useWhisperTranscriber() {
  const [status, setStatus] = useState<WhisperStatus>('idle');
  const [loadProgress, setLoadProgress] = useState(0);
  const [loadFile, setLoadFile] = useState('');
  const [backend, setBackend] = useState<WhisperBackend | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const workerRef = useRef<Worker | null>(null);
  const pendingRef = useRef<Map<string, PendingRequest>>(new Map());
  const readyRef = useRef(false);
  const counterRef = useRef(0);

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

      if (msg.type === 'ready') {
        readyRef.current = true;
        setBackend(msg.backend);
        setLoadProgress(100);
        setLoadFile('');
        setErrorMessage(null);
        setStatus('ready');
        return;
      }

      if (msg.type === 'result') {
        const pending = pendingRef.current.get(msg.id);
        if (pending) {
          clearTimeout(pending.timer);
          pendingRef.current.delete(msg.id);
          pending.resolve(msg.text);
        }
        setBackend(msg.backend);
        setStatus(readyRef.current ? 'ready' : 'idle');
        return;
      }

      if (msg.type === 'error') {
        if (msg.id) {
          const pending = pendingRef.current.get(msg.id);
          if (pending) {
            clearTimeout(pending.timer);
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
      const message = err.message || 'Local Whisper worker encountered an error.';
      readyRef.current = false;
      setErrorMessage(message);
      setStatus('error');
      for (const pending of pendingRef.current.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error(message));
      }
      pendingRef.current.clear();
    };

    workerRef.current = worker;
    return worker;
  }, []);

  useEffect(() => {
    return () => {
      for (const pending of pendingRef.current.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error('Whisper worker disposed.'));
      }
      pendingRef.current.clear();
      if (workerRef.current) {
        workerRef.current.terminate();
        workerRef.current = null;
      }
      readyRef.current = false;
    };
  }, []);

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

  const transcribe = useCallback(
    (pcm16k: Float32Array): Promise<string> => {
      if (pcm16k.length === 0) {
        return Promise.resolve('');
      }
      const worker = ensureWorker();
      counterRef.current += 1;
      const id = `asr-${Date.now()}-${counterRef.current}`;
      // Copy into a dedicated transferable buffer so callers never lose access to their array.
      const copy = new Float32Array(pcm16k);

      setStatus('transcribing');
      setErrorMessage(null);

      return new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => {
          pendingRef.current.delete(id);
          setStatus(readyRef.current ? 'ready' : 'error');
          reject(new Error('Local Whisper transcription timed out.'));
        }, TRANSCRIBE_TIMEOUT_MS);

        pendingRef.current.set(id, { resolve, reject, timer });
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

  return {
    status,
    loadProgress,
    loadFile,
    backend,
    errorMessage,
    modelId: WHISPER_MODEL_ID,
    loadModel,
    transcribe,
  };
}
