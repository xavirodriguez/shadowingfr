import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { syncSegmentStates, validateSegments } from './segmentIntegrity.ts';
import {
  createClientId,
  type ExportedLessonManifest,
  type Lesson,
  type LessonSegment,
  type PracticeAttempt,
} from './shadowingTypes.ts';

function slugifyTitle(title: string): string {
  const cleaned = title
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'lecon-shadowing';
}

export function buildExportFileName(title: string): string {
  return `${slugifyTitle(title)}.shadowingfr.zip`;
}

export async function exportLessonToZipBytes(
  lesson: Lesson,
  audioBlob: Blob,
  attempts: PracticeAttempt[],
): Promise<Uint8Array> {
  const manifest: ExportedLessonManifest = {
    format: 'shadowingfr-lesson',
    version: 1,
    exportedAt: Date.now(),
    lesson,
    attempts,
  };

  const audioBytes = new Uint8Array(await audioBlob.arrayBuffer());
  const manifestBytes = strToU8(JSON.stringify(manifest, null, 2));

  // Keep audio.mp3 uncompressed (STORE, level 0) since MP3 is already compressed
  // and compresses metadata JSON cleanly.
  return zipSync({
    'audio.mp3': [audioBytes, { level: 0 }],
    'lesson.json': [manifestBytes, { level: 6 }],
  });
}

export async function exportLessonToZipBlob(
  lesson: Lesson,
  audioBlob: Blob,
  attempts: PracticeAttempt[],
): Promise<{ blob: Blob; fileName: string }> {
  const zipped = await exportLessonToZipBytes(lesson, audioBlob, attempts);
  const copy = new Uint8Array(zipped.byteLength);
  copy.set(zipped);
  return {
    blob: new Blob([copy], { type: 'application/zip' }),
    fileName: buildExportFileName(lesson.title),
  };
}

export interface ImportedLessonBundle {
  lesson: Lesson;
  audioBlob: Blob;
  attempts: PracticeAttempt[];
  idWasRemapped: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function validateImportedSegments(raw: unknown): LessonSegment[] {
  if (!Array.isArray(raw)) {
    throw new Error('La liste des segments de la sauvegarde est invalide.');
  }
  return raw.map((item, idx) => {
    if (!isRecord(item)) {
      throw new Error(`Segment #${idx + 1} invalide dans le manifeste.`);
    }
    const id = typeof item['id'] === 'string' && item['id'].trim() ? item['id'] : createClientId('seg');
    const text = typeof item['text'] === 'string' ? item['text'] : '';
    const startMs = Number(item['startMs']);
    const endMs = Number(item['endMs']);
    if (!Number.isFinite(startMs) || !Number.isFinite(endMs)) {
      throw new Error(`Horodatages invalides sur le segment #${idx + 1}.`);
    }
    return {
      id,
      order: idx,
      text,
      startMs: Math.round(startMs),
      endMs: Math.round(endMs),
    };
  });
}

export function parseImportedLessonZipBytes(
  zipBytes: Uint8Array,
  existingLessonIds: Set<string>,
): ImportedLessonBundle {
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(zipBytes);
  } catch {
    throw new Error('Le fichier ZIP est corrompu ou illisible.');
  }

  const manifestEntry = entries['lesson.json'];
  if (!manifestEntry) {
    throw new Error('Archive invalide : fichier lesson.json introuvable.');
  }

  const audioEntry = entries['audio.mp3'];
  if (!audioEntry || audioEntry.byteLength === 0) {
    throw new Error('Archive invalide : fichier audio.mp3 introuvable ou vide.');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(strFromU8(manifestEntry));
  } catch {
    throw new Error('Le manifeste lesson.json n’est pas un JSON valide.');
  }

  if (!isRecord(parsed) || parsed['format'] !== 'shadowingfr-lesson' || parsed['version'] !== 1) {
    throw new Error('Format de sauvegarde ShadowingFR non reconnu.');
  }

  const rawLesson = parsed['lesson'];
  if (!isRecord(rawLesson)) {
    throw new Error('Métadonnées de leçon manquantes dans l’archive.');
  }

  const title = typeof rawLesson['title'] === 'string' && rawLesson['title'].trim()
    ? rawLesson['title'].trim()
    : 'Leçon importée';
  const durationMs = Number(rawLesson['durationMs']);
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    throw new Error('La durée audio de la leçon importée est invalide.');
  }

  const segments = validateImportedSegments(rawLesson['segments']);
  const validation = validateSegments(segments, durationMs);
  const publishStatus =
    rawLesson['publishStatus'] === 'ready' && validation.valid ? 'ready' : 'draft';

  const rawId = typeof rawLesson['id'] === 'string' && rawLesson['id'].trim() ? rawLesson['id'] : '';
  const idWasRemapped = !rawId || existingLessonIds.has(rawId);
  const finalLessonId = idWasRemapped ? createClientId('les') : rawId;

  const rawStates = isRecord(rawLesson['segmentStates']) ? rawLesson['segmentStates'] : {};
  const cleanStates: Record<string, 'pending' | 'practiced'> = {};
  for (const [k, v] of Object.entries(rawStates)) {
    if (v === 'practiced' || v === 'pending') {
      cleanStates[k] = v;
    }
  }

  const rawPeaks = Array.isArray(rawLesson['waveformPeaks'])
    ? rawLesson['waveformPeaks']
        .filter((n): n is number => typeof n === 'number' && Number.isFinite(n))
        .map((n) => Math.max(0, Math.min(1, n)))
    : [];

  const audioMimeType =
    typeof rawLesson['audioMimeType'] === 'string' && rawLesson['audioMimeType'].trim()
      ? rawLesson['audioMimeType']
      : 'audio/mpeg';

  const now = Date.now();
  const lesson: Lesson = {
    id: finalLessonId,
    title,
    language: 'fr',
    publishStatus,
    durationMs: Math.round(durationMs),
    originalFileName:
      typeof rawLesson['originalFileName'] === 'string' && rawLesson['originalFileName'].trim()
        ? rawLesson['originalFileName']
        : `${slugifyTitle(title)}.mp3`,
    audioMimeType,
    audioSizeBytes: audioEntry.byteLength,
    transcript: typeof rawLesson['transcript'] === 'string' ? rawLesson['transcript'] : '',
    waveformPeaks: rawPeaks,
    segments,
    segmentStates: syncSegmentStates(segments, cleanStates),
    lastSegmentId:
      typeof rawLesson['lastSegmentId'] === 'string' ? rawLesson['lastSegmentId'] : null,
    createdAt:
      typeof rawLesson['createdAt'] === 'number' && Number.isFinite(rawLesson['createdAt'])
        ? rawLesson['createdAt']
        : now,
    updatedAt: now,
    lastPracticedAt:
      typeof rawLesson['lastPracticedAt'] === 'number' &&
      Number.isFinite(rawLesson['lastPracticedAt'])
        ? rawLesson['lastPracticedAt']
        : null,
  };

  const validSegmentIds = new Set(segments.map((s) => s.id));
  const rawAttempts = Array.isArray(parsed['attempts']) ? parsed['attempts'] : [];
  const attempts: PracticeAttempt[] = [];
  for (const item of rawAttempts) {
    if (!isRecord(item)) continue;
    const segId = typeof item['segmentId'] === 'string' ? item['segmentId'] : '';
    if (!validSegmentIds.has(segId)) continue;
    const status = item['status'];
    if (
      status !== 'matched' &&
      status !== 'partial' &&
      status !== 'mismatch' &&
      status !== 'no_speech' &&
      status !== 'error'
    ) {
      continue;
    }
    attempts.push({
      id: idWasRemapped || typeof item['id'] !== 'string' ? createClientId('att') : item['id'],
      lessonId: finalLessonId,
      segmentId: segId,
      createdAt:
        typeof item['createdAt'] === 'number' && Number.isFinite(item['createdAt'])
          ? item['createdAt']
          : now,
      voicedMs:
        typeof item['voicedMs'] === 'number' && Number.isFinite(item['voicedMs'])
          ? Math.max(0, Math.round(item['voicedMs']))
          : 0,
      transcript: typeof item['transcript'] === 'string' ? item['transcript'] : '',
      matchRatio:
        typeof item['matchRatio'] === 'number' && Number.isFinite(item['matchRatio'])
          ? Math.max(0, Math.min(1, item['matchRatio']))
          : null,
      threshold:
        typeof item['threshold'] === 'number' && Number.isFinite(item['threshold'])
          ? Math.max(0.4, Math.min(0.95, item['threshold']))
          : 0.7,
      status,
      whisperModel:
        typeof item['whisperModel'] === 'string'
          ? item['whisperModel']
          : 'onnx-community/whisper-base',
      ...(typeof item['errorMessage'] === 'string'
        ? { errorMessage: item['errorMessage'] }
        : {}),
    });
  }

  const audioCopy = new Uint8Array(audioEntry.byteLength);
  audioCopy.set(audioEntry);
  return {
    lesson,
    audioBlob: new Blob([audioCopy], { type: audioMimeType }),
    attempts,
    idWasRemapped,
  };
}
