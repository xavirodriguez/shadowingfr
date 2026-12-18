import type { RawSourceArticle, TextSource, FetchCandidatesOptions } from './textSource.ts';
import { extractCleanPassages } from './wikipediaCleaner.ts';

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
    this.minDelayMs = options?.minDelayMs ?? 250;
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
    });
    if (!res.ok) {
      throw new Error(`Wikipedia API returned HTTP ${res.status}`);
    }
    return (await res.json()) as Record<string, unknown>;
  }

  async fetchCandidates(options: FetchCandidatesOptions): Promise<RawSourceArticle[]> {
    const rotatedCats = rotateByDay([...TECH_SEED_CATEGORIES]);
    const collectedTitles = new Map<string, string>(); // title -> seed category

    // Sample across 4 categories per run to keep API requests polite and diverse
    for (const category of rotatedCats.slice(0, 4)) {
      const catSlug = category.replace(/\s+/g, '_');
      const searchRes = await this.queryApi({
        action: 'query',
        list: 'search',
        srsearch: `incategory:"${catSlug}"`,
        srnamespace: 0,
        srlimit: 12,
        srsort: 'relevance',
      });

      const queryObj = searchRes['query'] as { search?: SearchHit[] } | undefined;
      const hits = queryObj?.search ?? [];

      for (const hit of hits) {
        if (hit.ns !== 0) continue;
        if (options.excludePageIds.has(hit.pageid)) continue;
        if (!collectedTitles.has(hit.title)) {
          collectedTitles.set(hit.title, category);
        }
      }
      if (collectedTitles.size >= options.limit * 4) {
        break;
      }
    }

    const titleList = Array.from(collectedTitles.keys()).slice(0, 20);
    if (titleList.length === 0) {
      return [];
    }

    // Batch fetch extracts, revision IDs, canonical URLs, and quality categories (up to 10 per call)
    const rawPages: Array<{ page: WikiPageResponse; category: string }> = [];
    for (let i = 0; i < titleList.length; i += 10) {
      const batch = titleList.slice(i, i + 10);
      const detailRes = await this.queryApi({
        action: 'query',
        prop: 'extracts|revisions|info|categories',
        titles: batch.join('|'),
        explaintext: 1,
        exsectionformat: 'wiki',
        inprop: 'url',
        rvprop: 'ids',
        cllimit: 50,
        clcategories: 'Catégorie:Article de qualité|Catégorie:Bon article',
      });

      const queryObj = detailRes['query'] as
        | { pages?: Record<string, WikiPageResponse> }
        | undefined;
      const pages = Object.values(queryObj?.pages ?? {});
      for (const page of pages) {
        if (!page.title || !page.pageid || !page.extract) continue;
        if (options.excludePageIds.has(page.pageid)) continue;
        const category = collectedTitles.get(page.title) ?? 'Informatique';
        rawPages.push({ page, category });
      }
    }

    const articles: RawSourceArticle[] = [];
    for (const { page, category } of rawPages) {
      const pageId = page.pageid;
      const title = page.title;
      const extract = page.extract;
      const revId = page.revisions?.[0]?.revid;
      const fullUrl = page.fullurl;

      if (!pageId || !title || !extract || !revId || !fullUrl) continue;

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

      articles.push({
        provider: 'wikipedia',
        pageId,
        title,
        category,
        qualityBadge,
        url: fullUrl,
        revisionId: revId,
        license: 'CC BY-SA 4.0',
        passages,
      });
    }

    // Prioritize quality badges first, then fall back to clean standard articles
    articles.sort((a, b) => {
      const rank = (badge?: string) =>
        badge === 'Article de qualité' ? 2 : badge === 'Bon article' ? 1 : 0;
      return rank(b.qualityBadge) - rank(a.qualityBadge);
    });

    return articles.slice(0, options.limit);
  }
}

function rotateByDay<T>(items: T[]): T[] {
  if (items.length === 0) return items;
  const dayIndex = Math.floor(Date.now() / 86_400_000) % items.length;
  return [...items.slice(dayIndex), ...items.slice(0, dayIndex)];
}
