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

/**
 * Convert Whisper timestamped chunks (or plain text fallback) into chronological
 * sentence-level segments suitable for shadowing practice and editing.
 */
export function buildSegmentsFromWhisperOutput(
  fullText: string,
  chunks: WhisperTimestampChunk[],
  durationMs: number,
): LessonSegment[] {
  const safeDuration = Math.max(500, Math.round(durationMs));
  const timed = normalizeChunks(chunks, safeDuration);

  // Fallback when Whisper returned text without usable timestamps
  if (timed.length === 0) {
    const trimmed = fullText.trim();
    if (trimmed.length === 0) return [];
    const sentences = segmentFrenchText(trimmed, 140);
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
    return clampNonOverlapping(built, safeDuration);
  }

  // Expand each timed chunk into crisp French sentences, allocating time proportionally by character length
  const segments: LessonSegment[] = [];
  for (const chunk of timed) {
    const sentences = segmentFrenchText(chunk.text, 140);
    if (sentences.length <= 1) {
      segments.push({
        id: createClientId('seg'),
        order: segments.length,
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
      segments.push({
        id: createClientId('seg'),
        order: segments.length,
        text: sentence.text,
        startMs,
        endMs,
      });
    }
  }

  return clampNonOverlapping(segments, safeDuration);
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
