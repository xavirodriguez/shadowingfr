import Dexie, { type EntityTable } from 'dexie';
import type {
  DailyQueueState,
  Run,
  Session,
  SystemDesignDocument,
  SystemDesignProgressMap,
} from '../shared/types.ts';

export interface StoredAudioBlob {
  sessionId: string;
  blob: Blob;
  mimeType: string;
  sizeBytes: number;
  cachedAt: number;
}

export interface MetaRecord {
  key: string;
  value: unknown;
  updatedAt: number;
}

export class ParlonsDatabase extends Dexie {
  sessions!: EntityTable<Session, 'id'>;
  runs!: EntityTable<Run, 'id'>;
  audioBlobs!: EntityTable<StoredAudioBlob, 'sessionId'>;
  meta!: EntityTable<MetaRecord, 'key'>;
  systemDesignDocs!: EntityTable<SystemDesignDocument, 'id'>;

  constructor(name = 'parlons_francais_db') {
    super(name);
    this.version(1).stores({
      sessions: 'id, updatedAt, createdAt, status',
      runs: 'id, sessionId, updatedAt, status',
      audioBlobs: 'sessionId, cachedAt',
      meta: 'key',
    });
    this.version(2).stores({
      sessions: 'id, updatedAt, createdAt, status',
      runs: 'id, sessionId, updatedAt, status',
      audioBlobs: 'sessionId, cachedAt',
      meta: 'key',
      systemDesignDocs: 'id, week, updatedAt, createdAt',
    });
  }
}

let dbInstance: ParlonsDatabase | null = null;
let storageUnavailable = false;

export function getLocalDb(): ParlonsDatabase | null {
  if (storageUnavailable) return null;
  if (typeof indexedDB === 'undefined') return null;
  if (!dbInstance) {
    try {
      dbInstance = new ParlonsDatabase();
    } catch {
      storageUnavailable = true;
      return null;
    }
  }
  return dbInstance;
}

export function resetLocalDbForTests(instance: ParlonsDatabase | null): void {
  dbInstance = instance;
  storageUnavailable = false;
}

export async function getAllLocalSessions(): Promise<Session[]> {
  const db = getLocalDb();
  if (!db) return [];
  try {
    const rows = await db.sessions.toArray();
    return rows.sort((a, b) => b.updatedAt - a.updatedAt);
  } catch {
    return [];
  }
}

export async function saveLocalSession(session: Session): Promise<void> {
  const db = getLocalDb();
  if (!db) return;
  try {
    await db.sessions.put(session);
  } catch {
    // Gracefully ignore IndexedDB quota or privacy-mode failures
  }
}

export async function saveLocalSessions(sessions: Session[]): Promise<void> {
  const db = getLocalDb();
  if (!db || sessions.length === 0) return;
  try {
    await db.sessions.bulkPut(sessions);
  } catch {
    // Gracefully ignore IndexedDB quota or privacy-mode failures
  }
}

export async function deleteLocalSessionCascade(sessionId: string): Promise<void> {
  const db = getLocalDb();
  if (!db) return;
  try {
    await db.transaction('rw', [db.sessions, db.runs, db.audioBlobs], async () => {
      await db.sessions.delete(sessionId);
      await db.runs.where('sessionId').equals(sessionId).delete();
      await db.audioBlobs.delete(sessionId);
    });
  } catch {
    // Gracefully ignore IndexedDB failures
  }
}

export async function getLocalRunsForSession(sessionId: string): Promise<Run[]> {
  const db = getLocalDb();
  if (!db) return [];
  try {
    const rows = await db.runs.where('sessionId').equals(sessionId).toArray();
    return rows.sort((a, b) => b.startedAt - a.startedAt);
  } catch {
    return [];
  }
}

export async function saveLocalRun(run: Run): Promise<void> {
  const db = getLocalDb();
  if (!db) return;
  try {
    await db.runs.put(run);
  } catch {
    // Gracefully ignore IndexedDB failures
  }
}

export async function saveLocalRuns(runs: Run[]): Promise<void> {
  const db = getLocalDb();
  if (!db || runs.length === 0) return;
  try {
    await db.runs.bulkPut(runs);
  } catch {
    // Gracefully ignore IndexedDB failures
  }
}

export async function getLocalAudioBlob(sessionId: string): Promise<StoredAudioBlob | null> {
  const db = getLocalDb();
  if (!db) return null;
  try {
    return (await db.audioBlobs.get(sessionId)) ?? null;
  } catch {
    return null;
  }
}

export async function saveLocalAudioBlob(
  sessionId: string,
  blob: Blob,
  mimeType = 'audio/mpeg',
): Promise<void> {
  const db = getLocalDb();
  if (!db) return;
  try {
    await db.audioBlobs.put({
      sessionId,
      blob,
      mimeType,
      sizeBytes: blob.size,
      cachedAt: Date.now(),
    });
  } catch {
    // Gracefully ignore quota errors when storing large audio Blobs
  }
}

export async function getLocalCachedAudioIds(): Promise<Set<string>> {
  const db = getLocalDb();
  if (!db) return new Set<string>();
  try {
    const keys = await db.audioBlobs.toCollection().primaryKeys();
    return new Set<string>(keys);
  } catch {
    return new Set<string>();
  }
}

export async function getLocalDailyQueue(): Promise<DailyQueueState | null> {
  const db = getLocalDb();
  if (!db) return null;
  try {
    const record = await db.meta.get('dailyQueue');
    if (!record || typeof record.value !== 'object' || record.value === null) {
      return null;
    }
    return record.value as DailyQueueState;
  } catch {
    return null;
  }
}

export async function saveLocalDailyQueue(queue: DailyQueueState): Promise<void> {
  const db = getLocalDb();
  if (!db) return;
  try {
    await db.meta.put({
      key: 'dailyQueue',
      value: queue,
      updatedAt: Date.now(),
    });
  } catch {
    // Gracefully ignore IndexedDB failures
  }
}

export async function cacheAudioFromUrl(sessionId: string, url: string): Promise<Blob | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (blob.size === 0) return null;
    await saveLocalAudioBlob(sessionId, blob, blob.type || 'audio/mpeg');
    return blob;
  } catch {
    return null;
  }
}

export function mergeSessionsByRecency(
  localSessions: Session[],
  serverSessions: Session[],
): Session[] {
  const byId = new Map<string, Session>();
  for (const s of localSessions) {
    byId.set(s.id, s);
  }
  for (const s of serverSessions) {
    const existing = byId.get(s.id);
    if (!existing || s.updatedAt >= existing.updatedAt) {
      byId.set(s.id, s);
    }
  }
  return Array.from(byId.values()).sort((a, b) => b.updatedAt - a.updatedAt);
}

export function mergeRunsByRecency(localRuns: Run[], serverRuns: Run[]): Run[] {
  const byId = new Map<string, Run>();
  for (const r of localRuns) {
    byId.set(r.id, r);
  }
  for (const r of serverRuns) {
    const existing = byId.get(r.id);
    if (!existing || r.updatedAt >= existing.updatedAt) {
      byId.set(r.id, r);
    }
  }
  return Array.from(byId.values()).sort((a, b) => b.startedAt - a.startedAt);
}

export async function getAllSystemDesignDocs(): Promise<SystemDesignDocument[]> {
  const db = getLocalDb();
  if (!db) return [];
  try {
    const rows = await db.systemDesignDocs.toArray();
    return rows.sort((a, b) => b.createdAt - a.createdAt);
  } catch {
    return [];
  }
}

export async function saveSystemDesignDoc(doc: SystemDesignDocument): Promise<void> {
  const db = getLocalDb();
  if (!db) return;
  try {
    await db.systemDesignDocs.put(doc);
  } catch {
    // Gracefully ignore IndexedDB failures
  }
}

export async function deleteSystemDesignDoc(id: string): Promise<void> {
  const db = getLocalDb();
  if (!db) return;
  try {
    await db.systemDesignDocs.delete(id);
  } catch {
    // Gracefully ignore IndexedDB failures
  }
}

export async function getSystemDesignProgress(): Promise<SystemDesignProgressMap> {
  const db = getLocalDb();
  if (!db) return {};
  try {
    const record = await db.meta.get('systemDesignProgress');
    if (!record || typeof record.value !== 'object' || record.value === null) {
      return {};
    }
    return record.value as SystemDesignProgressMap;
  } catch {
    return {};
  }
}

export async function saveSystemDesignProgress(
  progress: SystemDesignProgressMap,
): Promise<void> {
  const db = getLocalDb();
  if (!db) return;
  try {
    await db.meta.put({
      key: 'systemDesignProgress',
      value: progress,
      updatedAt: Date.now(),
    });
  } catch {
    // Gracefully ignore IndexedDB failures
  }
}
