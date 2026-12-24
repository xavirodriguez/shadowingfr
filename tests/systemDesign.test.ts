import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createApiApp } from '../src/server/app.ts';
import type { ServerConfig } from '../src/server/config.ts';
import { GenerationService } from '../src/server/generationService.ts';
import { FileStorage } from '../src/server/storage.ts';
import type { SystemDesignGenerator } from '../src/server/systemDesignGenerator.ts';
import type { TtsProvider } from '../src/server/ttsProvider.ts';
import {
  getCurriculumModuleByWeek,
  SYSTEM_DESIGN_INTERVIEW_STEPS,
  SYSTEM_DESIGN_METHODOLOGY,
  SYSTEM_DESIGN_MODULES,
  SYSTEM_DESIGN_OBJECTIVES,
  SYSTEM_DESIGN_PHASES,
  SYSTEM_DESIGN_RUBRIC_WEIGHTS,
} from '../src/shared/systemDesignCurriculum.ts';
import {
  formatSystemDesignMarkdown,
  getSystemDesignMarkdownFilename,
} from '../src/shared/systemDesignMarkdown.ts';
import type { SystemDesignDocument } from '../src/shared/types.ts';

function makeSampleDoc(week = 4): SystemDesignDocument {
  const mod = getCurriculumModuleByWeek(week)!;
  return {
    id: 'sd-doc-001',
    week: mod.week,
    slug: mod.slug,
    phase: mod.phaseLabel,
    title: 'Stratégies de caching',
    subtitle: mod.objective,
    summary: 'Guide synthétique de mise en cache distribuée en français.',
    estimatedReadMinutes: 10,
    focusNote: 'Service de lecture intensive',
    modelId: 'gemini-4-hydrogen',
    language: 'fr',
    concepts: [
      {
        name: 'Cache-aside',
        problemSolved: 'Réduire la charge directe sur la base de données.',
        explanation: 'L’application lit d’abord le cache puis charge la base en cas de miss.',
        keyTakeaway: 'Simple, robuste et résilient à la panne du cache.',
      },
    ],
    alternatives: [
      {
        option: 'Redis',
        strengths: 'Structures riches et réplication',
        tradeOffs: 'Mémoire coûteuse et exploitation',
        whenNotToUse: 'Petit trafic couvert par un index SQL',
        costImpact: 'Moyen à élevé selon la RAM',
      },
    ],
    diagrams: [
      {
        title: 'Flux Cache-aside',
        caption: 'Lecture prioritaire en mémoire avant repli base de données.',
        ascii: '┌────────┐     ┌───────┐\n│ Client │────▶│ Redis │\n└────────┘     └───────┘',
      },
    ],
    designWalkthrough: {
      scenarioTitle: 'Catalogue 5 000 req/s',
      functionalRequirements: ['Lire un article par identifiant'],
      nonFunctionalRequirements: ['Latence p99 < 50 ms'],
      capacityEstimation: ['5 000 req/s * 4 Ko = 20 Mo/s'],
      architectureSteps: ['Consulter Redis puis PostgreSQL en cas de miss'],
      apiAndDataModel: ['GET /v1/articles/:id'],
    },
    practiceAndDeliverable: {
      exercisePrompt: mod.practice,
      deliverableSummary: mod.deliverable,
      deliverableItems: ['Schéma de lecture/écriture', 'Politique TTL'],
      checklist: ['Définir le TTL', 'Protéger contre le cache stampede'],
    },
    risksAndFailures: [
      {
        scenario: 'Cache stampede',
        impact: 'Surcharge brutale de la base primaire',
        mitigation: 'Verrou applicatif ou jitter sur le TTL',
      },
    ],
    rubric: SYSTEM_DESIGN_RUBRIC_WEIGHTS.map((r) => ({
      criterion: r.criterion,
      weightPercent: r.weightPercent,
      selfCheckQuestions: [r.focus],
      redFlag: 'Ajouter Redis sans mesurer le goulot réel.',
    })),
    interviewProcess: SYSTEM_DESIGN_INTERVIEW_STEPS,
    createdAt: Date.UTC(2026, 11, 22),
    updatedAt: Date.UTC(2026, 11, 22),
  };
}

class StubTtsProvider implements TtsProvider {
  isAvailable(): boolean {
    return true;
  }
  async synthesizeSegment(): Promise<Buffer> {
    throw new Error('unused');
  }
}

class MockSdGenerator implements SystemDesignGenerator {
  lastArgs: { week: number; focusNote?: string } | null = null;
  isAvailable(): boolean {
    return true;
  }
  async generateDocument(week: number, focusNote?: string): Promise<SystemDesignDocument> {
    this.lastArgs = { week, focusNote };
    return { ...makeSampleDoc(week), focusNote };
  }
}

describe('System Design curriculum, Markdown exporter, and API endpoint', () => {
  let tmpDir: string;
  let server: http.Server | null = null;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'parlons-sd-test-'));
  });

  afterEach(async () => {
    if (server) {
      await new Promise<void>((resolve) => server?.close(() => resolve()));
      server = null;
    }
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it('includes all 6 phases, 14 weeks, 8 objectives, 4 stages, 10 interview steps, and rubric summing to 100%', () => {
    expect(SYSTEM_DESIGN_PHASES).toHaveLength(6);
    expect(SYSTEM_DESIGN_MODULES).toHaveLength(14);
    expect(SYSTEM_DESIGN_MODULES.map((m) => m.week)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14,
    ]);
    expect(SYSTEM_DESIGN_OBJECTIVES).toHaveLength(8);
    expect(SYSTEM_DESIGN_METHODOLOGY).toHaveLength(4);
    expect(SYSTEM_DESIGN_INTERVIEW_STEPS).toHaveLength(10);

    const totalWeight = SYSTEM_DESIGN_RUBRIC_WEIGHTS.reduce(
      (sum, item) => sum + item.weightPercent,
      0,
    );
    expect(totalWeight).toBe(100);

    const capstone = getCurriculumModuleByWeek(14);
    expect(capstone?.isCapstone).toBe(true);
    expect(capstone?.capstoneDeliverables).toHaveLength(10);
    expect(capstone?.functionalRequirements).toHaveLength(8);
    expect(capstone?.nonFunctionalRequirements).toHaveLength(7);
  });

  it('serializes a structured French document into clean Markdown with ASCII fences and rubric weights', () => {
    const doc = makeSampleDoc(4);
    const filename = getSystemDesignMarkdownFilename(doc);
    expect(filename).toBe('system-design-semaine-04-caching-strategies.md');

    const md = formatSystemDesignMarkdown(doc);
    expect(md).toContain('# Semaine 4 — Stratégies de caching');
    expect(md).toContain('## 01. Concepts fondamentaux');
    expect(md).toContain('## 02. Analyse et comparaison des alternatives');
    expect(md).toContain('Quand ne PAS l’utiliser');
    expect(md).toContain('```text');
    expect(md).toContain('Redis');
    expect(md).toContain('30 %');
    expect(md).toContain('- [ ] Définir le TTL');
  });

  it('validates week bounds on POST /api/system-design/generate and returns the generated document', async () => {
    const config: ServerConfig = {
      port: 0,
      geminiApiKey: 'test-key',
      geminiTtsModel: 'gemini-3.8-flash-lite-tts',
      dataDir: tmpDir,
      ttsConcurrency: 1,
      ttsUnitDelayMs: 0,
    };
    const storage = new FileStorage(tmpDir);
    await storage.ensureDirs();
    const tts = new StubTtsProvider();
    const sdGen = new MockSdGenerator();
    const app = createApiApp({
      config,
      storage,
      ttsProvider: tts,
      generationService: new GenerationService(storage, tts, { concurrency: 1, unitDelayMs: 0 }),
      systemDesignGenerator: sdGen,
    });
    server = http.createServer(app);
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', () => resolve()));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing server address');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    const badRes = await fetch(`${baseUrl}/api/system-design/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ week: 99 }),
    });
    expect(badRes.status).toBe(400);

    const okRes = await fetch(`${baseUrl}/api/system-design/generate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ week: 4, focusNote: 'Lecture massive' }),
    });
    expect(okRes.status).toBe(201);
    const body = (await okRes.json()) as { document: SystemDesignDocument };
    expect(body.document.week).toBe(4);
    expect(body.document.language).toBe('fr');
    expect(sdGen.lastArgs).toEqual({ week: 4, focusNote: 'Lecture massive' });
  });
});
