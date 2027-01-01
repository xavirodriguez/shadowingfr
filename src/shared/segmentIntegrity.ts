import {
  createClientId,
  type Lesson,
  type LessonProgressStatus,
  type LessonSegment,
} from './shadowingTypes.ts';

export interface SegmentValidationResult {
  valid: boolean;
  globalErrors: string[];
  bySegmentId: Record<string, string[]>;
}

export interface LessonProgressSummary {
  practicedCount: number;
  pendingCount: number;
  totalCount: number;
  percent: number;
  status: LessonProgressStatus;
}

export function formatDuration(ms: number): string {
  const safeMs = Math.max(0, Number.isFinite(ms) ? ms : 0);
  const totalSec = Math.floor(safeMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatTimestamp(ms: number): string {
  const safeMs = Math.max(0, Number.isFinite(ms) ? ms : 0);
  const totalSec = Math.floor(safeMs / 1000);
  const tenths = Math.floor((safeMs % 1000) / 100);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 o';
  if (bytes < 1024) return `${Math.round(bytes)} o`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} Ko`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} Mo`;
}

export function reindexSegments(segments: LessonSegment[]): LessonSegment[] {
  return segments.map((seg, index) => ({
    ...seg,
    order: index,
  }));
}

export function buildTranscriptFromSegments(segments: LessonSegment[]): string {
  return segments
    .map((seg) => seg.text.trim())
    .filter((t) => t.length > 0)
    .join(' ');
}

export function validateSegments(
  segments: LessonSegment[],
  durationMs: number,
): SegmentValidationResult {
  const globalErrors: string[] = [];
  const bySegmentId: Record<string, string[]> = {};

  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    globalErrors.push('La durée de l’audio doit être supérieure à 0.');
  }

  if (segments.length === 0) {
    globalErrors.push('Ajoutez au moins une phrase valide pour enregistrer la leçon.');
  }

  const pushErr = (id: string, msg: string) => {
    const list = bySegmentId[id] ?? [];
    list.push(msg);
    bySegmentId[id] = list;
  };

  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (!seg) continue;

    if (seg.text.trim().length === 0) {
      pushErr(seg.id, 'Le texte de la phrase ne peut pas être vide.');
    }

    if (!Number.isFinite(seg.startMs) || !Number.isFinite(seg.endMs)) {
      pushErr(seg.id, 'Les bornes temporelles doivent être des nombres valides.');
      continue;
    }

    if (seg.startMs < 0) {
      pushErr(seg.id, 'Le début doit être supérieur ou égal à 0 s.');
    }

    if (durationMs > 0 && seg.endMs > durationMs + 50) {
      pushErr(
        seg.id,
        `La fin dépasse la durée de l’audio (${formatTimestamp(durationMs)}).`,
      );
    }

    if (seg.startMs >= seg.endMs) {
      pushErr(seg.id, 'Le début doit être strictement antérieur à la fin.');
    } else if (seg.endMs - seg.startMs < 150) {
      pushErr(seg.id, 'La durée minimale d’un segment est de 0,15 s.');
    }

    if (i > 0) {
      const prev = segments[i - 1];
      if (prev && Number.isFinite(prev.endMs)) {
        if (seg.startMs < prev.startMs) {
          pushErr(seg.id, 'L’ordre chronologique n’est pas respecté.');
        } else if (seg.startMs < prev.endMs) {
          pushErr(
            seg.id,
            `Chevauchement avec le segment ${i} (fin à ${formatTimestamp(prev.endMs)}).`,
          );
        }
      }
    }
  }

  const hasSegErrors = Object.keys(bySegmentId).length > 0;
  return {
    valid: globalErrors.length === 0 && !hasSegErrors,
    globalErrors,
    bySegmentId,
  };
}

export function splitSegmentAtTime(
  segments: LessonSegment[],
  segmentId: string,
  preferredSplitMs?: number,
): LessonSegment[] {
  const index = segments.findIndex((s) => s.id === segmentId);
  if (index < 0) return segments;
  const target = segments[index];
  if (!target) return segments;

  const duration = target.endMs - target.startMs;
  if (duration < 400) return segments;

  const minSplit = target.startMs + 200;
  const maxSplit = target.endMs - 200;
  const splitMs = Math.round(
    preferredSplitMs !== undefined && preferredSplitMs > minSplit && preferredSplitMs < maxSplit
      ? preferredSplitMs
      : target.startMs + duration / 2,
  );

  const words = target.text
    .trim()
    .split(/\s+/)
    .filter((w) => w.length > 0);

  let leftText = target.text.trim();
  let rightText = target.text.trim();
  if (words.length >= 2) {
    const ratio = (splitMs - target.startMs) / duration;
    const splitWordIdx = Math.max(
      1,
      Math.min(words.length - 1, Math.round(words.length * ratio)),
    );
    leftText = words.slice(0, splitWordIdx).join(' ');
    rightText = words.slice(splitWordIdx).join(' ');
  } else {
    const midChar = Math.max(1, Math.floor(target.text.trim().length / 2));
    leftText = target.text.trim().slice(0, midChar).trim();
    rightText = target.text.trim().slice(midChar).trim() || leftText;
  }

  const first: LessonSegment = {
    id: target.id,
    order: index,
    text: leftText,
    startMs: target.startMs,
    endMs: splitMs,
  };

  const second: LessonSegment = {
    id: createClientId('seg'),
    order: index + 1,
    text: rightText,
    startMs: splitMs,
    endMs: target.endMs,
  };

  const next = [...segments.slice(0, index), first, second, ...segments.slice(index + 1)];
  return reindexSegments(next);
}

export function mergeSegmentWithNext(
  segments: LessonSegment[],
  segmentId: string,
): LessonSegment[] {
  const index = segments.findIndex((s) => s.id === segmentId);
  if (index < 0 || index >= segments.length - 1) return segments;
  const current = segments[index];
  const following = segments[index + 1];
  if (!current || !following) return segments;

  const mergedText = [current.text.trim(), following.text.trim()]
    .filter((t) => t.length > 0)
    .join(' ');

  const merged: LessonSegment = {
    id: current.id,
    order: index,
    text: mergedText,
    startMs: Math.min(current.startMs, following.startMs),
    endMs: Math.max(current.endMs, following.endMs),
  };

  const next = [...segments.slice(0, index), merged, ...segments.slice(index + 2)];
  return reindexSegments(next);
}

export function removeSegmentById(
  segments: LessonSegment[],
  segmentId: string,
): LessonSegment[] {
  const next = segments.filter((s) => s.id !== segmentId);
  return reindexSegments(next);
}

export function computeLessonProgress(lesson: Pick<Lesson, 'segments' | 'segmentStates'>): LessonProgressSummary {
  const totalCount = lesson.segments.length;
  if (totalCount === 0) {
    return {
      practicedCount: 0,
      pendingCount: 0,
      totalCount: 0,
      percent: 0,
      status: 'not_started',
    };
  }

  let practicedCount = 0;
  for (const seg of lesson.segments) {
    if (lesson.segmentStates[seg.id] === 'practiced') {
      practicedCount += 1;
    }
  }
  const pendingCount = totalCount - practicedCount;
  const percent = Math.round((practicedCount / totalCount) * 100);
  const status: LessonProgressStatus =
    practicedCount === 0
      ? 'not_started'
      : practicedCount >= totalCount
        ? 'completed'
        : 'in_progress';

  return {
    practicedCount,
    pendingCount,
    totalCount,
    percent,
    status,
  };
}

export function syncSegmentStates(
  segments: LessonSegment[],
  previousStates: Record<string, 'pending' | 'practiced'>,
): Record<string, 'pending' | 'practiced'> {
  const next: Record<string, 'pending' | 'practiced'> = {};
  for (const seg of segments) {
    next[seg.id] = previousStates[seg.id] === 'practiced' ? 'practiced' : 'pending';
  }
  return next;
}
