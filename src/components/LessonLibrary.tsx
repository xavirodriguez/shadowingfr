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
  matched: { label: 'Suffisante', color: 'text-[#047857]' },
  partial: { label: 'Partielle', color: 'text-[#B45309]' },
  mismatch: { label: 'Différences', color: 'text-[#BE123C]' },
  no_speech: { label: 'Sans voix', color: 'text-[#BE123C]' },
  error: { label: 'Erreur', color: 'text-[#BE123C]' },
};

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
    if (filter === 'all') return lessons;
    return lessons.filter((lesson) => computeLessonProgress(lesson).status === filter);
  }, [filter, lessons]);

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
    <section className="mx-auto max-w-[1160px] px-6 py-10">
      <input
        ref={zipInputRef}
        type="file"
        accept=".zip,application/zip"
        onChange={(e) => void handleZipSelected(e)}
        className="hidden"
      />

      {/* En-tête éditorial */}
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-[#E4E4E7] pb-6">
        <div>
          <p className="text-xs font-medium text-[#52525B]">Espace personnel · 100 % local</p>
          <h1 className="mt-1 font-serif text-3xl font-semibold text-[#18181B]">
            Bibliothèque de shadowing
          </h1>
          <p className="mt-2 max-w-xl text-sm leading-relaxed text-[#52525B]">
            Importez vos fichiers MP3, corrigez la transcription et pratiquez chaque phrase hors
            ligne sans compte ni serveur.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            disabled={importingZip}
            onClick={handleTriggerImportZip}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-4 py-2 text-xs font-medium text-[#18181B] whitespace-nowrap shrink-0 hover:bg-[#F4F4F5] disabled:opacity-60 transition-colors cursor-pointer"
          >
            <Upload className="h-3.5 w-3.5 shrink-0" />
            <span>{importingZip ? 'Import…' : 'Importer (.zip)'}</span>
          </button>
          <button
            type="button"
            onClick={onCreateNew}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#1E40AF] transition-colors cursor-pointer"
          >
            <Plus className="h-3.5 w-3.5 shrink-0" />
            <span>Nouvelle leçon</span>
          </button>
        </div>
      </div>

      {/* Avertissement discret stockage local */}
      {!storageWarningDismissed && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-4 py-3 text-xs text-[#52525B]">
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#B45309]" />
            <span>
              Vos leçons sont stockées uniquement dans ce navigateur. Supprimer les données du site
              ou désinstaller l’application peut les effacer : pensez à exporter vos sauvegardes{' '}
              <span className="font-mono text-[#18181B]">.zip</span>.
            </span>
          </div>
          <button
            type="button"
            onClick={onDismissStorageWarning}
            className="font-medium text-[#18181B] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
          >
            Compris
          </button>
        </div>
      )}

      {/* Retour d'action */}
      {feedback && (
        <div
          role="status"
          className={`mb-6 flex items-center justify-between gap-3 rounded-lg border px-4 py-3 text-xs font-medium ${
            feedback.type === 'ok'
              ? 'border-[#047857]/30 bg-[#ECFDF5] text-[#065F46]'
              : 'border-[#BE123C]/30 bg-[#FFF1F2] text-[#9F1239]'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            aria-label="Fermer le message"
            onClick={() => setFeedback(null)}
            className="p-0.5 opacity-80 hover:opacity-100"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Filtres interactifs */}
      {lessons.length > 0 && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div className="inline-flex items-center gap-1 rounded-lg bg-[#F4F4F5] p-1">
            {(
              [
                ['all', 'Toutes'],
                ['not_started', 'À pratiquer'],
                ['in_progress', 'En cours'],
                ['completed', 'Terminées'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilter(key)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                  filter === key
                    ? 'bg-[#FFFFFF] text-[#18181B] shadow-xs'
                    : 'text-[#52525B] hover:text-[#18181B]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
          <span className="font-mono text-xs text-[#52525B] tabular-nums">
            {filteredLessons.length} / {lessons.length}
          </span>
        </div>
      )}

      {/* État vide */}
      {lessons.length === 0 ? (
        <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-8 py-16 text-center">
          <FileAudio className="mx-auto h-10 w-10 text-[#52525B]" />
          <h2 className="mt-4 font-serif text-2xl font-semibold text-[#18181B]">
            Votre bibliothèque est vide
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-[#52525B]">
            Créez votre première leçon à partir d’un fichier MP3 en français, ou restaurez une
            sauvegarde <span className="font-mono">.zip</span> exportée depuis ShadowingFR.
          </p>
          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={onCreateNew}
              className="inline-flex items-center gap-2 rounded-lg bg-[#1D4ED8] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#1E40AF] transition-colors cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              <span>Créer ma première leçon</span>
            </button>
            <button
              type="button"
              onClick={handleTriggerImportZip}
              className="inline-flex items-center gap-2 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-5 py-2.5 text-sm font-medium text-[#18181B] hover:bg-[#F4F4F5] transition-colors cursor-pointer"
            >
              <Upload className="h-4 w-4" />
              <span>Importer une sauvegarde</span>
            </button>
          </div>
        </div>
      ) : filteredLessons.length === 0 ? (
        <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-8 py-12 text-center text-sm text-[#52525B]">
          Aucune leçon ne correspond à ce filtre.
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
              ? 'text-[#B45309]'
              : progress.status === 'completed'
                ? 'text-[#047857]'
                : progress.status === 'in_progress'
                  ? 'text-[#1D4ED8]'
                  : 'text-[#52525B]';

            return (
              <article
                key={lesson.id}
                className="flex flex-col justify-between rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-6 transition-colors hover:border-[#D4D4D8]"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="font-serif text-xl font-semibold text-[#18181B] leading-snug">
                      {lesson.title}
                    </h2>
                    <span className={`inline-flex items-center gap-1 text-xs font-medium whitespace-nowrap shrink-0 ${statusColor}`}>
                      {progress.status === 'completed' && !isDraft && (
                        <CheckCircle2 className="h-3.5 w-3.5" />
                      )}
                      {progress.status === 'in_progress' && !isDraft && (
                        <Clock className="h-3.5 w-3.5" />
                      )}
                      {isDraft && <AlertTriangle className="h-3.5 w-3.5" />}
                      <span>{statusLabel}</span>
                    </span>
                  </div>

                  {/* Métadonnées sans badges pill */}
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-[#52525B]">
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
                    <span>
                      {new Date(lesson.createdAt).toLocaleDateString('fr-FR')}
                    </span>
                  </div>

                  {/* Barre de progression */}
                  <div className="mt-5 space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-[#52525B]">
                        {progress.practicedCount} pratiquées · {progress.pendingCount} restantes
                      </span>
                      <span className="font-mono font-medium text-[#18181B] tabular-nums">
                        {progress.percent} %
                      </span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E4E4E7]">
                      <div
                        className={`h-full transition-all duration-200 ${
                          progress.status === 'completed' ? 'bg-[#047857]' : 'bg-[#1D4ED8]'
                        }`}
                        style={{ width: `${progress.percent}%` }}
                      />
                    </div>
                  </div>
                </div>

                {/* Actions */}
                <div className="mt-6 flex flex-wrap items-center justify-between gap-2 border-t border-[#E4E4E7] pt-4">
                  <button
                    type="button"
                    onClick={() => (isDraft ? onOpenEditor(lesson.id) : onOpenPractice(lesson.id))}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#1E40AF] transition-colors cursor-pointer"
                  >
                    {isDraft ? (
                      <>
                        <Edit3 className="h-3.5 w-3.5" />
                        <span>Finaliser</span>
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5" />
                        <span>Ouvrir</span>
                      </>
                    )}
                  </button>

                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onOpenEditor(lesson.id)}
                      className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#18181B] whitespace-nowrap transition-colors cursor-pointer"
                      title="Modifier la transcription et la segmentation"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      <span>Modifier</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleOpenProgress(lesson)}
                      className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#18181B] whitespace-nowrap transition-colors cursor-pointer"
                      title="Consulter la progression et l’historique"
                    >
                      <BarChart3 className="h-3.5 w-3.5" />
                      <span>Progrès</span>
                    </button>
                    <button
                      type="button"
                      disabled={exportingId === lesson.id}
                      onClick={() => void handleExport(lesson)}
                      className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#18181B] whitespace-nowrap disabled:opacity-50 transition-colors cursor-pointer"
                      title="Exporter la leçon en sauvegarde .zip"
                    >
                      <Archive className="h-3.5 w-3.5" />
                      <span>{exportingId === lesson.id ? 'Export…' : 'Exporter'}</span>
                    </button>
                    <button
                      type="button"
                      aria-label={`Supprimer ${lesson.title}`}
                      onClick={() => setDeleteTarget(lesson)}
                      className="inline-flex items-center rounded-md p-1.5 text-[#52525B] hover:bg-[#FFF1F2] hover:text-[#BE123C] transition-colors cursor-pointer"
                      title="Supprimer la leçon"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Dialogue de confirmation de suppression */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-lesson-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#18181B]/40 p-4"
          onClick={() => !deleting && setDeleteTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-6"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="delete-lesson-title" className="font-serif text-xl font-semibold text-[#18181B]">
              Supprimer cette leçon ?
            </h2>
            <p className="mt-2 text-sm leading-relaxed text-[#52525B]">
              <strong className="font-medium text-[#18181B]">« {deleteTarget.title} »</strong>, son
              fichier MP3 d’origine ({formatBytes(deleteTarget.audioSizeBytes)}), sa segmentation et
              son historique de pratique seront supprimés définitivement de cet appareil.
            </p>
            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                disabled={deleting}
                onClick={() => setDeleteTarget(null)}
                className="rounded-lg border border-[#E4E4E7] px-4 py-2 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] transition-colors cursor-pointer"
              >
                Annuler
              </button>
              <button
                type="button"
                disabled={deleting}
                onClick={() => void handleConfirmDelete()}
                className="rounded-lg bg-[#BE123C] px-4 py-2 text-xs font-medium text-white hover:bg-[#9F1239] disabled:opacity-60 transition-colors cursor-pointer"
              >
                {deleting ? 'Suppression…' : 'Supprimer définitivement'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dialogue de détail du progrès */}
      {progressModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="progress-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#18181B]/40 p-4"
          onClick={() => setProgressModal(null)}
        >
          <div
            className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-lg border border-[#E4E4E7] bg-[#FFFFFF]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-4 border-b border-[#E4E4E7] px-6 py-4">
              <div>
                <p className="text-xs text-[#52525B]">Progression détaillée</p>
                <h2
                  id="progress-modal-title"
                  className="mt-0.5 font-serif text-xl font-semibold text-[#18181B]"
                >
                  {progressModal.lesson.title}
                </h2>
              </div>
              <button
                type="button"
                aria-label="Fermer"
                onClick={() => setProgressModal(null)}
                className="rounded-md p-1 text-[#52525B] hover:bg-[#F4F4F5]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="overflow-y-auto px-6 py-5 space-y-5">
              {(() => {
                const summary = computeLessonProgress(progressModal.lesson);
                return (
                  <dl className="grid grid-cols-2 gap-4 border-b border-[#E4E4E7] pb-4 sm:grid-cols-4">
                    <div>
                      <dt className="text-xs text-[#52525B]">Pratiquées</dt>
                      <dd className="mt-1 font-mono text-2xl font-semibold text-[#047857] tabular-nums">
                        {summary.practicedCount}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-[#52525B]">Restantes</dt>
                      <dd className="mt-1 font-mono text-2xl font-semibold text-[#18181B] tabular-nums">
                        {summary.pendingCount}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-[#52525B]">Tentatives</dt>
                      <dd className="mt-1 font-mono text-2xl font-semibold text-[#18181B] tabular-nums">
                        {progressModal.attempts.length}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-[#52525B]">Dernière activité</dt>
                      <dd className="mt-1 text-xs font-medium text-[#18181B]">
                        {progressModal.lesson.lastPracticedAt
                          ? new Date(progressModal.lesson.lastPracticedAt).toLocaleDateString('fr-FR')
                          : 'Aucune'}
                      </dd>
                    </div>
                  </dl>
                );
              })()}

              <div>
                <h3 className="text-xs font-semibold text-[#18181B]">Historique récent</h3>
                {progressModal.attempts.length === 0 ? (
                  <p className="mt-2 text-xs text-[#52525B]">
                    Aucun essai enregistré pour cette leçon.
                  </p>
                ) : (
                  <div className="mt-2 overflow-x-auto rounded-lg border border-[#E4E4E7]">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#E4E4E7] bg-[#FAF9F6] text-[#52525B]">
                        <tr>
                          <th className="px-3 py-2 font-medium">Date</th>
                          <th className="px-3 py-2 font-medium">Phrase</th>
                          <th className="px-3 py-2 font-medium">Score</th>
                          <th className="px-3 py-2 font-medium">Évaluation</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E4E4E7]">
                        {progressModal.attempts.slice(0, 30).map((att) => {
                          const seg = progressModal.lesson.segments.find(
                            (s) => s.id === att.segmentId,
                          );
                          const evalMeta = EVAL_LABELS[att.status];
                          return (
                            <tr key={att.id}>
                              <td className="px-3 py-2 font-mono text-[#52525B] whitespace-nowrap tabular-nums">
                                {new Date(att.createdAt).toLocaleDateString('fr-FR')}
                              </td>
                              <td className="max-w-[260px] truncate px-3 py-2 text-[#18181B]">
                                {seg ? `#${seg.order + 1} · ${seg.text}` : att.segmentId}
                              </td>
                              <td className="px-3 py-2 font-mono text-[#18181B] tabular-nums">
                                {att.matchRatio !== null
                                  ? `${Math.round(att.matchRatio * 100)} %`
                                  : '—'}
                              </td>
                              <td className={`px-3 py-2 font-medium whitespace-nowrap ${evalMeta.color}`}>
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
          </div>
        </div>
      )}
    </section>
  );
};
