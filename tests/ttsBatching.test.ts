import { describe, expect, it } from 'vitest';
import {
  alignSegmentsInBatchPcm,
  assembleBatchesToMp3,
  createWavBufferFromPcm,
} from '../src/server/audio.ts';
import { planTtsBatches } from '../src/server/ttsBatching.ts';
import type { Segment } from '../src/shared/types.ts';

function makeSegments(specs: Array<{ text: string; paragraphIndex: number }>): Segment[] {
  return specs.map((spec, idx) => ({
    id: `seg-${idx}`,
    order: idx,
    paragraphIndex: spec.paragraphIndex,
    text: spec.text,
    normalizedText: spec.text,
    startChar: 0,
    endChar: spec.text.length,
    startMs: 0,
    endMs: 0,
    contentHash: `hash-${idx}`,
  }));
}

function appendTone(
  chunks: number[],
  durationMs: number,
  sampleRate: number,
  amplitude: number,
  freqHz = 320,
): void {
  const n = Math.round((sampleRate * durationMs) / 1000);
  for (let i = 0; i < n; i += 1) {
    chunks.push(
      amplitude === 0
        ? 0
        : Math.round(amplitude * Math.sin((2 * Math.PI * freqHz * i) / sampleRate)),
    );
  }
}

describe('TTS batching (max 10 calls) and silence-valley sentence alignment', () => {
  const voice = {
    voiceId: 'Kore',
    profile: 'shadowing-natural',
    modelId: 'gemini-3.8-flash-lite-tts',
  };

  it('caps 16 paragraphs (48 sentences) strictly at 10 balanced batches preserving order', () => {
    const specs: Array<{ text: string; paragraphIndex: number }> = [];
    for (let p = 0; p < 16; p += 1) {
      for (let s = 0; s < 3; s += 1) {
        specs.push({
          paragraphIndex: p,
          text: `Paragraphe ${p + 1}, phrase ${s + 1} : un exemple de texte technique français.`,
        });
      }
    }
    const segments = makeSegments(specs);
    const batches = planTtsBatches(segments, voice, 10);

    expect(batches.length).toBeLessThanOrEqual(10);
    expect(batches.length).toBeGreaterThanOrEqual(2);

    const flattenedIds = batches.flatMap((b) => b.segments.map((s) => s.id));
    expect(flattenedIds).toEqual(segments.map((s) => s.id));

    // Merged multi-paragraph batches separate paragraphs with double newline
    const multiParaBatch = batches.find(
      (b) => new Set(b.segments.map((s) => s.paragraphIndex)).size > 1,
    );
    expect(multiParaBatch?.normalizedText).toContain('\n\n');
  });

  it('splits a single huge paragraph (>900 words) into <= 10 balanced batches at sentence boundaries', () => {
    const specs: Array<{ text: string; paragraphIndex: number }> = [];
    for (let i = 0; i < 45; i += 1) {
      specs.push({
        paragraphIndex: 0,
        text: `L'intelligence artificielle moderne transforme profondément l'analyse des données massives dans les laboratoires scientifiques européens et mondiaux numéro ${i + 1}.`,
      });
    }
    const segments = makeSegments(specs);
    const batches = planTtsBatches(segments, voice, 10);

    expect(batches.length).toBeGreaterThan(1);
    expect(batches.length).toBeLessThanOrEqual(10);
    expect(batches.flatMap((b) => b.segments)).toHaveLength(segments.length);
  });

  it('aligns sentence boundaries accurately to inter-sentence silence valleys rather than shorter comma pauses', () => {
    const sampleRate = 24000;
    const samples: number[] = [];

    // Sentence 1: 900ms speech, 100ms internal comma pause, 800ms speech (ends at 1800ms)
    appendTone(samples, 900, sampleRate, 9000);
    appendTone(samples, 100, sampleRate, 0);
    appendTone(samples, 800, sampleRate, 9000);
    // Boundary 1: 420ms silence pause (midpoint = 2010ms)
    appendTone(samples, 420, sampleRate, 0);

    // Sentence 2: 1400ms speech (2220ms -> 3620ms)
    appendTone(samples, 1400, sampleRate, 9000);
    // Boundary 2: 450ms silence pause (midpoint = 3845ms)
    appendTone(samples, 450, sampleRate, 0);

    // Sentence 3: 1100ms speech (4070ms -> 5170ms)
    appendTone(samples, 1100, sampleRate, 9000);

    const pcm = Int16Array.from(samples);
    const aligned = alignSegmentsInBatchPcm(
      [
        {
          id: 's1',
          paragraphIndex: 0,
          normalizedText: 'Ce matin, la lumière descend doucement sur les quais de la Seine.',
        },
        {
          id: 's2',
          paragraphIndex: 0,
          normalizedText: 'Les bouquinistes préparent leurs boîtes vertes avant le début de la journée.',
        },
        {
          id: 's3',
          paragraphIndex: 0,
          normalizedText: 'On écoute tranquillement le français naturel du matin.',
        },
      ],
      pcm,
      sampleRate,
    );

    expect(aligned).toHaveLength(3);
    const toMs = (s: number) => Math.round((s / sampleRate) * 1000);

    expect(aligned[0]!.startSample).toBe(0);
    expect(Math.abs(toMs(aligned[0]!.endSample) - 2010)).toBeLessThanOrEqual(30);
    expect(aligned[1]!.startSample).toBe(aligned[0]!.endSample);
    expect(Math.abs(toMs(aligned[1]!.endSample) - 3845)).toBeLessThanOrEqual(30);
    expect(aligned[2]!.startSample).toBe(aligned[1]!.endSample);
    expect(aligned[2]!.endSample).toBe(pcm.length);
  });

  it('falls back gracefully to monotonic proportional spans when no silence exists and assembles valid MP3', () => {
    const sampleRate = 24000;
    const toneA: number[] = [];
    appendTone(toneA, 1200, sampleRate, 7000);
    const toneB: number[] = [];
    appendTone(toneB, 1000, sampleRate, 7000);

    const result = assembleBatchesToMp3(
      [
        {
          wavBuffer: createWavBufferFromPcm(Int16Array.from(toneA), sampleRate),
          segments: [
            { id: 'a1', paragraphIndex: 0, normalizedText: 'Première phrase courte.' },
            { id: 'a2', paragraphIndex: 0, normalizedText: 'Deuxième phrase un peu plus longue pour tester.' },
          ],
        },
        {
          wavBuffer: createWavBufferFromPcm(Int16Array.from(toneB), sampleRate),
          segments: [
            { id: 'b1', paragraphIndex: 1, normalizedText: 'Troisième phrase dans un autre paragraphe.' },
          ],
        },
      ],
      180,
      96,
    );

    expect(result.mp3Buffer.length).toBeGreaterThan(1000);
    expect(result.timings).toHaveLength(3);
    expect(result.timings[0]!.startMs).toBe(0);
    expect(result.timings[0]!.endMs).toBeGreaterThan(result.timings[0]!.startMs);
    expect(result.timings[1]!.startMs).toBe(result.timings[0]!.endMs);
    expect(result.timings[2]!.startMs).toBe(result.timings[1]!.endMs + 180);
    expect(result.timings[2]!.endMs).toBe(result.durationMs);
  });
});
