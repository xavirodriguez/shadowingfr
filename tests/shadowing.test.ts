import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  exportLessonToZipBytes,
  parseImportedLessonZipBytes,
} from '../src/shared/lessonZip.ts';
import {
  computeLessonProgress,
  mergeSegmentWithNext,
  removeSegmentById,
  splitSegmentAtTime,
  validateSegments,
} from '../src/shared/segmentIntegrity.ts';
import {
  createEvaluationErrorResult,
  evaluateShadowingAttempt,
} from '../src/shared/shadowingEvaluation.ts';
import type { Lesson, LessonSegment, PracticeAttempt } from '../src/shared/shadowingTypes.ts';
import { buildSegmentsFromWhisperOutput } from '../src/shared/whisperSegmentation.ts';
import {
  deleteLessonCascade,
  getAllLessons,
  getAttemptsForLesson,
  getLessonAudioBlob,
  recordAttemptAndProgress,
  resetShadowingDbForTests,
  saveLessonWithAudio,
  ShadowingDatabase,
} from '../src/storage/shadowingDb.ts';

function sampleLesson(overrides?: Partial<Lesson>): Lesson {
  const segments: LessonSegment[] = [
    { id: 'seg_1', order: 0, text: 'Bonjour à tous.', startMs: 0, endMs: 2000 },
    { id: 'seg_2', order: 1, text: 'Bienvenue dans notre studio.', startMs: 2500, endMs: 6000 },
  ];
  return {
    id: 'les_test_1',
    title: 'Dialogue de bienvenue',
    language: 'fr',
    publishStatus: 'ready',
    durationMs: 8000,
    originalFileName: 'bienvenue.mp3',
    audioMimeType: 'audio/mpeg',
    audioSizeBytes: 5,
    transcript: 'Bonjour à tous. Bienvenue dans notre studio.',
    waveformPeaks: [0.2, 0.8, 0.4, 0.9],
    segments,
    segmentStates: { seg_1: 'pending', seg_2: 'pending' },
    lastSegmentId: 'seg_1',
    createdAt: 1700000000000,
    updatedAt: 1700000000000,
    lastPracticedAt: null,
    ...overrides,
  };
}

describe('ShadowingFR segment integrity & editing', () => {
  it('accepts valid non-overlapping segments with silence gaps', () => {
    const lesson = sampleLesson();
    const res = validateSegments(lesson.segments, lesson.durationMs);
    expect(res.valid).toBe(true);
    expect(res.globalErrors).toEqual([]);
  });

  it('rejects empty text, overlaps, out-of-range, and reversed timestamps', () => {
    const invalid: LessonSegment[] = [
      { id: 'a', order: 0, text: '   ', startMs: 3000, endMs: 2000 },
      { id: 'b', order: 1, text: 'Suite', startMs: 1500, endMs: 9000 },
    ];
    const res = validateSegments(invalid, 5000);
    expect(res.valid).toBe(false);
    expect(res.bySegmentId['a']?.length).toBeGreaterThanOrEqual(2);
    expect(res.bySegmentId['b']?.length).toBeGreaterThanOrEqual(1);
  });

  it('splits, merges, and deletes segments while maintaining valid order', () => {
    const initial: LessonSegment[] = [
      {
        id: 's1',
        order: 0,
        text: 'Bonjour tout le monde aujourd’hui',
        startMs: 0,
        endMs: 4000,
      },
    ];
    const split = splitSegmentAtTime(initial, 's1', 2000);
    expect(split.length).toBe(2);
    expect(split[0]?.endMs).toBe(2000);
    expect(split[1]?.startMs).toBe(2000);
    expect(validateSegments(split, 5000).valid).toBe(true);

    const merged = mergeSegmentWithNext(split, split[0]!.id);
    expect(merged.length).toBe(1);
    expect(merged[0]?.startMs).toBe(0);
    expect(merged[0]?.endMs).toBe(4000);
    expect(merged[0]?.text).toContain('Bonjour');

    const removed = removeSegmentById(split, split[0]!.id);
    expect(removed.length).toBe(1);
    expect(removed[0]?.order).toBe(0);
  });
});

describe('Whisper timestamp segmentation', () => {
  it('converts Whisper chunks and splits multi-sentence chunks chronologically', () => {
    const segs = buildSegmentsFromWhisperOutput(
      'Bonjour à tous. Comment allez-vous ? Très bien merci.',
      [
        {
          text: 'Bonjour à tous. Comment allez-vous ?',
          timestamp: [0, 5.2],
        },
        {
          text: 'Très bien merci.',
          timestamp: [5.5, null],
        },
      ],
      9000,
    );
    expect(segs.length).toBeGreaterThanOrEqual(2);
    expect(validateSegments(segs, 9000).valid).toBe(true);
    expect(segs[segs.length - 1]?.endMs).toBe(9000);
  });
});

describe('5-state shadowing attempt evaluation', () => {
  it('classifies matched, partial, mismatch, no_speech, and error accurately', () => {
    const target = 'un deux trois quatre cinq six sept huit neuf dix';
    expect(
      evaluateShadowingAttempt(
        target,
        'un deux trois quatre cinq six sept huit neuf dix',
        0.7,
      ).status,
    ).toBe('matched');

    expect(
      evaluateShadowingAttempt(
        target,
        'un deux trois quatre cinq maison table chien chat pomme',
        0.7,
      ).status,
    ).toBe('partial');

    expect(
      evaluateShadowingAttempt(target, 'bonjour paris fromage vin pain', 0.7).status,
    ).toBe('mismatch');

    expect(evaluateShadowingAttempt(target, '   ', 0.7).status).toBe('no_speech');

    const errRes = createEvaluationErrorResult(0.7, 'Modèle indisponible.');
    expect(errRes.status).toBe('error');
    expect(errRes.matchRatio).toBeNull();
  });
});

describe('Portable ZIP backup/restore', () => {
  it('round-trips lesson metadata, audio MP3 bytes, progress, and attempts', async () => {
    const lesson = sampleLesson();
    const audioBytes = new Uint8Array([73, 68, 51, 3, 0]);
    const audioBlob = new Blob([audioBytes], { type: 'audio/mpeg' });
    const attempts: PracticeAttempt[] = [
      {
        id: 'att_1',
        lessonId: lesson.id,
        segmentId: 'seg_1',
        createdAt: 1700000001000,
        voicedMs: 1200,
        transcript: 'Bonjour à tous',
        matchRatio: 1,
        threshold: 0.7,
        status: 'matched',
        whisperModel: 'onnx-community/whisper-base',
      },
    ];

    const zipped = await exportLessonToZipBytes(lesson, audioBlob, attempts);
    const imported = parseImportedLessonZipBytes(zipped, new Set([lesson.id]));

    expect(imported.idWasRemapped).toBe(true);
    expect(imported.lesson.id).not.toBe(lesson.id);
    expect(imported.lesson.title).toBe(lesson.title);
    expect(imported.lesson.segments.length).toBe(2);
    expect(imported.attempts.length).toBe(1);
    expect(imported.attempts[0]?.lessonId).toBe(imported.lesson.id);
    expect(new Uint8Array(await imported.audioBlob.arrayBuffer())).toEqual(audioBytes);
  });

  it('rejects corrupt archives cleanly', () => {
    expect(() =>
      parseImportedLessonZipBytes(new Uint8Array([1, 2, 3, 4]), new Set()),
    ).toThrow();
  });
});

describe('ShadowingDatabase persistence & cascade deletion', () => {
  beforeEach(async () => {
    const db = new ShadowingDatabase(`shadowingfr_test_${Date.now()}_${Math.random()}`);
    resetShadowingDbForTests(db);
  });

  it('tracks progress from not_started to completed and deletes without orphans', async () => {
    const lesson = sampleLesson();
    const audioBlob = new Blob([new Uint8Array([1, 2, 3, 4, 5])], { type: 'audio/mpeg' });
    await saveLessonWithAudio(lesson, audioBlob);

    let list = await getAllLessons();
    expect(list.length).toBe(1);
    expect(computeLessonProgress(list[0]!).status).toBe('not_started');

    const att1: PracticeAttempt = {
      id: 'att_a',
      lessonId: lesson.id,
      segmentId: 'seg_1',
      createdAt: Date.now(),
      voicedMs: 1100,
      transcript: 'Bonjour à tous',
      matchRatio: 1,
      threshold: 0.7,
      status: 'matched',
      whisperModel: 'onnx-community/whisper-base',
    };
    const afterOne = await recordAttemptAndProgress(att1, true);
    expect(computeLessonProgress(afterOne!).status).toBe('in_progress');

    const att2: PracticeAttempt = {
      ...att1,
      id: 'att_b',
      segmentId: 'seg_2',
      transcript: 'Bienvenue dans notre studio',
    };
    const afterTwo = await recordAttemptAndProgress(att2, true);
    expect(computeLessonProgress(afterTwo!).status).toBe('completed');

    expect((await getAttemptsForLesson(lesson.id)).length).toBe(2);
    expect(await getLessonAudioBlob(lesson.id)).not.toBeNull();

    await deleteLessonCascade(lesson.id);
    expect((await getAllLessons()).length).toBe(0);
    expect(await getLessonAudioBlob(lesson.id)).toBeNull();
    expect((await getAttemptsForLesson(lesson.id)).length).toBe(0);
  });
});
