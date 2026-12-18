import {
  DEFAULT_VAD_THRESHOLDS,
  type AttemptResult,
  type VadThresholds,
} from '../shared/types.ts';

export interface VadFrameMetrics {
  frameIndex: number;
  rms: number;
  peak: number;
  isRawSpeech: boolean;
  isVoiced: boolean;
}

export interface VadEvaluationResult {
  voicedMs: number;
  requiredVoicedMs: number;
  result: AttemptResult;
  clipped: boolean;
  peakAmplitude: number;
  hasDetectedVoice: boolean;
}

export function evaluateCompliance(
  voicedMs: number,
  refDurationMs: number,
  minVoicedRatio = 0.4,
): { requiredVoicedMs: number; result: AttemptResult } {
  const requiredVoicedMs = Math.max(300, Math.round(minVoicedRatio * refDurationMs));
  let result: AttemptResult;
  if (voicedMs < 200) {
    result = 'silent';
  } else if (voicedMs < requiredVoicedMs) {
    result = 'too_short';
  } else {
    result = 'spoken';
  }
  return { requiredVoicedMs, result };
}

export function computeNoiseFloorRms(frames: Float32Array[], sampleRate = 16000, frameMs = 30): number {
  const samplesPerFrame = Math.max(1, Math.round((sampleRate * frameMs) / 1000));
  const rmsValues: number[] = [];

  for (const buf of frames) {
    for (let i = 0; i + samplesPerFrame <= buf.length; i += samplesPerFrame) {
      let sumSq = 0;
      for (let j = 0; j < samplesPerFrame; j += 1) {
        const s = buf[i + j] ?? 0;
        sumSq += s * s;
      }
      rmsValues.push(Math.sqrt(sumSq / samplesPerFrame));
    }
  }

  if (rmsValues.length === 0) return 0;
  rmsValues.sort((a, b) => a - b);
  // Use median (or 60th percentile) so stray transient clicks don't inflate noise floor
  const idx = Math.min(rmsValues.length - 1, Math.floor(rmsValues.length * 0.55));
  return rmsValues[idx] ?? 0;
}

export class AdaptiveEnergyVad {
  private readonly sampleRate: number;
  private readonly thresholds: VadThresholds;
  private readonly noiseFloorRms: number;
  private readonly frameSamples: number;
  private readonly minBurstFrames: number;
  private readonly hangoverFrames: number;

  private pendingSamples: Float32Array = new Float32Array(0);
  private frameIndex = 0;
  private rawFlags: boolean[] = [];
  private peakAmplitude = 0;
  private clipped = false;

  constructor(options: {
    sampleRate?: number;
    noiseFloorRms: number;
    thresholds?: Partial<VadThresholds>;
  }) {
    this.sampleRate = options.sampleRate ?? 16000;
    this.noiseFloorRms = Math.max(0, options.noiseFloorRms);
    this.thresholds = {
      ...DEFAULT_VAD_THRESHOLDS,
      ...options.thresholds,
    };
    this.frameSamples = Math.max(
      1,
      Math.round((this.sampleRate * this.thresholds.frameMs) / 1000),
    );
    this.minBurstFrames = Math.max(
      1,
      Math.ceil(this.thresholds.minBurstMs / this.thresholds.frameMs),
    );
    this.hangoverFrames = Math.max(
      0,
      Math.round(this.thresholds.hangoverMs / this.thresholds.frameMs),
    );
  }

  getEnergyThreshold(): number {
    return Math.max(
      this.thresholds.noiseMultiplier * this.noiseFloorRms,
      this.thresholds.minRmsFloor,
    );
  }

  pushSamples(samples: Float32Array): VadFrameMetrics[] {
    if (samples.length === 0) return [];

    const merged = new Float32Array(this.pendingSamples.length + samples.length);
    merged.set(this.pendingSamples, 0);
    merged.set(samples, this.pendingSamples.length);

    const emitted: VadFrameMetrics[] = [];
    const threshold = this.getEnergyThreshold();
    let offset = 0;

    while (offset + this.frameSamples <= merged.length) {
      let sumSq = 0;
      let framePeak = 0;
      for (let i = 0; i < this.frameSamples; i += 1) {
        const s = merged[offset + i] ?? 0;
        sumSq += s * s;
        const abs = Math.abs(s);
        if (abs > framePeak) framePeak = abs;
      }

      if (framePeak > this.peakAmplitude) {
        this.peakAmplitude = framePeak;
      }
      if (framePeak >= this.thresholds.clipAmplitude) {
        this.clipped = true;
      }

      const rms = Math.sqrt(sumSq / this.frameSamples);
      const isRawSpeech = rms > threshold;
      this.rawFlags.push(isRawSpeech);

      const smoothed = this.computeSmoothedFlags();
      const isVoiced = smoothed[smoothed.length - 1] ?? false;

      emitted.push({
        frameIndex: this.frameIndex,
        rms,
        peak: framePeak,
        isRawSpeech,
        isVoiced,
      });

      this.frameIndex += 1;
      offset += this.frameSamples;
    }

    this.pendingSamples = merged.slice(offset);
    return emitted;
  }

  /**
   * Applies RF-43 smoothing:
   * 1. Rejects isolated raw-speech bursts shorter than minBurstMs (e.g., 60 ms clicks).
   * 2. Extends confirmed speech segments by hangoverMs (150 ms) after the last raw-speech frame.
   */
  private computeSmoothedFlags(): boolean[] {
    const n = this.rawFlags.length;
    const confirmedRaw = new Array<boolean>(n).fill(false);

    let runStart = -1;
    for (let i = 0; i <= n; i += 1) {
      const flag = i < n ? (this.rawFlags[i] ?? false) : false;
      if (flag && runStart === -1) {
        runStart = i;
      } else if (!flag && runStart !== -1) {
        const runLength = i - runStart;
        if (runLength >= this.minBurstFrames) {
          for (let j = runStart; j < i; j += 1) {
            confirmedRaw[j] = true;
          }
        }
        runStart = -1;
      }
    }

    const smoothed = new Array<boolean>(n).fill(false);
    let hangoverRemaining = 0;
    for (let i = 0; i < n; i += 1) {
      if (confirmedRaw[i]) {
        smoothed[i] = true;
        hangoverRemaining = this.hangoverFrames;
      } else if (hangoverRemaining > 0) {
        smoothed[i] = true;
        hangoverRemaining -= 1;
      }
    }

    return smoothed;
  }

  getSummary(): {
    voicedMs: number;
    hasDetectedVoice: boolean;
    trailingSilenceMs: number;
    clipped: boolean;
    peakAmplitude: number;
  } {
    const smoothed = this.computeSmoothedFlags();
    let voicedFrames = 0;
    let lastVoicedIdx = -1;

    for (let i = 0; i < smoothed.length; i += 1) {
      if (smoothed[i]) {
        voicedFrames += 1;
        lastVoicedIdx = i;
      }
    }

    const trailingSilenceFrames =
      lastVoicedIdx >= 0 ? smoothed.length - 1 - lastVoicedIdx : 0;

    return {
      voicedMs: voicedFrames * this.thresholds.frameMs,
      hasDetectedVoice: voicedFrames > 0,
      trailingSilenceMs: trailingSilenceFrames * this.thresholds.frameMs,
      clipped: this.clipped,
      peakAmplitude: this.peakAmplitude,
    };
  }

  evaluate(refDurationMs: number, minVoicedRatio = 0.4): VadEvaluationResult {
    const summary = this.getSummary();
    const { requiredVoicedMs, result } = evaluateCompliance(
      summary.voicedMs,
      refDurationMs,
      minVoicedRatio,
    );
    return {
      voicedMs: summary.voicedMs,
      requiredVoicedMs,
      result,
      clipped: summary.clipped,
      peakAmplitude: summary.peakAmplitude,
      hasDetectedVoice: summary.hasDetectedVoice,
    };
  }
}
