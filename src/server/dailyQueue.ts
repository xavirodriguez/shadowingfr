import crypto from 'node:crypto';
import type { DailyCandidate, DailyQueueState } from '../shared/types.ts';
import { countWords } from '../shared/validation.ts';
import type { PassageScorer } from './passageScorer.ts';
import type { FileStorage } from './storage.ts';
import type { TextSource } from './textSource.ts';

import { buildCombinedPassage, selectBestParagraphWindow } from './wikipediaCleaner.ts';

export const TARGET_DAILY_CANDIDATES = 8;

export function formatUtcDateKey(ts = Date.now()): string {
  return new Date(ts).toISOString().slice(0, 10);
}

export class DailyQueueService {
  private readonly storage: FileStorage;
  private readonly source: TextSource;
  private readonly scorer: PassageScorer;
  private inflight: Promise<DailyQueueState> | null = null;

  constructor(storage: FileStorage, source: TextSource, scorer: PassageScorer) {
    this.storage = storage;
    this.source = source;
    this.scorer = scorer;
  }

  async getDailyQueue(options?: {
    forceRefresh?: boolean;
    useAiScoring?: boolean;
  }): Promise<DailyQueueState> {
    const forceRefresh = options?.forceRefresh ?? false;
    const useAiScoring = options?.useAiScoring ?? true;
    const todayKey = formatUtcDateKey();

    const existing = await this.storage.getDailyQueue();
    const isFreshToday =
      existing !== null &&
      existing.dateKey === todayKey &&
      existing.candidates.length >= TARGET_DAILY_CANDIDATES;
    const recentlyAttemptedPartial =
      existing !== null &&
      existing.dateKey === todayKey &&
      existing.candidates.length >= 5 &&
      Date.now() - existing.updatedAt < 5 * 60 * 1000;

    if (!forceRefresh && (isFreshToday || recentlyAttemptedPartial)) {
      return existing;
    }

    if (this.inflight) {
      return this.inflight;
    }

    this.inflight = this.buildFreshQueue(todayKey, existing, forceRefresh, useAiScoring).finally(
      () => {
        this.inflight = null;
      },
    );

    return this.inflight;
  }

  private async buildFreshQueue(
    todayKey: string,
    existing: DailyQueueState | null,
    forceRefresh: boolean,
    useAiScoring: boolean,
  ): Promise<DailyQueueState> {
    const usedSet = new Set<number>(existing?.usedPageIds ?? []);
    const excludeIds = new Set<number>(usedSet);

    // On manual refresh, also avoid repeating candidates currently on screen if possible
    if (forceRefresh && existing) {
      for (const c of existing.candidates) {
        excludeIds.add(c.pageId);
      }
    }

    try {
      let articles = await this.source.fetchCandidates({
        excludePageIds: excludeIds,
        limit: TARGET_DAILY_CANDIDATES,
      });

      // If strict exclusion yielded nothing on refresh, fall back to excluding only usedPageIds
      if (articles.length === 0 && excludeIds.size > usedSet.size) {
        articles = await this.source.fetchCandidates({
          excludePageIds: usedSet,
          limit: TARGET_DAILY_CANDIDATES,
        });
      }

      const scoreOne = async (article: (typeof articles)[number]): Promise<DailyCandidate | null> => {
        const targetPassage = buildCombinedPassage(article.passages);
        if (!targetPassage) return null;

        let passageText = '';
        let suitabilityScore = article.qualityBadge ? 85 : 70;
        let scorerUsedAi = false;
        let scorerNote = article.qualityBadge
          ? `${article.qualityBadge} · deterministic multi-section selection`
          : 'Deterministic narrative selection';

        if (useAiScoring && this.scorer.isAvailable()) {
          const timeoutPromise = new Promise<null>((resolve) => {
            setTimeout(() => resolve(null), 12_000);
          });
          const scored = await Promise.race([
            this.scorer.scoreAndSelect(article, targetPassage),
            timeoutPromise,
          ]);
          if (scored) {
            passageText = scored.passageText;
            suitabilityScore = scored.suitabilityScore;
            scorerUsedAi = scored.scorerUsedAi;
            scorerNote = scored.scorerNote;
          } else {
            const window = selectBestParagraphWindow(targetPassage.paragraphs);
            passageText = window.join('\n') || targetPassage.cleanedFullSection;
          }
        } else {
          const window = selectBestParagraphWindow(targetPassage.paragraphs);
          passageText = window.join('\n') || targetPassage.cleanedFullSection;
        }

        if (!passageText) return null;

        return {
          id: crypto.randomUUID(),
          pageId: article.pageId,
          title: article.title,
          category: article.category,
          qualityBadge: article.qualityBadge,
          sectionTitle: targetPassage.sectionTitle,
          passageText,
          wordCount: countWords(passageText),
          url: article.url,
          revisionId: article.revisionId,
          license: article.license,
          scorerNote,
          scorerUsedAi,
          suitabilityScore,
        };
      };

      const settled = await Promise.all(articles.map((article) => scoreOne(article)));
      const candidates = settled.filter((c): c is DailyCandidate => c !== null);

      candidates.sort((a, b) => b.suitabilityScore - a.suitabilityScore);

      const nextState: DailyQueueState = {
        dateKey: todayKey,
        candidates,
        usedPageIds: Array.from(usedSet),
        updatedAt: Date.now(),
      };
      await this.storage.saveDailyQueue(nextState);
      return nextState;
    } catch (err) {
      const errorMsg =
        err instanceof Error ? err.message : 'Unable to fetch daily Wikipedia passages.';
      const fallbackState: DailyQueueState = {
        dateKey: todayKey,
        candidates: existing?.candidates ?? [],
        usedPageIds: Array.from(usedSet),
        updatedAt: Date.now(),
        lastError: errorMsg,
      };
      await this.storage.saveDailyQueue(fallbackState);
      return fallbackState;
    }
  }

  async markPageUsed(pageId: number): Promise<void> {
    const existing = await this.storage.getDailyQueue();
    const todayKey = formatUtcDateKey();
    const used = new Set<number>(existing?.usedPageIds ?? []);
    used.add(pageId);

    const nextState: DailyQueueState = {
      dateKey: existing?.dateKey ?? todayKey,
      candidates: existing?.candidates ?? [],
      usedPageIds: Array.from(used),
      updatedAt: Date.now(),
      lastError: existing?.lastError,
    };
    await this.storage.saveDailyQueue(nextState);
  }
}
