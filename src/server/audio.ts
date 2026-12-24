import { Mp3Encoder } from '@breezystack/lamejs';

export interface ParsedWav {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  pcmMono: Int16Array;
}

export interface AssembledSegmentTiming {
  segmentId: string;
  startMs: number;
  endMs: number;
}

export interface AssembledMp3Result {
  mp3Buffer: Buffer;
  durationMs: number;
  sampleRate: number;
  timings: AssembledSegmentTiming[];
}

export function parseWavBuffer(wavBuffer: Buffer): ParsedWav {
  if (wavBuffer.length < 44) {
    throw new Error('Invalid WAV buffer: shorter than 44 bytes');
  }
  const riff = wavBuffer.toString('ascii', 0, 4);
  const wave = wavBuffer.toString('ascii', 8, 12);
  if (riff !== 'RIFF' || wave !== 'WAVE') {
    throw new Error('Invalid WAV buffer: missing RIFF/WAVE header');
  }

  let sampleRate = 0;
  let channels = 1;
  let bitsPerSample = 16;
  let dataStart = -1;
  let dataLength = 0;

  let offset = 12;
  while (offset + 8 <= wavBuffer.length) {
    const chunkId = wavBuffer.toString('ascii', offset, offset + 4);
    const chunkSize = wavBuffer.readUInt32LE(offset + 4);
    const bodyOffset = offset + 8;

    if (chunkId === 'fmt ') {
      if (bodyOffset + 16 > wavBuffer.length) {
        throw new Error('Invalid WAV fmt chunk');
      }
      const audioFormat = wavBuffer.readUInt16LE(bodyOffset);
      if (audioFormat !== 1) {
        throw new Error(`Unsupported WAV audio format: ${audioFormat}`);
      }
      channels = wavBuffer.readUInt16LE(bodyOffset + 2);
      sampleRate = wavBuffer.readUInt32LE(bodyOffset + 4);
      bitsPerSample = wavBuffer.readUInt16LE(bodyOffset + 14);
    } else if (chunkId === 'data') {
      dataStart = bodyOffset;
      dataLength = Math.min(chunkSize, wavBuffer.length - bodyOffset);
      break;
    }

    // Chunks are padded to even byte boundaries
    const paddedSize = chunkSize + (chunkSize % 2);
    offset = bodyOffset + paddedSize;
  }

  if (sampleRate <= 0 || dataStart < 0 || bitsPerSample !== 16) {
    throw new Error(
      `Unsupported or incomplete WAV metadata (sampleRate=${sampleRate}, bits=${bitsPerSample})`,
    );
  }

  const totalFrames = Math.floor(dataLength / (2 * channels));
  const pcmMono = new Int16Array(totalFrames);

  for (let frame = 0; frame < totalFrames; frame += 1) {
    if (channels === 1) {
      pcmMono[frame] = wavBuffer.readInt16LE(dataStart + frame * 2);
    } else {
      let sum = 0;
      for (let ch = 0; ch < channels; ch += 1) {
        sum += wavBuffer.readInt16LE(dataStart + (frame * channels + ch) * 2);
      }
      pcmMono[frame] = Math.round(sum / channels);
    }
  }

  return {
    sampleRate,
    channels,
    bitsPerSample,
    pcmMono,
  };
}

function resampleLinearMono(
  input: Int16Array,
  fromRate: number,
  toRate: number,
): Int16Array {
  if (fromRate === toRate || input.length === 0) {
    return input;
  }
  const ratio = fromRate / toRate;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const output = new Int16Array(outLength);

  for (let i = 0; i < outLength; i += 1) {
    const srcPos = i * ratio;
    const idx0 = Math.floor(srcPos);
    const idx1 = Math.min(idx0 + 1, input.length - 1);
    const frac = srcPos - idx0;
    const s0 = input[idx0] ?? 0;
    const s1 = input[idx1] ?? 0;
    output[i] = Math.round(s0 + (s1 - s0) * frac);
  }
  return output;
}

export function createWavBufferFromPcm(
  pcmMono: Int16Array,
  sampleRate: number,
): Buffer {
  const dataBytes = pcmMono.length * 2;
  const buffer = Buffer.alloc(44 + dataBytes);
  buffer.write('RIFF', 0, 'ascii');
  buffer.writeUInt32LE(36 + dataBytes, 4);
  buffer.write('WAVE', 8, 'ascii');
  buffer.write('fmt ', 12, 'ascii');
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write('data', 36, 'ascii');
  buffer.writeUInt32LE(dataBytes, 40);

  for (let i = 0; i < pcmMono.length; i += 1) {
    buffer.writeInt16LE(pcmMono[i] ?? 0, 44 + i * 2);
  }
  return buffer;
}

export function assembleSegmentsToMp3(
  items: Array<{ segmentId: string; wavBuffer: Buffer }>,
  gapMs = 150,
  bitrateKbps = 96,
): AssembledMp3Result {
  if (items.length === 0) {
    throw new Error('Cannot assemble MP3 from zero segments');
  }

  const parsedList = items.map((item) => ({
    segmentId: item.segmentId,
    parsed: parseWavBuffer(item.wavBuffer),
  }));

  const firstItem = parsedList[0];
  if (!firstItem) {
    throw new Error('Missing first segment');
  }
  const targetSampleRate = firstItem.parsed.sampleRate;
  const gapSamples = Math.round((targetSampleRate * gapMs) / 1000);

  const normalizedClips = parsedList.map((entry) => ({
    segmentId: entry.segmentId,
    pcm: resampleLinearMono(
      entry.parsed.pcmMono,
      entry.parsed.sampleRate,
      targetSampleRate,
    ),
  }));

  let totalSamples = 0;
  for (let i = 0; i < normalizedClips.length; i += 1) {
    const clip = normalizedClips[i];
    if (!clip) continue;
    totalSamples += clip.pcm.length;
    if (i < normalizedClips.length - 1) {
      totalSamples += gapSamples;
    }
  }

  const fullPcm = new Int16Array(totalSamples);
  const timings: AssembledSegmentTiming[] = [];
  let cursor = 0;

  for (let i = 0; i < normalizedClips.length; i += 1) {
    const clip = normalizedClips[i];
    if (!clip) continue;
    const startSample = cursor;
    fullPcm.set(clip.pcm, cursor);
    cursor += clip.pcm.length;
    const endSample = cursor;

    timings.push({
      segmentId: clip.segmentId,
      startMs: Math.round((startSample / targetSampleRate) * 1000),
      endMs: Math.round((endSample / targetSampleRate) * 1000),
    });

    if (i < normalizedClips.length - 1) {
      cursor += gapSamples;
    }
  }

  const encoder = new Mp3Encoder(1, targetSampleRate, bitrateKbps);
  const blockSize = 1152;
  const mp3Chunks: Uint8Array[] = [];

  for (let i = 0; i < fullPcm.length; i += blockSize) {
    const chunk = fullPcm.subarray(i, i + blockSize);
    const encoded = encoder.encodeBuffer(chunk);
    if (encoded.length > 0) {
      mp3Chunks.push(encoded);
    }
  }

  const flushed = encoder.flush();
  if (flushed.length > 0) {
    mp3Chunks.push(flushed);
  }

  const mp3Buffer = Buffer.concat(mp3Chunks.map((u8) => Buffer.from(u8)));
  const durationMs = Math.round((totalSamples / targetSampleRate) * 1000);

  return {
    mp3Buffer,
    durationMs,
    sampleRate: targetSampleRate,
    timings,
  };
}

export interface BatchSegmentSpec {
  id: string;
  normalizedText: string;
  paragraphIndex: number;
}

export interface BatchAudioInput {
  wavBuffer: Buffer;
  segments: BatchSegmentSpec[];
}

interface SilenceValley {
  midFrame: number;
  startFrame: number;
  endFrame: number;
  durationMs: number;
  depthScore: number;
}

function computeSpokenWeight(text: string, isParagraphEnd: boolean): number {
  const compact = text.trim().replace(/\s+/g, ' ');
  const base = Math.max(4, compact.length);
  const internalPauses = (compact.match(/[,;:—–]/g) ?? []).length;
  return base + internalPauses * 4 + (isParagraphEnd ? 8 : 0);
}

function computeFrameRms(pcmMono: Int16Array, frameSamples: number): Float64Array {
  const numFrames = Math.max(1, Math.floor(pcmMono.length / frameSamples));
  const rms = new Float64Array(numFrames);
  for (let f = 0; f < numFrames; f += 1) {
    const start = f * frameSamples;
    const end = Math.min(pcmMono.length, start + frameSamples);
    let sumSq = 0;
    const count = Math.max(1, end - start);
    for (let i = start; i < end; i += 1) {
      const sample = pcmMono[i] ?? 0;
      sumSq += sample * sample;
    }
    rms[f] = Math.sqrt(sumSq / count);
  }
  return rms;
}

function percentile(sorted: Float64Array, p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.floor((sorted.length - 1) * p)));
  return sorted[idx] ?? 0;
}

function computeExpectedBoundaryFrames(
  segments: BatchSegmentSpec[],
  startFrame: number,
  endFrame: number,
): number[] {
  const weights: number[] = [];
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (!seg) continue;
    const next = segments[i + 1];
    const isParaEnd = Boolean(next && next.paragraphIndex !== seg.paragraphIndex);
    weights.push(computeSpokenWeight(seg.normalizedText, isParaEnd));
  }
  const totalWeight = weights.reduce((a, b) => a + b, 0) || 1;
  const span = Math.max(1, endFrame - startFrame);
  const expected: number[] = [];
  let cumulative = 0;
  for (let i = 0; i < segments.length - 1; i += 1) {
    cumulative += weights[i] ?? 1;
    expected.push(startFrame + (cumulative / totalWeight) * span);
  }
  return expected;
}

function selectValleysWithDp(
  valleys: SilenceValley[],
  expectedFrames: number[],
  segments: BatchSegmentSpec[],
  speechSpanFrames: number,
): number[] | null {
  const m = expectedFrames.length;
  const vCount = valleys.length;
  if (m === 0) return [];
  if (vCount < m) return null;

  const avgSegFrames = Math.max(20, speechSpanFrames / (m + 1));
  const normScale = Math.max(avgSegFrames * 1.15, 25);
  const INF = 1e15;

  // dp[k][v] = min cost to assign boundaries 0..k with boundary k assigned to valley v
  const dp: number[][] = Array.from({ length: m }, () => new Array<number>(vCount).fill(INF));
  const prev: number[][] = Array.from({ length: m }, () => new Array<number>(vCount).fill(-1));

  const valleyScore = (k: number, vIdx: number): number => {
    const valley = valleys[vIdx];
    const expFrame = expectedFrames[k] ?? 0;
    if (!valley) return INF;
    const dev = (valley.midFrame - expFrame) / normScale;
    const seg = segments[k];
    const nextSeg = segments[k + 1];
    const isParaBreak = Boolean(seg && nextSeg && seg.paragraphIndex !== nextSeg.paragraphIndex);
    const pauseBonus = (Math.min(valley.durationMs, 700) / 700) * (isParaBreak ? 2.6 : 1.4);
    const depthBonus = valley.depthScore * 0.35;
    return dev * dev * 3.0 - pauseBonus - depthBonus;
  };

  for (let v = 0; v <= vCount - m; v += 1) {
    const row = dp[0];
    if (row) row[v] = valleyScore(0, v);
  }

  for (let k = 1; k < m; k += 1) {
    const prevRow = dp[k - 1];
    const currRow = dp[k];
    const prevIdxRow = prev[k];
    if (!prevRow || !currRow || !prevIdxRow) continue;

    for (let v = k; v <= vCount - (m - k); v += 1) {
      const currValley = valleys[v];
      if (!currValley) continue;
      const nodeCost = valleyScore(k, v);
      let bestPrevCost = INF;
      let bestPrevIdx = -1;

      for (let pv = k - 1; pv < v; pv += 1) {
        const pvCost = prevRow[pv] ?? INF;
        if (pvCost >= INF) continue;
        const prevValley = valleys[pv];
        if (!prevValley) continue;
        const gapFrames = currValley.midFrame - prevValley.midFrame;
        // Penalize unnaturally tiny segments (< 180ms)
        const tinyPenalty = gapFrames < 18 ? 6.0 : 0;
        const candidate = pvCost + tinyPenalty;
        if (candidate < bestPrevCost) {
          bestPrevCost = candidate;
          bestPrevIdx = pv;
        }
      }

      if (bestPrevIdx >= 0) {
        currRow[v] = bestPrevCost + nodeCost;
        prevIdxRow[v] = bestPrevIdx;
      }
    }
  }

  const lastRow = dp[m - 1];
  if (!lastRow) return null;
  let bestEndV = -1;
  let bestTotal = INF;
  for (let v = m - 1; v < vCount; v += 1) {
    const val = lastRow[v] ?? INF;
    if (val < bestTotal) {
      bestTotal = val;
      bestEndV = v;
    }
  }
  if (bestEndV < 0 || bestTotal >= INF) return null;

  const chosen = new Array<number>(m).fill(0);
  let cursor = bestEndV;
  for (let k = m - 1; k >= 0; k -= 1) {
    const valley = valleys[cursor];
    chosen[k] = valley ? valley.midFrame : 0;
    cursor = prev[k]?.[cursor] ?? -1;
  }
  return chosen;
}

/**
 * Align sentence segments inside a single paragraph-batch PCM buffer using
 * adaptive silence-valley detection + monotonic dynamic programming.
 * Always returns contiguous [startSample, endSample] covering [0, pcmMono.length].
 */
export function alignSegmentsInBatchPcm(
  segments: BatchSegmentSpec[],
  pcmMono: Int16Array,
  sampleRate: number,
): Array<{ segmentId: string; startSample: number; endSample: number }> {
  const totalSamples = pcmMono.length;
  if (segments.length === 0) return [];
  if (segments.length === 1) {
    const only = segments[0]!;
    return [{ segmentId: only.id, startSample: 0, endSample: totalSamples }];
  }

  const frameMs = 10;
  const frameSamples = Math.max(1, Math.round((sampleRate * frameMs) / 1000));
  const rms = computeFrameRms(pcmMono, frameSamples);
  const numFrames = rms.length;

  const sorted = Float64Array.from(rms).sort();
  const noiseFloor = percentile(sorted, 0.15);
  const speechLevel = percentile(sorted, 0.85);

  const buildFromBoundarySamples = (boundaries: number[]) => {
    const result: Array<{ segmentId: string; startSample: number; endSample: number }> = [];
    let startSample = 0;
    for (let i = 0; i < segments.length; i += 1) {
      const seg = segments[i]!;
      const isLast = i === segments.length - 1;
      const rawEnd = isLast ? totalSamples : (boundaries[i] ?? totalSamples);
      const minEnd = Math.min(totalSamples, startSample + 1);
      const maxEnd = isLast
        ? totalSamples
        : Math.max(minEnd, totalSamples - (segments.length - 1 - i));
      const endSample = isLast
        ? totalSamples
        : Math.min(maxEnd, Math.max(minEnd, Math.round(rawEnd)));
      result.push({
        segmentId: seg.id,
        startSample,
        endSample,
      });
      startSample = endSample;
    }
    return result;
  };

  // Pure silence fallback -> proportional split
  if (speechLevel <= 1 || numFrames < segments.length * 2) {
    const expected = computeExpectedBoundaryFrames(segments, 0, numFrames);
    return buildFromBoundarySamples(expected.map((f) => Math.round(f * frameSamples)));
  }

  const silenceThreshold = Math.max(noiseFloor * 2.5, speechLevel * 0.09, 80);

  // Locate active speech span inside the batch
  let speechStartFrame = 0;
  while (speechStartFrame < numFrames && (rms[speechStartFrame] ?? 0) < silenceThreshold) {
    speechStartFrame += 1;
  }
  let speechEndFrame = numFrames - 1;
  while (speechEndFrame > speechStartFrame && (rms[speechEndFrame] ?? 0) < silenceThreshold) {
    speechEndFrame -= 1;
  }

  if (speechEndFrame - speechStartFrame < segments.length * 2) {
    speechStartFrame = 0;
    speechEndFrame = numFrames;
  } else {
    speechEndFrame += 1;
  }

  // Collect internal silence valleys (>= 70ms below threshold)
  const minValleyFrames = 7;
  const valleys: SilenceValley[] = [];
  let inSilence = false;
  let valleyStart = 0;
  let valleyRmsSum = 0;

  for (let f = speechStartFrame; f < speechEndFrame; f += 1) {
    const val = rms[f] ?? 0;
    if (val < silenceThreshold) {
      if (!inSilence) {
        inSilence = true;
        valleyStart = f;
        valleyRmsSum = val;
      } else {
        valleyRmsSum += val;
      }
    } else if (inSilence) {
      const length = f - valleyStart;
      if (length >= minValleyFrames && valleyStart > speechStartFrame) {
        const avgRms = valleyRmsSum / length;
        valleys.push({
          startFrame: valleyStart,
          endFrame: f,
          midFrame: Math.floor((valleyStart + f) / 2),
          durationMs: length * frameMs,
          depthScore: Math.max(0, Math.min(1, 1 - avgRms / silenceThreshold)),
        });
      }
      inSilence = false;
    }
  }

  const expectedFrames = computeExpectedBoundaryFrames(segments, speechStartFrame, speechEndFrame);
  const dpFrames = selectValleysWithDp(
    valleys,
    expectedFrames,
    segments,
    speechEndFrame - speechStartFrame,
  );

  if (dpFrames) {
    return buildFromBoundarySamples(dpFrames.map((f) => Math.round(f * frameSamples)));
  }

  // Fallback when fewer valleys than sentence boundaries exist:
  // snap each expected boundary to the lowest-RMS local dip (30ms smoothed) while staying monotonic
  const chosenFrames: number[] = [];
  let minFrame = speechStartFrame + 1;
  for (let k = 0; k < expectedFrames.length; k += 1) {
    const exp = expectedFrames[k] ?? minFrame;
    const prevRef = k === 0 ? speechStartFrame : (expectedFrames[k - 1] ?? speechStartFrame);
    const nextRef =
      k === expectedFrames.length - 1 ? speechEndFrame : (expectedFrames[k + 1] ?? speechEndFrame);
    const maxFrame = speechEndFrame - (expectedFrames.length - k);
    const winStart = Math.max(minFrame, Math.floor(exp - (exp - prevRef) * 0.35));
    const winEnd = Math.min(maxFrame, Math.ceil(exp + (nextRef - exp) * 0.35));

    let bestFrame = Math.min(maxFrame, Math.max(minFrame, Math.round(exp)));
    let bestEnergy = Number.POSITIVE_INFINITY;

    for (let f = winStart; f <= winEnd; f += 1) {
      const e = ((rms[f - 1] ?? 0) + (rms[f] ?? 0) + (rms[f + 1] ?? 0)) / 3;
      if (e < bestEnergy) {
        bestEnergy = e;
        bestFrame = f;
      }
    }

    // Only snap away from expected proportion if there is an actual dip below speech level
    const chosen = bestEnergy < speechLevel * 0.55 ? bestFrame : Math.min(maxFrame, Math.max(minFrame, Math.round(exp)));
    chosenFrames.push(chosen);
    minFrame = chosen + 1;
  }

  return buildFromBoundarySamples(chosenFrames.map((f) => Math.round(f * frameSamples)));
}

/**
 * Assemble paragraph-batch WAVs into a single 96 kbps MP3 and emit exact
 * sentence-level [startMs, endMs] timings aligned inside each batch WAV.
 */
export function assembleBatchesToMp3(
  batches: BatchAudioInput[],
  gapMs = 180,
  bitrateKbps = 96,
): AssembledMp3Result {
  if (batches.length === 0) {
    throw new Error('Cannot assemble MP3 from zero batches');
  }

  const parsedBatches = batches.map((batch) => ({
    segments: batch.segments,
    parsed: parseWavBuffer(batch.wavBuffer),
  }));

  const first = parsedBatches[0];
  if (!first) {
    throw new Error('Missing first batch');
  }
  const targetSampleRate = first.parsed.sampleRate;
  const gapSamples = Math.round((targetSampleRate * gapMs) / 1000);

  const normalizedBatches = parsedBatches.map((entry) => ({
    segments: entry.segments,
    pcm: resampleLinearMono(entry.parsed.pcmMono, entry.parsed.sampleRate, targetSampleRate),
  }));

  let totalSamples = 0;
  for (let i = 0; i < normalizedBatches.length; i += 1) {
    const b = normalizedBatches[i];
    if (!b) continue;
    totalSamples += b.pcm.length;
    if (i < normalizedBatches.length - 1) {
      totalSamples += gapSamples;
    }
  }

  const fullPcm = new Int16Array(totalSamples);
  const timings: AssembledSegmentTiming[] = [];
  let cursor = 0;

  for (let i = 0; i < normalizedBatches.length; i += 1) {
    const b = normalizedBatches[i];
    if (!b) continue;

    const batchStartSample = cursor;
    fullPcm.set(b.pcm, cursor);
    cursor += b.pcm.length;

    const aligned = alignSegmentsInBatchPcm(b.segments, b.pcm, targetSampleRate);
    for (const span of aligned) {
      const absStart = batchStartSample + span.startSample;
      const absEnd = batchStartSample + span.endSample;
      timings.push({
        segmentId: span.segmentId,
        startMs: Math.round((absStart / targetSampleRate) * 1000),
        endMs: Math.round((absEnd / targetSampleRate) * 1000),
      });
    }

    if (i < normalizedBatches.length - 1) {
      cursor += gapSamples;
    }
  }

  const encoder = new Mp3Encoder(1, targetSampleRate, bitrateKbps);
  const blockSize = 1152;
  const mp3Chunks: Uint8Array[] = [];

  for (let i = 0; i < fullPcm.length; i += blockSize) {
    const chunk = fullPcm.subarray(i, i + blockSize);
    const encoded = encoder.encodeBuffer(chunk);
    if (encoded.length > 0) {
      mp3Chunks.push(encoded);
    }
  }

  const flushed = encoder.flush();
  if (flushed.length > 0) {
    mp3Chunks.push(flushed);
  }

  const mp3Buffer = Buffer.concat(mp3Chunks.map((u8) => Buffer.from(u8)));
  const durationMs = Math.round((totalSamples / targetSampleRate) * 1000);

  return {
    mp3Buffer,
    durationMs,
    sampleRate: targetSampleRate,
    timings,
  };
}
