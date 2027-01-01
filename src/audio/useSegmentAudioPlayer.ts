import { useCallback, useEffect, useRef, useState } from 'react';

export interface PlayRangeOptions {
  startMs: number;
  endMs?: number | null;
  playbackRate: number;
  loop?: boolean;
  onTimeUpdate?: (timeMs: number) => void;
  onEnded?: () => void;
}

function getAudioContextConstructor(): typeof AudioContext {
  const ctor =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!ctor) {
    throw new Error('AudioContext indisponible dans ce navigateur.');
  }
  return ctor;
}

function describeMediaError(audio: HTMLAudioElement | null, err: unknown): string {
  if (err instanceof DOMException) {
    if (err.name === 'NotAllowedError') {
      return 'La lecture audio a été bloquée par le navigateur. Cliquez à nouveau sur Écouter.';
    }
    if (err.name === 'NotSupportedError') {
      return 'Format audio non pris en charge par ce navigateur.';
    }
  }
  const code = audio?.error?.code;
  if (code === MediaError.MEDIA_ERR_DECODE) {
    return 'Impossible de décoder ce fichier MP3.';
  }
  if (code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED) {
    return 'Source audio non reconnue ou corrompue.';
  }
  if (code === MediaError.MEDIA_ERR_NETWORK) {
    return 'Erreur réseau locale lors du chargement de l’audio.';
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return 'Impossible de lire le fichier audio local.';
}

async function waitForMetadata(audio: HTMLAudioElement, timeoutMs = 4000): Promise<void> {
  if (audio.readyState >= 1) return;
  await new Promise<void>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      audio.removeEventListener('loadedmetadata', onReady);
      audio.removeEventListener('canplay', onReady);
      audio.removeEventListener('error', onErr);
    };
    const onReady = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onErr = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Impossible de charger les métadonnées audio.'));
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Délai dépassé lors du chargement de l’audio.'));
    }, timeoutMs);

    audio.addEventListener('loadedmetadata', onReady);
    audio.addEventListener('canplay', onReady);
    audio.addEventListener('error', onErr);
  });
}

async function seekElementSafely(
  audio: HTMLAudioElement,
  targetSec: number,
  timeoutMs = 1500,
): Promise<void> {
  const clamped = Math.max(
    0,
    Number.isFinite(audio.duration) && audio.duration > 0
      ? Math.min(audio.duration, targetSec)
      : targetSec,
  );

  if (Math.abs(audio.currentTime - clamped) <= 0.04 && !audio.seeking) {
    return;
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      audio.removeEventListener('seeked', done);
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    audio.addEventListener('seeked', done);
    try {
      audio.currentTime = clamped;
    } catch {
      done();
    }
  });
}

export function useSegmentAudioPlayer(audioBlob: Blob | null, playbackSpeed: number) {
  const [audioUrl, setAudioUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const tokenRef = useRef(0);
  const loopRef = useRef(false);
  const speedRef = useRef(playbackSpeed);

  // Web Audio fallback state (used automatically when HTMLAudioElement cannot decode/play a Blob)
  const webCtxRef = useRef<AudioContext | null>(null);
  const decodedBufferRef = useRef<AudioBuffer | null>(null);
  const decodedBlobRef = useRef<Blob | null>(null);
  const activeSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const usingWebAudioRef = useRef(false);

  speedRef.current = playbackSpeed;

  const stop = useCallback(() => {
    tokenRef.current += 1;
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    const audio = audioRef.current;
    if (audio && !audio.paused) {
      audio.pause();
    }
    if (activeSourceRef.current) {
      try {
        activeSourceRef.current.onended = null;
        activeSourceRef.current.stop();
        activeSourceRef.current.disconnect();
      } catch {
        // Already stopped
      }
      activeSourceRef.current = null;
    }
    usingWebAudioRef.current = false;
    setIsPlaying(false);
  }, []);

  useEffect(() => {
    stop();
    decodedBufferRef.current = null;
    decodedBlobRef.current = null;
    setAudioError(null);

    if (!audioBlob || audioBlob.size === 0) {
      setAudioUrl(null);
      return;
    }

    const safeBlob = audioBlob.type
      ? audioBlob
      : new Blob([audioBlob], { type: 'audio/mpeg' });
    const url = URL.createObjectURL(safeBlob);
    setAudioUrl(url);

    return () => {
      URL.revokeObjectURL(url);
    };
  }, [audioBlob, stop]);

  // Reload HTMLAudioElement only if React mounted it with a previous error state
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio || !audioUrl) return;
    if (audio.readyState === 0 && audio.error) {
      audio.load();
    }
  }, [audioUrl]);

  // Sync playbackRate and preservesPitch live
  useEffect(() => {
    const audio = audioRef.current;
    if (audio) {
      audio.playbackRate = playbackSpeed;
      const pitchAudio = audio as HTMLAudioElement & {
        preservesPitch?: boolean;
        mozPreservesPitch?: boolean;
        webkitPreservesPitch?: boolean;
      };
      pitchAudio.preservesPitch = true;
      pitchAudio.mozPreservesPitch = true;
      pitchAudio.webkitPreservesPitch = true;
    }
    if (activeSourceRef.current) {
      activeSourceRef.current.playbackRate.value = playbackSpeed;
    }
  }, [playbackSpeed]);

  useEffect(() => {
    return () => {
      stop();
      if (webCtxRef.current) {
        void webCtxRef.current.close().catch(() => undefined);
        webCtxRef.current = null;
      }
    };
  }, [stop]);

  const setLoop = useCallback((enabled: boolean) => {
    loopRef.current = enabled;
    if (activeSourceRef.current) {
      activeSourceRef.current.loop = enabled;
    }
  }, []);

  const ensureDecodedBuffer = useCallback(async (blob: Blob): Promise<AudioBuffer> => {
    if (decodedBufferRef.current && decodedBlobRef.current === blob) {
      return decodedBufferRef.current;
    }
    if (!webCtxRef.current || webCtxRef.current.state === 'closed') {
      const Ctor = getAudioContextConstructor();
      webCtxRef.current = new Ctor();
    }
    const ctx = webCtxRef.current;
    const arrayBuffer = await blob.arrayBuffer();
    const decoded = await ctx.decodeAudioData(arrayBuffer);
    decodedBufferRef.current = decoded;
    decodedBlobRef.current = blob;
    return decoded;
  }, []);

  const playWithWebAudioFallback = useCallback(
    async (
      blob: Blob,
      token: number,
      options: PlayRangeOptions,
    ): Promise<void> => {
      const buffer = await ensureDecodedBuffer(blob);
      if (tokenRef.current !== token) return;

      const ctx = webCtxRef.current;
      if (!ctx) throw new Error('AudioContext indisponible.');
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      if (tokenRef.current !== token) return;

      const startSec = Math.max(0, Math.min(buffer.duration, options.startMs / 1000));
      const rawEndSec =
        options.endMs !== null && options.endMs !== undefined
          ? Math.min(buffer.duration, options.endMs / 1000)
          : buffer.duration;
      const durationSec = Math.max(0.05, rawEndSec - startSec);
      const rate = options.playbackRate || speedRef.current || 1;
      const shouldLoop = options.loop ?? loopRef.current;

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = rate;
      source.loop = shouldLoop;
      if (shouldLoop) {
        source.loopStart = startSec;
        source.loopEnd = startSec + durationSec;
      }
      source.connect(ctx.destination);

      usingWebAudioRef.current = true;
      activeSourceRef.current = source;

      const startedAtCtx = ctx.currentTime;
      setIsPlaying(true);

      source.onended = () => {
        if (tokenRef.current !== token) return;
        activeSourceRef.current = null;
        usingWebAudioRef.current = false;
        if (rafRef.current !== null) {
          cancelAnimationFrame(rafRef.current);
          rafRef.current = null;
        }
        setIsPlaying(false);
        options.onEnded?.();
      };

      if (shouldLoop) {
        source.start(0, startSec);
      } else {
        source.start(0, startSec, durationSec);
      }

      if (options.onTimeUpdate) {
        const tick = () => {
          if (tokenRef.current !== token || !usingWebAudioRef.current) return;
          const elapsed = (ctx.currentTime - startedAtCtx) * source.playbackRate.value;
          const currentSec = source.loop
            ? startSec + (elapsed % durationSec)
            : Math.min(startSec + durationSec, startSec + elapsed);
          options.onTimeUpdate?.(Math.round(currentSec * 1000));
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      }
    },
    [ensureDecodedBuffer],
  );

  const playRange = useCallback(
    async (options: PlayRangeOptions): Promise<boolean> => {
      if (!audioBlob || audioBlob.size === 0) {
        setAudioError('Fichier MP3 local introuvable pour cette leçon.');
        return false;
      }

      stop();
      setAudioError(null);
      const token = tokenRef.current;

      const startSec = Math.max(0, options.startMs / 1000);
      const endSec =
        options.endMs !== null && options.endMs !== undefined
          ? Math.max(startSec + 0.05, options.endMs / 1000)
          : null;
      if (options.loop !== undefined) {
        loopRef.current = options.loop;
      }

      const audio = audioRef.current;
      if (audio && audioUrl) {
        try {
          if (audio.error) {
            throw new Error(describeMediaError(audio, null));
          }
          await waitForMetadata(audio);
          if (tokenRef.current !== token) return false;

          audio.playbackRate = options.playbackRate || speedRef.current || 1;
          const pitchAudio = audio as HTMLAudioElement & {
            preservesPitch?: boolean;
            mozPreservesPitch?: boolean;
            webkitPreservesPitch?: boolean;
          };
          pitchAudio.preservesPitch = true;
          pitchAudio.mozPreservesPitch = true;
          pitchAudio.webkitPreservesPitch = true;

          await seekElementSafely(audio, startSec);
          if (tokenRef.current !== token) return false;

          await audio.play();
          if (tokenRef.current !== token) {
            audio.pause();
            return false;
          }

          setIsPlaying(true);

          const watch = () => {
            if (tokenRef.current !== token) return;
            if (audio.paused || audio.ended) {
              setIsPlaying(false);
              options.onEnded?.();
              return;
            }
            const curSec = audio.currentTime;
            options.onTimeUpdate?.(Math.round(curSec * 1000));
            if (endSec !== null && !audio.seeking && curSec >= endSec - 0.02) {
              if (loopRef.current) {
                audio.currentTime = startSec;
              } else {
                stop();
                options.onEnded?.();
                return;
              }
            }
            rafRef.current = requestAnimationFrame(watch);
          };
          rafRef.current = requestAnimationFrame(watch);
          return true;
        } catch (err) {
          if (tokenRef.current !== token) return false;
          // Autoplay gesture rejection should be surfaced directly
          if (err instanceof DOMException && err.name === 'NotAllowedError') {
            setAudioError(describeMediaError(audio, err));
            setIsPlaying(false);
            return false;
          }
          // Any other HTMLAudioElement decode/seek/load issue falls back to Web Audio API
        }
      }

      // Fallback: decode & play directly via Web Audio AudioBufferSourceNode
      try {
        await playWithWebAudioFallback(audioBlob, token, options);
        return true;
      } catch (fallbackErr) {
        if (tokenRef.current !== token) return false;
        setIsPlaying(false);
        setAudioError(describeMediaError(audioRef.current, fallbackErr));
        return false;
      }
    },
    [audioBlob, audioUrl, playWithWebAudioFallback, stop],
  );

  const seek = useCallback((timeMs: number) => {
    const audio = audioRef.current;
    if (!audio || audio.readyState < 1) return;
    try {
      const targetSec = Math.max(0, timeMs / 1000);
      audio.currentTime =
        Number.isFinite(audio.duration) && audio.duration > 0
          ? Math.min(audio.duration, targetSec)
          : targetSec;
    } catch {
      // Ignore seek errors before metadata load
    }
  }, []);

  const clearError = useCallback(() => setAudioError(null), []);

  return {
    audioRef,
    audioUrl,
    isPlaying,
    audioError,
    playRange,
    stop,
    seek,
    setLoop,
    clearError,
  };
}
