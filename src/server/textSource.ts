export interface RawSourcePassage {
  sectionTitle: string;
  paragraphs: string[];
  cleanedFullSection: string;
}

export interface RawSourceArticle {
  provider: 'wikipedia';
  pageId: number;
  title: string;
  category: string;
  qualityBadge?: 'Article de qualité' | 'Bon article';
  url: string;
  revisionId: number;
  license: 'CC BY-SA 4.0';
  passages: RawSourcePassage[];
}

export interface FetchCandidatesOptions {
  excludePageIds: Set<number>;
  limit: number;
}

export interface TextSource {
  readonly id: string;
  fetchCandidates(options: FetchCandidatesOptions): Promise<RawSourceArticle[]>;
}
