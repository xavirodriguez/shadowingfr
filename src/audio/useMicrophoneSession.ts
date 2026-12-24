import { useCallback, useEffect, useRef, useState } from 'react';
import { DEFAULT_VAD_THRESHOLDS, type VadThresholds } from '../shared/types.ts';
import { AdaptiveEnergyVad, computeNoiseFloorRms } from './AdaptiveEnergyVad.ts';
import { createAudioCaptureWorkletUrl } from './audioCapture.worklet.ts';
import {
  checkBrowserAudioSupport,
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

function concatFloat32Chunks(chunks: Float32Array[], totalLength: number): Float32Array {
  const merged = new Float32Array(totalLength);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.length;
  }
  return merged;
}

export function useMicrophoneSession() {
  const [liveRms, setLiveRms] = useState(0);
  const [micReady, setMicReady] = useState(false);

  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const workletNodeRef = useRef<AudioWorkletNode | null>(null);
  const resamplerRef = useRef<PolyphaseFirResampler | null>(null);
  const workletUrlRef = useRef<string | null>(null);
  const sampleListenerRef = useRef<((samples16k: Float32Array) => void) | null>(null);

  const teardownMic = useCallback(() => {
    sampleListenerRef.current = null;
    if (workletNodeRef.current) {
      try {
        workletNodeRef.current.port.postMessage({ type: 'stop' });
        workletNodeRef.current.disconnect();
      } catch {
        // Ignore teardown errors
      }
      workletNodeRef.current = null;
    }
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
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

  const ensureMicConnected = useCallback(async (): Promise<MicDiagnostic | null> => {
    const supportErr = checkBrowserAudioSupport();
    if (supportErr) return supportErr;

    if (audioCtxRef.current && streamRef.current && workletNodeRef.current) {
      if (audioCtxRef.current.state === 'suspended') {
        await audioCtxRef.current.resume();
      }
      setMicReady(true);
      return null;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: false,
          autoGainControl: false,
        },
      });
      streamRef.current = stream;

      const ctx = new AudioContext();
      audioCtxRef.current = ctx;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      const workletUrl = createAudioCaptureWorkletUrl();
      workletUrlRef.current = workletUrl;
      await ctx.audioWorklet.addModule(workletUrl);

      const source = ctx.createMediaStreamSource(stream);
      const node = new AudioWorkletNode(ctx, 'parlons-audio-capture');
      workletNodeRef.current = node;

      const resampler = new PolyphaseFirResampler(ctx.sampleRate, 16000);
      resamplerRef.current = resampler;

      node.port.onmessage = (event: MessageEvent<{ samples?: Float32Array }>) => {
        const rawSamples = event.data?.samples;
        if (!rawSamples || rawSamples.length === 0) return;

        const resampled = resampler.process(rawSamples);
        if (resampled.length === 0) return;

        // Compute quick RMS for UI meter when active listener is attached
        if (sampleListenerRef.current) {
          let sumSq = 0;
          for (let i = 0; i < resampled.length; i += 1) {
            const s = resampled[i] ?? 0;
            sumSq += s * s;
          }
          setLiveRms(Math.sqrt(sumSq / resampled.length));
          sampleListenerRef.current(resampled);
        }
      };

      // Keep worklet graph alive without playing mic back to speakers (mute gain = 0)
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      source.connect(node);
      node.connect(silentGain);
      silentGain.connect(ctx.destination);

      setMicReady(true);
      return null;
    } catch (err) {
      teardownMic();
      return diagnoseGetUserMediaError(err);
    }
  }, [teardownMic]);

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
