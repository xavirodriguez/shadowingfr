import { countWords } from '../shared/validation.ts';
import type { RawSourceArticle, TextSource, FetchCandidatesOptions } from './textSource.ts';
import {
  buildCombinedPassage,
  extractCleanPassages,
  TARGET_PASSAGE_MAX_WORDS,
  TARGET_PASSAGE_MIN_WORDS,
} from './wikipediaCleaner.ts';

export const TECH_SEED_CATEGORIES = [
  'Intelligence artificielle',
  'Apprentissage automatique',
  'Science des données',
  'Programmation informatique',
  'Langage de programmation',
  'Algorithmique',
  'Informatique théorique',
  'Génie logiciel',
  'Architecture des ordinateurs',
  'Réseau informatique',
] as const;

const WIKIPEDIA_API_URL = 'https://fr.wikipedia.org/w/api.php';
const WIKIMEDIA_USER_AGENT =
  'ParlonsFrancais/0.2 (https://aistudio.google.com; educational-french-speaking-practice)';

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

interface SearchHit {
  pageid: number;
  ns: number;
  title: string;
}

interface WikiPageResponse {
  pageid?: number;
  ns?: number;
  title?: string;
  extract?: string;
  fullurl?: string;
  revisions?: Array<{ revid?: number }>;
  categories?: Array<{ title?: string }>;
}

export class WikipediaTextSource implements TextSource {
  readonly id = 'wikipedia-fr-tech';
  private readonly fetchFn: FetchLike;
  private readonly minDelayMs: number;
  private lastRequestAt = 0;

  constructor(options?: { fetchFn?: FetchLike; minDelayMs?: number }) {
    this.fetchFn = options?.fetchFn ?? ((url, init) => fetch(url, init));
    this.minDelayMs = options?.minDelayMs ?? 150;
  }

  private async queryApi(params: Record<string, string | number>): Promise<Record<string, unknown>> {
    const now = Date.now();
    const elapsed = now - this.lastRequestAt;
    if (this.minDelayMs > 0 && elapsed < this.minDelayMs) {
      await new Promise<void>((resolve) => {
        setTimeout(resolve, this.minDelayMs - elapsed);
      });
    }
    this.lastRequestAt = Date.now();

    const url = new URL(WIKIPEDIA_API_URL);
    url.searchParams.set('format', 'json');
    url.searchParams.set('origin', '*');
    for (const [k, v] of Object.entries(params)) {
      url.searchParams.set(k, String(v));
    }

    const res = await this.fetchFn(url.toString(), {
      headers: {
        'User-Agent': WIKIMEDIA_USER_AGENT,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      throw new Error(`Wikipedia API returned HTTP ${res.status}`);
    }
    return (await res.json()) as Record<string, unknown>;
  }

  async fetchCandidates(options: FetchCandidatesOptions): Promise<RawSourceArticle[]> {
    const rotatedCats = rotateByDay([...TECH_SEED_CATEGORIES]);
    const chosenArticles: RawSourceArticle[] = [];
    const seenPageIds = new Set<number>();

    // Walk rotated categories and pick 1 best distinct article per category up to options.limit
    for (const category of rotatedCats) {
      if (chosenArticles.length >= options.limit) {
        break;
      }

      const catSlug = category.replace(/\s+/g, '_');
      const searchRes = await this.queryApi({
        action: 'query',
        list: 'search',
        srsearch: `incategory:"${catSlug}"`,
        srnamespace: 0,
        srlimit: 8,
        srsort: 'relevance',
      });

      const queryObj = searchRes['query'] as { search?: SearchHit[] } | undefined;
      const hits = queryObj?.search ?? [];

      const titlesForCategory: string[] = [];
      for (const hit of hits) {
        if (hit.ns !== 0) continue;
        if (options.excludePageIds.has(hit.pageid) || seenPageIds.has(hit.pageid)) continue;
        if (!titlesForCategory.includes(hit.title)) {
          titlesForCategory.push(hit.title);
        }
        if (titlesForCategory.length >= 6) break;
      }

      if (titlesForCategory.length === 0) continue;

      const detailRes = await this.queryApi({
        action: 'query',
        prop: 'extracts|revisions|info|categories',
        titles: titlesForCategory.join('|'),
        explaintext: 1,
        exsectionformat: 'wiki',
        inprop: 'url',
        rvprop: 'ids',
        cllimit: 50,
        clcategories: 'Catégorie:Article de qualité|Catégorie:Bon article',
      });

      const detailQuery = detailRes['query'] as
        | { pages?: Record<string, WikiPageResponse> }
        | undefined;
      const pages = Object.values(detailQuery?.pages ?? {});

      const categoryCandidates: Array<{ article: RawSourceArticle; rankScore: number }> = [];
      for (const page of pages) {
        const pageId = page.pageid;
        const title = page.title;
        const extract = page.extract;
        const revId = page.revisions?.[0]?.revid;
        const fullUrl = page.fullurl;

        if (!pageId || !title || !extract || !revId || !fullUrl) continue;
        if (options.excludePageIds.has(pageId) || seenPageIds.has(pageId)) continue;

        const catTitles = (page.categories ?? []).map((c) => c.title ?? '');
        const qualityBadge: 'Article de qualité' | 'Bon article' | undefined = catTitles.some(
          (c) => c.includes('Article de qualité'),
        )
          ? 'Article de qualité'
          : catTitles.some((c) => c.includes('Bon article'))
            ? 'Bon article'
            : undefined;

        const passages = extractCleanPassages(extract);
        if (passages.length === 0) continue;

        const combined = buildCombinedPassage(passages);
        if (!combined) continue;

        const combinedWords = countWords(combined.cleanedFullSection);
        const badgeBonus =
          qualityBadge === 'Article de qualité' ? 200 : qualityBadge === 'Bon article' ? 120 : 0;
        const lengthBonus =
          combinedWords >= TARGET_PASSAGE_MIN_WORDS && combinedWords <= TARGET_PASSAGE_MAX_WORDS
            ? 80
            : Math.min(60, Math.round((combinedWords / TARGET_PASSAGE_MIN_WORDS) * 60));

        categoryCandidates.push({
          article: {
            provider: 'wikipedia',
            pageId,
            title,
            category,
            qualityBadge,
            url: fullUrl,
            revisionId: revId,
            license: 'CC BY-SA 4.0',
            passages,
          },
          rankScore: badgeBonus + lengthBonus,
        });
      }

      if (categoryCandidates.length === 0) continue;

      categoryCandidates.sort((a, b) => b.rankScore - a.rankScore);
      const best = categoryCandidates[0];
      if (best) {
        chosenArticles.push(best.article);
        seenPageIds.add(best.article.pageId);
      }
    }

    return chosenArticles.slice(0, options.limit);
  }
}

function rotateByDay<T>(items: T[]): T[] {
  if (items.length === 0) return items;
  const dayIndex = Math.floor(Date.now() / 86_400_000) % items.length;
  return [...items.slice(dayIndex), ...items.slice(0, dayIndex)];
}
