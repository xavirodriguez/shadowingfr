import React, { useMemo, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  Loader2,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import {
  SYSTEM_DESIGN_INTERVIEW_STEPS,
  SYSTEM_DESIGN_METHODOLOGY,
  SYSTEM_DESIGN_MODULES,
  SYSTEM_DESIGN_OBJECTIVES,
  SYSTEM_DESIGN_PHASES,
  SYSTEM_DESIGN_RUBRIC_WEIGHTS,
  type CurriculumModule,
} from '../shared/systemDesignCurriculum.ts';
import {
  formatSystemDesignMarkdown,
  getSystemDesignMarkdownFilename,
} from '../shared/systemDesignMarkdown.ts';
import type { SystemDesignDocument, SystemDesignProgressMap } from '../shared/types.ts';

interface SystemDesignStudioProps {
  docs: SystemDesignDocument[];
  progressMap: SystemDesignProgressMap;
  loadingLocal: boolean;
  aiAvailable: boolean;
  onGenerate: (week: number, focusNote?: string) => Promise<SystemDesignDocument>;
  onDeleteDoc: (docId: string) => Promise<void>;
  onToggleComplete: (week: number) => Promise<void>;
}

function formatDateFr(ts: number): string {
  try {
    return new Intl.DateTimeFormat('fr-FR', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    }).format(new Date(ts));
  } catch {
    return new Date(ts).toISOString().slice(0, 10);
  }
}

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

function triggerMarkdownDownload(doc: SystemDesignDocument): void {
  const markdown = formatSystemDesignMarkdown(doc);
  const blob = new Blob([markdown], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = getSystemDesignMarkdownFilename(doc);
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const PHASE_FILTERS: Array<{ id: string; label: string }> = [
  { id: 'all', label: 'Tous' },
  { id: 'phase-1', label: 'I' },
  { id: 'phase-2', label: 'II' },
  { id: 'phase-3', label: 'III' },
  { id: 'phase-4', label: 'IV' },
  { id: 'phase-5', label: 'V' },
  { id: 'phase-6', label: 'VI' },
];

export const SystemDesignStudio: React.FC<SystemDesignStudioProps> = ({
  docs,
  progressMap,
  loadingLocal,
  aiAvailable,
  onGenerate,
  onDeleteDoc,
  onToggleComplete,
}) => {
  const [selectedWeek, setSelectedWeek] = useState<number>(1);
  const [phaseFilter, setPhaseFilter] = useState<string>('all');
  const [selectedDocIdByWeek, setSelectedDocIdByWeek] = useState<Record<number, string>>({});
  const [showFocusInput, setShowFocusInput] = useState(false);
  const [focusNote, setFocusNote] = useState('');
  const [showOverviewGuide, setShowOverviewGuide] = useState(false);

  const [generatingWeek, setGeneratingWeek] = useState<number | null>(null);
  const [genError, setGenError] = useState<string | null>(null);
  const [copiedMd, setCopiedMd] = useState(false);
  const [exportedMd, setExportedMd] = useState(false);
  const [copiedDiagramIdx, setCopiedDiagramIdx] = useState<number | null>(null);
  const [checkedItems, setCheckedItems] = useState<Record<string, boolean>>({});

  const docsByWeek = useMemo(() => {
    const map = new Map<number, SystemDesignDocument[]>();
    for (const doc of docs) {
      const existing = map.get(doc.week);
      if (existing) {
        existing.push(doc);
      } else {
        map.set(doc.week, [doc]);
      }
    }
    return map;
  }, [docs]);

  const activeModule: CurriculumModule =
    SYSTEM_DESIGN_MODULES.find((m) => m.week === selectedWeek) ?? SYSTEM_DESIGN_MODULES[0]!;
  const weekDocs = docsByWeek.get(activeModule.week) ?? [];
  const chosenDocId = selectedDocIdByWeek[activeModule.week];
  const activeDoc =
    weekDocs.find((d) => d.id === chosenDocId) ?? weekDocs[0] ?? null;

  const isCompleted = Boolean(progressMap[activeModule.week]);
  const completedCount = useMemo(
    () => SYSTEM_DESIGN_MODULES.filter((m) => Boolean(progressMap[m.week])).length,
    [progressMap],
  );
  const progressPercent = Math.round((completedCount / SYSTEM_DESIGN_MODULES.length) * 100);
  const isGeneratingCurrent = generatingWeek === activeModule.week;

  const visiblePhases = useMemo(
    () =>
      phaseFilter === 'all'
        ? SYSTEM_DESIGN_PHASES
        : SYSTEM_DESIGN_PHASES.filter((p) => p.id === phaseFilter),
    [phaseFilter],
  );

  const handleSelectWeek = (week: number) => {
    setSelectedWeek(week);
    setGenError(null);
    setCopiedMd(false);
    setExportedMd(false);
    setCopiedDiagramIdx(null);
  };

  const handleGenerateClick = async () => {
    if (generatingWeek !== null) return;
    setGeneratingWeek(activeModule.week);
    setGenError(null);
    setCopiedMd(false);
    setExportedMd(false);
    try {
      const created = await onGenerate(
        activeModule.week,
        focusNote.trim().length > 0 ? focusNote.trim() : undefined,
      );
      setSelectedDocIdByWeek((prev) => ({ ...prev, [activeModule.week]: created.id }));
      setFocusNote('');
      setShowFocusInput(false);
    } catch (err) {
      setGenError(
        err instanceof Error
          ? err.message
          : 'Impossible de générer ce document. Réessayez.',
      );
    } finally {
      setGeneratingWeek(null);
    }
  };

  const handleCopyMarkdown = async () => {
    if (!activeDoc) return;
    const ok = await copyTextSafe(formatSystemDesignMarkdown(activeDoc));
    if (ok) {
      setCopiedMd(true);
      window.setTimeout(() => setCopiedMd(false), 1800);
    }
  };

  const handleExportMarkdown = () => {
    if (!activeDoc) return;
    triggerMarkdownDownload(activeDoc);
    setExportedMd(true);
    window.setTimeout(() => setExportedMd(false), 1800);
  };

  const handleCopyDiagram = async (idx: number, ascii: string) => {
    const ok = await copyTextSafe(ascii);
    if (ok) {
      setCopiedDiagramIdx(idx);
      window.setTimeout(() => setCopiedDiagramIdx(null), 1600);
    }
  };

  const handleDeleteCurrent = async () => {
    if (!activeDoc) return;
    const targetId = activeDoc.id;
    const remaining = weekDocs.filter((d) => d.id !== targetId);
    await onDeleteDoc(targetId);
    setSelectedDocIdByWeek((prev) => {
      const next = { ...prev };
      if (remaining[0]) {
        next[activeModule.week] = remaining[0].id;
      } else {
        delete next[activeModule.week];
      }
      return next;
    });
  };

  return (
    <div className="mx-auto max-w-[1320px] px-6 py-8">
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-[310px_minmax(0,1fr)] items-start">
        {/* Curriculum Rail */}
        <aside className="rounded-xl border border-[#E4E4E7] bg-[#FFFFFF] p-5 lg:sticky lg:top-6">
          <div className="flex items-baseline justify-between gap-2">
            <h1 className="font-serif text-xl font-semibold tracking-tight text-[#18181B]">
              System Design
            </h1>
            <span className="font-mono text-xs tabular-nums text-[#52525B]">
              {completedCount} / {SYSTEM_DESIGN_MODULES.length}
            </span>
          </div>
          <p className="mt-1 text-xs leading-relaxed text-[#52525B]">
            Itinéraire de 14 semaines · Guides générés en français et stockés localement.
          </p>

          <div
            className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-[#E4E4E7]"
            aria-label={`Progression ${completedCount} sur ${SYSTEM_DESIGN_MODULES.length}`}
          >
            <div
              className="h-full bg-[#1D4ED8] transition-all duration-200"
              style={{ width: `${progressPercent}%` }}
            />
          </div>

          <div
            role="tablist"
            aria-label="Filtrer par phase"
            className="mt-4 flex flex-wrap items-center gap-1 rounded-lg bg-[#FAF9F6] p-1"
          >
            {PHASE_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={phaseFilter === f.id}
                onClick={() => setPhaseFilter(f.id)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  phaseFilter === f.id
                    ? 'bg-[#FFFFFF] text-[#18181B] shadow-xs'
                    : 'text-[#52525B] hover:text-[#18181B]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          <nav
            aria-label="Modules System Design"
            className="mt-4 max-h-[540px] space-y-4 overflow-y-auto pr-1"
          >
            {visiblePhases.map((phase) => {
              const phaseModules = SYSTEM_DESIGN_MODULES.filter((m) => m.phaseId === phase.id);
              return (
                <div key={phase.id}>
                  <p className="px-2 pb-1.5 text-xs font-semibold text-[#52525B]">
                    {phase.roman} · {phase.title}
                  </p>
                  <div className="space-y-0.5">
                    {phaseModules.map((mod) => {
                      const active = mod.week === activeModule.week;
                      const done = Boolean(progressMap[mod.week]);
                      const savedCount = docsByWeek.get(mod.week)?.length ?? 0;
                      return (
                        <button
                          key={mod.week}
                          type="button"
                          onClick={() => handleSelectWeek(mod.week)}
                          className={`flex w-full items-start justify-between gap-2 rounded-lg px-2.5 py-2 text-left transition-colors ${
                            active
                              ? 'bg-[#EFF6FF] text-[#1E3A8A]'
                              : 'text-[#18181B] hover:bg-[#FAF9F6]'
                          }`}
                        >
                          <div className="flex min-w-0 items-start gap-2.5">
                            <span
                              className={`mt-0.5 font-mono text-xs tabular-nums shrink-0 ${
                                active ? 'font-semibold text-[#1D4ED8]' : 'text-[#52525B]'
                              }`}
                            >
                              S{String(mod.week).padStart(2, '0')}
                            </span>
                            <div className="min-w-0">
                              <div className="truncate text-sm font-medium leading-snug">
                                {mod.title}
                              </div>
                              {savedCount > 0 && (
                                <div className="mt-0.5 text-[11px] text-[#52525B] tabular-nums">
                                  {savedCount} {savedCount === 1 ? 'document' : 'documents'}
                                </div>
                              )}
                            </div>
                          </div>
                          {done && (
                            <CheckCircle2
                              className="mt-0.5 h-4 w-4 shrink-0 text-[#047857]"
                              aria-label="Terminé"
                            />
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </nav>

          <button
            type="button"
            onClick={() => setShowOverviewGuide((v) => !v)}
            className="mt-4 flex w-full items-center justify-between border-t border-[#E4E4E7] pt-3 text-xs font-medium text-[#52525B] hover:text-[#18181B] transition-colors"
          >
            <span>Objectifs, méthode et rubrique</span>
            {showOverviewGuide ? (
              <ChevronUp className="h-3.5 w-3.5 shrink-0" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5 shrink-0" />
            )}
          </button>
        </aside>

        {/* Main Workspace */}
        <section className="min-w-0 space-y-6">
          {/* Optional Curriculum Charter Panel */}
          {showOverviewGuide && (
            <div className="rounded-xl border border-[#E4E4E7] bg-[#FFFFFF] p-6 space-y-6">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <h2 className="font-serif text-xl font-semibold text-[#18181B]">
                    Cadre de l’itinéraire System Design
                  </h2>
                  <p className="mt-1 text-sm text-[#52525B]">
                    Objectifs d’apprentissage, méthode en quatre étapes et grille d’évaluation commune aux 14 semaines.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowOverviewGuide(false)}
                  className="text-xs font-medium text-[#52525B] hover:text-[#18181B] whitespace-nowrap shrink-0"
                >
                  Fermer
                </button>
              </div>

              <div className="grid grid-cols-1 gap-6 md:grid-cols-2 border-t border-[#E4E4E7] pt-5">
                <div>
                  <h3 className="text-sm font-semibold text-[#18181B]">
                    8 objectifs d’apprentissage
                  </h3>
                  <ol className="mt-2.5 space-y-1.5 text-sm leading-relaxed text-[#52525B] list-decimal pl-5">
                    {SYSTEM_DESIGN_OBJECTIVES.map((obj) => (
                      <li key={obj}>{obj}</li>
                    ))}
                  </ol>
                </div>
                <div className="space-y-5">
                  <div>
                    <h3 className="text-sm font-semibold text-[#18181B]">
                      Méthodologie par module
                    </h3>
                    <dl className="mt-2.5 space-y-2 text-sm">
                      {SYSTEM_DESIGN_METHODOLOGY.map((m) => (
                        <div key={m.stage} className="flex gap-2">
                          <dt className="font-semibold text-[#18181B] shrink-0">{m.stage} :</dt>
                          <dd className="text-[#52525B]">{m.description}</dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                  <div>
                    <h3 className="text-sm font-semibold text-[#18181B]">
                      Grille d’évaluation
                    </h3>
                    <div className="mt-2 overflow-x-auto">
                      <table className="w-full text-left text-sm">
                        <tbody className="divide-y divide-[#E4E4E7]">
                          {SYSTEM_DESIGN_RUBRIC_WEIGHTS.map((r) => (
                            <tr key={r.criterion}>
                              <td className="py-1.5 pr-3 text-[#18181B]">{r.criterion}</td>
                              <td className="py-1.5 text-right font-mono text-xs tabular-nums text-[#52525B]">
                                {r.weightPercent} %
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Active Module Header Card */}
          <div className="rounded-xl border border-[#E4E4E7] bg-[#FFFFFF] p-6 sm:p-8">
            <div className="flex flex-wrap items-center gap-2 text-xs text-[#52525B]">
              <span className="font-mono tabular-nums">Semaine {activeModule.week}</span>
              <span aria-hidden="true">·</span>
              <span>{activeModule.phaseLabel}</span>
              {activeModule.isCapstone && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-medium text-[#1D4ED8]">Projet intégrateur</span>
                </>
              )}
              {isCompleted && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex items-center gap-1 font-medium text-[#047857]">
                    <Check className="h-3.5 w-3.5" />
                    Terminé
                  </span>
                </>
              )}
            </div>

            <div className="mt-2 flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
              <div className="max-w-2xl">
                <h2 className="font-serif text-2xl sm:text-3xl font-semibold tracking-tight text-[#18181B]">
                  {activeModule.title}
                </h2>
                <p className="mt-2 text-[15px] leading-relaxed text-[#52525B]">
                  {activeModule.objective}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void onToggleComplete(activeModule.week)}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                    isCompleted
                      ? 'border-[#047857]/30 bg-[#ECFDF5] text-[#047857] hover:bg-[#D1FAE5]'
                      : 'border-[#E4E4E7] bg-[#FFFFFF] text-[#18181B] hover:bg-[#FAF9F6]'
                  }`}
                >
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  <span>{isCompleted ? 'Terminé' : 'Marquer terminé'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleGenerateClick()}
                  disabled={generatingWeek !== null || !aiAvailable}
                  className="inline-flex items-center gap-2 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-50 transition-colors"
                >
                  {isGeneratingCurrent ? (
                    <>
                      <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                      <span>Génération…</span>
                    </>
                  ) : activeDoc ? (
                    <>
                      <RefreshCw className="h-4 w-4 shrink-0" />
                      <span>Nouvelle version</span>
                    </>
                  ) : (
                    <>
                      <BookOpen className="h-4 w-4 shrink-0" />
                      <span>Générer le document</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {!aiAvailable && (
              <p className="mt-4 flex items-center gap-2 text-xs text-[#B45309]">
                <AlertCircle className="h-4 w-4 shrink-0" />
                <span>
                  La génération en ligne nécessite GEMINI_API_KEY côté serveur. Vos documents déjà enregistrés restent lisibles hors ligne.
                </span>
              </p>
            )}

            {/* Optional Focus Prompt Toggle */}
            <div className="mt-4 border-t border-[#E4E4E7] pt-3">
              <button
                type="button"
                onClick={() => setShowFocusInput((v) => !v)}
                className="text-xs font-medium text-[#52525B] hover:text-[#18181B] transition-colors"
              >
                {showFocusInput ? 'Masquer l’angle personnalisé' : 'Préciser un angle ou cas d’usage (optionnel)'}
              </button>
              {showFocusInput && (
                <div className="mt-2.5 flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={focusNote}
                    maxLength={300}
                    onChange={(e) => setFocusNote(e.target.value)}
                    placeholder="Ex. : plateforme de réservation à fort trafic, préparation entretien senior…"
                    className="w-full rounded-lg border border-[#E4E4E7] bg-[#FAF9F6] px-3.5 py-2 text-sm text-[#18181B] placeholder:text-[#71717A] focus:border-[#1D4ED8] focus:bg-[#FFFFFF]"
                  />
                  <span className="self-center font-mono text-[11px] tabular-nums text-[#71717A] whitespace-nowrap shrink-0">
                    {focusNote.length}/300
                  </span>
                </div>
              )}
            </div>

            {genError && (
              <div
                role="alert"
                className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#B45309]/30 bg-[#FFFBEB] px-4 py-3 text-sm text-[#92400E]"
              >
                <div className="flex items-center gap-2">
                  <AlertCircle className="h-4 w-4 shrink-0" />
                  <span>{genError}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleGenerateClick()}
                  className="text-xs font-semibold underline hover:no-underline whitespace-nowrap shrink-0"
                >
                  Réessayer
                </button>
              </div>
            )}

            {/* Saved Versions Bar */}
            {weekDocs.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-[#E4E4E7] pt-4">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="mr-1 text-xs text-[#52525B]">Versions locales :</span>
                  {weekDocs.map((doc, idx) => {
                    const selected = activeDoc?.id === doc.id;
                    return (
                      <button
                        key={doc.id}
                        type="button"
                        onClick={() =>
                          setSelectedDocIdByWeek((prev) => ({
                            ...prev,
                            [activeModule.week]: doc.id,
                          }))
                        }
                        className={`rounded-md border px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                          selected
                            ? 'border-[#1D4ED8]/40 bg-[#EFF6FF] text-[#1D4ED8]'
                            : 'border-[#E4E4E7] bg-[#FFFFFF] text-[#52525B] hover:text-[#18181B]'
                        }`}
                      >
                        v{weekDocs.length - idx} · {formatDateFr(doc.createdAt)}
                      </button>
                    );
                  })}
                </div>

                {activeDoc && (
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => void handleCopyMarkdown()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#FAF9F6] whitespace-nowrap shrink-0 transition-colors"
                    >
                      {copiedMd ? <Check className="h-3.5 w-3.5 text-[#047857]" /> : <Copy className="h-3.5 w-3.5" />}
                      <span>{copiedMd ? 'Copié' : 'Copier Markdown'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleExportMarkdown}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#FAF9F6] whitespace-nowrap shrink-0 transition-colors"
                    >
                      {exportedMd ? <Check className="h-3.5 w-3.5 text-[#047857]" /> : <Download className="h-3.5 w-3.5" />}
                      <span>{exportedMd ? 'Exporté' : 'Exporter .md'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteCurrent()}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-2.5 py-1.5 text-xs font-medium text-[#52525B] hover:border-[#BE123C]/40 hover:text-[#BE123C] whitespace-nowrap shrink-0 transition-colors"
                      aria-label="Supprimer cette version"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>Supprimer</span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Generating Skeleton */}
          {isGeneratingCurrent && (
            <div className="rounded-xl border border-[#E4E4E7] bg-[#FFFFFF] p-8 space-y-5">
              <div className="flex items-center gap-3 text-sm font-medium text-[#1D4ED8]">
                <Loader2 className="h-4 w-4 animate-spin shrink-0" />
                <span>
                  Rédaction du guide en français (concepts, compromis, diagrammes ASCII, exercice et grille d’évaluation)…
                </span>
              </div>
              <div className="space-y-3 animate-pulse">
                <div className="h-6 w-2/3 rounded bg-[#E4E4E7]/70" />
                <div className="h-4 w-full rounded bg-[#E4E4E7]/50" />
                <div className="h-4 w-5/6 rounded bg-[#E4E4E7]/50" />
                <div className="mt-4 h-36 w-full rounded-lg bg-[#FAF9F6] border border-[#E4E4E7]" />
              </div>
            </div>
          )}

          {/* Syllabus Preview (when no saved document is active and not generating) */}
          {!isGeneratingCurrent && !activeDoc && !loadingLocal && (
            <div className="rounded-xl border border-[#E4E4E7] bg-[#FFFFFF] p-6 sm:p-8 space-y-6">
              <div>
                <h3 className="font-serif text-xl font-semibold text-[#18181B]">
                  Programme de la semaine {activeModule.week}
                </h3>
                <p className="mt-1 text-sm text-[#52525B]">
                  Générez le document pour obtenir le cours détaillé en français, des diagrammes ASCII et la grille d’auto-évaluation.
                </p>
              </div>

              <div className="border-t border-[#E4E4E7] pt-5">
                <h4 className="text-sm font-semibold text-[#18181B]">Thèmes couverts</h4>
                <ul className="mt-3 grid grid-cols-1 gap-x-6 gap-y-1.5 sm:grid-cols-2 text-sm text-[#52525B]">
                  {activeModule.topics.map((topic) => (
                    <li key={topic} className="flex items-start gap-2">
                      <span aria-hidden="true" className="text-[#A1A1AA]">
                        —
                      </span>
                      <span>{topic}</span>
                    </li>
                  ))}
                </ul>
              </div>

              {activeModule.isCapstone && (
                <div className="grid grid-cols-1 gap-6 md:grid-cols-2 border-t border-[#E4E4E7] pt-5">
                  <div>
                    <h4 className="text-sm font-semibold text-[#18181B]">
                      Exigences fonctionnelles
                    </h4>
                    <ul className="mt-2 space-y-1.5 text-sm text-[#52525B] list-disc pl-5">
                      {(activeModule.functionalRequirements ?? []).map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h4 className="text-sm font-semibold text-[#18181B]">
                      Exigences non fonctionnelles
                    </h4>
                    <ul className="mt-2 space-y-1.5 text-sm text-[#52525B] list-disc pl-5">
                      {(activeModule.nonFunctionalRequirements ?? []).map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-6 md:grid-cols-2 border-t border-[#E4E4E7] pt-5">
                <div>
                  <h4 className="text-sm font-semibold text-[#18181B]">Exercice pratique</h4>
                  <p className="mt-2 text-sm leading-relaxed text-[#52525B]">
                    {activeModule.practice}
                  </p>
                </div>
                <div>
                  <h4 className="text-sm font-semibold text-[#18181B]">Livrable attendu</h4>
                  <p className="mt-2 text-sm leading-relaxed text-[#52525B]">
                    {activeModule.deliverable}
                  </p>
                  {activeModule.capstoneDeliverables && (
                    <ul className="mt-2 space-y-1 text-xs text-[#52525B] list-disc pl-5">
                      {activeModule.capstoneDeliverables.map((d) => (
                        <li key={d}>{d}</li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <div className="border-t border-[#E4E4E7] pt-5">
                <h4 className="text-sm font-semibold text-[#18181B]">
                  Processus attendu en entretien (10 étapes)
                </h4>
                <ol className="mt-2.5 grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2 text-sm text-[#52525B] list-decimal pl-5">
                  {SYSTEM_DESIGN_INTERVIEW_STEPS.map((step) => (
                    <li key={step}>{step}</li>
                  ))}
                </ol>
              </div>
            </div>
          )}

          {/* Full Structured Document Reader */}
          {!isGeneratingCurrent && activeDoc && (
            <article className="rounded-xl border border-[#E4E4E7] bg-[#FFFFFF] p-6 sm:p-10 space-y-10">
              <header className="space-y-3 border-b border-[#E4E4E7] pb-7">
                <div className="flex flex-wrap items-center gap-2 text-xs text-[#52525B]">
                  <span>Français</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {activeDoc.estimatedReadMinutes} min de lecture
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {formatDateFr(activeDoc.createdAt)}
                  </span>
                  {activeDoc.focusNote && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#18181B]">Angle : {activeDoc.focusNote}</span>
                    </>
                  )}
                </div>
                <h3 className="font-serif text-2xl sm:text-3xl font-semibold tracking-tight text-[#18181B]">
                  {activeDoc.title}
                </h3>
                <p className="text-base font-medium text-[#3F3F46] max-w-[70ch]">
                  {activeDoc.subtitle}
                </p>
                <p className="text-[15px] leading-[1.7] text-[#52525B] max-w-[72ch]">
                  {activeDoc.summary}
                </p>
              </header>

              {/* 01. Concepts */}
              <section className="space-y-6">
                <h4 className="font-serif text-xl font-semibold text-[#18181B]">
                  01. Concepts fondamentaux
                </h4>
                <div className="divide-y divide-[#E4E4E7]">
                  {activeDoc.concepts.map((concept) => (
                    <div key={concept.name} className="py-5 first:pt-0 last:pb-0 space-y-2 max-w-[72ch]">
                      <h5 className="text-base font-semibold text-[#18181B]">
                        {concept.name}
                      </h5>
                      {concept.problemSolved && (
                        <p className="text-sm text-[#1D4ED8] font-medium">
                          Problème résolu : {concept.problemSolved}
                        </p>
                      )}
                      <p className="text-[15px] leading-[1.68] text-[#27272A]">
                        {concept.explanation}
                      </p>
                      {concept.keyTakeaway && (
                        <p className="text-sm text-[#52525B]">
                          <span className="font-semibold text-[#18181B]">À retenir :</span>{' '}
                          {concept.keyTakeaway}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </section>

              {/* 02. Alternatives & Trade-offs */}
              <section className="space-y-4 border-t border-[#E4E4E7] pt-8">
                <div>
                  <h4 className="font-serif text-xl font-semibold text-[#18181B]">
                    02. Analyse et comparaison des alternatives
                  </h4>
                  <p className="mt-1 text-sm text-[#52525B]">
                    Comparer les compromis et savoir explicitement quand éviter une technologie.
                  </p>
                </div>
                <div className="overflow-x-auto rounded-lg border border-[#E4E4E7]">
                  <table className="w-full min-w-[680px] border-collapse text-left text-sm">
                    <thead className="bg-[#FAF9F6] text-xs font-semibold text-[#52525B]">
                      <tr>
                        <th className="px-4 py-3 border-b border-[#E4E4E7]">Option</th>
                        <th className="px-4 py-3 border-b border-[#E4E4E7]">Forces</th>
                        <th className="px-4 py-3 border-b border-[#E4E4E7]">Compromis</th>
                        <th className="px-4 py-3 border-b border-[#E4E4E7]">Quand ne pas l’utiliser</th>
                        <th className="px-4 py-3 border-b border-[#E4E4E7]">Coût</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E4E7]">
                      {activeDoc.alternatives.map((alt) => (
                        <tr key={alt.option} className="align-top">
                          <td className="px-4 py-3 font-semibold text-[#18181B]">{alt.option}</td>
                          <td className="px-4 py-3 text-[#27272A] leading-relaxed">{alt.strengths}</td>
                          <td className="px-4 py-3 text-[#52525B] leading-relaxed">{alt.tradeOffs}</td>
                          <td className="px-4 py-3 text-[#92400E] leading-relaxed">{alt.whenNotToUse}</td>
                          <td className="px-4 py-3 text-[#52525B] leading-relaxed">{alt.costImpact}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* 03. ASCII Diagrams */}
              <section className="space-y-6 border-t border-[#E4E4E7] pt-8">
                <h4 className="font-serif text-xl font-semibold text-[#18181B]">
                  03. Architecture et diagrammes ASCII
                </h4>
                <div className="space-y-6">
                  {activeDoc.diagrams.map((diagram, idx) => (
                    <figure key={`${diagram.title}-${idx}`} className="space-y-2">
                      <div className="flex items-center justify-between gap-4">
                        <figcaption className="text-sm font-semibold text-[#18181B]">
                          {diagram.title}
                        </figcaption>
                        <button
                          type="button"
                          onClick={() => void handleCopyDiagram(idx, diagram.ascii)}
                          className="inline-flex items-center gap-1 text-xs font-medium text-[#52525B] hover:text-[#18181B] whitespace-nowrap shrink-0 transition-colors"
                        >
                          {copiedDiagramIdx === idx ? (
                            <>
                              <Check className="h-3.5 w-3.5 text-[#047857]" />
                              <span>Copié</span>
                            </>
                          ) : (
                            <>
                              <Copy className="h-3.5 w-3.5" />
                              <span>Copier</span>
                            </>
                          )}
                        </button>
                      </div>
                      <pre className="overflow-x-auto rounded-lg border border-[#E4E4E7] bg-[#FAF9F6] p-4 font-mono text-[12px] leading-[1.45] text-[#18181B]">
                        <code>{diagram.ascii}</code>
                      </pre>
                      {diagram.caption && (
                        <p className="text-xs leading-relaxed text-[#52525B]">
                          {diagram.caption}
                        </p>
                      )}
                    </figure>
                  ))}
                </div>
              </section>

              {/* 04. Design Walkthrough */}
              <section className="space-y-5 border-t border-[#E4E4E7] pt-8">
                <div>
                  <h4 className="font-serif text-xl font-semibold text-[#18181B]">
                    04. Conception de la solution
                  </h4>
                  <p className="mt-1 text-sm font-medium text-[#52525B]">
                    Scénario : {activeDoc.designWalkthrough.scenarioTitle}
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                  <div>
                    <h5 className="text-sm font-semibold text-[#18181B]">
                      Exigences fonctionnelles
                    </h5>
                    <ul className="mt-2 space-y-1.5 text-sm leading-relaxed text-[#27272A] list-disc pl-5">
                      {activeDoc.designWalkthrough.functionalRequirements.map((req) => (
                        <li key={req}>{req}</li>
                      ))}
                    </ul>
                  </div>
                  <div>
                    <h5 className="text-sm font-semibold text-[#18181B]">
                      Exigences non fonctionnelles
                    </h5>
                    <ul className="mt-2 space-y-1.5 text-sm leading-relaxed text-[#27272A] list-disc pl-5">
                      {activeDoc.designWalkthrough.nonFunctionalRequirements.map((req) => (
                        <li key={req}>{req}</li>
                      ))}
                    </ul>
                  </div>
                </div>

                {activeDoc.designWalkthrough.capacityEstimation.length > 0 && (
                  <div className="border-t border-[#E4E4E7] pt-5">
                    <h5 className="text-sm font-semibold text-[#18181B]">
                      Estimations de capacité
                    </h5>
                    <ul className="mt-2 space-y-1.5 font-mono text-[13px] leading-relaxed text-[#27272A] list-disc pl-5">
                      {activeDoc.designWalkthrough.capacityEstimation.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {activeDoc.designWalkthrough.architectureSteps.length > 0 && (
                  <div className="border-t border-[#E4E4E7] pt-5 max-w-[72ch]">
                    <h5 className="text-sm font-semibold text-[#18181B]">
                      Étapes d’architecture
                    </h5>
                    <ol className="mt-2 space-y-2 text-[15px] leading-relaxed text-[#27272A] list-decimal pl-5">
                      {activeDoc.designWalkthrough.architectureSteps.map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ol>
                  </div>
                )}

                {activeDoc.designWalkthrough.apiAndDataModel.length > 0 && (
                  <div className="border-t border-[#E4E4E7] pt-5">
                    <h5 className="text-sm font-semibold text-[#18181B]">
                      Contrats d’API et modèle de données
                    </h5>
                    <ul className="mt-2 space-y-1.5 text-sm leading-relaxed text-[#27272A] list-disc pl-5">
                      {activeDoc.designWalkthrough.apiAndDataModel.map((item) => (
                        <li key={item}>{item}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </section>

              {/* 05. Practice & Deliverable */}
              <section className="space-y-4 border-t border-[#E4E4E7] pt-8 max-w-[72ch]">
                <h4 className="font-serif text-xl font-semibold text-[#18181B]">
                  05. Exercice pratique et livrable
                </h4>
                <p className="text-[15px] leading-[1.68] text-[#27272A]">
                  {activeDoc.practiceAndDeliverable.exercisePrompt}
                </p>
                <div className="pt-2">
                  <p className="text-sm font-semibold text-[#18181B]">
                    Livrable attendu :{' '}
                    <span className="font-normal text-[#27272A]">
                      {activeDoc.practiceAndDeliverable.deliverableSummary}
                    </span>
                  </p>
                  <ul className="mt-2 space-y-1 text-sm text-[#52525B] list-disc pl-5">
                    {activeDoc.practiceAndDeliverable.deliverableItems.map((item) => (
                      <li key={item}>{item}</li>
                    ))}
                  </ul>
                </div>

                {activeDoc.practiceAndDeliverable.checklist.length > 0 && (
                  <div className="pt-3">
                    <h5 className="text-sm font-semibold text-[#18181B]">
                      Checklist de validation
                    </h5>
                    <div className="mt-2.5 space-y-2">
                      {activeDoc.practiceAndDeliverable.checklist.map((item, idx) => {
                        const key = `${activeDoc.id}:${idx}`;
                        const checked = Boolean(checkedItems[key]);
                        return (
                          <label
                            key={key}
                            className="flex cursor-pointer items-start gap-2.5 text-sm text-[#27272A]"
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={() =>
                                setCheckedItems((prev) => ({ ...prev, [key]: !checked }))
                              }
                              className="mt-0.5 h-4 w-4 rounded border-[#D4D4D8] accent-[#1D4ED8]"
                            />
                            <span className={checked ? 'line-through text-[#71717A]' : ''}>
                              {item}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                  </div>
                )}
              </section>

              {/* 06. Risks & Failures */}
              <section className="space-y-4 border-t border-[#E4E4E7] pt-8">
                <h4 className="font-serif text-xl font-semibold text-[#18181B]">
                  06. Risques, pannes et résilience
                </h4>
                <div className="divide-y divide-[#E4E4E7]">
                  {activeDoc.risksAndFailures.map((risk) => (
                    <div key={risk.scenario} className="py-4 first:pt-0 last:pb-0 space-y-1.5 max-w-[72ch]">
                      <h5 className="text-sm font-semibold text-[#18181B]">
                        {risk.scenario}
                      </h5>
                      <p className="text-sm text-[#92400E]">
                        <span className="font-medium">Impact :</span> {risk.impact}
                      </p>
                      <p className="text-sm leading-relaxed text-[#27272A]">
                        <span className="font-medium text-[#047857]">Mitigation :</span>{' '}
                        {risk.mitigation}
                      </p>
                    </div>
                  ))}
                </div>
              </section>

              {/* 07. Weighted Rubric */}
              <section className="space-y-4 border-t border-[#E4E4E7] pt-8">
                <h4 className="font-serif text-xl font-semibold text-[#18181B]">
                  07. Grille d’évaluation
                </h4>
                <div className="overflow-x-auto rounded-lg border border-[#E4E4E7]">
                  <table className="w-full min-w-[640px] border-collapse text-left text-sm">
                    <thead className="bg-[#FAF9F6] text-xs font-semibold text-[#52525B]">
                      <tr>
                        <th className="px-4 py-3 border-b border-[#E4E4E7]">Critère</th>
                        <th className="px-4 py-3 border-b border-[#E4E4E7] text-right">Poids</th>
                        <th className="px-4 py-3 border-b border-[#E4E4E7]">Auto-évaluation</th>
                        <th className="px-4 py-3 border-b border-[#E4E4E7]">Signal d’alerte</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E4E4E7]">
                      {activeDoc.rubric.map((row) => (
                        <tr key={row.criterion} className="align-top">
                          <td className="px-4 py-3 font-semibold text-[#18181B]">
                            {row.criterion}
                          </td>
                          <td className="px-4 py-3 text-right font-mono text-xs tabular-nums text-[#52525B] whitespace-nowrap">
                            {row.weightPercent} %
                          </td>
                          <td className="px-4 py-3 text-[#27272A]">
                            <ul className="space-y-1 list-disc pl-4">
                              {row.selfCheckQuestions.map((q) => (
                                <li key={q}>{q}</li>
                              ))}
                            </ul>
                          </td>
                          <td className="px-4 py-3 text-[#92400E] leading-relaxed">
                            {row.redFlag}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* 08. 10-Step Interview Defense */}
              {activeDoc.interviewProcess.length > 0 && (
                <section className="space-y-4 border-t border-[#E4E4E7] pt-8 max-w-[72ch]">
                  <h4 className="font-serif text-xl font-semibold text-[#18181B]">
                    08. Défense en entretien (10 étapes)
                  </h4>
                  <ol className="space-y-2 text-[15px] leading-relaxed text-[#27272A] list-decimal pl-5">
                    {activeDoc.interviewProcess.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                </section>
              )}
            </article>
          )}
        </section>
      </div>
    </div>
  );
};
