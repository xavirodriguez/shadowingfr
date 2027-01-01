import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  Combine,
  Pause,
  Play,
  Plus,
  Save,
  Scissors,
  Trash2,
} from 'lucide-react';
import {
  buildTranscriptFromSegments,
  formatDuration,
  formatTimestamp,
  mergeSegmentWithNext,
  removeSegmentById,
  splitSegmentAtTime,
  syncSegmentStates,
  validateSegments,
} from '../shared/segmentIntegrity.ts';
import {
  createClientId,
  PLAYBACK_SPEEDS,
  type Lesson,
  type LessonSegment,
  type PlaybackSpeed,
} from '../shared/shadowingTypes.ts';
import {
  countSegmentWords,
  DEFAULT_MAX_SEGMENT_WORDS,
  groupSegmentsIntoParagraphs,
} from '../shared/whisperSegmentation.ts';
import { WaveformCanvas } from './WaveformCanvas.tsx';
import { Button } from './ui/Button.tsx';
import { InlineMessage } from './ui/InlineMessage.tsx';
import { SegmentedControl, type SegmentedOption } from './ui/SegmentedControl.tsx';

interface SegmentationEditorProps {
  lesson: Lesson;
  audioBlob: Blob | null;
  onSaveLesson: (updated: Lesson) => Promise<void>;
  onOpenPractice: (updated: Lesson) => Promise<void>;
  onBack: () => void;
}

const ZOOM_OPTIONS: ReadonlyArray<SegmentedOption<number>> = [1, 2, 4, 8].map((z) => ({
  value: z,
  label: `${z}×`,
  ariaLabel: `Zoom ${z} fois`,
}));

export const SegmentationEditor: React.FC<SegmentationEditorProps> = ({
  lesson,
  audioBlob,
  onSaveLesson,
  onOpenPractice,
  onBack,
}) => {
  const [title, setTitle] = useState(lesson.title);
  const [segments, setSegments] = useState<LessonSegment[]>(lesson.segments);
  const [selectedId, setSelectedId] = useState<string | null>(lesson.segments[0]?.id ?? null);
  const [zoom, setZoom] = useState<number>(1);
  const [playbackSpeed, setPlaybackSpeed] = useState<PlaybackSpeed>(1);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTimeMs, setCurrentTimeMs] = useState(0);
  const [showFullTranscript, setShowFullTranscript] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [audioUrl, setAudioUrl] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const clipStopAtMsRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);

  useEffect(() => {
    setTitle(lesson.title);
    setSegments(lesson.segments);
    setSelectedId(lesson.segments[0]?.id ?? null);
  }, [lesson.id]);

  useEffect(() => {
    if (!audioBlob) {
      setAudioUrl(null);
      return;
    }
    const url = URL.createObjectURL(audioBlob);
    setAudioUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [audioBlob]);

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.playbackRate = playbackSpeed;
    const pitchAudio = audio as HTMLAudioElement & {
      preservesPitch?: boolean;
      mozPreservesPitch?: boolean;
      webkitPreservesPitch?: boolean;
    };
    pitchAudio.preservesPitch = true;
    pitchAudio.mozPreservesPitch = true;
    pitchAudio.webkitPreservesPitch = true;
  }, [playbackSpeed]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      audioRef.current?.pause();
    };
  }, []);

  const validation = useMemo(
    () => validateSegments(segments, lesson.durationMs),
    [lesson.durationMs, segments],
  );

  const invalidIds = useMemo(
    () => new Set(Object.keys(validation.bySegmentId)),
    [validation.bySegmentId],
  );

  const fullTranscript = useMemo(() => buildTranscriptFromSegments(segments), [segments]);

  const speedOptions = useMemo<ReadonlyArray<SegmentedOption<PlaybackSpeed>>>(
    () =>
      PLAYBACK_SPEEDS.map((spd) => ({
        value: spd,
        label: `${spd}×`,
        ariaLabel: `Vitesse ${spd} fois`,
      })),
    [],
  );

  const stopPlayback = () => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    clipStopAtMsRef.current = null;
    const audio = audioRef.current;
    if (audio && !audio.paused) {
      audio.pause();
    }
    setIsPlaying(false);
  };

  const startWatchLoop = () => {
    if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
    const tick = () => {
      const audio = audioRef.current;
      if (!audio || audio.paused || audio.ended) {
        setIsPlaying(false);
        clipStopAtMsRef.current = null;
        return;
      }
      const ms = Math.round(audio.currentTime * 1000);
      setCurrentTimeMs(ms);
      if (clipStopAtMsRef.current !== null && ms >= clipStopAtMsRef.current) {
        stopPlayback();
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  const handleTogglePlay = async () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (!audio.paused) {
      stopPlayback();
      return;
    }
    clipStopAtMsRef.current = null;
    try {
      await audio.play();
      setIsPlaying(true);
      startWatchLoop();
    } catch {
      setNotice({ type: 'error', text: 'Impossible de lire le fichier audio.' });
    }
  };

  const handleSeek = (timeMs: number) => {
    const clamped = Math.max(0, Math.min(lesson.durationMs, timeMs));
    setCurrentTimeMs(clamped);
    const audio = audioRef.current;
    if (audio) {
      audio.currentTime = clamped / 1000;
    }
  };

  const handlePlaySegment = async (seg: LessonSegment) => {
    const audio = audioRef.current;
    if (!audio) return;
    setSelectedId(seg.id);
    stopPlayback();
    clipStopAtMsRef.current = Math.max(seg.startMs + 100, seg.endMs);
    audio.currentTime = seg.startMs / 1000;
    setCurrentTimeMs(seg.startMs);
    try {
      await audio.play();
      setIsPlaying(true);
      startWatchLoop();
    } catch {
      setNotice({ type: 'error', text: 'Lecture du segment impossible.' });
    }
  };

  const updateSegmentText = (id: string, text: string) => {
    setSegments((prev) => prev.map((s) => (s.id === id ? { ...s, text } : s)));
  };

  const updateSegmentBounds = (id: string, startMs: number, endMs: number) => {
    setSegments((prev) =>
      prev.map((s) =>
        s.id === id
          ? {
              ...s,
              startMs: Math.round(startMs),
              endMs: Math.round(endMs),
            }
          : s,
      ),
    );
  };

  const handleSplit = (seg: LessonSegment) => {
    const insidePlayhead =
      currentTimeMs > seg.startMs + 250 && currentTimeMs < seg.endMs - 250
        ? currentTimeMs
        : undefined;
    const next = splitSegmentAtTime(segments, seg.id, insidePlayhead);
    if (next.length === segments.length) {
      setNotice({
        type: 'error',
        text: 'Ce segment est trop court pour être divisé (minimum 0,4 s).',
      });
      return;
    }
    setSegments(next);
    setNotice({ type: 'ok', text: `Segment #${seg.order + 1} divisé en deux phrases.` });
  };

  const handleMergeNext = (segId: string) => {
    setSegments((prev) => mergeSegmentWithNext(prev, segId));
    setNotice({ type: 'ok', text: 'Segments fusionnés.' });
  };

  const handleRegroupParagraphs = () => {
    const grouped = groupSegmentsIntoParagraphs(segments, {
      maxWords: DEFAULT_MAX_SEGMENT_WORDS,
    });
    if (grouped.length === segments.length) {
      setNotice({
        type: 'ok',
        text: `Les segments sont déjà regroupés (jusqu’à ${DEFAULT_MAX_SEGMENT_WORDS} mots chacun).`,
      });
      return;
    }
    setSegments(grouped);
    setSelectedId(grouped[0]?.id ?? null);
    setNotice({
      type: 'ok',
      text: `${segments.length} segments regroupés en ${grouped.length} paragraphe${grouped.length > 1 ? 's' : ''} (jusqu’à ${DEFAULT_MAX_SEGMENT_WORDS} mots).`,
    });
  };

  const handleDelete = (segId: string) => {
    setSegments((prev) => removeSegmentById(prev, segId));
    if (selectedId === segId) {
      setSelectedId(null);
    }
  };

  const handleAddSegmentAtEnd = () => {
    const last = segments[segments.length - 1];
    const startMs = last ? Math.min(lesson.durationMs - 500, last.endMs) : 0;
    const endMs = Math.min(lesson.durationMs, startMs + 3000);
    if (endMs <= startMs) {
      setNotice({
        type: 'error',
        text: 'Aucun espace restant à la fin de l’audio. Raccourcissez le dernier segment d’abord.',
      });
      return;
    }
    const added: LessonSegment = {
      id: createClientId('seg'),
      order: segments.length,
      text: 'Nouvelle phrase',
      startMs,
      endMs,
    };
    setSegments((prev) => [...prev, added]);
    setSelectedId(added.id);
  };

  const buildUpdatedLesson = (publishStatus: 'draft' | 'ready'): Lesson => {
    const cleanTitle = title.trim() || lesson.title || 'Leçon sans titre';
    return {
      ...lesson,
      title: cleanTitle,
      publishStatus,
      transcript: fullTranscript,
      segments,
      segmentStates: syncSegmentStates(segments, lesson.segmentStates),
      lastSegmentId:
        lesson.lastSegmentId && segments.some((s) => s.id === lesson.lastSegmentId)
          ? lesson.lastSegmentId
          : (segments[0]?.id ?? null),
      updatedAt: Date.now(),
    };
  };

  const handleSave = async (asReady: boolean, thenPractice = false) => {
    if (asReady && !validation.valid) {
      setNotice({
        type: 'error',
        text: 'Corrigez les erreurs de segmentation avant de valider la leçon.',
      });
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const updated = buildUpdatedLesson(asReady ? 'ready' : 'draft');
      if (thenPractice) {
        await onOpenPractice(updated);
      } else {
        await onSaveLesson(updated);
        setNotice({
          type: 'ok',
          text: asReady
            ? 'Leçon enregistrée et prête pour la pratique hors ligne.'
            : 'Brouillon sauvegardé localement.',
        });
      }
    } catch (err) {
      setNotice({
        type: 'error',
        text: err instanceof Error ? err.message : 'Échec de l’enregistrement local.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="mx-auto max-w-[1280px] px-4 py-6 sm:px-6 sm:py-8">
      {audioUrl && <audio ref={audioRef} src={audioUrl} preload="auto" className="hidden" />}

      {/* Barre supérieure de l'éditeur */}
      <div className="mb-5 flex flex-col gap-4 border-b border-outline-variant pb-5 lg:flex-row lg:items-end lg:justify-between">
        <div className="min-w-0 flex-1 space-y-1.5">
          <Button variant="ghost" size="sm" onClick={onBack} className="-ml-3 px-3">
            <ArrowLeft />
            <span>Bibliothèque</span>
          </Button>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <label htmlFor="editor-lesson-title" className="sr-only">
              Titre de la leçon
            </label>
            <input
              id="editor-lesson-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="-mx-2 w-full max-w-lg rounded-md border border-transparent bg-transparent px-2 py-1 font-brand text-headline-md text-on-surface transition-colors hover:border-outline-variant focus:border-primary focus:bg-surface-container-lowest sm:text-headline-lg"
            />
            <span className="font-mono text-label-md text-on-surface-variant tabular-nums">
              {formatDuration(lesson.durationMs)} · {segments.length}{' '}
              {segments.length > 1 ? 'phrases' : 'phrase'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {segments.length > 1 && (
            <Button
              variant="outlined"
              size="sm"
              disabled={saving}
              onClick={handleRegroupParagraphs}
              title={`Regrouper les phrases consécutives en mini-paragraphes (max. ${DEFAULT_MAX_SEGMENT_WORDS} mots)`}
            >
              <Combine />
              <span>Regrouper (≤ {DEFAULT_MAX_SEGMENT_WORDS} mots)</span>
            </Button>
          )}
          <Button
            variant="outlined"
            size="sm"
            disabled={saving}
            onClick={() => void handleSave(false)}
          >
            Enregistrer brouillon
          </Button>
          <Button
            variant="tonal"
            size="sm"
            disabled={saving || !validation.valid}
            onClick={() => void handleSave(true, false)}
          >
            <Save />
            <span>Valider</span>
          </Button>
          <Button
            variant="filled"
            size="sm"
            disabled={saving || !validation.valid}
            onClick={() => void handleSave(true, true)}
          >
            <Play />
            <span>Pratiquer</span>
          </Button>
        </div>
      </div>

      {/* Notices & erreurs globales */}
      {notice && (
        <InlineMessage
          tone={notice.type === 'ok' ? 'success' : 'error'}
          icon={notice.type === 'ok' ? <CheckCircle2 /> : <AlertTriangle />}
          className="mb-4"
        >
          {notice.text}
        </InlineMessage>
      )}

      {!audioBlob && (
        <InlineMessage tone="error" icon={<AlertTriangle />} className="mb-4">
          Fichier MP3 local introuvable pour cette leçon.
        </InlineMessage>
      )}

      {validation.globalErrors.length > 0 && (
        <InlineMessage tone="error" icon={<AlertTriangle />} className="mb-4">
          <div className="space-y-1">
            {validation.globalErrors.map((err, i) => (
              <p key={i}>{err}</p>
            ))}
          </div>
        </InlineMessage>
      )}

      {/* Zone audio & forme d'onde interactive */}
      <div className="mb-5 space-y-4 rounded-xl border border-outline-variant bg-surface-container-lowest p-4 sm:mb-6 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={!audioUrl}
              onClick={() => void handleTogglePlay()}
              className="state-layer inline-flex h-12 w-12 shrink-0 cursor-pointer items-center justify-center rounded-lg bg-primary text-on-primary shadow-e1 disabled:pointer-events-none disabled:opacity-40"
              aria-label={isPlaying ? 'Mettre en pause' : 'Lire l’audio complet'}
            >
              {isPlaying ? <Pause className="h-5 w-5" /> : <Play className="ml-0.5 h-5 w-5" />}
            </button>

            <div className="font-mono text-title-sm text-on-surface tabular-nums">
              {formatTimestamp(currentTimeMs)}{' '}
              <span className="font-normal text-on-surface-variant">
                / {formatTimestamp(lesson.durationMs)}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <div className="flex items-center gap-2">
              <span className="text-label-md text-on-surface-variant">Vitesse</span>
              <SegmentedControl
                label="Vitesse de lecture"
                value={playbackSpeed}
                options={speedOptions}
                onChange={setPlaybackSpeed}
              />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-label-md text-on-surface-variant">Zoom</span>
              <SegmentedControl
                label="Zoom de la forme d’onde"
                value={zoom}
                options={ZOOM_OPTIONS}
                onChange={setZoom}
              />
            </div>
          </div>
        </div>

        <WaveformCanvas
          peaks={lesson.waveformPeaks}
          durationMs={lesson.durationMs}
          currentTimeMs={currentTimeMs}
          segments={segments}
          selectedSegmentId={selectedId}
          invalidSegmentIds={invalidIds}
          zoom={zoom}
          onSeek={handleSeek}
          onSelectSegment={setSelectedId}
          onUpdateSegmentBounds={updateSegmentBounds}
        />

        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-body-sm text-on-surface-variant">
          <span className="max-w-2xl">
            Cliquez sur la forme d’onde pour déplacer le curseur. Glissez les bords verticaux pour
            ajuster le début et la fin d’une phrase.
          </span>
          <span className="inline-flex items-center gap-1.5 text-label-md font-medium">
            {validation.valid ? (
              <>
                <CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />
                <span className="text-success">Segmentation valide</span>
              </>
            ) : (
              <>
                <AlertTriangle className="h-4 w-4 text-error" aria-hidden="true" />
                <span className="text-error">
                  {invalidIds.size}{' '}
                  {invalidIds.size > 1 ? 'segments à corriger' : 'segment à corriger'}
                </span>
              </>
            )}
          </span>
        </div>
      </div>

      {/* Aperçu repliable de la transcription complète */}
      <div className="mb-5 overflow-hidden rounded-xl border border-outline-variant bg-surface-container-lowest sm:mb-6">
        <button
          type="button"
          aria-expanded={showFullTranscript}
          aria-controls="full-transcript-panel"
          onClick={() => setShowFullTranscript((v) => !v)}
          className="state-layer flex w-full cursor-pointer items-center justify-between gap-3 px-4 py-3 text-left text-title-sm text-on-surface sm:px-5"
        >
          <span>Transcription complète (mise à jour selon les segments)</span>
          <span className="inline-flex shrink-0 items-center gap-1 text-label-md text-primary">
            {showFullTranscript ? 'Masquer' : 'Afficher'}
            <ChevronDown
              className={`h-4 w-4 transition-transform duration-200 ${
                showFullTranscript ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
          </span>
        </button>
        {showFullTranscript && (
          <div
            id="full-transcript-panel"
            className="border-t border-outline-variant px-4 py-4 font-brand text-body-lg leading-relaxed text-on-surface sm:px-5"
          >
            {fullTranscript || 'Aucun texte.'}
          </div>
        )}
      </div>

      {/* Liste éditable des segments */}
      <div className="space-y-3">
        {segments.map((seg, idx) => {
          const segErrors = validation.bySegmentId[seg.id] ?? [];
          const isSelected = selectedId === seg.id;
          const cardStateClass =
            segErrors.length > 0
              ? 'border-error/60 bg-error-container/20'
              : isSelected
                ? 'border-primary bg-primary-container/20'
                : 'border-outline-variant bg-surface-container-lowest hover:border-outline';

          return (
            <article
              key={seg.id}
              onClick={() => setSelectedId(seg.id)}
              className={`rounded-lg border p-4 transition-colors duration-150 ${cardStateClass}`}
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:gap-4">
                {/* Index & bornes numériques */}
                <div className="flex w-full shrink-0 flex-col gap-2 sm:w-48">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      aria-pressed={isSelected}
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedId(seg.id);
                      }}
                      className={`state-layer -ml-2 inline-flex h-8 shrink-0 cursor-pointer items-center rounded-full px-2 font-mono text-label-md font-semibold tabular-nums ${
                        isSelected ? 'text-primary' : 'text-on-surface'
                      }`}
                    >
                      Phrase {idx + 1}
                    </button>
                    <span className="font-mono text-label-sm text-on-surface-variant tabular-nums">
                      {countSegmentWords(seg.text)} mots · {((seg.endMs - seg.startMs) / 1000).toFixed(1)} s
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label
                        htmlFor={`start-${seg.id}`}
                        className="block text-label-sm text-on-surface-variant"
                      >
                        Début (s)
                      </label>
                      <input
                        id={`start-${seg.id}`}
                        type="number"
                        step="0.1"
                        min={0}
                        max={(lesson.durationMs / 1000).toFixed(1)}
                        value={(seg.startMs / 1000).toFixed(1)}
                        onChange={(e) => {
                          const val = Number.parseFloat(e.target.value);
                          if (Number.isFinite(val)) {
                            updateSegmentBounds(seg.id, val * 1000, seg.endMs);
                          }
                        }}
                        className="field mt-1 px-2 py-1 font-mono text-label-md tabular-nums"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`end-${seg.id}`}
                        className="block text-label-sm text-on-surface-variant"
                      >
                        Fin (s)
                      </label>
                      <input
                        id={`end-${seg.id}`}
                        type="number"
                        step="0.1"
                        min={0}
                        max={(lesson.durationMs / 1000).toFixed(1)}
                        value={(seg.endMs / 1000).toFixed(1)}
                        onChange={(e) => {
                          const val = Number.parseFloat(e.target.value);
                          if (Number.isFinite(val)) {
                            updateSegmentBounds(seg.id, seg.startMs, val * 1000);
                          }
                        }}
                        className="field mt-1 px-2 py-1 font-mono text-label-md tabular-nums"
                      />
                    </div>
                  </div>
                </div>

                {/* Texte de la phrase */}
                <div className="min-w-0 flex-1 space-y-2">
                  <label htmlFor={`text-${seg.id}`} className="sr-only">
                    Texte de la phrase {idx + 1}
                  </label>
                  <textarea
                    id={`text-${seg.id}`}
                    rows={3}
                    value={seg.text}
                    onChange={(e) => updateSegmentText(seg.id, e.target.value)}
                    className="field min-h-[5.5rem] resize-y font-brand text-body-lg leading-relaxed"
                  />

                  {segErrors.length > 0 && (
                    <div className="space-y-0.5 text-body-sm text-error">
                      {segErrors.map((err, eIdx) => (
                        <p key={eIdx} className="flex items-start gap-1.5">
                          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>{err}</span>
                        </p>
                      ))}
                    </div>
                  )}

                  {/* Actions sur le segment */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <Button
                      variant="tonal"
                      size="sm"
                      disabled={!audioUrl}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handlePlaySegment(seg);
                      }}
                    >
                      <Play />
                      <span>Écouter</span>
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="px-2"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSplit(seg);
                      }}
                      title="Diviser au curseur de lecture ou au milieu"
                    >
                      <Scissors />
                      <span>Diviser</span>
                    </Button>
                    {idx < segments.length - 1 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        className="px-2"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleMergeNext(seg.id);
                        }}
                        title="Fusionner avec la phrase suivante"
                      >
                        <Combine />
                        <span>Fusionner</span>
                      </Button>
                    )}
                    <Button
                      variant="danger-text"
                      size="sm"
                      className="px-2"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDelete(seg.id);
                      }}
                      aria-label={`Supprimer la phrase ${idx + 1}`}
                    >
                      <Trash2 />
                      <span>Supprimer</span>
                    </Button>
                  </div>
                </div>
              </div>
            </article>
          );
        })}
      </div>

      <div className="mt-5 flex justify-center">
        <Button variant="outlined" onClick={handleAddSegmentAtEnd}>
          <Plus />
          <span>Ajouter un segment en fin d’audio</span>
        </Button>
      </div>
    </section>
  );
};
