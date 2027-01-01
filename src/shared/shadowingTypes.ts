export type LessonPublishStatus = 'draft' | 'ready';

export type LessonProgressStatus = 'not_started' | 'in_progress' | 'completed';

export type SegmentPracticeState = 'pending' | 'practiced';

export type AttemptEvalStatus =
  | 'matched'
  | 'partial'
  | 'mismatch'
  | 'no_speech'
  | 'error';

export type PlaybackSpeed = 0.75 | 0.85 | 1 | 1.1 | 1.2;

export const PLAYBACK_SPEEDS: PlaybackSpeed[] = [0.75, 0.85, 1, 1.1, 1.2];

export const MAX_MP3_BYTES = 50 * 1024 * 1024; // 50 Mo
export const MAX_AUDIO_DURATION_MS = 30 * 60 * 1000; // 30 minutes
export const DEFAULT_MATCH_THRESHOLD = 0.7;
export const PARTIAL_MATCH_THRESHOLD = 0.4;
export const WAVEFORM_PEAK_COUNT = 600;

export interface LessonSegment {
  id: string;
  order: number;
  text: string;
  startMs: number;
  endMs: number;
}

export interface Lesson {
  id: string;
  title: string;
  language: 'fr';
  publishStatus: LessonPublishStatus;
  durationMs: number;
  originalFileName: string;
  audioMimeType: string;
  audioSizeBytes: number;
  transcript: string;
  waveformPeaks: number[];
  segments: LessonSegment[];
  segmentStates: Record<string, SegmentPracticeState>;
  lastSegmentId: string | null;
  createdAt: number;
  updatedAt: number;
  lastPracticedAt: number | null;
}

export interface PracticeAttempt {
  id: string;
  lessonId: string;
  segmentId: string;
  createdAt: number;
  voicedMs: number;
  transcript: string;
  matchRatio: number | null;
  threshold: number;
  status: AttemptEvalStatus;
  whisperModel: string;
  errorMessage?: string;
}

export interface StoredLessonAudio {
  lessonId: string;
  blob: Blob;
  mimeType: string;
  sizeBytes: number;
  savedAt: number;
}

export interface ShadowingPreferences {
  matchThreshold: number;
  playbackSpeed: PlaybackSpeed;
  silenceCloseMs: number;
  storageWarningDismissed: boolean;
}

export const DEFAULT_SHADOWING_PREFERENCES: ShadowingPreferences = {
  matchThreshold: DEFAULT_MATCH_THRESHOLD,
  playbackSpeed: 1,
  silenceCloseMs: 1300,
  storageWarningDismissed: false,
};

export interface WhisperTimestampChunk {
  text: string;
  timestamp: [number | null, number | null];
}

export interface WhisperTranscriptionResult {
  text: string;
  chunks: WhisperTimestampChunk[];
  backend: 'webgpu' | 'wasm';
}

export interface ExportedLessonManifest {
  format: 'shadowingfr-lesson';
  version: 1;
  exportedAt: number;
  lesson: Lesson;
  attempts: PracticeAttempt[];
}

export function createClientId(prefix: string): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
  }
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}
