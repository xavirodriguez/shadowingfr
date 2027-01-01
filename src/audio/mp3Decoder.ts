import {
  MAX_AUDIO_DURATION_MS,
  MAX_MP3_BYTES,
  WAVEFORM_PEAK_COUNT,
} from '../shared/shadowingTypes.ts';
import { PolyphaseFirResampler } from './PolyphaseFirResampler.ts';

export interface DecodedAudioData {
  durationMs: number;
  pcm16k: Float32Array;
  waveformPeaks: number[];
}

export function validateMp3File(file: File): string | null {
  if (!file) {
    return 'Aucun fichier sélectionné.';
  }
  const lowerName = file.name.toLowerCase();
  const isMp3Ext = lowerName.endsWith('.mp3');
  const isMp3Mime =
    file.type === 'audio/mpeg' ||
    file.type === 'audio/mp3' ||
    file.type === 'audio/x-mpeg-3' ||
    file.type === '';

  if (!isMp3Ext && !isMp3Mime) {
    return 'Format incompatible : veuillez sélectionner un fichier MP3 (.mp3).';
  }
  if (!isMp3Ext && file.type === '') {
    return 'Format incompatible : veuillez sélectionner un fichier MP3 (.mp3).';
  }
  if (file.size === 0) {
    return 'Le fichier audio sélectionné est vide.';
  }
  if (file.size > MAX_MP3_BYTES) {
    const sizeMo = (file.size / (1024 * 1024)).toFixed(1);
    return `Le fichier est trop volumineux (${sizeMo} Mo). Limite recommandée : 50 Mo.`;
  }
  return null;
}

export function computeWaveformPeaks(
  mono: Float32Array,
  bucketCount = WAVEFORM_PEAK_COUNT,
): number[] {
  if (mono.length === 0 || bucketCount <= 0) return [];
  const count = Math.min(bucketCount, mono.length);
  const blockSize = mono.length / count;
  const raw: number[] = new Array<number>(count);
  let maxPeak = 0;

  for (let i = 0; i < count; i += 1) {
    const start = Math.floor(i * blockSize);
    const end = Math.min(mono.length, Math.floor((i + 1) * blockSize));
    let peak = 0;
    // Stride if block is very large to stay responsive even on 30-min audio
    const step = Math.max(1, Math.floor((end - start) / 128));
    for (let j = start; j < end; j += step) {
      const abs = Math.abs(mono[j] ?? 0);
      if (abs > peak) peak = abs;
    }
    raw[i] = peak;
    if (peak > maxPeak) maxPeak = peak;
  }

  if (maxPeak <= 0.0001) {
    return raw.map(() => 0);
  }
  return raw.map((v) => Math.round((v / maxPeak) * 1000) / 1000);
}

function mixToMono(audioBuffer: AudioBuffer): Float32Array {
  const { numberOfChannels, length } = audioBuffer;
  if (numberOfChannels === 1) {
    return new Float32Array(audioBuffer.getChannelData(0));
  }
  const mono = new Float32Array(length);
  for (let ch = 0; ch < numberOfChannels; ch += 1) {
    const channelData = audioBuffer.getChannelData(ch);
    for (let i = 0; i < length; i += 1) {
      mono[i] = (mono[i] ?? 0) + (channelData[i] ?? 0);
    }
  }
  const scale = 1 / numberOfChannels;
  for (let i = 0; i < length; i += 1) {
    mono[i] = (mono[i] ?? 0) * scale;
  }
  return mono;
}

export async function decodeMp3ToPcmAndPeaks(file: File): Promise<DecodedAudioData> {
  if (typeof AudioContext === 'undefined') {
    throw new Error('Votre navigateur ne prend pas en charge le décodage audio local.');
  }

  let arrayBuffer: ArrayBuffer;
  try {
    arrayBuffer = await file.arrayBuffer();
  } catch {
    throw new Error('Impossible de lire le fichier audio sélectionné.');
  }

  if (arrayBuffer.byteLength === 0) {
    throw new Error('Le fichier audio est vide.');
  }

  const audioCtx = new AudioContext();
  try {
    let decoded: AudioBuffer;
    try {
      decoded = await audioCtx.decodeAudioData(arrayBuffer);
    } catch {
      throw new Error(
        'Le fichier MP3 est corrompu ou utilise un encodage non pris en charge par le navigateur.',
      );
    }

    const durationMs = Math.round(decoded.duration * 1000);
    if (!Number.isFinite(durationMs) || durationMs < 400) {
      throw new Error('L’audio est trop court pour créer une leçon de shadowing.');
    }
    if (durationMs > MAX_AUDIO_DURATION_MS) {
      const mins = Math.round(durationMs / 60000);
      throw new Error(
        `L’audio dépasse la durée maximale recommandée (${mins} min > 30 min).`,
      );
    }

    const mono = mixToMono(decoded);
    const waveformPeaks = computeWaveformPeaks(mono, WAVEFORM_PEAK_COUNT);

    let pcm16k: Float32Array;
    if (decoded.sampleRate === 16000) {
      pcm16k = mono;
    } else {
      const resampler = new PolyphaseFirResampler(decoded.sampleRate, 16000);
      pcm16k = resampler.process(mono);
    }

    // Quick RMS energy sanity check to warn on totally silent audio
    let sumSq = 0;
    const step = Math.max(1, Math.floor(pcm16k.length / 20000));
    let count = 0;
    for (let i = 0; i < pcm16k.length; i += step) {
      const s = pcm16k[i] ?? 0;
      sumSq += s * s;
      count += 1;
    }
    const rms = count > 0 ? Math.sqrt(sumSq / count) : 0;
    if (rms < 0.0005) {
      throw new Error('Aucune voix ni énergie sonore détectée dans ce fichier audio.');
    }

    return {
      durationMs,
      pcm16k,
      waveformPeaks,
    };
  } finally {
    void audioCtx.close().catch(() => undefined);
  }
}
