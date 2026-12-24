import type { Segment } from '../shared/types.ts';
import { computeSegmentContentHash } from './storage.ts';

export const DEFAULT_MAX_TTS_BATCHES = 10;
const SPLIT_LARGE_PARAGRAPH_WORD_THRESHOLD = 140;

export interface TtsBatch {
  index: number;
  segments: Segment[];
  normalizedText: string;
  wordCount: number;
  charCount: number;
  contentHash: string;
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).filter((t) => /[\p{L}\p{N}]/u.test(t)).length;
}

function joinSegmentsText(segments: Segment[]): string {
  let result = '';
  for (let i = 0; i < segments.length; i += 1) {
    const seg = segments[i];
    if (!seg) continue;
    if (i > 0) {
      const prev = segments[i - 1];
      const separator = prev && prev.paragraphIndex !== seg.paragraphIndex ? '\n\n' : ' ';
      result += separator;
    }
    result += seg.normalizedText;
  }
  return result;
}

function groupByParagraph(segments: Segment[]): Segment[][] {
  const groups: Segment[][] = [];
  for (const seg of segments) {
    const last = groups[groups.length - 1];
    const lastSeg = last?.[last.length - 1];
    if (last && lastSeg && lastSeg.paragraphIndex === seg.paragraphIndex) {
      last.push(seg);
    } else {
      groups.push([seg]);
    }
  }
  return groups;
}

function groupCharCount(group: Segment[]): number {
  let total = 0;
  for (let i = 0; i < group.length; i += 1) {
    const seg = group[i];
    if (!seg) continue;
    total += seg.normalizedText.length;
    if (i > 0) total += 1;
  }
  return total;
}

function groupWordCount(group: Segment[]): number {
  let total = 0;
  for (const seg of group) {
    total += countWords(seg.normalizedText);
  }
  return total;
}

function splitGroupIntoBalancedTwo(group: Segment[]): [Segment[], Segment[]] | null {
  if (group.length < 2) return null;
  const totalChars = groupCharCount(group);
  let bestSplit = 1;
  let bestDiff = Number.POSITIVE_INFINITY;
  let running = 0;

  for (let i = 0; i < group.length - 1; i += 1) {
    const seg = group[i];
    if (!seg) continue;
    running += seg.normalizedText.length + (i > 0 ? 1 : 0);
    const diff = Math.abs(totalChars - 2 * running);
    if (diff < bestDiff) {
      bestDiff = diff;
      bestSplit = i + 1;
    }
  }

  return [group.slice(0, bestSplit), group.slice(bestSplit)];
}

/**
 * Partition contiguous groups into at most `maxBatches` balanced batches
 * using binary search on maximum batch character weight + greedy packing.
 */
function mergeGroupsToMaxBatches(groups: Segment[][], maxBatches: number): Segment[][] {
  if (groups.length <= maxBatches) {
    return groups;
  }

  const weights = groups.map((g) => Math.max(1, groupCharCount(g)));
  const maxSingle = Math.max(...weights);
  const sumWeights = weights.reduce((a, b) => a + b, 0);

  const canPack = (limit: number): boolean => {
    let used = 1;
    let current = 0;
    for (const w of weights) {
      if (current + w <= limit) {
        current += w;
      } else {
        used += 1;
        current = w;
        if (used > maxBatches) return false;
      }
    }
    return true;
  };

  let lo = maxSingle;
  let hi = sumWeights;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (canPack(mid)) {
      hi = mid;
    } else {
      lo = mid + 1;
    }
  }

  const limit = lo;
  const merged: Segment[][] = [];
  let currentGroup: Segment[] = [];
  let currentWeight = 0;

  for (let i = 0; i < groups.length; i += 1) {
    const g = groups[i];
    const w = weights[i] ?? 0;
    if (!g) continue;

    if (currentGroup.length > 0 && currentWeight + w > limit) {
      merged.push(currentGroup);
      currentGroup = [...g];
      currentWeight = w;
    } else {
      currentGroup.push(...g);
      currentWeight += w;
    }
  }
  if (currentGroup.length > 0) {
    merged.push(currentGroup);
  }

  // Final safety pass in case edge rounding left more than maxBatches
  while (merged.length > maxBatches) {
    let bestIdx = 0;
    let bestCombined = Number.POSITIVE_INFINITY;
    for (let i = 0; i < merged.length - 1; i += 1) {
      const a = merged[i];
      const b = merged[i + 1];
      if (!a || !b) continue;
      const combined = groupCharCount(a) + groupCharCount(b);
      if (combined < bestCombined) {
        bestCombined = combined;
        bestIdx = i;
      }
    }
    const left = merged[bestIdx];
    const right = merged[bestIdx + 1];
    if (!left || !right) break;
    merged.splice(bestIdx, 2, [...left, ...right]);
  }

  return merged;
}

/**
 * Group ordered sentence segments into at most `maxBatches` (default 10)
 * paragraph-aligned TTS requests.
 *
 * - Respects paragraph boundaries first.
 * - If there are more than `maxBatches` paragraphs, merges adjacent paragraphs
 *   into balanced batches so total Gemini TTS API calls never exceed `maxBatches`.
 * - If there are fewer than `maxBatches` batches and any single paragraph is very long,
 *   splits the largest paragraph at sentence boundaries (up to `maxBatches`) to keep
 *   each TTS call crisp and easy to align back into sentences.
 */
export function planTtsBatches(
  segments: Segment[],
  voice: { voiceId: string; profile: string; modelId: string },
  maxBatches = DEFAULT_MAX_TTS_BATCHES,
): TtsBatch[] {
  if (segments.length === 0) return [];
  const cap = Math.max(1, Math.floor(maxBatches));

  let groups = groupByParagraph(segments);

  if (groups.length > cap) {
    groups = mergeGroupsToMaxBatches(groups, cap);
  } else {
    // Split oversized paragraphs while staying strictly within `cap`
    while (groups.length < cap) {
      let largestIdx = -1;
      let largestWords = SPLIT_LARGE_PARAGRAPH_WORD_THRESHOLD;
      for (let i = 0; i < groups.length; i += 1) {
        const g = groups[i];
        if (!g || g.length < 2) continue;
        const words = groupWordCount(g);
        if (words > largestWords) {
          largestWords = words;
          largestIdx = i;
        }
      }
      if (largestIdx === -1) break;
      const target = groups[largestIdx];
      if (!target) break;
      const split = splitGroupIntoBalancedTwo(target);
      if (!split) break;
      groups.splice(largestIdx, 1, split[0], split[1]);
    }
  }

  return groups.map((segs, index) => {
    const normalizedText = joinSegmentsText(segs);
    const contentHash = computeSegmentContentHash({
      normalizedText,
      voiceId: voice.voiceId,
      profile: voice.profile,
      modelId: voice.modelId,
    });
    return {
      index,
      segments: segs,
      normalizedText,
      wordCount: countWords(normalizedText),
      charCount: normalizedText.length,
      contentHash,
    };
  });
}
