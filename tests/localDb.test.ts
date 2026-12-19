import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DailyQueueState, Run, Session } from '../src/shared/types.ts';
import {
  deleteLocalSessionCascade,
  getAllLocalSessions,
  getLocalAudioBlob,
  getLocalCachedAudioIds,
  getLocalDailyQueue,
  getLocalRunsForSession,
  mergeRunsByRecency,
  mergeSessionsByRecency,
  ParlonsDatabase,
  resetLocalDbForTests,
  saveLocalAudioBlob,
  saveLocalDailyQueue,
  saveLocalRun,
  saveLocalSession,
} from '../src/storage/localDb.ts';

function makeSession(id: string, updatedAt: number, title = 'Session'): Session {
  return {
    id,
    title,
    sourceText: 'Bonjour à tous dans cette séance de pratique.',
    normalizedText: 'Bonjour à tous dans cette séance de pratique.',
    language: 'fr-FR',
    status: 'ready',
    voice: {
      provider: 'gemini',
      modelId: 'gemini-3.8-flash-lite-tts',
      voiceId: 'Kore',
      profile: 'shadowing-natural',
    },
    audio: {
      url: `/api/sessions/${id}/audio`,
      durationMs: 4200,
      mimeType: 'audio/mpeg',
      bitrateKbps: 96,
      storageKey: `${id}.mp3`,
    },
    segments: [],
    createdAt: updatedAt - 1000,
    updatedAt,
    schemaVersion: 1,
  };
}

function makeRun(id: string, sessionId: string, updatedAt: number): Run {
  return {
    id,
    sessionId,
    status: 'completed',
    config: {
      playbackRate: 1,
      maxAttempts: 3,
      silenceCloseMs: 1500,
      minVoicedRatio: 0.4,
      autoAdvance: true,
    },
    segmentStates: { 'seg-1': 'passed' },
    attempts: [
      {
        segmentId: 'seg-1',
        attemptNumber: 1,
        startedAt: updatedAt - 500,
        windowMs: 2000,
        voicedMs: 1100,
        requiredVoicedMs: 600,
        result: 'spoken',
        closedBy: 'silence',
        clipped: false,
      },
    ],
    startedAt: updatedAt - 2000,
    updatedAt,
    endedAt: updatedAt,
  };
}

describe('Dexie.js local browser storage', () => {
  let db: ParlonsDatabase;

  beforeEach(() => {
    db = new ParlonsDatabase(`test_parlons_${Date.now()}_${Math.random()}`);
    resetLocalDbForTests(db);
  });

  afterEach(async () => {
    await db.delete();
    resetLocalDbForTests(null);
  });

  it('stores and retrieves sessions, runs, MP3 Blobs, and daily queue snapshot, and cascades deletes', async () => {
    const s1 = makeSession('s1', 2000, 'Alpha');
    const s2 = makeSession('s2', 3000, 'Beta');
    await saveLocalSession(s1);
    await saveLocalSession(s2);

    const sessions = await getAllLocalSessions();
    expect(sessions.map((s) => s.id)).toEqual(['s2', 's1']);

    const run1 = makeRun('r1', 's1', 2500);
    await saveLocalRun(run1);
    const loadedRuns = await getLocalRunsForSession('s1');
    expect(loadedRuns.length).toBe(1);
    expect(loadedRuns[0]?.attempts[0]?.result).toBe('spoken');

    const fakeMp3 = new Blob([new Uint8Array([0xff, 0xfb, 0x90, 0x64])], { type: 'audio/mpeg' });
    await saveLocalAudioBlob('s1', fakeMp3, 'audio/mpeg');
    const storedBlob = await getLocalAudioBlob('s1');
    expect(storedBlob).not.toBeNull();
    expect(storedBlob?.sizeBytes).toBe(4);
    expect((await getLocalCachedAudioIds()).has('s1')).toBe(true);

    const queue: DailyQueueState = {
      dateKey: '2026-12-18',
      candidates: [],
      usedPageIds: [123, 456],
      updatedAt: 5000,
    };
    await saveLocalDailyQueue(queue);
    expect(await getLocalDailyQueue()).toEqual(queue);

    await deleteLocalSessionCascade('s1');
    expect((await getAllLocalSessions()).map((s) => s.id)).toEqual(['s2']);
    expect(await getLocalRunsForSession('s1')).toEqual([]);
    expect(await getLocalAudioBlob('s1')).toBeNull();
  });

  it('merges local-only and server records by recency without dropping offline data', () => {
    const localOnly = makeSession('local-1', 1000, 'Local Only');
    const sharedLocal = makeSession('shared', 5000, 'Local Newer');
    const sharedServer = makeSession('shared', 4000, 'Server Older');
    const serverNew = makeSession('server-2', 6000, 'Server New');

    const merged = mergeSessionsByRecency(
      [localOnly, sharedLocal],
      [sharedServer, serverNew],
    );
    expect(merged.map((s) => s.id)).toEqual(['server-2', 'shared', 'local-1']);
    expect(merged.find((s) => s.id === 'shared')?.title).toBe('Local Newer');

    const rLocal = makeRun('r1', 's1', 3000);
    const rServer = makeRun('r1', 's1', 4000);
    const rLocalOnly = makeRun('r2', 's1', 2000);
    const mergedRuns = mergeRunsByRecency([rLocal, rLocalOnly], [rServer]);
    expect(mergedRuns.length).toBe(2);
    expect(mergedRuns.find((r) => r.id === 'r1')?.updatedAt).toBe(4000);
  });
});
