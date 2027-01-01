import Dexie, { type EntityTable } from 'dexie';
import {
  DEFAULT_SHADOWING_PREFERENCES,
  type Lesson,
  type PracticeAttempt,
  type ShadowingPreferences,
  type StoredLessonAudio,
} from '../shared/shadowingTypes.ts';

export interface ShadowingMetaRecord {
  key: string;
  value: unknown;
  updatedAt: number;
}

export class ShadowingDatabase extends Dexie {
  lessons!: EntityTable<Lesson, 'id'>;
  audioBlobs!: EntityTable<StoredLessonAudio, 'lessonId'>;
  attempts!: EntityTable<PracticeAttempt, 'id'>;
  meta!: EntityTable<ShadowingMetaRecord, 'key'>;

  constructor(name = 'shadowingfr_db') {
    super(name);
    this.version(1).stores({
      lessons: 'id, updatedAt, createdAt, publishStatus, lastPracticedAt',
      audioBlobs: 'lessonId, savedAt',
      attempts: 'id, lessonId, segmentId, createdAt, status',
      meta: 'key',
    });
  }
}

let dbInstance: ShadowingDatabase | null = null;
let storageUnavailable = false;

export function getShadowingDb(): ShadowingDatabase | null {
  if (storageUnavailable) return null;
  if (typeof indexedDB === 'undefined') return null;
  if (!dbInstance) {
    try {
      dbInstance = new ShadowingDatabase();
    } catch {
      storageUnavailable = true;
      return null;
    }
  }
  return dbInstance;
}

export function resetShadowingDbForTests(instance: ShadowingDatabase | null): void {
  dbInstance = instance;
  storageUnavailable = false;
}

export async function getAllLessons(): Promise<Lesson[]> {
  const db = getShadowingDb();
  if (!db) return [];
  try {
    const rows = await db.lessons.toArray();
    return rows.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export async function getLessonById(lessonId: string): Promise<Lesson | null> {
  const db = getShadowingDb();
  if (!db) return null;
  try {
    return (await db.lessons.get(lessonId)) ?? null;
  } catch {
    return null;
  }
}

export async function saveLesson(lesson: Lesson): Promise<void> {
  const db = getShadowingDb();
  if (!db) throw new Error('Stockage local IndexedDB indisponible.');
  await db.lessons.put(lesson);
}

export async function saveLessonWithAudio(lesson: Lesson, audioBlob: Blob): Promise<void> {
  const db = getShadowingDb();
  if (!db) throw new Error('Stockage local IndexedDB indisponible.');
  await db.transaction('rw', [db.lessons, db.audioBlobs], async () => {
    await db.lessons.put(lesson);
    await db.audioBlobs.put({
      lessonId: lesson.id,
      blob: audioBlob,
      mimeType: lesson.audioMimeType || audioBlob.type || 'audio/mpeg',
      sizeBytes: audioBlob.size,
      savedAt: Date.now(),
    });
  });
}

export async function saveImportedBundle(
  lesson: Lesson,
  audioBlob: Blob,
  attempts: PracticeAttempt[],
): Promise<void> {
  const db = getShadowingDb();
  if (!db) throw new Error('Stockage local IndexedDB indisponible.');
  await db.transaction('rw', [db.lessons, db.audioBlobs, db.attempts], async () => {
    await db.lessons.put(lesson);
    await db.audioBlobs.put({
      lessonId: lesson.id,
      blob: audioBlob,
      mimeType: lesson.audioMimeType || audioBlob.type || 'audio/mpeg',
      sizeBytes: audioBlob.size,
      savedAt: Date.now(),
    });
    if (attempts.length > 0) {
      await db.attempts.bulkPut(attempts);
    }
  });
}

export async function deleteLessonCascade(lessonId: string): Promise<void> {
  const db = getShadowingDb();
  if (!db) return;
  await db.transaction('rw', [db.lessons, db.audioBlobs, db.attempts], async () => {
    await db.lessons.delete(lessonId);
    await db.audioBlobs.delete(lessonId);
    await db.attempts.where('lessonId').equals(lessonId).delete();
  });
}

export async function getLessonAudioBlob(lessonId: string): Promise<StoredLessonAudio | null> {
  const db = getShadowingDb();
  if (!db) return null;
  try {
    return (await db.audioBlobs.get(lessonId)) ?? null;
  } catch {
    return null;
  }
}

export async function getAttemptsForLesson(lessonId: string): Promise<PracticeAttempt[]> {
  const db = getShadowingDb();
  if (!db) return [];
  try {
    const rows = await db.attempts.where('lessonId').equals(lessonId).toArray();
    return rows.sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function recordAttemptAndProgress(
  attempt: PracticeAttempt,
  markSegmentPracticed: boolean,
): Promise<Lesson | null> {
  const db = getShadowingDb();
  if (!db) return null;
  return await db.transaction('rw', [db.lessons, db.attempts], async () => {
    await db.attempts.put(attempt);
    const lesson = await db.lessons.get(attempt.lessonId);
    if (!lesson) return null;
    const nextStates = { ...lesson.segmentStates };
    if (markSegmentPracticed) {
      nextStates[attempt.segmentId] = 'practiced';
    }
    const updated: Lesson = {
      ...lesson,
      segmentStates: nextStates,
      lastSegmentId: attempt.segmentId,
      lastPracticedAt: attempt.createdAt,
      updatedAt: attempt.createdAt,
    };
    await db.lessons.put(updated);
    return updated;
  });
}

export async function getShadowingPreferences(): Promise<ShadowingPreferences> {
  const db = getShadowingDb();
  if (!db) return DEFAULT_SHADOWING_PREFERENCES;
  try {
    const row = await db.meta.get('preferences');
    if (!row || typeof row.value !== 'object' || row.value === null) {
      return DEFAULT_SHADOWING_PREFERENCES;
    }
    return {
      ...DEFAULT_SHADOWING_PREFERENCES,
      ...(row.value as Partial<ShadowingPreferences>),
    };
  } catch {
    return DEFAULT_SHADOWING_PREFERENCES;
  }
}

export async function saveShadowingPreferences(
  prefs: ShadowingPreferences,
): Promise<void> {
  const db = getShadowingDb();
  if (!db) return;
  try {
    await db.meta.put({
      key: 'preferences',
      value: prefs,
      updatedAt: Date.now(),
    });
  } catch {
    // Ignore quota or privacy mode errors
  }
}
