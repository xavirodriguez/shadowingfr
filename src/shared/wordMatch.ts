export type WordDiffStatus = 'matched' | 'missed' | 'substituted';

export interface EvaluatedWord {
  display: string;
  normalized: string;
  status: WordDiffStatus;
  heard?: string;
}

export interface WordMatchEvaluation {
  passed: boolean;
  matchRatio: number;
  threshold: number;
  matchedCount: number;
  totalCount: number;
  transcript: string;
  words: EvaluatedWord[];
  missedWords: string[];
}

export function normalizeFrenchWord(word: string): string {
  return word
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .replace(/[^\p{L}\p{N}]/gu, '');
}

interface RawToken {
  display: string;
  normalized: string;
}

function tokenizeDisplayWords(text: string): RawToken[] {
  // Split on whitespace, punctuation, and hyphens so French compounds (e.g. allez-vous)
  // align cleanly even when Whisper emits separate words.
  const chunks = text
    .replace(/[«»""„‟()[\]{},;:!?.…—–\-]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter((c) => c.length > 0);

  const tokens: RawToken[] = [];
  for (const chunk of chunks) {
    // Split French elisions & apostrophe compounds (e.g. l'intelligence, aujourd'hui)
    const parts = chunk.split(/(?<=['’])|(?=['’])/u);
    if (parts.length > 1) {
      let currentDisplay = '';
      for (const part of parts) {
        if (part === "'" || part === '’') {
          currentDisplay += part;
          continue;
        }
        const display = `${currentDisplay}${part}`;
        currentDisplay = '';
        const norm = normalizeFrenchWord(display);
        if (norm.length > 0) {
          tokens.push({ display, normalized: norm });
        }
      }
      continue;
    }
    const norm = normalizeFrenchWord(chunk);
    if (norm.length > 0) {
      tokens.push({ display: chunk, normalized: norm });
    }
  }
  return tokens;
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;

  let prev = new Array<number>(n + 1);
  let curr = new Array<number>(n + 1);
  for (let j = 0; j <= n; j += 1) prev[j] = j;

  for (let i = 1; i <= m; i += 1) {
    curr[0] = i;
    const chA = a[i - 1];
    for (let j = 1; j <= n; j += 1) {
      const chB = b[j - 1];
      const cost = chA === chB ? 0 : 1;
      const del = (prev[j] ?? 0) + 1;
      const ins = (curr[j - 1] ?? 0) + 1;
      const sub = (prev[j - 1] ?? 0) + cost;
      curr[j] = Math.min(del, ins, sub);
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[n] ?? Math.max(m, n);
}

export function isSoftWordMatch(targetNorm: string, spokenNorm: string): boolean {
  if (!targetNorm || !spokenNorm) return false;
  if (targetNorm === spokenNorm) return true;

  // Common silent French final-letter / plural tolerance for Whisper
  if (
    targetNorm.length >= 3 &&
    spokenNorm.length >= 3 &&
    (targetNorm === `${spokenNorm}s` ||
      spokenNorm === `${targetNorm}s` ||
      targetNorm === `${spokenNorm}e` ||
      spokenNorm === `${targetNorm}e` ||
      targetNorm === `${spokenNorm}es` ||
      spokenNorm === `${targetNorm}es`)
  ) {
    return true;
  }

  const maxLen = Math.max(targetNorm.length, spokenNorm.length);
  if (maxLen <= 2) return false;
  const dist = levenshtein(targetNorm, spokenNorm);
  if (maxLen <= 6) return dist <= 1;
  return dist <= 2;
}

/**
 * Evaluate how closely a local Whisper French transcript matches the target sentence.
 * Uses monotonic Needleman-Wunsch alignment with soft French normalization.
 */
export function evaluateTranscriptMatch(
  targetText: string,
  transcript: string,
  threshold = 0.7,
): WordMatchEvaluation {
  const clampedThreshold = Math.max(0.3, Math.min(1, threshold));
  const targetTokens = tokenizeDisplayWords(targetText);
  const spokenTokens = tokenizeDisplayWords(transcript);

  if (targetTokens.length === 0) {
    return {
      passed: true,
      matchRatio: 1,
      threshold: clampedThreshold,
      matchedCount: 0,
      totalCount: 0,
      transcript: transcript.trim(),
      words: [],
      missedWords: [],
    };
  }

  if (spokenTokens.length === 0) {
    const words: EvaluatedWord[] = targetTokens.map((t) => ({
      display: t.display,
      normalized: t.normalized,
      status: 'missed',
    }));
    return {
      passed: false,
      matchRatio: 0,
      threshold: clampedThreshold,
      matchedCount: 0,
      totalCount: targetTokens.length,
      transcript: transcript.trim(),
      words,
      missedWords: targetTokens.map((t) => t.display),
    };
  }

  const m = targetTokens.length;
  const n = spokenTokens.length;

  // DP scoring: match (+3), soft match (+2), substitution (-1), gap (-1)
  const dp: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  const bt: number[][] = Array.from({ length: m + 1 }, () => new Array<number>(n + 1).fill(0));
  // bt codes: 1 = diag (align), 2 = up (target missed), 3 = left (extra spoken word)

  for (let i = 1; i <= m; i += 1) {
    dp[i]![0] = -i;
    bt[i]![0] = 2;
  }
  for (let j = 1; j <= n; j += 1) {
    dp[0]![j] = -j;
    bt[0]![j] = 3;
  }

  for (let i = 1; i <= m; i += 1) {
    const tNorm = targetTokens[i - 1]!.normalized;
    for (let j = 1; j <= n; j += 1) {
      const sNorm = spokenTokens[j - 1]!.normalized;
      const exact = tNorm === sNorm;
      const soft = !exact && isSoftWordMatch(tNorm, sNorm);
      const diagScore = (dp[i - 1]![j - 1] ?? 0) + (exact ? 3 : soft ? 2 : -1);
      const upScore = (dp[i - 1]![j] ?? 0) - 1;
      const leftScore = (dp[i]![j - 1] ?? 0) - 1;

      let best = diagScore;
      let dir = 1;
      if (upScore > best) {
        best = upScore;
        dir = 2;
      }
      if (leftScore > best) {
        best = leftScore;
        dir = 3;
      }
      dp[i]![j] = best;
      bt[i]![j] = dir;
    }
  }

  const aligned: EvaluatedWord[] = new Array<EvaluatedWord>(m);
  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    const dir = bt[i]?.[j] ?? 0;
    if (i > 0 && j > 0 && dir === 1) {
      const tTok = targetTokens[i - 1]!;
      const sTok = spokenTokens[j - 1]!;
      const matched = isSoftWordMatch(tTok.normalized, sTok.normalized);
      aligned[i - 1] = {
        display: tTok.display,
        normalized: tTok.normalized,
        status: matched ? 'matched' : 'substituted',
        heard: sTok.display,
      };
      i -= 1;
      j -= 1;
    } else if (i > 0 && (j === 0 || dir === 2)) {
      const tTok = targetTokens[i - 1]!;
      aligned[i - 1] = {
        display: tTok.display,
        normalized: tTok.normalized,
        status: 'missed',
      };
      i -= 1;
    } else {
      j -= 1;
    }
  }

  const matchedCount = aligned.filter((w) => w.status === 'matched').length;
  const matchRatio = matchedCount / m;
  const missedWords = aligned
    .filter((w) => w.status !== 'matched')
    .map((w) => w.display);

  return {
    passed: matchRatio >= clampedThreshold,
    matchRatio,
    threshold: clampedThreshold,
    matchedCount,
    totalCount: m,
    transcript: transcript.trim(),
    words: aligned,
    missedWords,
  };
}
