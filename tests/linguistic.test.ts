import { describe, expect, it } from 'vitest';
import { normalizeFrenchForSpeech } from '../src/shared/normalizeFrench.ts';
import { SAMPLE_PASSAGES } from '../src/shared/samples.ts';
import { segmentFrenchText } from '../src/shared/segmentFrench.ts';
import { deriveSessionTitle, validateSourceText } from '../src/shared/validation.ts';

describe('French validation & title derivation (RF-01 to RF-05)', () => {
  it('rejects Spanish, English, short (<50 words), and no-letter texts with reasons', () => {
    const spanishText =
      'Esta mañana salimos temprano de la casa para caminar por el parque central de la ciudad, porque el clima estaba muy agradable y queríamos desayunar en la panadería del barrio con todos nuestros amigos antes de volver al trabajo durante la tarde del martes con mucha alegría y tranquilidad después de conversar sobre las noticias.';
    const spanishRes = validateSourceText(spanishText);
    expect(spanishRes.valid).toBe(false);
    expect(spanishRes.error?.code).toBe('NOT_FRENCH');
    expect(spanishRes.error?.message).toMatch(/Spanish/i);

    const englishText =
      'This morning we left the house early to walk through the central park of the city because the weather was very pleasant and we wanted to have breakfast at the neighborhood bakery with all our friends before returning to work during the afternoon on Tuesday while talking about the latest community events and local news.';
    const englishRes = validateSourceText(englishText);
    expect(englishRes.valid).toBe(false);
    expect(englishRes.error?.code).toBe('NOT_FRENCH');
    expect(englishRes.error?.message).toMatch(/English/i);

    const shortFrench =
      'Bonjour tout le monde, il fait beau aujourd’hui à Paris et nous allons au marché pour acheter des pommes et du pain frais pour le déjeuner.';
    const shortRes = validateSourceText(shortFrench);
    expect(shortRes.valid).toBe(false);
    expect(shortRes.error?.code).toBe('VALIDATION_FAILED');

    const symbolsOnly = '12345 67890 !!! ??? --- ... 123 456 789';
    expect(validateSourceText(symbolsOnly).valid).toBe(false);
  });

  it('accepts valid 50–1,200 word French passages, rejects >1,200 words, and derives title cleanly', () => {
    for (const sample of SAMPLE_PASSAGES) {
      const res = validateSourceText(sample.sourceText);
      expect(res.valid).toBe(true);
      expect(res.wordCount).toBeGreaterThanOrEqual(50);
      expect(res.wordCount).toBeLessThanOrEqual(1200);
    }

    const base = SAMPLE_PASSAGES[0]!.sourceText;
    const longFrench = Array.from({ length: 9 }, () => base).join('\n');
    const longRes = validateSourceText(longFrench);
    expect(longRes.wordCount).toBeGreaterThan(700);
    expect(longRes.wordCount).toBeLessThanOrEqual(1200);
    expect(longRes.valid).toBe(true);

    const tooLong = Array.from({ length: 14 }, () => base).join('\n');
    expect(validateSourceText(tooLong).valid).toBe(false);

    const derived = deriveSessionTitle(
      'Voici une belle histoire qui commence à Lyon un matin.',
    );
    expect(derived).toBe('Voici une belle histoire qui commence à');
    expect(derived.length).toBeLessThanOrEqual(120);
  });
});

describe('normalizeFrenchForSpeech (RF-10, RF-11)', () => {
  it('expands dates, times, honorifics, decimals, and percentages deterministically', () => {
    const input = 'Mme Dupont, le 03/05/2024 à 8 h 30, 12,5 %';
    const out = normalizeFrenchForSpeech(input);
    expect(out).toBe(
      'Madame Dupont, le trois mai deux mille vingt-quatre à huit heures trente, douze virgule cinq pour cent',
    );
    expect(normalizeFrenchForSpeech(input)).toBe(out);
  });

  it('expands all RF-10 categories accurately', () => {
    expect(normalizeFrenchForSpeech('M. et MM. Martin, Dr Bernard, Prof. Lefèvre')).toBe(
      'Monsieur et Messieurs Martin, Docteur Bernard, Professeur Lefèvre',
    );
    expect(normalizeFrenchForSpeech('St-Michel et Ste-Anne')).toBe(
      'Saint-Michel et Sainte-Anne',
    );
    expect(normalizeFrenchForSpeech('chap. 3, p. 12, N° 42, av. Hugo, bd. Voltaire, tél. env. 5, ex. : cf. etc.')).toBe(
      'chapitre trois, page douze, numéro quarante-deux, avenue Hugo, boulevard Voltaire, téléphone environ cinq, par exemple : confère et cetera',
    );
    expect(normalizeFrenchForSpeech('Le 01/01/2025 à 14 h 00, 8h30')).toBe(
      'Le premier janvier deux mille vingt-cinq à quatorze heures, huit heures trente',
    );
    expect(normalizeFrenchForSpeech('15 €, 12,50 €, 22 °C, -5 °C')).toBe(
      'quinze euros, douze euros cinquante, vingt-deux degrés Celsius, moins cinq degrés Celsius',
    );
    expect(normalizeFrenchForSpeech('1er, 1re, 2e, 3ème, 999999, A & B + C')).toBe(
      'premier, première, deuxième, troisième, neuf cent quatre-vingt-dix-neuf mille neuf cent quatre-vingt-dix-neuf, A et B plus C',
    );
    expect(
      normalizeFrenchForSpeech("L'IA utilise des GPU, une API HTTP, SQL et 16 Go à 3 GHz."),
    ).toBe(
      "L'i a utilise des g p u, une a p i h t t p, s q l et seize gigaoctets à trois gigahertz.",
    );
  });
});

describe('segmentFrenchText (RF-12 to RF-15)', () => {
  it('preserves exact sourceText slices via startChar/endChar and handles dialogue and breath groups', () => {
    const source = `Mme Martin arrive à 8 h 30. « Bonjour ! Comment allez-vous ? » demande-t-elle doucement.\nEn fin d'après-midi, la lumière dorée descend lentement sur les quais de la Seine, transformant les façades anciennes en un décor paisible ; certains passants s'arrêtent encore pour feuilleter un roman oublié.\nOui !`;

    const segs = segmentFrenchText(source, 120);
    expect(segs.length).toBeGreaterThanOrEqual(3);

    for (const seg of segs) {
      expect(source.slice(seg.startChar, seg.endChar)).toBe(seg.text);
      expect(seg.text.length).toBeLessThanOrEqual(120);
    }

    // Dialogue attribution after ? » followed by lowercase remains together
    const dialogueSeg = segs.find((s) => s.text.includes('demande-t-elle'));
    expect(dialogueSeg?.text).toContain('« Bonjour ! Comment allez-vous ? » demande-t-elle doucement.');

    // Solo short paragraph (<3 words) kept intact per RF-15
    const lastSeg = segs[segs.length - 1];
    expect(lastSeg?.text).toBe('Oui !');
  });

  it('merges <3 word segments with a neighbor in the same paragraph', () => {
    const source = 'Bonjour ! Comment allez-vous ce matin dans ce beau quartier de Paris ?';
    const segs = segmentFrenchText(source, 120);
    expect(segs.length).toBe(1);
    expect(segs[0]?.text).toBe(source);
  });
});
