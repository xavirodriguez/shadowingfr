export type SessionStatus =
  | 'draft'
  | 'generating'
  | 'ready'
  | 'partially_ready'
  | 'failed';

export type SpeechProfile = 'comprehension' | 'shadowing-natural' | 'challenge';

export type VoiceId = 'Kore' | 'Zephyr' | 'Puck' | 'Charon' | 'Fenrir';

export interface Segment {
  id: string;
  order: number;
  paragraphIndex: number;
  text: string;
  normalizedText: string;
  startChar: number;
  endChar: number;
  startMs: number;
  endMs: number;
  contentHash: string;
}

export interface SessionError {
  code: string;
  message: string;
  retryable: boolean;
}

export interface SourceAttribution {
  provider: 'wikipedia';
  title: string;
  url: string;
  pageId: number;
  revisionId: number;
  license: 'CC BY-SA 4.0';
  qualityBadge?: 'Article de qualité' | 'Bon article';
  category: string;
  retrievedAt: number;
}

export interface DailyCandidate {
  id: string;
  pageId: number;
  title: string;
  category: string;
  qualityBadge?: 'Article de qualité' | 'Bon article';
  sectionTitle: string;
  passageText: string;
  wordCount: number;
  url: string;
  revisionId: number;
  license: 'CC BY-SA 4.0';
  scorerNote?: string;
  scorerUsedAi: boolean;
  suitabilityScore: number;
}

export interface DailyQueueState {
  dateKey: string;
  candidates: DailyCandidate[];
  usedPageIds: number[];
  updatedAt: number;
  lastError?: string;
}

export interface Session {
  id: string;
  title: string;
  sourceText: string;
  normalizedText: string;
  language: 'fr-FR';
  status: SessionStatus;
  voice: {
    provider: 'gemini';
    modelId: string;
    voiceId: VoiceId;
    profile: SpeechProfile;
  };
  audio?: {
    url: string;
    durationMs: number;
    mimeType: 'audio/mpeg';
    bitrateKbps: 96;
    storageKey: string;
  };
  source?: SourceAttribution;
  segments: Segment[];
  error?: SessionError;
  createdAt: number;
  updatedAt: number;
  schemaVersion: 1;
}

export type AttemptResult = 'spoken' | 'too_short' | 'silent';
export type WindowClosedBy = 'silence' | 'manual' | 'timeout';

export interface Attempt {
  segmentId: string;
  attemptNumber: number;
  startedAt: number;
  windowMs: number;
  voicedMs: number;
  requiredVoicedMs: number;
  result: AttemptResult;
  closedBy: WindowClosedBy;
  clipped: boolean;
}

export interface VadThresholds {
  noiseMultiplier: number;
  minRmsFloor: number;
  frameMs: number;
  hangoverMs: number;
  minBurstMs: number;
  noisyEnvironmentRms: number;
  clipAmplitude: number;
}

export const DEFAULT_VAD_THRESHOLDS: VadThresholds = {
  noiseMultiplier: 3,
  minRmsFloor: 0.008,
  frameMs: 30,
  hangoverMs: 150,
  minBurstMs: 90,
  noisyEnvironmentRms: 0.03,
  clipAmplitude: 0.98,
};

export type PlaybackRate = 0.75 | 0.85 | 1 | 1.1 | 1.2;

export interface RunConfig {
  playbackRate: PlaybackRate;
  maxAttempts: number;
  silenceCloseMs: number;
  minVoicedRatio: number;
  autoAdvance: boolean;
  vad?: VadThresholds;
}

export const DEFAULT_RUN_CONFIG: RunConfig = {
  playbackRate: 1,
  maxAttempts: 3,
  silenceCloseMs: 1500,
  minVoicedRatio: 0.4,
  autoAdvance: true,
  vad: DEFAULT_VAD_THRESHOLDS,
};

export type SegmentState = 'pending' | 'passed' | 'skipped';

export interface Run {
  id: string;
  sessionId: string;
  status: 'in_progress' | 'completed' | 'abandoned';
  config: RunConfig;
  segmentStates: Record<string, SegmentState>;
  attempts: Attempt[];
  startedAt: number;
  updatedAt: number;
  endedAt?: number;
}

export type GenerationStage =
  | 'idle'
  | 'validating'
  | 'preparing_text'
  | 'segmenting'
  | 'generating_audio'
  | 'preparing_session'
  | 'done'
  | 'error'
  | 'cancelled';

export interface GenerationProgress {
  sessionId: string;
  status: SessionStatus;
  stage: GenerationStage;
  completedUnits: number;
  totalUnits: number;
  cachedUnits: number;
  error?: SessionError;
}

export interface VoiceOption {
  id: VoiceId;
  label: string;
  description: string;
}

export interface VoicesResponse {
  ttsAvailable: boolean;
  modelId: string;
  voices: VoiceOption[];
  profiles: Array<{
    id: SpeechProfile;
    label: string;
    paceHint: string;
  }>;
}

export interface ApiErrorPayload {
  error: SessionError;
}
