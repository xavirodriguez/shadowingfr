import type { SessionError } from './types.ts';

export const MIN_WORDS = 50;
export const MAX_WORDS = 1200;
export const MAX_CHARS = 14000;
export const MAX_TITLE_CHARS = 120;

export interface LanguageDetectionResult {
  isFrench: boolean;
  detectedOther?: 'Spanish' | 'English' | 'Unknown';
  reason?: string;
  frenchScore: number;
  spanishScore: number;
  englishScore: number;
}

export interface ValidationResult {
  valid: boolean;
  wordCount: number;
  charCount: number;
  language: LanguageDetectionResult;
  error?: SessionError;
}

const FRENCH_STOPWORDS = new Set([
  'le', 'la', 'les', 'un', 'une', 'des', 'du', 'de', 'et', 'est', 'sont',
  'dans', 'pour', 'pas', 'que', 'qui', 'avec', 'sur', 'mais', 'ou', 'où',
  'nous', 'vous', 'ils', 'elles', 'ce', 'cette', 'ces', 'au', 'aux', 'en',
  'être', 'avoir', 'tout', 'tous', 'toute', 'toutes', 'plus', 'très', 'bien',
  'aussi', 'comme', 'je', 'tu', 'il', 'elle', 'on', 'se', 'ne', 'me', 'te',
  'lui', 'leur', 'leurs', 'mon', 'ma', 'mes', 'ton', 'ta', 'tes', 'son', 'sa',
  'ses', 'notre', 'votre', 'chez', 'sans', 'sous', 'entre', 'vers', 'donc',
  'car', 'parce', 'quand', 'pendant', 'depuis', 'après', 'avant', 'toujours',
  'jamais', 'rien', 'être', 'fait', 'faire', 'dit', 'dire', 'peut', 'faut',
  'été', 'était', 'étaient', 'sera', 'ont', 'avait', 'avaient', 'suis', 'sommes',
]);

const SPANISH_STOPWORDS = new Set([
  'el', 'los', 'las', 'una', 'unos', 'unas', 'del', 'al', 'pero', 'porque',
  'como', 'para', 'con', 'sin', 'por', 'qué', 'quién', 'cómo', 'dónde',
  'cuando', 'muy', 'más', 'también', 'esto', 'esta', 'estos', 'estas', 'ese',
  'esa', 'esos', 'esas', 'son', 'está', 'están', 'tiene', 'tienen', 'hacer',
  'puede', 'pueden', 'todo', 'todos', 'toda', 'todas', 'hoy', 'ayer', 'siempre',
  'nunca', 'entre', 'sobre', 'hacia', 'hasta', 'desde', 'donde', 'quien',
  'yo', 'tú', 'él', 'ella', 'nosotros', 'ellos', 'ellas', 'mi', 'mis', 'su',
  'sus', 'nuestro', 'nuestra', 'fue', 'fueron', 'había', 'será', 'hay', 'era',
  'bueno', 'buena', 'días', 'tardes', 'noches', 'gracias', 'señor', 'señora',
]);

const ENGLISH_STOPWORDS = new Set([
  'the', 'and', 'is', 'are', 'was', 'were', 'have', 'has', 'had', 'this',
  'that', 'these', 'those', 'with', 'from', 'for', 'not', 'but', 'they',
  'their', 'you', 'your', 'we', 'our', 'she', 'her', 'his', 'which', 'what',
  'when', 'where', 'would', 'could', 'should', 'there', 'been', 'will', 'can',
  'into', 'about', 'only', 'other', 'than', 'then', 'them', 'some', 'more',
  'very', 'just', 'because', 'while', 'after', 'before', 'between', 'through',
  'hello', 'morning', 'evening', 'today', 'yesterday', 'always', 'never',
]);

const FRENCH_TRIGRAMS = [
  'les', 'des', 'ent', 'ion', 'que', 'ait', 'ous', 'our', 'eau', 'eux',
  'oir', 'ais', 'est', 'une', 'par', 'pou', 'ont', 'eur', 'eme', 'che',
];

export function countWords(text: string): number {
  const tokens = text
    .trim()
    .split(/\s+/)
    .filter((token) => /[\p{L}\p{N}]/u.test(token));
  return tokens.length;
}

export function deriveSessionTitle(sourceText: string, explicitTitle?: string): string {
  const cleanedExplicit = explicitTitle?.trim() ?? '';
  if (cleanedExplicit.length > 0) {
    return cleanedExplicit.slice(0, MAX_TITLE_CHARS).trim();
  }

  const firstLine =
    sourceText
      .split(/\r?\n/)
      .map((line) => line.trim())
      .find((line) => line.length > 0) ?? 'Untitled French Session';

  const words = firstLine.split(/\s+/).slice(0, 7);
  const candidate = words.join(' ').trim();
  if (candidate.length <= MAX_TITLE_CHARS) {
    return candidate;
  }
  return candidate.slice(0, MAX_TITLE_CHARS).trim();
}

export function detectFrenchLanguage(text: string): LanguageDetectionResult {
  const lower = text.toLowerCase();
  const normalizedWords = lower
    .replace(/['’]/g, ' ')
    .match(/[\p{L}]+/gu) ?? [];

  const totalWords = normalizedWords.length;
  if (totalWords === 0) {
    return {
      isFrench: false,
      detectedOther: 'Unknown',
      reason: 'The text does not contain recognizable words.',
      frenchScore: 0,
      spanishScore: 0,
      englishScore: 0,
    };
  }

  let frenchHits = 0;
  let spanishHits = 0;
  let englishHits = 0;

  for (const word of normalizedWords) {
    if (FRENCH_STOPWORDS.has(word)) frenchHits += 2;
    if (SPANISH_STOPWORDS.has(word)) spanishHits += 2;
    if (ENGLISH_STOPWORDS.has(word)) englishHits += 2;
  }

  // French contractions: l', d', qu', j', c', s', n', m', t'
  const frenchContractions = lower.match(/\b(?:l|d|qu|j|c|s|n|m|t)['’][\p{L}]/gu) ?? [];
  frenchHits += frenchContractions.length * 2.5;

  // English contractions: 'll, 've, 're, n't, 'm, 's
  const englishContractions = lower.match(/[\p{L}](?:'ll|'ve|'re|n't|'m)\b/gu) ?? [];
  englishHits += englishContractions.length * 3;

  // French diacritics vs Spanish exclusive chars
  const frenchDiacritics = lower.match(/[éèêëàâçîïôùûüÿœæ]/gu) ?? [];
  const frenchUnique = lower.match(/[èêëàâçîïôùûÿœæ]/gu) ?? [];
  frenchHits += frenchDiacritics.length * 0.6 + frenchUnique.length * 1.4;

  const spanishUnique = lower.match(/[ñáíóú¿¡]/gu) ?? [];
  spanishHits += spanishUnique.length * 3.5;

  // Trigram evidence
  for (const tri of FRENCH_TRIGRAMS) {
    const matches = lower.split(tri).length - 1;
    frenchHits += Math.min(matches, 6) * 0.35;
  }

  const frenchScore = Number((frenchHits / Math.max(totalWords, 1)).toFixed(3));
  const spanishScore = Number((spanishHits / Math.max(totalWords, 1)).toFixed(3));
  const englishScore = Number((englishHits / Math.max(totalWords, 1)).toFixed(3));

  if (spanishScore > frenchScore * 1.1 && spanishScore >= 0.35) {
    return {
      isFrench: false,
      detectedOther: 'Spanish',
      reason:
        'The text appears to be in Spanish rather than French (detected Spanish function words or accents such as ñ/á/í/ó/ú). Edit the text and try again.',
      frenchScore,
      spanishScore,
      englishScore,
    };
  }

  if (englishScore > frenchScore * 1.1 && englishScore >= 0.35) {
    return {
      isFrench: false,
      detectedOther: 'English',
      reason:
        'The text appears to be in English rather than French (detected English function words or contractions). Edit the text and try again.',
      frenchScore,
      spanishScore,
      englishScore,
    };
  }

  if (frenchScore < 0.25 && (spanishScore > 0.2 || englishScore > 0.2)) {
    const other = spanishScore >= englishScore ? 'Spanish' : 'English';
    return {
      isFrench: false,
      detectedOther: other,
      reason: `The passage has too few French markers and resembles ${other}. Please provide a French passage or edit the text.`,
      frenchScore,
      spanishScore,
      englishScore,
    };
  }

  if (frenchScore < 0.18) {
    return {
      isFrench: false,
      detectedOther: 'Unknown',
      reason:
        'Unable to verify that this passage is in French (too few French words, contractions, or diacritics). Please edit the text and try again.',
      frenchScore,
      spanishScore,
      englishScore,
    };
  }

  return {
    isFrench: true,
    frenchScore,
    spanishScore,
    englishScore,
  };
}

export function validateSourceText(sourceText: string): ValidationResult {
  const charCount = sourceText.length;
  const wordCount = countWords(sourceText);
  const hasLetters = /\p{L}/u.test(sourceText);

  if (!hasLetters || sourceText.trim().length === 0) {
    return {
      valid: false,
      wordCount,
      charCount,
      language: {
        isFrench: false,
        detectedOther: 'Unknown',
        reason: 'The text must contain readable French words.',
        frenchScore: 0,
        spanishScore: 0,
        englishScore: 0,
      },
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Text must contain letters.',
        retryable: false,
      },
    };
  }

  if (charCount > MAX_CHARS) {
    return {
      valid: false,
      wordCount,
      charCount,
      language: detectFrenchLanguage(sourceText),
      error: {
        code: 'VALIDATION_FAILED',
        message: `Text exceeds the ${MAX_CHARS.toLocaleString('en-US')} character limit (${charCount.toLocaleString('en-US')} characters).`,
        retryable: false,
      },
    };
  }

  if (wordCount < MIN_WORDS) {
    return {
      valid: false,
      wordCount,
      charCount,
      language: detectFrenchLanguage(sourceText),
      error: {
        code: 'VALIDATION_FAILED',
        message: `Text must contain at least ${MIN_WORDS} words (currently ${wordCount}).`,
        retryable: false,
      },
    };
  }

  if (wordCount > MAX_WORDS) {
    return {
      valid: false,
      wordCount,
      charCount,
      language: detectFrenchLanguage(sourceText),
      error: {
        code: 'VALIDATION_FAILED',
        message: `Text must not exceed ${MAX_WORDS} words (currently ${wordCount}).`,
        retryable: false,
      },
    };
  }

  const language = detectFrenchLanguage(sourceText);
  if (!language.isFrench) {
    return {
      valid: false,
      wordCount,
      charCount,
      language,
      error: {
        code: 'NOT_FRENCH',
        message: language.reason ?? 'The text does not appear to be in French.',
        retryable: false,
      },
    };
  }

  return {
    valid: true,
    wordCount,
    charCount,
    language,
  };
}
