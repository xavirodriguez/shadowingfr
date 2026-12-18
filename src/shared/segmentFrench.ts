import { normalizeFrenchForSpeech } from './normalizeFrench.ts';

export interface RawSegment {
  order: number;
  paragraphIndex: number;
  text: string;
  normalizedText: string;
  startChar: number;
  endChar: number;
}

const ABBREV_ENDINGS = [
  'm.',
  'mm.',
  'mme.',
  'mlle.',
  'dr.',
  'prof.',
  'st.',
  'ste.',
  'etc.',
  'p.',
  'chap.',
  'av.',
  'bd.',
  'tél.',
  'env.',
  'ex.',
  'cf.',
];

function countSegWords(text: string): number {
  return text
    .trim()
    .split(/\s+/)
    .filter((t) => /[\p{L}\p{N}]/u.test(t)).length;
}

function endsWithAbbreviation(prefix: string): boolean {
  const trimmed = prefix.trimEnd().toLowerCase();
  return ABBREV_ENDINGS.some((abbr) => {
    if (!trimmed.endsWith(abbr)) return false;
    const beforeIdx = trimmed.length - abbr.length - 1;
    if (beforeIdx < 0) return true;
    const beforeChar = trimmed[beforeIdx] ?? '';
    return !/[\p{L}\p{N}]/u.test(beforeChar);
  });
}

function findNextNonSpace(str: string, start: number): number {
  let idx = start;
  while (idx < str.length && /\s/.test(str[idx] ?? '')) {
    idx += 1;
  }
  return idx;
}

function splitParagraphIntoSentences(
  paragraph: string,
  paragraphStart: number,
): Array<{ startChar: number; endChar: number; text: string }> {
  const spans: Array<{ startChar: number; endChar: number; text: string }> = [];
  let inGuillemets = false;
  let sentenceStart = 0;

  // Skip leading whitespace
  sentenceStart = findNextNonSpace(paragraph, 0);
  if (sentenceStart >= paragraph.length) {
    return spans;
  }

  for (let i = sentenceStart; i < paragraph.length; i += 1) {
    const ch = paragraph[i] ?? '';

    if (ch === '«') {
      inGuillemets = true;
      continue;
    }
    if (ch === '»') {
      inGuillemets = false;
      // If previous non-space before » was sentence-ending (. ! ? …) and next non-space starts uppercase/quote
      const beforeClose = paragraph.slice(0, i).trimEnd();
      const lastBefore = beforeClose[beforeClose.length - 1] ?? '';
      if (lastBefore === '?' || lastBefore === '!' || lastBefore === '…' || lastBefore === '.') {
        const nextIdx = findNextNonSpace(paragraph, i + 1);
        const nextCh = paragraph[nextIdx] ?? '';
        // Dialogue attribution after ?, !, … followed by lowercase stays attached (RF-13)
        if (nextIdx < paragraph.length && !/^\p{Ll}/u.test(nextCh)) {
          const raw = paragraph.slice(sentenceStart, i + 1).trim();
          if (raw.length > 0) {
            spans.push({
              startChar: paragraphStart + sentenceStart,
              endChar: paragraphStart + sentenceStart + raw.length,
              text: raw,
            });
          }
          sentenceStart = nextIdx;
          i = nextIdx - 1;
        }
      }
      continue;
    }

    const isEllipsis3 =
      ch === '.' && paragraph[i + 1] === '.' && paragraph[i + 2] === '.';
    const isSentencePunct =
      ch === '.' || ch === '!' || ch === '?' || ch === '…';

    if (!isSentencePunct) {
      continue;
    }

    // Handle ... as a unit
    let punctEnd = i;
    if (isEllipsis3) {
      punctEnd = i + 2;
    }

    // Check decimal numbers like 12.5
    if (ch === '.' && !isEllipsis3) {
      const prev = paragraph[i - 1] ?? '';
      const next = paragraph[i + 1] ?? '';
      if (/\d/.test(prev) && /\d/.test(next)) {
        continue;
      }
      // Check abbreviations
      if (endsWithAbbreviation(paragraph.slice(sentenceStart, i + 1))) {
        continue;
      }
    }

    // Look ahead past optional closing quote/paren
    let closeEnd = punctEnd;
    const afterPunct = findNextNonSpace(paragraph, punctEnd + 1);
    const afterCh = paragraph[afterPunct] ?? '';

    if (afterCh === '»' || afterCh === '"' || afterCh === ')') {
      // If we're closing guillemets, wait for the '»' handler above unless inside parens
      if (afterCh === '»') {
        i = punctEnd;
        continue;
      }
      closeEnd = afterPunct;
    }

    // Inside guillemets, do not split on ? ! … . unless followed by closing guillemet
    if (inGuillemets) {
      i = punctEnd;
      continue;
    }

    const nextContentIdx = findNextNonSpace(paragraph, closeEnd + 1);
    const nextChar = paragraph[nextContentIdx] ?? '';

    // RF-13: Dialogue attribution after ?, !, … followed by lowercase stays in the same sentence
    if ((ch === '?' || ch === '!' || ch === '…' || isEllipsis3) && /^\p{Ll}/u.test(nextChar)) {
      i = punctEnd;
      continue;
    }

    // Must be followed by whitespace/end-of-paragraph (avoid splitting domains or acronyms like e.g.)
    const immediateNext = paragraph[closeEnd + 1] ?? '';
    if (closeEnd + 1 < paragraph.length && !/\s/.test(immediateNext)) {
      i = punctEnd;
      continue;
    }

    const sliceRaw = paragraph.slice(sentenceStart, closeEnd + 1);
    const trimmedStartOffset = sliceRaw.length - sliceRaw.trimStart().length;
    const trimmedText = sliceRaw.trim();
    if (trimmedText.length > 0) {
      const absStart = paragraphStart + sentenceStart + trimmedStartOffset;
      spans.push({
        startChar: absStart,
        endChar: absStart + trimmedText.length,
        text: trimmedText,
      });
    }

    sentenceStart = nextContentIdx;
    i = Math.max(punctEnd, nextContentIdx - 1);
  }

  if (sentenceStart < paragraph.length) {
    const tail = paragraph.slice(sentenceStart);
    const leadOffset = tail.length - tail.trimStart().length;
    const trimmed = tail.trim();
    if (trimmed.length > 0) {
      const absStart = paragraphStart + sentenceStart + leadOffset;
      spans.push({
        startChar: absStart,
        endChar: absStart + trimmed.length,
        text: trimmed,
      });
    }
  }

  return spans;
}

function splitLongSentenceIntoBreathGroups(
  span: { startChar: number; endChar: number; text: string },
  maxRepeatChars: number,
): Array<{ startChar: number; endChar: number; text: string }> {
  if (span.text.length <= maxRepeatChars) {
    return [span];
  }

  // Find valid split positions after ';', ':', or ',' outside guillemets
  const candidateBreaks: Array<{ index: number; priority: number }> = [];
  let inQuotes = false;

  for (let i = 0; i < span.text.length; i += 1) {
    const ch = span.text[i] ?? '';
    if (ch === '«') {
      inQuotes = true;
      continue;
    }
    if (ch === '»') {
      inQuotes = false;
      continue;
    }
    if (inQuotes) continue;

    if (ch === ';' || ch === ':' || ch === ',') {
      // Do not split decimal commas like 12,5
      const prev = span.text[i - 1] ?? '';
      const next = span.text[i + 1] ?? '';
      if (ch === ',' && /\d/.test(prev) && /\d/.test(next)) {
        continue;
      }
      const priority = ch === ';' ? 3 : ch === ':' ? 2 : 1;
      candidateBreaks.push({ index: i + 1, priority });
    }
  }

  if (candidateBreaks.length === 0) {
    return [span];
  }

  // Greedy balanced split targeting chunks <= maxRepeatChars
  const results: Array<{ startChar: number; endChar: number; text: string }> = [];
  let cursor = 0;

  while (cursor < span.text.length) {
    const remaining = span.text.slice(cursor).trimStart();
    const leadWs = span.text.slice(cursor).length - remaining.length;
    const chunkStart = cursor + leadWs;

    if (remaining.length <= maxRepeatChars) {
      const trimmed = remaining.trimEnd();
      if (trimmed.length > 0) {
        results.push({
          startChar: span.startChar + chunkStart,
          endChar: span.startChar + chunkStart + trimmed.length,
          text: trimmed,
        });
      }
      break;
    }

    // Target balanced split if remaining <= 2 * maxRepeatChars, else fit as much as <= maxRepeatChars
    const targetLimit =
      remaining.length <= maxRepeatChars * 1.9
        ? Math.ceil(remaining.length / 2) + 12
        : maxRepeatChars;

    const validWithinMax = candidateBreaks.filter((b) => {
      const len = b.index - chunkStart;
      return len >= 15 && len <= maxRepeatChars;
    });

    let chosen: { index: number; priority: number } | undefined;

    if (validWithinMax.length > 0) {
      // Score by closeness to targetLimit and punctuation priority (; > : > ,)
      chosen = validWithinMax.reduce((best, curr) => {
        const bestDist = Math.abs(best.index - chunkStart - targetLimit) - best.priority * 10;
        const currDist = Math.abs(curr.index - chunkStart - targetLimit) - curr.priority * 10;
        return currDist < bestDist ? curr : best;
      });
    } else {
      // No break within maxRepeatChars; take the earliest valid break after chunkStart
      chosen = candidateBreaks.find((b) => b.index - chunkStart >= 15);
    }

    if (!chosen) {
      const trimmed = remaining.trimEnd();
      if (trimmed.length > 0) {
        results.push({
          startChar: span.startChar + chunkStart,
          endChar: span.startChar + chunkStart + trimmed.length,
          text: trimmed,
        });
      }
      break;
    }

    const pieceRaw = span.text.slice(chunkStart, chosen.index);
    const pieceTrimmed = pieceRaw.trimEnd();
    if (pieceTrimmed.length > 0) {
      results.push({
        startChar: span.startChar + chunkStart,
        endChar: span.startChar + chunkStart + pieceTrimmed.length,
        text: pieceTrimmed,
      });
    }
    cursor = findNextNonSpace(span.text, chosen.index);
  }

  return results.length > 0 ? results : [span];
}

export function segmentFrenchText(
  sourceText: string,
  maxRepeatChars = 120,
): RawSegment[] {
  const segments: RawSegment[] = [];

  // Split into paragraphs while tracking exact character offsets in sourceText
  const paragraphMatches: Array<{ text: string; start: number }> = [];
  const paraRegex = /[^\r\n]+(?:\r?\n(?![\r\n])[^\r\n]+)*/g;
  // Actually preserve blank-line paragraphs: split on \n+ or double newline?
  // Standard paragraph split: one or more newlines separates paragraphs if blank line, or each non-empty line block.
  // Let's treat each non-empty line / newline-delimited block as a paragraph (or blank-line-separated blocks).
  // Using single newline blocks works cleanly for both prose and dialogue lines.
  const lineRegex = /[^\r\n]+/g;
  let match: RegExpExecArray | null = lineRegex.exec(sourceText);
  while (match !== null) {
    if (match[0].trim().length > 0) {
      paragraphMatches.push({ text: match[0], start: match.index });
    }
    match = lineRegex.exec(sourceText);
  }

  for (let pIdx = 0; pIdx < paragraphMatches.length; pIdx += 1) {
    const para = paragraphMatches[pIdx];
    if (!para) continue;

    const sentences = splitParagraphIntoSentences(para.text, para.start);
    const expanded: Array<{ startChar: number; endChar: number; text: string }> = [];

    for (const sentence of sentences) {
      const parts = splitLongSentenceIntoBreathGroups(sentence, maxRepeatChars);
      expanded.push(...parts);
    }

    // RF-15: Merge segments with < 3 words into a neighbor in the same paragraph
    const merged: Array<{ startChar: number; endChar: number; text: string }> = [];
    for (let i = 0; i < expanded.length; i += 1) {
      const current = expanded[i];
      if (!current) continue;

      if (countSegWords(current.text) < 3 && expanded.length > 1) {
        const prev = merged[merged.length - 1];
        const next = expanded[i + 1];

        if (prev && (!next || prev.text.length <= next.text.length)) {
          const combinedStart = prev.startChar;
          const combinedEnd = current.endChar;
          const combinedText = sourceText.slice(combinedStart, combinedEnd);
          merged[merged.length - 1] = {
            startChar: combinedStart,
            endChar: combinedEnd,
            text: combinedText,
          };
          continue;
        }

        if (next) {
          const combinedStart = current.startChar;
          const combinedEnd = next.endChar;
          expanded[i + 1] = {
            startChar: combinedStart,
            endChar: combinedEnd,
            text: sourceText.slice(combinedStart, combinedEnd),
          };
          continue;
        }
      }

      merged.push(current);
    }

    for (const seg of merged) {
      const order = segments.length;
      segments.push({
        order,
        paragraphIndex: pIdx,
        text: seg.text,
        normalizedText: normalizeFrenchForSpeech(seg.text),
        startChar: seg.startChar,
        endChar: seg.endChar,
      });
    }
  }

  return segments;
}
