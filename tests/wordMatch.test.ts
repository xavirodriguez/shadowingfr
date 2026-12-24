import { describe, expect, it } from 'vitest';
import {
  evaluateTranscriptMatch,
  isSoftWordMatch,
  normalizeFrenchWord,
} from '../src/shared/wordMatch.ts';

describe('French word-match evaluator', () => {
  it('normalizes accents, ligatures, case, and punctuation', () => {
    expect(normalizeFrenchWord('Café!')).toBe('cafe');
    expect(normalizeFrenchWord('Cœur')).toBe('coeur');
    expect(normalizeFrenchWord('Éducation,')).toBe('education');
    expect(normalizeFrenchWord('Æther')).toBe('ae' + 'ther');
  });

  it('passes exact French matches ignoring accents and punctuation', () => {
    const res = evaluateTranscriptMatch(
      'Bonjour, comment allez-vous aujourd’hui ?',
      'bonjour comment allez vous aujourd hui',
      0.7,
    );
    // "aujourd’hui" stays one display chunk unless elision prefix <= 2 letters
    expect(res.matchRatio).toBeGreaterThanOrEqual(0.7);
    expect(res.passed).toBe(true);
  });

  it('handles French elisions and minor silent endings softly', () => {
    expect(isSoftWordMatch('architecture', 'architectures')).toBe(true);
    expect(isSoftWordMatch('service', 'services')).toBe(true);
    expect(isSoftWordMatch('parler', 'parle')).toBe(true);
    expect(isSoftWordMatch('maison', 'voiture')).toBe(false);

    const res = evaluateTranscriptMatch(
      "L'architecture distribuée améliore la résilience.",
      'l architecture distribuee ameliore la resilience',
      0.7,
    );
    expect(res.passed).toBe(true);
    expect(res.matchRatio).toBe(1);
    expect(res.missedWords).toEqual([]);
  });

  it('blocks completely wrong words below 70% threshold and highlights missed words', () => {
    const res = evaluateTranscriptMatch(
      'Le serveur traite chaque requête rapidement',
      'je mange une pomme verte maintenant',
      0.7,
    );
    expect(res.passed).toBe(false);
    expect(res.matchRatio).toBeLessThan(0.3);
    expect(res.missedWords.length).toBeGreaterThanOrEqual(5);
  });

  it('enforces the balanced 70% threshold boundary accurately', () => {
    const target = 'un deux trois quatre cinq six sept huit neuf dix';
    const passSeven = evaluateTranscriptMatch(
      target,
      'un deux trois quatre cinq six sept maison voiture table',
      0.7,
    );
    expect(passSeven.matchedCount).toBe(7);
    expect(passSeven.totalCount).toBe(10);
    expect(passSeven.passed).toBe(true);

    const failSix = evaluateTranscriptMatch(
      target,
      'un deux trois quatre cinq six maison voiture table chien',
      0.7,
    );
    expect(failSix.matchedCount).toBe(6);
    expect(failSix.totalCount).toBe(10);
    expect(failSix.passed).toBe(false);
  });

  it('returns 0% match and marks every word missed on empty transcript', () => {
    const res = evaluateTranscriptMatch('Bonjour tout le monde', '   ', 0.7);
    expect(res.passed).toBe(false);
    expect(res.matchRatio).toBe(0);
    expect(res.missedWords).toEqual(['Bonjour', 'tout', 'le', 'monde']);
    expect(res.words.every((w) => w.status === 'missed')).toBe(true);
  });
});
