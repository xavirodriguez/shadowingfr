import { GoogleGenAI } from '@google/genai';
import type { RawSourceArticle, RawSourcePassage } from './textSource.ts';
import {
  assembleVerbatimFromIndices,
  selectBestParagraphWindow,
} from './wikipediaCleaner.ts';

export interface ScoredPassageResult {
  passageText: string;
  suitabilityScore: number;
  scorerUsedAi: boolean;
  scorerNote: string;
}

export interface PassageScorer {
  isAvailable(): boolean;
  scoreAndSelect(
    article: RawSourceArticle,
    passage: RawSourcePassage,
  ): Promise<ScoredPassageResult | null>;
}

const globalTextAi = process.env['GEMINI_API_KEY']?.trim()
  ? new GoogleGenAI({
      apiKey: process.env['GEMINI_API_KEY'].trim(),
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

export class GeminiPassageScorer implements PassageScorer {
  private readonly client: GoogleGenAI | null;

  constructor(apiKey?: string) {
    const trimmed = apiKey?.trim();
    if (trimmed && trimmed !== process.env['GEMINI_API_KEY']?.trim()) {
      this.client = new GoogleGenAI({
        apiKey: trimmed,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      });
    } else {
      this.client = trimmed ? globalTextAi : null;
    }
  }

  isAvailable(): boolean {
    return this.client !== null;
  }

  async scoreAndSelect(
    article: RawSourceArticle,
    passage: RawSourcePassage,
  ): Promise<ScoredPassageResult | null> {
    const fallbackWindow = selectBestParagraphWindow(passage.paragraphs);
    const fallbackText = fallbackWindow.join('\n');
    const deterministicScore = article.qualityBadge ? 85 : 70;

    if (!this.client || passage.paragraphs.length <= 1) {
      if (!fallbackText) return null;
      return {
        passageText: fallbackText,
        suitabilityScore: deterministicScore,
        scorerUsedAi: false,
        scorerNote: article.qualityBadge
          ? `${article.qualityBadge} · deterministic selection`
          : 'Deterministic narrative selection',
      };
    }

    try {
      const numberedParagraphs = passage.paragraphs
        .map((p, idx) => `[${idx}] ${p}`)
        .join('\n\n');

      const prompt = [
        `Article: "${article.title}" (${article.category}) — Sections: "${passage.sectionTitle}"`,
        'Evaluate these cleaned French Wikipedia paragraphs for a long-form spoken listen-and-repeat exercise (50 to 1,200 words total).',
        'Pick contiguous paragraph indices targeting 600 to 950 words (typically 4 to 10 paragraphs) that are self-contained, smooth to read aloud, and free of lists or heavy notation.',
        'NEVER rewrite or invent text. Only return indices from the list below.',
        '',
        numberedParagraphs,
      ].join('\n');

      const interaction = await this.client.interactions.create({
        model: 'gemini-4-hydrogen',
        input: prompt,
        system_instruction:
          'You select verbatim paragraph indices from French Wikipedia for spoken repetition practice. Return JSON only.',
        generation_config: {
          thinking_level: 'low',
        },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              selectedParagraphIndices: {
                type: 'array',
                items: { type: 'integer' },
                description: 'Contiguous 0-based indices of chosen paragraphs.',
              },
              suitabilityScore: {
                type: 'integer',
                description: 'Read-aloud suitability score from 1 to 100.',
              },
              reason: {
                type: 'string',
                description: 'Brief 1-sentence English note explaining why these paragraphs work well aloud.',
              },
            },
            required: ['selectedParagraphIndices', 'suitabilityScore', 'reason'],
          },
        },
      });

      const rawJson = interaction.output_text?.trim();
      if (!rawJson) {
        throw new Error('Empty JSON from passage scorer');
      }

      const parsed = JSON.parse(rawJson) as {
        selectedParagraphIndices?: unknown;
        suitabilityScore?: unknown;
        reason?: unknown;
      };

      const indices = Array.isArray(parsed.selectedParagraphIndices)
        ? parsed.selectedParagraphIndices.filter((n): n is number => Number.isInteger(n))
        : [];

      const verbatim = assembleVerbatimFromIndices(passage.paragraphs, indices);
      if (!verbatim) {
        throw new Error('AI indices failed verbatim or length validation');
      }

      const rawScore = Number(parsed.suitabilityScore);
      const score = Number.isFinite(rawScore)
        ? Math.max(1, Math.min(100, Math.round(rawScore)))
        : deterministicScore;

      const reason =
        typeof parsed.reason === 'string' && parsed.reason.trim().length > 0
          ? parsed.reason.trim().slice(0, 160)
          : 'Selected for natural spoken flow';

      return {
        passageText: verbatim,
        suitabilityScore: score,
        scorerUsedAi: true,
        scorerNote: reason,
      };
    } catch {
      if (!fallbackText) return null;
      return {
        passageText: fallbackText,
        suitabilityScore: deterministicScore,
        scorerUsedAi: false,
        scorerNote: article.qualityBadge
          ? `${article.qualityBadge} · deterministic fallback`
          : 'Deterministic narrative selection',
      };
    }
  }
}
