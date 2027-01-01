import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Archive,
  BarChart3,
  CheckCircle2,
  Clock,
  Edit3,
  FileAudio,
  Play,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  computeLessonProgress,
  formatBytes,
  formatDuration,
} from '../shared/segmentIntegrity.ts';
import type {
  AttemptEvalStatus,
  Lesson,
  PracticeAttempt,
} from '../shared/shadowingTypes.ts';
import { getAttemptsForLesson } from '../storage/shadowingDb.ts';
import { Button } from './ui/Button.tsx';
import { Dialog } from './ui/Dialog.tsx';
import { IconButton } from './ui/IconButton.tsx';
import { InlineMessage } from './ui/InlineMessage.tsx';
import { LinearProgress } from './ui/LinearProgress.tsx';
import { SegmentedControl, type SegmentedOption } from './ui/SegmentedControl.tsx';

type FilterTab = 'all' | 'not_started' | 'in_progress' | 'completed';

interface LessonLibraryProps {
  lessons: Lesson[];
  storageWarningDismissed: boolean;
  onDismissStorageWarning: () => void;
  onCreateNew: () => void;
  onOpenPractice: (lessonId: string) => void;
  onOpenEditor: (lessonId: string) => void;
  onDeleteLesson: (lessonId: string) => Promise<void>;
  onExportLesson: (lesson: Lesson) => Promise<void>;
  onImportZip: (file: File) => Promise<void>;
}

const EVAL_LABELS: Record<AttemptEvalStatus, { label: string; color: string }> = {
  matched: { label: 'Suffisante', color: 'text-success' },
  partial: { label: 'Partielle', color: 'text-warning' },
  mismatch: { label: 'Différences', color: 'text-error' },
  no_speech: { label: 'Sans voix', color: 'text-error' },
  error: { label: 'Erreur', color: 'text-error' },
};

const FILTER_OPTIONS: ReadonlyArray<SegmentedOption<FilterTab>> = [
  { value: 'all', label: 'Toutes' },
  { value: 'not_started', label: 'À pratiquer' },
  { value: 'in_progress', label: 'En cours' },
  { value: 'completed', label: 'Terminées' },
];

function foldText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
}

export const LessonLibrary: React.FC<LessonLibraryProps> = ({
  lessons,
  storageWarningDismissed,
  onDismissStorageWarning,
  onCreateNew,
  onOpenPractice,
  onOpenEditor,
  onDeleteLesson,
  onExportLesson,
  onImportZip,
}) => {
  const [filter, setFilter] = useState<FilterTab>('all');
  const [query, setQuery] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<Lesson | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [importingZip, setImportingZip] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [progressModal, setProgressModal] = useState<{
    lesson: Lesson;
    attempts: PracticeAttempt[];
  } | null>(null);

  const zipInputRef = useRef<HTMLInputElement | null>(null);

  const filteredLessons = useMemo(() => {
    const foldedQuery = foldText(query.trim());
    return lessons.filter((lesson) => {
      if (filter !== 'all' && computeLessonProgress(lesson).status !== filter) return false;
      if (!foldedQuery) return true;
      return (
        foldText(lesson.title).includes(foldedQuery) ||
        foldText(lesson.transcript).includes(foldedQuery)
      );
    });
  }, [filter, lessons, query]);

  const hasActiveSearch = query.trim().length > 0 || filter !== 'all';

  const handleTriggerImportZip = () => {
    zipInputRef.current?.click();
  };

  const handleZipSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setFeedback(null);
    setImportingZip(true);
    try {
      await onImportZip(file);
      setFeedback({ type: 'ok', text: 'Leçon importée avec succès depuis l’archive .zip.' });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Impossible d’importer cette archive .zip.',
      });
    } finally {
      setImportingZip(false);
    }
  };

  const handleExport = async (lesson: Lesson) => {
    setFeedback(null);
    setExportingId(lesson.id);
    try {
      await onExportLesson(lesson);
      setFeedback({
        type: 'ok',
        text: `Sauvegarde .zip exportée pour « ${lesson.title} ».`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Échec de l’exportation .zip.',
      });
    } finally {
      setExportingId(null);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    setFeedback(null);
    try {
      await onDeleteLesson(deleteTarget.id);
      setFeedback({
        type: 'ok',
        text: `Leçon « ${deleteTarget.title} » et son audio supprimés définitivement.`,
      });
      setDeleteTarget(null);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Impossible de supprimer la leçon.',
      });
    } finally {
      setDeleting(false);
    }
  };

  const handleOpenProgress = async (lesson: Lesson) => {
    const attempts = await getAttemptsForLesson(lesson.id);
    setProgressModal({ lesson, attempts });
  };

  return (
    <section className="mx-auto max-w-[1160px] px-4 py-8 sm:px-6 sm:py-10">
      <input
        ref={zipInputRef}
        type="file"
        accept=".zip,application/zip"
        onChange={(e) => void handleZipSelected(e)}
        className="hidden"
      />

      {/* En-tête éditorial */}
      <div className="mb-6 flex flex-wrap items-end justify-between gap-5 border-b border-outline-variant pb-6 sm:mb-8">
        <div>
          <p className="text-label-md text-primary">Espace personnel · 100 % local</p>
          <h1 className="mt-1.5 font-brand text-headline-lg text-on-surface">
            Bibliothèque de shadowing
          </h1>
          <p className="mt-2 max-w-xl text-body-md text-on-surface-variant">
            Importez vos fichiers MP3, corrigez la transcription et pratiquez chaque phrase hors
            ligne sans compte ni serveur.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outlined"
            size="md"
            disabled={importingZip}
            onClick={handleTriggerImportZip}
          >
            <Upload />
            <span>{importingZip ? 'Import…' : 'Importer (.zip)'}</span>
          </Button>
          <Button variant="filled" size="md" onClick={onCreateNew}>
            <Plus />
            <span>Nouvelle leçon</span>
          </Button>
        </div>
      </div>

      {/* Avertissement discret stockage local */}
      {!storageWarningDismissed && (
        <div className="mb-6 flex flex-col gap-2 rounded-lg bg-warning-container px-4 py-3 text-body-md text-on-warning-container sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
          <div className="flex min-w-0 flex-1 items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-[1.125rem] w-[1.125rem] shrink-0" />
            <span>
              Vos leçons sont stockées uniquement dans ce navigateur. Supprimer les données du site
              ou désinstaller l’application peut les effacer : pensez à exporter vos sauvegardes{' '}
              <span className="font-mono text-label-md">.zip</span>.
            </span>
          </div>
          <button
            type="button"
            onClick={onDismissStorageWarning}
            className="state-layer ml-auto inline-flex h-9 shrink-0 cursor-pointer items-center rounded-full px-3 text-label-lg font-semibold whitespace-nowrap"
          >
            Compris
          </button>
        </div>
      )}

      {/* Retour d'action */}
      {feedback && (
        <InlineMessage
          tone={feedback.type === 'ok' ? 'success' : 'error'}
          icon={feedback.type === 'ok' ? <CheckCircle2 /> : <AlertTriangle />}
          onDismiss={() => setFeedback(null)}
          className="mb-6"
        >
          {feedback.text}
        </InlineMessage>
      )}

      {/* Recherche et filtres */}
      {lessons.length > 0 && (
        <div className="mb-6 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative w-full lg:max-w-xs">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-on-surface-variant"
            />
            <label htmlFor="library-search" className="sr-only">
              Rechercher dans les leçons
            </label>
            <input
              id="library-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Rechercher une leçon"
              className="field pr-10 pl-9 [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button
                type="button"
                aria-label="Effacer la recherche"
                onClick={() => setQuery('')}
                className="state-layer absolute top-1/2 right-1.5 inline-flex h-8 w-8 -translate-y-1/2 cursor-pointer items-center justify-center rounded-full text-on-surface-variant"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <SegmentedControl
              label="Filtrer par progression"
              value={filter}
              options={FILTER_OPTIONS}
              onChange={setFilter}
            />
            <span className="font-mono text-label-md text-on-surface-variant tabular-nums">
              {filteredLessons.length} / {lessons.length}
            </span>
          </div>
        </div>
      )}

      {/* État vide */}
      {lessons.length === 0 ? (
        <div className="flex flex-col items-center rounded-xl border border-outline-variant bg-surface-container-lowest px-6 py-14 text-center sm:px-8 sm:py-16">
          <span className="flex h-16 w-16 items-center justify-center rounded-full bg-primary-container text-on-primary-container">
            <FileAudio className="h-7 w-7" />
          </span>
          <h2 className="mt-5 font-brand text-headline-md text-on-surface">
            Votre bibliothèque est vide
          </h2>
          <p className="mx-auto mt-2 max-w-md text-body-md text-on-surface-variant">
            Créez votre première leçon à partir d’un fichier MP3 en français, ou restaurez une
            sauvegarde <span className="font-mono">.zip</span> exportée depuis ShadowingFR.
          </p>
          <div className="mt-6 flex w-full flex-col items-stretch justify-center gap-2 sm:w-auto sm:flex-row sm:items-center">
            <Button variant="filled" size="md" onClick={onCreateNew}>
              <Plus />
              <span>Créer ma première leçon</span>
            </Button>
            <Button variant="outlined" size="md" onClick={handleTriggerImportZip}>
              <Upload />
              <span>Importer une sauvegarde</span>
            </Button>
          </div>
        </div>
      ) : filteredLessons.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-xl border border-outline-variant bg-surface-container-lowest px-6 py-12 text-center">
          <p className="text-body-md text-on-surface-variant">
            {hasActiveSearch
              ? 'Aucune leçon ne correspond à cette recherche ou à ce filtre.'
              : 'Aucune leçon à afficher.'}
          </p>
          {hasActiveSearch && (
            <Button
              variant="text"
              size="sm"
              onClick={() => {
                setQuery('');
                setFilter('all');
              }}
            >
              Réinitialiser la recherche et les filtres
            </Button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {filteredLessons.map((lesson) => {
            const progress = computeLessonProgress(lesson);
            const isDraft = lesson.publishStatus === 'draft';
            const statusLabel = isDraft
              ? 'Brouillon à vérifier'
              : progress.status === 'completed'
                ? 'Terminée'
                : progress.status === 'in_progress'
                  ? 'En cours'
                  : 'À pratiquer';
            const statusColor = isDraft
              ? 'text-warning'
              : progress.status === 'completed'
                ? 'text-success'
                : progress.status === 'in_progress'
                  ? 'text-primary'
                  : 'text-on-surface-variant';

            return (
              <article
                key={lesson.id}
                className="flex flex-col justify-between gap-5 rounded-lg border border-outline-variant bg-surface-container-lowest p-4 transition-colors duration-150 hover:border-outline sm:p-6"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="min-w-0 font-brand text-headline-sm text-on-surface">
                      {lesson.title}
                    </h2>
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 text-label-md whitespace-nowrap ${statusColor}`}
                    >
                      {progress.status === 'completed' && !isDraft && (
                        <CheckCircle2 className="h-4 w-4" />
                      )}
                      {progress.status === 'in_progress' && !isDraft && (
                        <Clock className="h-4 w-4" />
                      )}
                      {isDraft && <AlertTriangle className="h-4 w-4" />}
                      <span>{statusLabel}</span>
                    </span>
                  </div>

                  <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-body-sm text-on-surface-variant">
                    <span>Français</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {formatDuration(lesson.durationMs)}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {progress.totalCount} {progress.totalCount > 1 ? 'phrases' : 'phrase'}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{new Date(lesson.createdAt).toLocaleDateString('fr-FR')}</span>
                  </div>

                  <div className="mt-5 space-y-2">
                    <div className="flex items-center justify-between gap-3 text-body-sm">
                      <span className="text-on-surface-variant">
                        {progress.practicedCount} pratiquées · {progress.pendingCount} restantes
                      </span>
                      <span className="font-mono font-semibold text-on-surface tabular-nums">
                        {progress.percent} %
                      </span>
                    </div>
                    <LinearProgress
                      label={`Progression de la leçon ${lesson.title}`}
                      value={progress.percent}
                      tone={progress.status === 'completed' ? 'success' : 'primary'}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-outline-variant pt-4">
                  <Button
                    variant="filled"
                    size="sm"
                    onClick={() => (isDraft ? onOpenEditor(lesson.id) : onOpenPractice(lesson.id))}
                  >
                    {isDraft ? (
                      <>
                        <Edit3 />
                        <span>Finaliser</span>
                      </>
                    ) : (
                      <>
                        <Play />
                        <span>Ouvrir</span>
                      </>
                    )}
                  </Button>

                  <div className="flex w-full flex-wrap items-center justify-between gap-0.5 sm:w-auto sm:justify-start">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="px-2 sm:px-2.5"
                      aria-label="Modifier la transcription et la segmentation"
                      onClick={() => onOpenEditor(lesson.id)}
                      title="Modifier la transcription et la segmentation"
                    >
                      <Edit3 />
                      <span className="hidden sm:inline">Modifier</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="px-2 sm:px-2.5"
                      aria-label="Progrès : consulter la progression et l’historique"
                      onClick={() => void handleOpenProgress(lesson)}
                      title="Consulter la progression et l’historique"
                    >
                      <BarChart3 />
                      <span className="hidden sm:inline">Progrès</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="px-2 sm:px-2.5"
                      aria-label="Exporter la leçon en sauvegarde .zip"
                      disabled={exportingId === lesson.id}
                      onClick={() => void handleExport(lesson)}
                      title="Exporter la leçon en sauvegarde .zip"
                    >
                      <Archive />
                      <span className="hidden sm:inline">
                        {exportingId === lesson.id ? 'Export…' : 'Exporter'}
                      </span>
                    </Button>
                    <IconButton
                      variant="danger"
                      size="sm"
                      aria-label={`Supprimer ${lesson.title}`}
                      title="Supprimer la leçon"
                      onClick={() => setDeleteTarget(lesson)}
                    >
                      <Trash2 />
                    </IconButton>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Dialogue de confirmation de suppression */}
      <Dialog
        open={deleteTarget !== null}
        onClose={() => {
          if (!deleting) setDeleteTarget(null);
        }}
        labelledBy="delete-lesson-title"
        describedBy="delete-lesson-description"
        size="sm"
      >
        {deleteTarget && (
          <>
            <div className="px-6 pt-6 pb-2">
              <h2
                id="delete-lesson-title"
                className="font-brand text-headline-sm text-on-surface"
              >
                Supprimer cette leçon ?
              </h2>
              <p id="delete-lesson-description" className="mt-2 text-body-md text-on-surface-variant">
                <strong className="font-semibold text-on-surface">
                  « {deleteTarget.title} »
                </strong>
                , son fichier MP3 d’origine ({formatBytes(deleteTarget.audioSizeBytes)}), sa
                segmentation et son historique de pratique seront supprimés définitivement de cet
                appareil.
              </p>
            </div>
            <div className="flex flex-col-reverse gap-2 px-6 pt-4 pb-6 sm:flex-row sm:justify-end">
              <Button variant="ghost" disabled={deleting} onClick={() => setDeleteTarget(null)}>
                Annuler
              </Button>
              <Button
                variant="danger"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
              >
                {deleting ? 'Suppression…' : 'Supprimer définitivement'}
              </Button>
            </div>
          </>
        )}
      </Dialog>

      {/* Dialogue de détail du progrès */}
      <Dialog
        open={progressModal !== null}
        onClose={() => setProgressModal(null)}
        labelledBy="progress-modal-title"
        size="lg"
      >
        {progressModal && (
          <>
            <div className="flex items-start justify-between gap-4 border-b border-outline-variant px-6 py-4">
              <div className="min-w-0">
                <p className="text-label-md text-on-surface-variant">Progression détaillée</p>
                <h2
                  id="progress-modal-title"
                  className="mt-0.5 font-brand text-headline-sm text-on-surface"
                >
                  {progressModal.lesson.title}
                </h2>
              </div>
              <IconButton
                aria-label="Fermer la progression détaillée"
                size="sm"
                onClick={() => setProgressModal(null)}
              >
                <X />
              </IconButton>
            </div>

            <div className="space-y-5 overflow-y-auto px-6 py-5">
              {(() => {
                const summary = computeLessonProgress(progressModal.lesson);
                return (
                  <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <div className="rounded-md bg-surface-container-low px-3 py-2.5">
                      <dt className="text-label-md text-on-surface-variant">Pratiquées</dt>
                      <dd className="mt-1 font-mono text-headline-md font-semibold text-success tabular-nums">
                        {summary.practicedCount}
                      </dd>
                    </div>
                    <div className="rounded-md bg-surface-container-low px-3 py-2.5">
                      <dt className="text-label-md text-on-surface-variant">Restantes</dt>
                      <dd className="mt-1 font-mono text-headline-md font-semibold text-on-surface tabular-nums">
                        {summary.pendingCount}
                      </dd>
                    </div>
                    <div className="rounded-md bg-surface-container-low px-3 py-2.5">
                      <dt className="text-label-md text-on-surface-variant">Tentatives</dt>
                      <dd className="mt-1 font-mono text-headline-md font-semibold text-on-surface tabular-nums">
                        {progressModal.attempts.length}
                      </dd>
                    </div>
                    <div className="rounded-md bg-surface-container-low px-3 py-2.5">
                      <dt className="text-label-md text-on-surface-variant">Dernière activité</dt>
                      <dd className="mt-1.5 text-title-sm text-on-surface">
                        {progressModal.lesson.lastPracticedAt
                          ? new Date(progressModal.lesson.lastPracticedAt).toLocaleDateString('fr-FR')
                          : 'Aucune'}
                      </dd>
                    </div>
                  </dl>
                );
              })()}

              <div>
                <h3 className="text-title-sm text-on-surface">Historique récent</h3>
                {progressModal.attempts.length === 0 ? (
                  <p className="mt-2 text-body-sm text-on-surface-variant">
                    Aucun essai enregistré pour cette leçon.
                  </p>
                ) : (
                  <div className="mt-2 overflow-x-auto rounded-md border border-outline-variant">
                    <table className="w-full text-left text-body-sm">
                      <caption className="sr-only">
                        Historique des tentatives pour la leçon {progressModal.lesson.title}
                      </caption>
                      <thead className="border-b border-outline-variant bg-surface-container-low text-on-surface-variant">
                        <tr>
                          <th scope="col" className="px-3 py-2.5 text-label-md font-medium">
                            Date
                          </th>
                          <th scope="col" className="px-3 py-2.5 text-label-md font-medium">
                            Phrase
                          </th>
                          <th scope="col" className="px-3 py-2.5 text-label-md font-medium">
                            Score
                          </th>
                          <th scope="col" className="px-3 py-2.5 text-label-md font-medium">
                            Évaluation
                          </th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-outline-variant">
                        {progressModal.attempts.slice(0, 30).map((att) => {
                          const seg = progressModal.lesson.segments.find(
                            (s) => s.id === att.segmentId,
                          );
                          const evalMeta = EVAL_LABELS[att.status];
                          return (
                            <tr key={att.id} className="hover:bg-surface-container-low">
                              <td className="px-3 py-2.5 font-mono text-on-surface-variant whitespace-nowrap tabular-nums">
                                {new Date(att.createdAt).toLocaleDateString('fr-FR')}
                              </td>
                              <td className="max-w-[260px] truncate px-3 py-2.5 text-on-surface">
                                {seg ? `#${seg.order + 1} · ${seg.text}` : att.segmentId}
                              </td>
                              <td className="px-3 py-2.5 font-mono text-on-surface whitespace-nowrap tabular-nums">
                                {att.matchRatio !== null
                                  ? `${Math.round(att.matchRatio * 100)} %`
                                  : '—'}
                              </td>
                              <td
                                className={`px-3 py-2.5 font-medium whitespace-nowrap ${evalMeta.color}`}
                              >
                                {evalMeta.label}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            </div>
          </>
        )}
      </Dialog>
    </section>
  );
};
