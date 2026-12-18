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
