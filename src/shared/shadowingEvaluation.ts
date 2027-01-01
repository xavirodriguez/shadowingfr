import {
  DEFAULT_MATCH_THRESHOLD,
  PARTIAL_MATCH_THRESHOLD,
  type AttemptEvalStatus,
} from './shadowingTypes.ts';
import {
  evaluateTranscriptMatch,
  type WordMatchEvaluation,
} from './wordMatch.ts';

export interface ShadowingEvaluationResult {
  status: AttemptEvalStatus;
  matchRatio: number | null;
  threshold: number;
  transcript: string;
  wordEval: WordMatchEvaluation | null;
  errorMessage?: string;
}

/**
 * Evaluate a user's spoken French transcript against the target sentence across
 * the 5 MVP states: matched, partial, mismatch, no_speech, error.
 * Note: textual match only — Whisper does not grade phonetic accent or intonation.
 */
export function evaluateShadowingAttempt(
  targetText: string,
  transcript: string,
  threshold = DEFAULT_MATCH_THRESHOLD,
): ShadowingEvaluationResult {
  const clampedThreshold = Math.max(0.5, Math.min(0.95, threshold));
  const trimmed = transcript.trim();

  if (trimmed.length === 0) {
    return {
      status: 'no_speech',
      matchRatio: 0,
      threshold: clampedThreshold,
      transcript: '',
      wordEval: evaluateTranscriptMatch(targetText, '', clampedThreshold),
    };
  }

  const wordEval = evaluateTranscriptMatch(targetText, trimmed, clampedThreshold);
  let status: AttemptEvalStatus;
  if (wordEval.matchRatio >= clampedThreshold) {
    status = 'matched';
  } else if (wordEval.matchRatio >= PARTIAL_MATCH_THRESHOLD) {
    status = 'partial';
  } else {
    status = 'mismatch';
  }

  return {
    status,
    matchRatio: wordEval.matchRatio,
    threshold: clampedThreshold,
    transcript: trimmed,
    wordEval,
  };
}

export function createEvaluationErrorResult(
  threshold: number,
  message: string,
): ShadowingEvaluationResult {
  return {
    status: 'error',
    matchRatio: null,
    threshold,
    transcript: '',
    wordEval: null,
    errorMessage: message,
  };
}
