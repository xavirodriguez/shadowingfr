import { segmentFrenchText } from './segmentFrench.ts';
import { reindexSegments } from './segmentIntegrity.ts';
import {
  createClientId,
  type LessonSegment,
  type WhisperTimestampChunk,
} from './shadowingTypes.ts';

interface CleanTimedChunk {
  text: string;
  startMs: number;
  endMs: number;
}

function normalizeChunks(
  chunks: WhisperTimestampChunk[],
  durationMs: number,
): CleanTimedChunk[] {
  const safeDuration = Math.max(500, Math.round(durationMs));
  const result: CleanTimedChunk[] = [];
  let cursorMs = 0;

  for (let i = 0; i < chunks.length; i += 1) {
    const raw = chunks[i];
    if (!raw) continue;
    const text = raw.text.trim();
    if (text.length === 0) continue;

    const rawStartSec = raw.timestamp[0];
    const rawEndSec = raw.timestamp[1];

    const startMs =
      typeof rawStartSec === 'number' && Number.isFinite(rawStartSec)
        ? Math.max(cursorMs, Math.min(safeDuration - 150, Math.round(rawStartSec * 1000)))
        : cursorMs;

    let endMs: number;
    if (typeof rawEndSec === 'number' && Number.isFinite(rawEndSec)) {
      endMs = Math.max(startMs + 200, Math.min(safeDuration, Math.round(rawEndSec * 1000)));
    } else {
      const nextRawStart = chunks[i + 1]?.timestamp[0];
      if (typeof nextRawStart === 'number' && Number.isFinite(nextRawStart)) {
        endMs = Math.max(startMs + 200, Math.min(safeDuration, Math.round(nextRawStart * 1000)));
      } else {
        endMs = safeDuration;
      }
    }

    if (endMs <= startMs) continue;
    result.push({ text, startMs, endMs });
    cursorMs = endMs;
  }

  return result;
}

export const DEFAULT_MAX_SEGMENT_WORDS = 50;
export const DEFAULT_MAX_SEGMENT_DURATION_MS = 28000;
export const DEFAULT_MAX_SEGMENT_GAP_MS = 3500;
const SENTENCE_MAX_CHARS = 360;

export interface GroupSegmentsOptions {
  maxWords?: number;
  maxDurationMs?: number;
  maxGapMs?: number;
}

export function countSegmentWords(text: string): number {
  const matches = text.match(/[\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*/gu);
  return matches ? matches.length : 0;
}

/**
 * Greedily merges adjacent chronological segments into mini-paragraphs
 * (typically 2-3 related sentences) while respecting word, duration, and pause caps.
 */
export function groupSegmentsIntoParagraphs(
  segments: LessonSegment[],
  options: GroupSegmentsOptions = {},
): LessonSegment[] {
  const maxWords = Math.max(1, options.maxWords ?? DEFAULT_MAX_SEGMENT_WORDS);
  const maxDurationMs = Math.max(1000, options.maxDurationMs ?? DEFAULT_MAX_SEGMENT_DURATION_MS);
  const maxGapMs = Math.max(0, options.maxGapMs ?? DEFAULT_MAX_SEGMENT_GAP_MS);

  const grouped: LessonSegment[] = [];

  for (const seg of segments) {
    const text = seg.text.trim();
    if (!text) continue;

    const current = grouped[grouped.length - 1];
    if (!current) {
      grouped.push({ ...seg, text });
      continue;
    }

    const combinedWords = countSegmentWords(current.text) + countSegmentWords(text);
    const gapMs = seg.startMs - current.endMs;
    const combinedDurationMs = Math.max(current.endMs, seg.endMs) - Math.min(current.startMs, seg.startMs);

    const canMerge =
      combinedWords <= maxWords &&
      combinedDurationMs <= maxDurationMs &&
      gapMs <= maxGapMs;

    if (canMerge) {
      grouped[grouped.length - 1] = {
        ...current,
        text: `${current.text.trim()} ${text}`,
        startMs: Math.min(current.startMs, seg.startMs),
        endMs: Math.max(current.endMs, seg.endMs),
      };
    } else {
      grouped.push({ ...seg, text });
    }
  }

  return reindexSegments(grouped);
}

/**
 * Convert Whisper timestamped chunks (or plain text fallback) into chronological
 * mini-paragraph segments (typically 2-3 sentences, up to ~50 words) suitable for
 * shadowing practice and editing.
 */
export function buildSegmentsFromWhisperOutput(
  fullText: string,
  chunks: WhisperTimestampChunk[],
  durationMs: number,
  options?: GroupSegmentsOptions,
): LessonSegment[] {
  const safeDuration = Math.max(500, Math.round(durationMs));
  const timed = normalizeChunks(chunks, safeDuration);

  // Fallback when Whisper returned text without usable timestamps
  if (timed.length === 0) {
    const trimmed = fullText.trim();
    if (trimmed.length === 0) return [];
    const sentences = segmentFrenchText(trimmed, SENTENCE_MAX_CHARS);
    const totalChars = Math.max(
      1,
      sentences.reduce((sum, s) => sum + s.text.length, 0),
    );
    let cursorMs = 0;
    const built: LessonSegment[] = sentences.map((s, idx) => {
      const share = (s.text.length / totalChars) * safeDuration;
      const startMs = cursorMs;
      const endMs =
        idx === sentences.length - 1
          ? safeDuration
          : Math.min(safeDuration, Math.max(startMs + 300, Math.round(startMs + share)));
      cursorMs = endMs;
      return {
        id: createClientId('seg'),
        order: idx,
        text: s.text,
        startMs,
        endMs,
      };
    });
    return groupSegmentsIntoParagraphs(clampNonOverlapping(built, safeDuration), options);
  }

  // Split multi-sentence chunks on sentence boundaries without breaking mid-clause,
  // allocate timestamps proportionally, then regroup into mini-paragraphs up to 50 words.
  const atomicSegments: LessonSegment[] = [];
  for (const chunk of timed) {
    const sentences = segmentFrenchText(chunk.text, SENTENCE_MAX_CHARS);
    if (sentences.length <= 1) {
      atomicSegments.push({
        id: createClientId('seg'),
        order: atomicSegments.length,
        text: chunk.text,
        startMs: chunk.startMs,
        endMs: chunk.endMs,
      });
      continue;
    }

    const totalChars = Math.max(
      1,
      sentences.reduce((sum, s) => sum + s.text.length, 0),
    );
    const chunkDuration = chunk.endMs - chunk.startMs;
    let cursorMs = chunk.startMs;

    for (let i = 0; i < sentences.length; i += 1) {
      const sentence = sentences[i];
      if (!sentence) continue;
      const startMs = cursorMs;
      const endMs =
        i === sentences.length - 1
          ? chunk.endMs
          : Math.min(
              chunk.endMs,
              Math.max(
                startMs + 200,
                Math.round(startMs + (sentence.text.length / totalChars) * chunkDuration),
              ),
            );
      cursorMs = endMs;
      atomicSegments.push({
        id: createClientId('seg'),
        order: atomicSegments.length,
        text: sentence.text,
        startMs,
        endMs,
      });
    }
  }

  return groupSegmentsIntoParagraphs(clampNonOverlapping(atomicSegments, safeDuration), options);
}

function clampNonOverlapping(
  segments: LessonSegment[],
  durationMs: number,
): LessonSegment[] {
  const cleaned: LessonSegment[] = [];
  let prevEndMs = 0;

  for (const seg of segments) {
    const text = seg.text.trim();
    if (!text) continue;
    const startMs = Math.max(prevEndMs, Math.min(durationMs - 150, Math.round(seg.startMs)));
    const endMs = Math.max(startMs + 150, Math.min(durationMs, Math.round(seg.endMs)));
    if (endMs <= startMs || startMs >= durationMs) continue;
    cleaned.push({
      ...seg,
      text,
      startMs,
      endMs,
    });
    prevEndMs = endMs;
  }

  return reindexSegments(cleaned);
}
