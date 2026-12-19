import {
  countWords,
  MAX_CHARS,
  MAX_WORDS,
  MIN_WORDS,
  validateSourceText,
} from '../shared/validation.ts';
import type { RawSourcePassage } from './textSource.ts';

const IGNORED_SECTION_RE =
  /^(?:notes et références|références|voir aussi|bibliographie|liens externes|articles connexes|annexes|notes|sources|ouvrages|filmographie|discographie|galerie)$/i;

const IPA_OR_PRON_PAREN_RE =
  /\((?:[^()]*[ɑɛɔəʃʒʁɲŋˈːθðɪʊʌæœ̃][^()]*|(?:écouter|prononciation|API)\s*:?[^()]*)\)/gi;

const CITATION_GROUP_RE =
  /\[(?:\d+|note\s*\d+|alpha\s*\d+|N\s*\d+|réf\.?\s*(?:nécessaire|souhaitée|à confirmer|insuffisante)?|pas clair|Quoi\s*\?|source insuffisante|pourquoi\s*\?|Combien\s*\?|[a-z])\](?:\s*,\s*\[(?:\d+|note\s*\d+|alpha\s*\d+|N\s*\d+|réf\.?\s*(?:nécessaire|souhaitée|à confirmer|insuffisante)?|pas clair|Quoi\s*\?|source insuffisante|pourquoi\s*\?|Combien\s*\?|[a-z])\])*/gi;

const CODE_OR_MATH_RE =
  /(?:\{\s*[\w"']|=>|::|<\/\w+>|\\frac|\\sum|\\int|\\mathbb|\bdef\s+\w+\s*\(|\bfunction\s+\w+\s*\(|\bpublic\s+static\b|\bSELECT\s+\*|\bimport\s+[\w{}]+\s+from\b)/;

const LIST_PREFIX_RE = /^(?:[-*•◦▪‣]|\d+[.)]|[a-z]\))\s+/i;

export function cleanWikipediaParagraph(raw: string): string {
  let text = raw;

  // Strip citation markers [1], [1],[réf. nécessaire], etc.
  text = text.replace(CITATION_GROUP_RE, '');

  // Strip pronunciation / IPA parentheticals
  text = text.replace(IPA_OR_PRON_PAREN_RE, '');

  // Strip leftover empty parentheses or brackets
  text = text.replace(/\(\s*[;,:]*\s*\)/g, '');
  text = text.replace(/\[\s*\]/g, '');

  // Normalize non-breaking spaces and repeated horizontal spaces
  text = text.replace(/\u00A0/g, ' ');
  text = text.replace(/\s+([,.;:!?])/g, '$1');
  text = text.replace(/([«])\s+/g, '$1 ');
  text = text.replace(/\s+([»])/g, ' $1');
  text = text.replace(/[ \t]{2,}/g, ' ').trim();

  return text;
}

export function isNarrativeParagraph(cleaned: string): boolean {
  if (cleaned.length < 40) return false;
  if (LIST_PREFIX_RE.test(cleaned)) return false;
  if (CODE_OR_MATH_RE.test(cleaned)) return false;

  // Reject table-like lines or symbol-heavy formula lines
  if (cleaned.includes('|') || cleaned.includes('\t')) return false;

  const letters = (cleaned.match(/\p{L}/gu) ?? []).length;
  const ratio = letters / Math.max(cleaned.length, 1);
  if (ratio < 0.55) return false;

  // Must look like at least one complete sentence ending in punctuation
  if (!/[.!?…»]$/.test(cleaned)) return false;

  return true;
}

export function parseWikipediaSections(
  extract: string,
): Array<{ title: string; body: string }> {
  const lines = extract.split(/\r?\n/);
  const sections: Array<{ title: string; body: string }> = [];

  let currentTitle = 'Introduction';
  let currentLines: string[] = [];

  const flush = () => {
    const body = currentLines.join('\n').trim();
    if (body.length > 0 && !IGNORED_SECTION_RE.test(currentTitle)) {
      sections.push({ title: currentTitle, body });
    }
    currentLines = [];
  };

  for (const line of lines) {
    const headingMatch = /^={2,5}\s*(.+?)\s*={2,5}$/.exec(line.trim());
    if (headingMatch) {
      flush();
      currentTitle = headingMatch[1]?.trim() || 'Section';
    } else {
      currentLines.push(line);
    }
  }
  flush();

  return sections;
}

export const TARGET_PASSAGE_MIN_WORDS = 600;
export const TARGET_PASSAGE_MAX_WORDS = 950;

export function extractCleanPassages(extract: string): RawSourcePassage[] {
  const sections = parseWikipediaSections(extract);
  const passages: RawSourcePassage[] = [];

  for (const section of sections) {
    const rawParas = section.body
      .split(/\n{1,}/)
      .map((p) => p.trim())
      .filter((p) => p.length > 0);

    const cleanParas: string[] = [];
    for (const raw of rawParas) {
      if (LIST_PREFIX_RE.test(raw)) continue;
      const cleaned = cleanWikipediaParagraph(raw);
      if (!isNarrativeParagraph(cleaned)) continue;
      cleanParas.push(cleaned);
    }

    if (cleanParas.length === 0) continue;

    // Validate full section or a window so even shorter sections can be combined later
    const joinedAll = cleanParas.join('\n');
    if (countWords(joinedAll) < 20) continue;

    // If it's the only section or long enough, keep cleaned paragraphs available for combination
    passages.push({
      sectionTitle: section.title,
      paragraphs: cleanParas,
      cleanedFullSection: joinedAll,
    });
  }

  // Only return passages if their combined verbatim text can form a valid 50..MAX_WORDS session
  const combined = buildCombinedPassage(passages);
  if (!combined) {
    return [];
  }

  return passages;
}

export function buildCombinedPassage(
  passages: RawSourcePassage[],
): RawSourcePassage | null {
  if (passages.length === 0) return null;

  // Put Introduction first if present, preserving original order for subsequent sections
  const introIdx = passages.findIndex((p) => p.sectionTitle === 'Introduction');
  const ordered =
    introIdx > 0
      ? [
          passages[introIdx]!,
          ...passages.filter((_, i) => i !== introIdx),
        ]
      : passages;

  const combinedParagraphs: string[] = [];
  const usedSections: string[] = [];
  let words = 0;
  let chars = 0;

  for (const sec of ordered) {
    let tookFromSection = false;
    for (const para of sec.paragraphs) {
      const pWords = countWords(para);
      const nextChars = chars + (combinedParagraphs.length > 0 ? 1 : 0) + para.length;

      if (words + pWords > MAX_WORDS || nextChars > MAX_CHARS) {
        break;
      }

      if (words >= TARGET_PASSAGE_MIN_WORDS && words + pWords > TARGET_PASSAGE_MAX_WORDS) {
        break;
      }

      combinedParagraphs.push(para);
      words += pWords;
      chars = nextChars;
      tookFromSection = true;

      if (words >= TARGET_PASSAGE_MAX_WORDS) {
        break;
      }
    }

    if (tookFromSection) {
      usedSections.push(sec.sectionTitle);
    }

    if (words >= TARGET_PASSAGE_MIN_WORDS) {
      break;
    }
  }

  if (combinedParagraphs.length === 0) return null;
  const joined = combinedParagraphs.join('\n');
  const validation = validateSourceText(joined);
  if (!validation.valid) return null;

  let sectionLabel = usedSections[0] ?? 'Introduction';
  if (usedSections.length === 2) {
    sectionLabel = `${usedSections[0]} + ${usedSections[1]}`;
  } else if (usedSections.length > 2) {
    sectionLabel = `${usedSections[0]} + ${usedSections.length - 1} sections`;
  }

  return {
    sectionTitle: sectionLabel,
    paragraphs: combinedParagraphs,
    cleanedFullSection: joined,
  };
}

export function selectBestParagraphWindow(paragraphs: string[]): string[] {
  if (paragraphs.length === 0) return [];

  const chosen: string[] = [];
  let words = 0;
  let chars = 0;

  for (const para of paragraphs) {
    const pWords = countWords(para);
    const nextChars = chars + (chosen.length > 0 ? 1 : 0) + para.length;

    if (words === 0 && (pWords > MAX_WORDS || nextChars > MAX_CHARS)) {
      break;
    }

    if (words + pWords > MAX_WORDS || nextChars > MAX_CHARS) {
      break;
    }

    if (words >= TARGET_PASSAGE_MIN_WORDS && words + pWords > TARGET_PASSAGE_MAX_WORDS) {
      break;
    }

    chosen.push(para);
    words += pWords;
    chars = nextChars;

    if (words >= TARGET_PASSAGE_MAX_WORDS) {
      break;
    }
  }

  if (words < MIN_WORDS && chosen.length < paragraphs.length) {
    for (let i = chosen.length; i < paragraphs.length; i += 1) {
      const next = paragraphs[i];
      if (!next) continue;
      const nextWords = countWords(next);
      const nextChars = chars + (chosen.length > 0 ? 1 : 0) + next.length;
      if (words + nextWords > MAX_WORDS || nextChars > MAX_CHARS) break;
      chosen.push(next);
      words += nextWords;
      chars = nextChars;
      if (words >= MIN_WORDS) break;
    }
  }

  return words >= MIN_WORDS && words <= MAX_WORDS && chars <= MAX_CHARS ? chosen : [];
}

export function assembleVerbatimFromIndices(
  paragraphs: string[],
  indices: number[],
): string | null {
  if (indices.length === 0) return null;
  const uniqueSorted = Array.from(new Set(indices)).sort((a, b) => a - b);
  const picked: string[] = [];
  for (const idx of uniqueSorted) {
    const p = paragraphs[idx];
    if (p === undefined) return null;
    picked.push(p);
  }
  const combined = picked.join('\n');
  const fullSection = paragraphs.join('\n');

  // Verify every picked paragraph is an exact substring of the cleaned original
  for (const p of picked) {
    if (!fullSection.includes(p)) {
      return null;
    }
  }

  const validation = validateSourceText(combined);
  return validation.valid ? combined : null;
}
