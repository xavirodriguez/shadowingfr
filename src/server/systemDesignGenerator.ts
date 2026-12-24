import crypto from 'node:crypto';
import { GoogleGenAI } from '@google/genai';
import {
  getCurriculumModuleByWeek,
  SYSTEM_DESIGN_INTERVIEW_STEPS,
  SYSTEM_DESIGN_RUBRIC_WEIGHTS,
  type CurriculumModule,
} from '../shared/systemDesignCurriculum.ts';
import type {
  SystemDesignAlternative,
  SystemDesignConcept,
  SystemDesignDiagram,
  SystemDesignDocument,
  SystemDesignRisk,
  SystemDesignRubricItem,
} from '../shared/types.ts';
import { TtsProviderError } from './ttsProvider.ts';

const SYSTEM_DESIGN_MODEL = 'gemini-4-hydrogen';

const globalSdAi = process.env['GEMINI_API_KEY']?.trim()
  ? new GoogleGenAI({
      apiKey: process.env['GEMINI_API_KEY'].trim(),
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    })
  : null;

export interface SystemDesignGenerator {
  isAvailable(): boolean;
  generateDocument(week: number, focusNote?: string): Promise<SystemDesignDocument>;
}

function asNonEmptyStringArray(value: unknown, fallback: string[] = []): string[] {
  if (!Array.isArray(value)) return fallback;
  const items = value
    .filter((v): v is string => typeof v === 'string')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  return items.length > 0 ? items : fallback;
}

function asTrimmedString(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback;
}

function classifyError(err: unknown): TtsProviderError {
  if (err instanceof TtsProviderError) return err;
  const record = typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : {};
  const statusVal =
    typeof record['status'] === 'number'
      ? record['status']
      : typeof record['statusCode'] === 'number'
        ? record['statusCode']
        : undefined;
  const message =
    err instanceof Error
      ? err.message
      : typeof record['message'] === 'string'
        ? record['message']
        : 'Unexpected generation failure';
  const lower = message.toLowerCase();

  if (
    statusVal === 429 ||
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('quota')
  ) {
    return new TtsProviderError(
      'SD_RATE_LIMITED',
      'Limite de requêtes Gemini atteinte. Réessayez dans quelques instants.',
      true,
      429,
    );
  }

  if (
    statusVal === 401 ||
    statusVal === 403 ||
    lower.includes('api_key_invalid') ||
    lower.includes('permission_denied')
  ) {
    return new TtsProviderError(
      'SD_UNAVAILABLE',
      'Authentification Gemini refusée. Vérifiez la clé GEMINI_API_KEY dans Settings > Secrets.',
      false,
      503,
    );
  }

  return new TtsProviderError('SD_ERROR', message, true, 502);
}

function buildModulePrompt(module: CurriculumModule, focusNote?: string): string {
  const lines: string[] = [
    `Génère un document d’étude complet de System Design en FRANÇAIS uniquement.`,
    `Semaine ${module.week} : ${module.title}`,
    `Phase : ${module.phaseLabel}`,
    `Objectif : ${module.objective}`,
    `Thèmes obligatoires à couvrir :`,
    ...module.topics.map((t) => `- ${t}`),
    `Exercice pratique de référence : ${module.practice}`,
    `Livrable attendu : ${module.deliverable}`,
  ];

  if (focusNote && focusNote.trim().length > 0) {
    lines.push(`Angle ou contexte demandé par l’apprenant : ${focusNote.trim()}`);
  }

  if (module.isCapstone) {
    lines.push('');
    lines.push('PROJET CAPSTONE (Semaine 14) — Plateforme de stockage et distribution multimédia :');
    if (module.functionalRequirements) {
      lines.push('Exigences fonctionnelles :');
      for (const req of module.functionalRequirements) lines.push(`- ${req}`);
    }
    if (module.nonFunctionalRequirements) {
      lines.push('Exigences non fonctionnelles :');
      for (const req of module.nonFunctionalRequirements) lines.push(`- ${req}`);
    }
    if (module.capstoneDeliverables) {
      lines.push('Les 10 livrables obligatoires à couvrir concrètement (architecture, diagrammes, APIs, modèle de données, cache, scalabilité, files, sécurité, observabilité, ADR) :');
      for (const d of module.capstoneDeliverables) lines.push(`- ${d}`);
    }
    lines.push('Fournis au moins 3 diagrammes ASCII complets (architecture globale, flux d’upload/traitement asynchrone, séquence de lecture CDN/sécurité) et détaille les 10 étapes de défense en entretien.');
  } else {
    lines.push('Fournis au moins 2 diagrammes ASCII propres et lisibles (max 76 caractères de large, caractères Unicode ┌─┐│└┘─▶ ou ASCII simple).');
  }

  lines.push('');
  lines.push('Contraintes de qualité :');
  lines.push('- Rédaction 100 % en français technique naturel, précis et idiomatique.');
  lines.push('- Explique toujours le POURQUOI, les compromis, les coûts relatifs et surtout QUAND NE PAS utiliser chaque composant (éviter la sur-ingénierie).');
  lines.push('- Pour `concepts`, couvre les notions clés du module (entre 4 et 7 concepts solides).');
  lines.push('- Pour `alternatives`, compare 3 à 5 choix architecturaux réalistes.');
  lines.push('- Pour `risksAndFailures`, décris 3 à 5 modes de panne concrets et leur mitigation.');
  lines.push('- Pour `rubric`, conserve exactement les 5 critères et pondérations : 20, 20, 30, 20, 10.');
  lines.push('- Pour `interviewProcess`, fournis exactement les 10 étapes concrètes appliquées à ce module.');

  return lines.join('\n');
}

export class GeminiSystemDesignGenerator implements SystemDesignGenerator {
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
      this.client = trimmed ? globalSdAi : null;
    }
  }

  isAvailable(): boolean {
    return this.client !== null;
  }

  async generateDocument(week: number, focusNote?: string): Promise<SystemDesignDocument> {
    if (!this.client) {
      throw new TtsProviderError(
        'SD_UNAVAILABLE',
        'La génération System Design nécessite GEMINI_API_KEY côté serveur.',
        false,
        503,
      );
    }

    const module = getCurriculumModuleByWeek(week);
    if (!module) {
      throw new TtsProviderError(
        'VALIDATION_FAILED',
        'La semaine demandée doit être comprise entre 1 et 14.',
        false,
        400,
      );
    }

    const trimmedFocus = focusNote?.trim().slice(0, 300) || undefined;

    try {
      const interaction = await this.client.interactions.create({
        model: SYSTEM_DESIGN_MODEL,
        system_instruction:
          'Tu es un architecte logiciel principal francophone. Tu rédiges des guides complets et rigoureux de System Design exclusivement en français. Tu privilégies les compromis chiffrés, la simplicité architecturale, et tu signales explicitement quand NE PAS utiliser une technologie. Tu réponds uniquement en JSON valide respectant le schéma fourni.',
        input: buildModulePrompt(module, trimmedFocus),
        generation_config: {
          thinking_level: 'medium',
        },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              title: { type: 'string' },
              subtitle: { type: 'string' },
              summary: { type: 'string' },
              estimatedReadMinutes: { type: 'integer' },
              concepts: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    name: { type: 'string' },
                    problemSolved: { type: 'string' },
                    explanation: { type: 'string' },
                    keyTakeaway: { type: 'string' },
                  },
                  required: ['name', 'problemSolved', 'explanation', 'keyTakeaway'],
                },
              },
              alternatives: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    option: { type: 'string' },
                    strengths: { type: 'string' },
                    tradeOffs: { type: 'string' },
                    whenNotToUse: { type: 'string' },
                    costImpact: { type: 'string' },
                  },
                  required: ['option', 'strengths', 'tradeOffs', 'whenNotToUse', 'costImpact'],
                },
              },
              diagrams: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    title: { type: 'string' },
                    caption: { type: 'string' },
                    ascii: { type: 'string' },
                  },
                  required: ['title', 'caption', 'ascii'],
                },
              },
              designWalkthrough: {
                type: 'object',
                properties: {
                  scenarioTitle: { type: 'string' },
                  functionalRequirements: { type: 'array', items: { type: 'string' } },
                  nonFunctionalRequirements: { type: 'array', items: { type: 'string' } },
                  capacityEstimation: { type: 'array', items: { type: 'string' } },
                  architectureSteps: { type: 'array', items: { type: 'string' } },
                  apiAndDataModel: { type: 'array', items: { type: 'string' } },
                },
                required: [
                  'scenarioTitle',
                  'functionalRequirements',
                  'nonFunctionalRequirements',
                  'capacityEstimation',
                  'architectureSteps',
                  'apiAndDataModel',
                ],
              },
              practiceAndDeliverable: {
                type: 'object',
                properties: {
                  exercisePrompt: { type: 'string' },
                  deliverableSummary: { type: 'string' },
                  deliverableItems: { type: 'array', items: { type: 'string' } },
                  checklist: { type: 'array', items: { type: 'string' } },
                },
                required: ['exercisePrompt', 'deliverableSummary', 'deliverableItems', 'checklist'],
              },
              risksAndFailures: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    scenario: { type: 'string' },
                    impact: { type: 'string' },
                    mitigation: { type: 'string' },
                  },
                  required: ['scenario', 'impact', 'mitigation'],
                },
              },
              rubric: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    criterion: { type: 'string' },
                    weightPercent: { type: 'integer' },
                    selfCheckQuestions: { type: 'array', items: { type: 'string' } },
                    redFlag: { type: 'string' },
                  },
                  required: ['criterion', 'weightPercent', 'selfCheckQuestions', 'redFlag'],
                },
              },
              interviewProcess: { type: 'array', items: { type: 'string' } },
            },
            required: [
              'title',
              'subtitle',
              'summary',
              'estimatedReadMinutes',
              'concepts',
              'alternatives',
              'diagrams',
              'designWalkthrough',
              'practiceAndDeliverable',
              'risksAndFailures',
              'rubric',
              'interviewProcess',
            ],
          },
        },
      });

      const rawJson = interaction.output_text?.trim();
      if (!rawJson) {
        throw new TtsProviderError(
          'SD_EMPTY_RESPONSE',
          'Gemini a retourné une réponse vide. Réessayez.',
          true,
          502,
        );
      }

      const parsed = JSON.parse(rawJson) as Record<string, unknown>;
      const rawConcepts = Array.isArray(parsed['concepts']) ? parsed['concepts'] : [];
      const concepts: SystemDesignConcept[] = rawConcepts
        .filter((c): c is Record<string, unknown> => typeof c === 'object' && c !== null)
        .map((c) => ({
          name: asTrimmedString(c['name'], 'Concept'),
          problemSolved: asTrimmedString(c['problemSolved']),
          explanation: asTrimmedString(c['explanation']),
          keyTakeaway: asTrimmedString(c['keyTakeaway']),
        }))
        .filter((c) => c.explanation.length > 0);

      const rawAlternatives = Array.isArray(parsed['alternatives']) ? parsed['alternatives'] : [];
      const alternatives: SystemDesignAlternative[] = rawAlternatives
        .filter((a): a is Record<string, unknown> => typeof a === 'object' && a !== null)
        .map((a) => ({
          option: asTrimmedString(a['option'], 'Alternative'),
          strengths: asTrimmedString(a['strengths']),
          tradeOffs: asTrimmedString(a['tradeOffs']),
          whenNotToUse: asTrimmedString(a['whenNotToUse']),
          costImpact: asTrimmedString(a['costImpact']),
        }))
        .filter((a) => a.strengths.length > 0 || a.tradeOffs.length > 0);

      const rawDiagrams = Array.isArray(parsed['diagrams']) ? parsed['diagrams'] : [];
      const diagrams: SystemDesignDiagram[] = rawDiagrams
        .filter((d): d is Record<string, unknown> => typeof d === 'object' && d !== null)
        .map((d) => ({
          title: asTrimmedString(d['title'], 'Schéma d’architecture'),
          caption: asTrimmedString(d['caption']),
          ascii: typeof d['ascii'] === 'string' ? d['ascii'].replace(/\r\n/g, '\n').trimEnd() : '',
        }))
        .filter((d) => d.ascii.trim().length > 0);

      const rawRisks = Array.isArray(parsed['risksAndFailures']) ? parsed['risksAndFailures'] : [];
      const risksAndFailures: SystemDesignRisk[] = rawRisks
        .filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null)
        .map((r) => ({
          scenario: asTrimmedString(r['scenario'], 'Panne potentielle'),
          impact: asTrimmedString(r['impact']),
          mitigation: asTrimmedString(r['mitigation']),
        }))
        .filter((r) => r.impact.length > 0 || r.mitigation.length > 0);

      const rawRubric = Array.isArray(parsed['rubric']) ? parsed['rubric'] : [];
      const rubric: SystemDesignRubricItem[] = SYSTEM_DESIGN_RUBRIC_WEIGHTS.map((expected, idx) => {
        const candidate = rawRubric[idx];
        if (typeof candidate === 'object' && candidate !== null) {
          const rec = candidate as Record<string, unknown>;
          return {
            criterion: expected.criterion,
            weightPercent: expected.weightPercent,
            selfCheckQuestions: asNonEmptyStringArray(rec['selfCheckQuestions'], [expected.focus]),
            redFlag: asTrimmedString(
              rec['redFlag'],
              'Ajouter des composants sans justification de coût ni de charge.',
            ),
          };
        }
        return {
          criterion: expected.criterion,
          weightPercent: expected.weightPercent,
          selfCheckQuestions: [expected.focus],
          redFlag: 'Ajouter des composants sans justification de coût ni de charge.',
        };
      });

      const walkthroughRaw =
        typeof parsed['designWalkthrough'] === 'object' && parsed['designWalkthrough'] !== null
          ? (parsed['designWalkthrough'] as Record<string, unknown>)
          : {};
      const practiceRaw =
        typeof parsed['practiceAndDeliverable'] === 'object' && parsed['practiceAndDeliverable'] !== null
          ? (parsed['practiceAndDeliverable'] as Record<string, unknown>)
          : {};

      const estMinutesRaw = Number(parsed['estimatedReadMinutes']);
      const estimatedReadMinutes = Number.isFinite(estMinutesRaw)
        ? Math.max(4, Math.min(35, Math.round(estMinutesRaw)))
        : module.isCapstone
          ? 18
          : 10;

      const now = Date.now();
      return {
        id: crypto.randomUUID(),
        week: module.week,
        slug: module.slug,
        phase: module.phaseLabel,
        title: asTrimmedString(parsed['title'], module.title),
        subtitle: asTrimmedString(parsed['subtitle'], module.objective),
        summary: asTrimmedString(parsed['summary'], module.objective),
        estimatedReadMinutes,
        focusNote: trimmedFocus,
        modelId: SYSTEM_DESIGN_MODEL,
        language: 'fr',
        concepts,
        alternatives,
        diagrams,
        designWalkthrough: {
          scenarioTitle: asTrimmedString(walkthroughRaw['scenarioTitle'], module.title),
          functionalRequirements: asNonEmptyStringArray(
            walkthroughRaw['functionalRequirements'],
            module.functionalRequirements ?? [],
          ),
          nonFunctionalRequirements: asNonEmptyStringArray(
            walkthroughRaw['nonFunctionalRequirements'],
            module.nonFunctionalRequirements ?? [],
          ),
          capacityEstimation: asNonEmptyStringArray(walkthroughRaw['capacityEstimation']),
          architectureSteps: asNonEmptyStringArray(walkthroughRaw['architectureSteps']),
          apiAndDataModel: asNonEmptyStringArray(walkthroughRaw['apiAndDataModel']),
        },
        practiceAndDeliverable: {
          exercisePrompt: asTrimmedString(practiceRaw['exercisePrompt'], module.practice),
          deliverableSummary: asTrimmedString(practiceRaw['deliverableSummary'], module.deliverable),
          deliverableItems: asNonEmptyStringArray(
            practiceRaw['deliverableItems'],
            module.capstoneDeliverables ?? [module.deliverable],
          ),
          checklist: asNonEmptyStringArray(practiceRaw['checklist'], [module.deliverable]),
        },
        risksAndFailures,
        rubric,
        interviewProcess: asNonEmptyStringArray(
          parsed['interviewProcess'],
          SYSTEM_DESIGN_INTERVIEW_STEPS,
        ),
        createdAt: now,
        updatedAt: now,
      };
    } catch (err) {
      throw classifyError(err);
    }
  }
}
