import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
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
import { WaveformCanvas } from './WaveformCanvas.tsx';

interface SegmentationEditorProps {
  lesson: Lesson;
  audioBlob: Blob | null;
  onSaveLesson: (updated: Lesson) => Promise<void>;
  onOpenPractice: (updated: Lesson) => Promise<void>;
  onBack: () => void;
}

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
    <section className="mx-auto max-w-[1280px] px-6 py-8">
      {audioUrl && <audio ref={audioRef} src={audioUrl} preload="auto" className="hidden" />}

      {/* Barre supérieure de l'éditeur */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-[#E4E4E7] pb-5">
        <div className="min-w-0 flex-1 space-y-2">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52525B] hover:text-[#18181B] transition-colors cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>Bibliothèque</span>
          </button>

          <div className="flex flex-wrap items-center gap-3">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              aria-label="Titre de la leçon"
              className="w-full max-w-lg rounded-lg border border-transparent bg-transparent px-1 py-0.5 font-serif text-2xl font-semibold text-[#18181B] hover:border-[#E4E4E7] focus:border-[#1D4ED8] focus:bg-[#FFFFFF] focus:outline-none"
            />
            <span className="font-mono text-xs text-[#52525B] tabular-nums">
              {formatDuration(lesson.durationMs)} · {segments.length}{' '}
              {segments.length > 1 ? 'phrases' : 'phrase'}
            </span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave(false)}
            className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-3.5 py-2 text-xs font-medium text-[#18181B] whitespace-nowrap hover:bg-[#F4F4F5] disabled:opacity-60 transition-colors cursor-pointer"
          >
            Enregistrer brouillon
          </button>
          <button
            type="button"
            disabled={saving || !validation.valid}
            onClick={() => void handleSave(true, false)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#1D4ED8] bg-[#FFFFFF] px-3.5 py-2 text-xs font-medium text-[#1D4ED8] whitespace-nowrap hover:bg-[#EFF6FF] disabled:opacity-50 transition-colors cursor-pointer"
          >
            <Save className="h-3.5 w-3.5" />
            <span>Valider</span>
          </button>
          <button
            type="button"
            disabled={saving || !validation.valid}
            onClick={() => void handleSave(true, true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-4 py-2 text-xs font-medium text-white whitespace-nowrap hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:bg-[#93C5FD] transition-colors cursor-pointer"
          >
            <Play className="h-3.5 w-3.5" />
            <span>Pratiquer</span>
          </button>
        </div>
      </div>

      {/* Notices & erreurs globales */}
      {notice && (
        <div
          role="status"
          className={`mb-4 rounded-lg border px-4 py-2.5 text-xs font-medium ${
            notice.type === 'ok'
              ? 'border-[#047857]/30 bg-[#ECFDF5] text-[#065F46]'
              : 'border-[#BE123C]/30 bg-[#FFF1F2] text-[#9F1239]'
          }`}
        >
          {notice.text}
        </div>
      )}

      {!audioBlob && (
        <div className="mb-4 flex items-center gap-2 rounded-lg border border-[#BE123C]/30 bg-[#FFF1F2] px-4 py-3 text-xs text-[#9F1239]">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>Fichier MP3 local introuvable pour cette leçon.</span>
        </div>
      )}

      {validation.globalErrors.length > 0 && (
        <div className="mb-4 space-y-1 rounded-lg border border-[#BE123C]/30 bg-[#FFF1F2] px-4 py-3 text-xs text-[#9F1239]">
          {validation.globalErrors.map((err, i) => (
            <p key={i} className="flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              <span>{err}</span>
            </p>
          ))}
        </div>
      )}

      {/* Zone audio & forme d'onde interactive */}
      <div className="mb-6 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button
              type="button"
              disabled={!audioUrl}
              onClick={() => void handleTogglePlay()}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-[#1D4ED8] text-white hover:bg-[#1E40AF] disabled:opacity-50 transition-colors cursor-pointer"
              aria-label={isPlaying ? 'Mettre en pause' : 'Lire l’audio complet'}
            >
              {isPlaying ? <Pause className="h-4 w-4" /> : <Play className="h-4 w-4 ml-0.5" />}
            </button>

            <div className="font-mono text-sm text-[#18181B] tabular-nums">
              {formatTimestamp(currentTimeMs)}{' '}
              <span className="text-[#52525B]">/ {formatTimestamp(lesson.durationMs)}</span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs">
            <div className="flex items-center gap-1 rounded-lg bg-[#F4F4F5] p-1">
              {PLAYBACK_SPEEDS.map((spd) => (
                <button
                  key={spd}
                  type="button"
                  onClick={() => setPlaybackSpeed(spd)}
                  className={`rounded-md px-2 py-1 font-mono tabular-nums transition-colors cursor-pointer ${
                    playbackSpeed === spd
                      ? 'bg-[#FFFFFF] text-[#18181B] shadow-xs'
                      : 'text-[#52525B] hover:text-[#18181B]'
                  }`}
                >
                  {spd}×
                </button>
              ))}
            </div>

            <div className="flex items-center gap-1 rounded-lg bg-[#F4F4F5] p-1">
              <span className="px-1.5 text-[#52525B]">Zoom</span>
              {[1, 2, 4, 8].map((z) => (
                <button
                  key={z}
                  type="button"
                  onClick={() => setZoom(z)}
                  className={`rounded-md px-2 py-1 font-mono tabular-nums transition-colors cursor-pointer ${
                    zoom === z
                      ? 'bg-[#FFFFFF] text-[#18181B] shadow-xs'
                      : 'text-[#52525B] hover:text-[#18181B]'
                  }`}
                >
                  {z}×
                </button>
              ))}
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

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#52525B]">
          <span>
            Cliquez sur la forme d’onde pour déplacer le curseur. Glissez les bords verticaux pour
            ajuster le début et la fin d’une phrase.
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium">
            {validation.valid ? (
              <>
                <CheckCircle2 className="h-3.5 w-3.5 text-[#047857]" />
                <span className="text-[#047857]">Segmentation valide</span>
              </>
            ) : (
              <>
                <AlertTriangle className="h-3.5 w-3.5 text-[#BE123C]" />
                <span className="text-[#BE123C]">
                  {invalidIds.size} {invalidIds.size > 1 ? 'segments à corriger' : 'segment à corriger'}
                </span>
              </>
            )}
          </span>
        </div>
      </div>

      {/* Aperçu repliable de la transcription complète */}
      <div className="mb-6 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF]">
        <button
          type="button"
          onClick={() => setShowFullTranscript((v) => !v)}
          className="flex w-full items-center justify-between px-5 py-3 text-left text-xs font-medium text-[#18181B] hover:bg-[#FAF9F6] cursor-pointer"
        >
          <span>Transcription complète (mise à jour selon les segments)</span>
          <span className="text-[#1D4ED8]">
            {showFullTranscript ? 'Masquer' : 'Afficher'}
          </span>
        </button>
        {showFullTranscript && (
          <div className="border-t border-[#E4E4E7] px-5 py-4 font-serif text-base leading-relaxed text-[#18181B]">
            {fullTranscript || 'Aucun texte.'}
          </div>
        )}
      </div>

      {/* Liste éditable des segments */}
      <div className="space-y-3">
        {segments.map((seg, idx) => {
          const segErrors = validation.bySegmentId[seg.id] ?? [];
          const isSelected = selectedId === seg.id;
          return (
            <div
              key={seg.id}
              onClick={() => setSelectedId(seg.id)}
              className={`rounded-lg border bg-[#FFFFFF] p-4 transition-colors ${
                segErrors.length > 0
                  ? 'border-[#BE123C]/60'
                  : isSelected
                    ? 'border-[#1D4ED8]'
                    : 'border-[#E4E4E7] hover:border-[#D4D4D8]'
              }`}
            >
              <div className="flex flex-wrap items-start gap-4">
                {/* Index & bornes numériques */}
                <div className="flex shrink-0 flex-col gap-2 sm:w-48">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold text-[#18181B] tabular-nums">
                      Phrase {idx + 1}
                    </span>
                    <span className="font-mono text-[11px] text-[#52525B] tabular-nums">
                      {((seg.endMs - seg.startMs) / 1000).toFixed(1)} s
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label
                        htmlFor={`start-${seg.id}`}
                        className="block text-[11px] text-[#52525B]"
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
                        className="mt-0.5 w-full rounded border border-[#E4E4E7] px-2 py-1 font-mono text-xs text-[#18181B] tabular-nums focus:border-[#1D4ED8] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor={`end-${seg.id}`}
                        className="block text-[11px] text-[#52525B]"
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
                        className="mt-0.5 w-full rounded border border-[#E4E4E7] px-2 py-1 font-mono text-xs text-[#18181B] tabular-nums focus:border-[#1D4ED8] focus:outline-none"
                      />
                    </div>
                  </div>
                </div>

                {/* Texte de la phrase */}
                <div className="min-w-0 flex-1 space-y-2">
                  <textarea
                    rows={2}
                    value={seg.text}
                    aria-label={`Texte de la phrase ${idx + 1}`}
                    onChange={(e) => updateSegmentText(seg.id, e.target.value)}
                    className="w-full resize-y rounded-lg border border-[#E4E4E7] bg-[#FAF9F6] px-3 py-2 font-serif text-base leading-relaxed text-[#18181B] focus:border-[#1D4ED8] focus:bg-[#FFFFFF] focus:outline-none"
                  />

                  {segErrors.length > 0 && (
                    <div className="space-y-0.5 text-xs text-[#BE123C]">
                      {segErrors.map((err, eIdx) => (
                        <p key={eIdx} className="flex items-center gap-1.5">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                          <span>{err}</span>
                        </p>
                      ))}
                    </div>
                  )}

                  {/* Actions sur le segment */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      disabled={!audioUrl}
                      onClick={(e) => {
                        e.stopPropagation();
                        void handlePlaySegment(seg);
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      <Play className="h-3 w-3" />
                      <span>Écouter</span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleSplit(seg);
                      }}
                      className="inline-flex items-center gap-1 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#18181B] transition-colors cursor-pointer"
                      title="Diviser au curseur de lecture ou au milieu"
                    >
                      <Scissors className="h-3 w-3" />
                      <span>Diviser</span>
                    </button>
                    {idx < segments.length - 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleMergeNext(seg.id);
                        }}
                        className="inline-flex items-center gap-1 rounded-md border border-[#E4E4E7] bg-[#FFFFFF] px-2.5 py-1 text-xs font-medium text-[#52525B] hover:bg-[#F4F4F5] hover:text-[#18181B] transition-colors cursor-pointer"
                        title="Fusionner avec la phrase suivante"
                      >
                        <Combine className="h-3 w-3" />
                        <span>Fusionner</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDelete(seg.id);
                      }}
                      aria-label={`Supprimer la phrase ${idx + 1}`}
                      className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium text-[#52525B] hover:bg-[#FFF1F2] hover:text-[#BE123C] transition-colors cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                      <span>Supprimer</span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div className="mt-5 flex justify-center">
        <button
          type="button"
          onClick={handleAddSegmentAtEnd}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-4 py-2 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] transition-colors cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          <span>Ajouter un segment en fin d’audio</span>
        </button>
      </div>
    </section>
  );
};
