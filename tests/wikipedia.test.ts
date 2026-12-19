import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiApp } from '../src/server/app.ts';
import type { ServerConfig } from '../src/server/config.ts';
import { DailyQueueService } from '../src/server/dailyQueue.ts';
import { GenerationService } from '../src/server/generationService.ts';
import type { PassageScorer } from '../src/server/passageScorer.ts';
import { FileStorage } from '../src/server/storage.ts';
import type { RawSourceArticle, RawSourcePassage } from '../src/server/textSource.ts';
import type { TtsProvider } from '../src/server/ttsProvider.ts';
import {
  assembleVerbatimFromIndices,
  buildCombinedPassage,
  cleanWikipediaParagraph,
  extractCleanPassages,
} from '../src/server/wikipediaCleaner.ts';
import {
  TECH_SEED_CATEGORIES,
  WikipediaTextSource,
} from '../src/server/wikipediaSource.ts';
import type { DailyQueueState, Session } from '../src/shared/types.ts';
import { countWords, validateSourceText } from '../src/shared/validation.ts';

const LONG_PARA =
  "Dans les laboratoires d'informatique moderne, les ingénieurs conçoivent des architectures distribuées capables de traiter des volumes considérables de données hétérogènes avec une fiabilité remarquable, tout en surveillant attentivement la latence du réseau, la consommation énergétique des centres de calcul et la lisibilité des interfaces de programmation destinées aux équipes scientifiques qui maintiennent ces services critiques au quotidien pendant plusieurs années.";

const LONG_WIKI_EXTRACT = `L'intelligence artificielle (/ɛ̃tɛliʒɑ̃s aʁtifisjɛl/) rassemble un ensemble de théories et de techniques visant à réaliser des machines capables de simuler certaines fonctions cognitives humaines[1],[réf. nécessaire]. ${LONG_PARA}

== Histoire ==
${LONG_PARA}

${LONG_PARA}

${LONG_PARA}

== Architectures modernes ==
${LONG_PARA}

${LONG_PARA}

${LONG_PARA}

${LONG_PARA}

${LONG_PARA}

${LONG_PARA}

== Notes et références ==
1. Référence fictive.
`;

const FROZEN_WIKI_EXTRACT = `L'apprentissage automatique (/apʁɑ̃tisaʒ otɔmatik/) est un champ d'étude de l'intelligence artificielle qui se fonde sur des approches mathématiques et statistiques pour donner aux ordinateurs la capacité d'apprendre à partir de données[1],[2]. Cette discipline moderne permet aux systèmes informatiques d'améliorer leurs performances sur une tâche précise sans avoir été explicitement programmés pour chaque situation[réf. nécessaire].

Dans la pratique, les chercheurs utilisent des jeux de données volumineux afin d'entraîner des modèles capables de reconnaître des motifs complexes, de classer des images médicales ou de traduire des textes techniques entre plusieurs langues avec une grande fiabilité.

* Liste à puces à ignorer
* Deuxième puce

def train_model(x): return x => x + 1

== Applications en entreprise ==
Aujourd'hui, les entreprises technologiques et les laboratoires de recherche déploient ces méthodes modernes dans la recherche documentaire, la maintenance prédictive, la vision par ordinateur et la détection d'anomalies financières en temps réel[3]. Ces algorithmes complexes s'appuient souvent sur des processeurs graphiques spécialisés appelés GPU et sur des interfaces API accessibles sur le réseau local ou dans le nuage informatique.

== Notes et références ==
1. Référence fictive.
`;

describe('Wikipedia cleaner & verbatim verification', () => {
  it('strips citations, IPA parentheticals, lists, code, and ignored sections from frozen extract', () => {
    const single = cleanWikipediaParagraph(
      "L'apprentissage (/apʁɑ̃tisaʒ/) est essentiel[1],[réf. nécessaire] pour l'IA.",
    );
    expect(single).toBe("L'apprentissage est essentiel pour l'IA.");

    const passages = extractCleanPassages(FROZEN_WIKI_EXTRACT);
    expect(passages.length).toBe(2);
    expect(passages[0]?.sectionTitle).toBe('Introduction');
    expect(passages[1]?.sectionTitle).toBe('Applications en entreprise');
    expect(passages.some((p) => p.sectionTitle.includes('Notes'))).toBe(false);

    const introText = passages[0]!.cleanedFullSection;
    expect(introText).not.toContain('[1]');
    expect(introText).not.toContain('def train_model');
    expect(introText).not.toContain('Liste à puces');
    expect(validateSourceText(introText).valid).toBe(true);
  });

  it('combines intro with consecutive clean narrative sections to reach 600-950 words verbatim', () => {
    const passages = extractCleanPassages(LONG_WIKI_EXTRACT);
    const combined = buildCombinedPassage(passages);
    expect(combined).not.toBeNull();
    const wc = countWords(combined!.cleanedFullSection);
    expect(wc).toBeGreaterThanOrEqual(600);
    expect(wc).toBeLessThanOrEqual(950);
    expect(combined!.sectionTitle).toContain('Introduction');
    expect(combined!.sectionTitle).toContain('+');
    expect(validateSourceText(combined!.cleanedFullSection).valid).toBe(true);
  });

  it('enforces verbatim substring check when assembling from paragraph indices', () => {
    const passages = extractCleanPassages(FROZEN_WIKI_EXTRACT);
    const introParas = passages[0]!.paragraphs;
    expect(introParas.length).toBe(2);

    const valid = assembleVerbatimFromIndices(introParas, [0, 1]);
    expect(valid).not.toBeNull();
    expect(introParas.every((p) => valid!.includes(p))).toBe(true);

    // Out-of-bounds index must return null
    expect(assembleVerbatimFromIndices(introParas, [0, 99])).toBeNull();
  });
});

describe('WikipediaTextSource & DailyQueueService integration', () => {
  let tmpDir: string;
  let server: http.Server | null = null;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'parlons-wiki-test-'));
  });

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
      server = null;
    }
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('selects 8 distinct articles (one per category) with quality badge priority and long combined text', async () => {
    let seq = 1;
    let mockPageId = 5000;
    const mockFetch = async (urlStr: string): Promise<Response> => {
      const u = new URL(urlStr);
      const listParam = u.searchParams.get('list');
      const propParam = u.searchParams.get('prop');
      if (listParam === 'search') {
        const srsearch = u.searchParams.get('srsearch') ?? '';
        const idA = seq * 100 + 1;
        const idB = seq * 100 + 2;
        seq += 1;
        return new Response(
          JSON.stringify({
            query: {
              search: [
                { pageid: idA, ns: 0, title: `Article A ${srsearch}` },
                { pageid: idB, ns: 0, title: `Article B ${srsearch}` },
              ],
            },
          }),
          { status: 200 },
        );
      }
      if (propParam?.includes('extracts')) {
        const titles = (u.searchParams.get('titles') ?? '').split('|');
        const pages: Record<string, unknown> = {};
        titles.forEach((title, idx) => {
          mockPageId += 1;
          const pageid = mockPageId;
          pages[String(pageid)] = {
            pageid,
            ns: 0,
            title,
            extract: LONG_WIKI_EXTRACT,
            fullurl: `https://fr.wikipedia.org/wiki/${encodeURIComponent(title)}`,
            revisions: [{ revid: 9000 + idx }],
            categories: idx === 1 ? [{ title: 'Catégorie:Article de qualité' }] : [],
          };
        });
        return new Response(JSON.stringify({ query: { pages } }), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    };

    const source = new WikipediaTextSource({ fetchFn: mockFetch, minDelayMs: 0 });
    const results = await source.fetchCandidates({ excludePageIds: new Set(), limit: 8 });
    expect(results.length).toBe(8);
    expect(new Set(results.map((r) => r.category)).size).toBe(8);
    expect(results.every((r) => r.qualityBadge === 'Article de qualité')).toBe(true);
    expect(TECH_SEED_CATEGORIES.length).toBeGreaterThanOrEqual(8);
  });

  it('sends identifiable User-Agent, prioritizes quality badges, deduplicates used articles, and saves CC BY-SA 4.0 attribution', async () => {
    const capturedUserAgents: string[] = [];

    const mockFetch = async (urlStr: string, init?: RequestInit): Promise<Response> => {
      const headers = (init?.headers ?? {}) as Record<string, string>;
      if (headers['User-Agent']) {
        capturedUserAgents.push(headers['User-Agent']);
      }
      const u = new URL(urlStr);
      const listParam = u.searchParams.get('list');
      const propParam = u.searchParams.get('prop');
      const srsearch = u.searchParams.get('srsearch') ?? '';

      if (listParam === 'search') {
        if (srsearch.includes('Intelligence_artificielle')) {
          return new Response(
            JSON.stringify({
              query: {
                search: [
                  { pageid: 101, ns: 0, title: 'Apprentissage automatique' },
                  { pageid: 102, ns: 0, title: 'Exploration de données' },
                ],
              },
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ query: { search: [] } }), { status: 200 });
      }

      if (propParam?.includes('extracts')) {
        return new Response(
          JSON.stringify({
            query: {
              pages: {
                '101': {
                  pageid: 101,
                  ns: 0,
                  title: 'Apprentissage automatique',
                  extract: FROZEN_WIKI_EXTRACT,
                  fullurl: 'https://fr.wikipedia.org/wiki/Apprentissage_automatique',
                  revisions: [{ revid: 9001 }],
                  categories: [],
                },
                '102': {
                  pageid: 102,
                  ns: 0,
                  title: 'Exploration de données',
                  extract: FROZEN_WIKI_EXTRACT,
                  fullurl: 'https://fr.wikipedia.org/wiki/Exploration_de_donn%C3%A9es',
                  revisions: [{ revid: 9002 }],
                  categories: [{ title: 'Catégorie:Bon article' }],
                },
              },
            },
          }),
          { status: 200 },
        );
      }

      return new Response(JSON.stringify({}), { status: 200 });
    };

    const source = new WikipediaTextSource({ fetchFn: mockFetch, minDelayMs: 0 });
    const scorer: PassageScorer = {
      isAvailable: () => true,
      scoreAndSelect: async (article: RawSourceArticle, passage: RawSourcePassage) => {
        const text = assembleVerbatimFromIndices(passage.paragraphs, [0, 1]);
        if (!text) return null;
        return {
          passageText: text,
          suitabilityScore: article.qualityBadge ? 94 : 78,
          scorerUsedAi: true,
          scorerNote: 'Clear intro with natural French pacing.',
        };
      },
    };

    const storage = new FileStorage(tmpDir);
    await storage.ensureDirs();
    const dailyQueueService = new DailyQueueService(storage, source, scorer);
    const dummyTts: TtsProvider = {
      isAvailable: () => false,
      synthesizeSegment: async () => Buffer.alloc(0),
    };
    const config: ServerConfig = {
      port: 0,
      geminiApiKey: '',
      geminiTtsModel: 'gemini-3.8-flash-lite-tts',
      dataDir: tmpDir,
      ttsConcurrency: 1,
      ttsUnitDelayMs: 0,
    };
    const genService = new GenerationService(storage, dummyTts, {
      concurrency: 1,
      unitDelayMs: 0,
    });
    const app = createApiApp({
      config,
      storage,
      ttsProvider: dummyTts,
      generationService: genService,
      dailyQueueService,
    });

    server = http.createServer(app);
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('No address');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    const dailyRes = await fetch(`${baseUrl}/api/sources/daily`);
    expect(dailyRes.status).toBe(200);
    const { queue } = (await dailyRes.json()) as { queue: DailyQueueState };

    expect(capturedUserAgents.length).toBeGreaterThan(0);
    expect(capturedUserAgents[0]).toContain('ParlonsFrancais/');
    expect(queue.candidates.length).toBeGreaterThanOrEqual(1);
    // Bon article (102) picked ahead of standard (101)
    expect(queue.candidates[0]?.pageId).toBe(102);
    expect(queue.candidates[0]?.qualityBadge).toBe('Bon article');

    // Create a session from candidate 102 and verify attribution + usedPageIds tracking
    const picked = queue.candidates[0]!;
    const createRes = await fetch(`${baseUrl}/api/sessions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: picked.title,
        sourceText: picked.passageText,
        voiceId: 'Kore',
        profile: 'shadowing-natural',
        source: {
          provider: 'wikipedia',
          title: picked.title,
          url: picked.url,
          pageId: picked.pageId,
          revisionId: picked.revisionId,
          license: picked.license,
          qualityBadge: picked.qualityBadge,
          category: picked.category,
          retrievedAt: Date.now(),
        },
      }),
    });
    expect(createRes.status).toBe(201);
    const { session } = (await createRes.json()) as { session: Session };
    expect(session.source?.license).toBe('CC BY-SA 4.0');
    expect(session.source?.revisionId).toBe(9002);

    // Refresh queue: pageId 102 must now be excluded because it is marked used
    const refreshRes = await fetch(`${baseUrl}/api/sources/daily/refresh`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ useAiScoring: false }),
    });
    expect(refreshRes.status).toBe(200);
    const { queue: refreshed } = (await refreshRes.json()) as { queue: DailyQueueState };
    expect(refreshed.usedPageIds).toContain(102);
    expect(refreshed.candidates.some((c) => c.pageId === 102)).toBe(false);
  });
});
