import { describe, expect, it } from 'vitest';
import { AdaptiveEnergyVad, computeNoiseFloorRms } from '../src/audio/AdaptiveEnergyVad.ts';
import { PolyphaseFirResampler } from '../src/audio/PolyphaseFirResampler.ts';

function makeSilence(durationMs: number, sampleRate = 16000): Float32Array {
  return new Float32Array(Math.round((sampleRate * durationMs) / 1000));
}

function makeSineTone(
  durationMs: number,
  amplitude: number,
  freqHz = 220,
  sampleRate = 16000,
): Float32Array {
  const len = Math.round((sampleRate * durationMs) / 1000);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i += 1) {
    out[i] = amplitude * Math.sin((2 * Math.PI * freqHz * i) / sampleRate);
  }
  return out;
}

function makeSteadyNoise(durationMs: number, rmsTarget: number, sampleRate = 16000): Float32Array {
  // Deterministic square/triangle oscillation with exact RMS = rmsTarget
  const len = Math.round((sampleRate * durationMs) / 1000);
  const out = new Float32Array(len);
  for (let i = 0; i < len; i += 1) {
    out[i] = i % 2 === 0 ? rmsTarget : -rmsTarget;
  }
  return out;
}

describe('AdaptiveEnergyVad verification criteria (10-13)', () => {
  it('Criterion 10: pure silence and isolated 60 ms click evaluate to silent', () => {
    const vadSilence = new AdaptiveEnergyVad({ noiseFloorRms: 0.002 });
    vadSilence.pushSamples(makeSilence(2000));
    expect(vadSilence.evaluate(3000, 0.4).result).toBe('silent');

    const vadClick = new AdaptiveEnergyVad({ noiseFloorRms: 0.002 });
    vadClick.pushSamples(makeSilence(300));
    vadClick.pushSamples(makeSineTone(60, 0.25));
    vadClick.pushSamples(makeSilence(1000));
    const clickRes = vadClick.evaluate(3000, 0.4);
    expect(clickRes.voicedMs).toBe(0);
    expect(clickRes.result).toBe('silent');
  });

  it('Criterion 11: 2 s voice against 3 s model evaluates to spoken', () => {
    const vad = new AdaptiveEnergyVad({ noiseFloorRms: 0.002 });
    vad.pushSamples(makeSilence(150));
    vad.pushSamples(makeSineTone(2000, 0.12));
    vad.pushSamples(makeSilence(300));
    const res = vad.evaluate(3000, 0.4);
    expect(res.requiredVoicedMs).toBe(1200);
    expect(res.voicedMs).toBeGreaterThanOrEqual(2000);
    expect(res.result).toBe('spoken');
  });

  it('Criterion 12: 0.5 s voice against 6 s model evaluates to too_short', () => {
    const vad = new AdaptiveEnergyVad({ noiseFloorRms: 0.002 });
    vad.pushSamples(makeSilence(150));
    vad.pushSamples(makeSineTone(500, 0.12));
    vad.pushSamples(makeSilence(600));
    const res = vad.evaluate(6000, 0.4);
    expect(res.requiredVoicedMs).toBe(2400);
    expect(res.voicedMs).toBeGreaterThanOrEqual(200);
    expect(res.voicedMs).toBeLessThan(2400);
    expect(res.result).toBe('too_short');
  });

  it('Criterion 13: constant background noise is absorbed by adaptive threshold', () => {
    const noiseCalibration = makeSteadyNoise(1500, 0.025);
    const noiseFloor = computeNoiseFloorRms([noiseCalibration], 16000, 30);
    expect(noiseFloor).toBeCloseTo(0.025, 3);

    const vad = new AdaptiveEnergyVad({ noiseFloorRms: noiseFloor });
    expect(vad.getEnergyThreshold()).toBeCloseTo(0.075, 3);

    vad.pushSamples(makeSteadyNoise(2500, 0.025));
    const res = vad.evaluate(3000, 0.4);
    expect(res.voicedMs).toBe(0);
    expect(res.result).toBe('silent');
  });

  it('flags clipped audio when peak reaches 0.98 without altering compliance', () => {
    const vad = new AdaptiveEnergyVad({ noiseFloorRms: 0.002 });
    vad.pushSamples(makeSineTone(1500, 0.99));
    const res = vad.evaluate(2000, 0.4);
    expect(res.clipped).toBe(true);
    expect(res.result).toBe('spoken');
  });

  it('PolyphaseFirResampler converts 48 kHz input to 16 kHz mono output cleanly', () => {
    const resampler = new PolyphaseFirResampler(48000, 16000);
    const input48k = makeSineTone(300, 0.2, 440, 48000);
    const out16k = resampler.process(input48k);
    expect(out16k.length).toBeGreaterThan(4600);
    expect(out16k.length).toBeLessThan(4900);
  });
});
