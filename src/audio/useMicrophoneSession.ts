import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_VAD_THRESHOLDS, type VadThresholds } from '../shared/types.ts';
import { AdaptiveEnergyVad, computeNoiseFloorRms } from './AdaptiveEnergyVad.ts';
import { createAudioCaptureWorkletUrl } from './audioCapture.worklet.ts';
import {
  checkBrowserAudioSupport,
  diagnoseAudioPipelineError,
  diagnoseGetUserMediaError,
  type MicDiagnostic,
} from './micPermissionDiagnostics.ts';
import { PolyphaseFirResampler } from './PolyphaseFirResampler.ts';

export interface MicCalibrationResult {
  noiseFloorRms: number;
  noisyWarning: boolean;
  passed: boolean;
  diagnostic?: MicDiagnostic;
}

export interface LiveVadSnapshot {
  rms: number;
  voicedMs: number;
  hasDetectedVoice: boolean;
  trailingSilenceMs: number;
  clipped: boolean;
  peakAmplitude: number;
}

const MAX_PCM_CAPTURE_SAMPLES = 16000 * 30;

function getAudioContextConstructor(): typeof AudioContext {
  const ctor =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!ctor) {
    throw new Error('AudioContext indisponible dans ce navigateur.');
  }
  return ctor;
}

function concatFloat32Chunks(chunks: Float32Array[], totalLength: number): Float32Array {
  const merged = new Float32Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

function isTrackLive(stream: MediaStream | null): boolean {
  if (!stream) return false;
  return stream.getAudioTracks().some((t) => t.readyState === 'live');
}

export function useMicrophoneSession() {
  const [liveRms, setLiveRms] = useState(0);
  const [micReady, setMicReady] = useState(false);

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const scriptNodeRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const resamplerRef = useRef<PolyphaseFirResampler | null>(null);
  const workletUrlRef = useRef<string | null>(null);
  const sampleListenerRef = useRef<((samples16k: Float32Array) => void) | null>(null);

  const teardownMic = useCallback(() => {
    sampleListenerRef.current = null;
    if (workletNodeRef.current) {
      try {
        workletNodeRef.current.port.onmessage = null;
        workletNodeRef.current.port.postMessage({ type: 'stop' });
        workletNodeRef.current.disconnect();
      } catch {
        // Ignore teardown errors
      }
      workletNodeRef.current = null;
    }
    if (scriptNodeRef.current) {
      try {
        scriptNodeRef.current.onaudioprocess = null;
        scriptNodeRef.current.disconnect();
      } catch {
        // Ignore teardown errors
      }
      scriptNodeRef.current = null;
    }
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.disconnect();
      } catch {
        // Ignore teardown errors
      }
      sourceNodeRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.onended = null;
        track.stop();
      }
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    if (workletUrlRef.current) {
      URL.revokeObjectURL(workletUrlRef.current);
      workletUrlRef.current = null;
    }
    resamplerRef.current = null;
    setMicReady(false);
    setLiveRms(0);
  }, []);

  useEffect(() => {
    return () => {
      teardownMic();
    };
  }, [teardownMic]);

  const handleIncomingSamples = useCallback((rawSamples: Float32Array) => {
    const resampler = resamplerRef.current;
    if (!resampler || rawSamples.length === 0) return;

    const resampled = resampler.process(rawSamples);
    if (resampled.length === 0) return;

    const listener = sampleListenerRef.current;
    if (!listener) return;

    let sumSq = 0;
    for (let i = 0; i < resampled.length; i += 1) {
      const s = resampled[i] ?? 0;
      sumSq += s * s;
    }
    setLiveRms(Math.sqrt(sumSq / resampled.length));
    listener(resampled);
  }, []);

  const ensureMicConnected = useCallback(async (): Promise<MicDiagnostic | null> => {
    const supportErr = checkBrowserAudioSupport();
    if (supportErr) return supportErr;

    const hasCaptureNode = workletNodeRef.current !== null || scriptNodeRef.current !== null;
    if (
      audioCtxRef.current &&
      audioCtxRef.current.state !== 'closed' &&
      isTrackLive(streamRef.current) &&
      hasCaptureNode
    ) {
      try {
        if (audioCtxRef.current.state === 'suspended') {
          await audioCtxRef.current.resume();
        }
        setMicReady(true);
        return null;
      } catch {
        teardownMic();
      }
    } else if (streamRef.current || audioCtxRef.current) {
      teardownMic();
    }

    // 1. Obtain microphone stream with relaxed fallback if strict constraints fail
    let stream: MediaStream;
    try {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            channelCount: 1,
            echoCancellation: true,
            noiseSuppression: false,
            autoGainControl: false,
          },
        });
      } catch (firstErr) {
        const errName =
          firstErr instanceof DOMException
            ? firstErr.name
            : typeof firstErr === 'object' && firstErr !== null && 'name' in firstErr
              ? String((firstErr as { name: unknown }).name)
              : '';
        if (errName === 'OverconstrainedError' || errName === 'TypeError') {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } else {
          throw firstErr;
        }
      }
    } catch (err) {
      teardownMic();
      return diagnoseGetUserMediaError(err);
    }

    streamRef.current = stream;
    for (const track of stream.getAudioTracks()) {
      track.onended = () => {
        teardownMic();
      };
    }

    // 2. Build local AudioContext capture graph (AudioWorklet primary, ScriptProcessor fallback)
    try {
      const AudioCtxCtor = getAudioContextConstructor();
      const ctx = new AudioCtxCtor();
      audioCtxRef.current = ctx;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      const source = ctx.createMediaStreamSource(stream);
      sourceNodeRef.current = source;

      const resampler = new PolyphaseFirResampler(ctx.sampleRate, 16000);
      resamplerRef.current = resampler;

      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;

      let workletReady = false;
      if (typeof AudioWorkletNode !== 'undefined' && ctx.audioWorklet) {
        try {
          const workletUrl = createAudioCaptureWorkletUrl();
          workletUrlRef.current = workletUrl;
          await ctx.audioWorklet.addModule(workletUrl);

          const node = new AudioWorkletNode(ctx, 'parlons-audio-capture');
          workletNodeRef.current = node;
          node.port.onmessage = (event: MessageEvent<{ samples?: Float32Array }>) => {
            const rawSamples = event.data?.samples;
            if (rawSamples) {
              handleIncomingSamples(rawSamples);
            }
          };

          source.connect(node);
          node.connect(silentGain);
          silentGain.connect(ctx.destination);
          workletReady = true;
        } catch {
          // Worklet blob URL blocked by CSP or unsupported in iframe — use ScriptProcessor fallback
          if (workletUrlRef.current) {
            URL.revokeObjectURL(workletUrlRef.current);
            workletUrlRef.current = null;
          }
          workletNodeRef.current = null;
        }
      }

      if (!workletReady) {
        const processor = ctx.createScriptProcessor(4096, 1, 1);
        scriptNodeRef.current = processor;
        processor.onaudioprocess = (event: AudioProcessingEvent) => {
          const channel = event.inputBuffer.getChannelData(0);
          if (channel && channel.length > 0) {
            handleIncomingSamples(new Float32Array(channel));
          }
        };
        source.connect(processor);
        processor.connect(silentGain);
        silentGain.connect(ctx.destination);
      }

      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      setMicReady(true);
      return null;
    } catch (err) {
      teardownMic();
      return diagnoseAudioPipelineError(err);
    }
  }, [handleIncomingSamples, teardownMic]);

  const measureNoiseFloor = useCallback(async (durationMs = 1500): Promise<number> => {
    const buffers: Float32Array[] = [];
    sampleListenerRef.current = (samples16k) => {
      buffers.push(new Float32Array(samples16k));
    };
    await new Promise<void>((resolve) => {
      setTimeout(resolve, durationMs);
    });
    sampleListenerRef.current = null;
    setLiveRms(0);
    return computeNoiseFloorRms(buffers, 16000, DEFAULT_VAD_THRESHOLDS.frameMs);
  }, []);

  const testSpeechPresence = useCallback(
    async (
      noiseFloorRms: number,
      thresholds: VadThresholds,
      timeoutMs = 5000,
    ): Promise<{ detected: boolean; peakAmplitude: number; voicedMs: number }> => {
      const vad = new AdaptiveEnergyVad({
        sampleRate: 16000,
        noiseFloorRms,
        thresholds,
      });

      return await new Promise((resolve) => {
        let settled = false;
        const finish = (detected: boolean) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          sampleListenerRef.current = null;
          setLiveRms(0);
          const summary = vad.getSummary();
          resolve({
            detected,
            peakAmplitude: summary.peakAmplitude,
            voicedMs: summary.voicedMs,
          });
        };

        const timer = setTimeout(() => {
          const summary = vad.getSummary();
          finish(summary.hasDetectedVoice && summary.voicedMs >= 120);
        }, timeoutMs);

        sampleListenerRef.current = (samples16k) => {
          vad.pushSamples(samples16k);
          const summary = vad.getSummary();
          if (summary.hasDetectedVoice && summary.voicedMs >= 180) {
            finish(true);
          }
        };
      });
    },
    [],
  );

  const startCaptureWindow = useCallback(
    (
      noiseFloorRms: number,
      thresholds: VadThresholds,
      onUpdate: (snapshot: LiveVadSnapshot) => void,
    ): {
      stop: () => LiveVadSnapshot & { pcm16k: Float32Array };
    } => {
      const vad = new AdaptiveEnergyVad({
        sampleRate: 16000,
        noiseFloorRms,
        thresholds,
      });
      let lastRms = 0;
      const pcmChunks: Float32Array[] = [];
      let totalSamples = 0;

      sampleListenerRef.current = (samples16k) => {
        const frames = vad.pushSamples(samples16k);
        if (totalSamples < MAX_PCM_CAPTURE_SAMPLES) {
          const remaining = MAX_PCM_CAPTURE_SAMPLES - totalSamples;
          if (samples16k.length <= remaining) {
            pcmChunks.push(new Float32Array(samples16k));
            totalSamples += samples16k.length;
          } else {
            pcmChunks.push(new Float32Array(samples16k.subarray(0, remaining)));
            totalSamples += remaining;
          }
        }
        const latest = frames[frames.length - 1];
        if (latest) {
          lastRms = latest.rms;
        }
        const summary = vad.getSummary();
        onUpdate({
          rms: lastRms,
          ...summary,
        });
      };

      return {
        stop: () => {
          sampleListenerRef.current = null;
          setLiveRms(0);
          const summary = vad.getSummary();
          const pcm16k =
            totalSamples > 0 ? concatFloat32Chunks(pcmChunks, totalSamples) : new Float32Array(0);
          pcmChunks.length = 0;
          totalSamples = 0;
          return {
            rms: lastRms,
            ...summary,
            pcm16k,
          };
        },
      };
    },
    [],
  );

  return {
    micReady,
    liveRms,
    ensureMicConnected,
    measureNoiseFloor,
    testSpeechPresence,
    startCaptureWindow,
    teardownMic,
  };
}
