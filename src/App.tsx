import React, { useCallback, useEffect, useState } from 'react';
import { useWhisperTranscriber } from './audio/useWhisperTranscriber.ts';
import { ImportLessonView } from './components/ImportLessonView.tsx';
import { LessonLibrary } from './components/LessonLibrary.tsx';
import { OfflineCenterView } from './components/OfflineCenterView.tsx';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { SegmentationEditor } from './components/SegmentationEditor.tsx';
import { ShadowingStudio } from './components/ShadowingStudio.tsx';
import { TopBar, type AppView } from './components/TopBar.tsx';
import {
  exportLessonToZipBlob,
  parseImportedLessonZipBytes,
} from './shared/lessonZip.ts';
import {
  DEFAULT_SHADOWING_PREFERENCES,
  type Lesson,
  type PracticeAttempt,
  type ShadowingPreferences,
} from './shared/shadowingTypes.ts';
import {
  deleteLessonCascade,
  getAllLessons,
  getAttemptsForLesson,
  getLessonAudioBlob,
  getShadowingPreferences,
  recordAttemptAndProgress,
  saveImportedBundle,
  saveLesson,
  saveLessonWithAudio,
  saveShadowingPreferences,
} from './storage/shadowingDb.ts';

export function App() {
  const [view, setView] = useState<AppView>('library');
  const [lessons, setLessons] = useState<Lesson[]>([]);
  const [loadingLibrary, setLoadingLibrary] = useState(true);
  const [preferences, setPreferences] = useState<ShadowingPreferences>(
    DEFAULT_SHADOWING_PREFERENCES,
  );
  const [activeLessonId, setActiveLessonId] = useState<string | null>(null);
  const [activeAudioBlob, setActiveAudioBlob] = useState<Blob | null>(null);

  const whisper = useWhisperTranscriber();

  const refreshLessons = useCallback(async () => {
    const list = await getAllLessons();
    setLessons(list);
    return list;
  }, []);

  useEffect(() => {
    let mounted = true;
    void (async () => {
      const [list, prefs] = await Promise.all([
        getAllLessons(),
        getShadowingPreferences(),
      ]);
      if (!mounted) return;
      setLessons(list);
      setPreferences(prefs);
      setLoadingLibrary(false);
    })();
    return () => {
      mounted = false;
    };
  }, []);

  const activeLesson = lessons.find((l) => l.id === activeLessonId) ?? null;

  const openLessonWithAudio = useCallback(
    async (lessonId: string, targetView: 'editor' | 'practice') => {
      const stored = await getLessonAudioBlob(lessonId);
      const safeBlob = stored?.blob
        ? stored.blob.type
          ? stored.blob
          : new Blob([stored.blob], { type: stored.mimeType || 'audio/mpeg' })
        : null;
      setActiveAudioBlob(safeBlob);
      setActiveLessonId(lessonId);
      setView(targetView);
    },
    [],
  );

  const handleUpdatePreferences = useCallback(
    (partial: Partial<ShadowingPreferences>) => {
      setPreferences((prev) => {
        const next = { ...prev, ...partial };
        void saveShadowingPreferences(next);
        return next;
      });
    },
    [],
  );

  const handleSaveDraftLesson = useCallback(
    async (lesson: Lesson, audioBlob: Blob) => {
      await saveLessonWithAudio(lesson, audioBlob);
      await refreshLessons();
      setActiveAudioBlob(audioBlob);
      setActiveLessonId(lesson.id);
      setView('editor');
    },
    [refreshLessons],
  );

  const handleSaveLesson = useCallback(
    async (updated: Lesson) => {
      await saveLesson(updated);
      setLessons((prev) =>
        [updated, ...prev.filter((l) => l.id !== updated.id)].sort(
          (a, b) => b.updatedAt - a.updatedAt,
        ),
      );
    },
    [],
  );

  const handleSaveAndPractice = useCallback(
    async (updated: Lesson) => {
      await handleSaveLesson(updated);
      setActiveLessonId(updated.id);
      setView('practice');
    },
    [handleSaveLesson],
  );

  const handleDeleteLesson = useCallback(
    async (lessonId: string) => {
      await deleteLessonCascade(lessonId);
      setLessons((prev) => prev.filter((l) => l.id !== lessonId));
      if (activeLessonId === lessonId) {
        setActiveLessonId(null);
        setActiveAudioBlob(null);
        setView('library');
      }
    },
    [activeLessonId],
  );

  const handleExportLesson = useCallback(async (lesson: Lesson) => {
    const stored = await getLessonAudioBlob(lesson.id);
    if (!stored?.blob) {
      throw new Error('Fichier MP3 local introuvable pour cette leçon.');
    }
    const attempts = await getAttemptsForLesson(lesson.id);
    const { blob, fileName } = await exportLessonToZipBlob(lesson, stored.blob, attempts);
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }, []);

  const handleImportZip = useCallback(
    async (file: File) => {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const existingIds = new Set(lessons.map((l) => l.id));
      const bundle = parseImportedLessonZipBytes(bytes, existingIds);
      await saveImportedBundle(bundle.lesson, bundle.audioBlob, bundle.attempts);
      await refreshLessons();
    },
    [lessons, refreshLessons],
  );

  const handleRecordAttempt = useCallback(
    async (attempt: PracticeAttempt, markPracticed: boolean) => {
      const updated = await recordAttemptAndProgress(attempt, markPracticed);
      if (updated) {
        setLessons((prev) =>
          [updated, ...prev.filter((l) => l.id !== updated.id)].sort(
            (a, b) => b.updatedAt - a.updatedAt,
          ),
        );
      }
    },
    [],
  );

  const handleNavigate = (nextView: AppView) => {
    if (nextView === 'library') {
      void refreshLessons();
    }
    setView(nextView);
  };

  return (
    <div className="min-h-dvh bg-surface text-on-surface">
      <a
        href="#main-content"
        className="fixed top-3 left-3 z-50 -translate-y-24 rounded-md bg-primary px-4 py-2 text-label-lg text-on-primary shadow-e2 transition-transform focus:translate-y-0"
      >
        Aller au contenu
      </a>
      <TopBar activeView={view} onNavigate={handleNavigate} />

      <main id="main-content" className="pb-16">
        {loadingLibrary ? (
          <div
            role="status"
            className="mx-auto max-w-[1160px] px-6 py-20 text-center text-body-md text-on-surface-variant"
          >
            Chargement de votre bibliothèque locale…
          </div>
        ) : view === 'library' ? (
          <LessonLibrary
            lessons={lessons}
            storageWarningDismissed={preferences.storageWarningDismissed}
            onDismissStorageWarning={() =>
              handleUpdatePreferences({ storageWarningDismissed: true })
            }
            onCreateNew={() => setView('import')}
            onOpenPractice={(id) => void openLessonWithAudio(id, 'practice')}
            onOpenEditor={(id) => void openLessonWithAudio(id, 'editor')}
            onDeleteLesson={handleDeleteLesson}
            onExportLesson={handleExportLesson}
            onImportZip={handleImportZip}
          />
        ) : view === 'import' ? (
          <ImportLessonView
            whisperStatus={whisper.status}
            whisperLoadProgress={whisper.loadProgress}
            whisperTranscribeProgress={whisper.transcribeProgress}
            whisperCached={whisper.modelCached}
            onTranscribeLongAudio={whisper.transcribeLongAudio}
            onCancelTranscription={whisper.cancelActive}
            onSaveDraftLesson={handleSaveDraftLesson}
            onBack={() => setView('library')}
          />
        ) : view === 'editor' && activeLesson ? (
          <SegmentationEditor
            lesson={activeLesson}
            audioBlob={activeAudioBlob}
            onSaveLesson={handleSaveLesson}
            onOpenPractice={handleSaveAndPractice}
            onBack={() => setView('library')}
          />
        ) : view === 'practice' && activeLesson ? (
          <ShadowingStudio
            lesson={activeLesson}
            audioBlob={activeAudioBlob}
            preferences={preferences}
            whisperStatus={whisper.status}
            whisperLoadProgress={whisper.loadProgress}
            whisperBackend={whisper.backend}
            whisperCached={whisper.modelCached}
            whisperModelId={whisper.modelId}
            onLoadWhisper={whisper.loadModel}
            onTranscribePhrase={whisper.transcribePhrase}
            onRecordAttempt={handleRecordAttempt}
            onUpdatePreferences={handleUpdatePreferences}
            onOpenEditor={() => setView('editor')}
            onBack={() => setView('library')}
          />
        ) : view === 'offline' ? (
          <OfflineCenterView
            whisperStatus={whisper.status}
            whisperLoadProgress={whisper.loadProgress}
            whisperBackend={whisper.backend}
            whisperCached={whisper.modelCached}
            whisperError={whisper.errorMessage}
            lessonCount={lessons.length}
            onLoadWhisper={whisper.loadModel}
            onRefreshCache={whisper.refreshCacheStatus}
          />
        ) : (
          <LessonLibrary
            lessons={lessons}
            storageWarningDismissed={preferences.storageWarningDismissed}
            onDismissStorageWarning={() =>
              handleUpdatePreferences({ storageWarningDismissed: true })
            }
            onCreateNew={() => setView('import')}
            onOpenPractice={(id) => void openLessonWithAudio(id, 'practice')}
            onOpenEditor={(id) => void openLessonWithAudio(id, 'editor')}
            onDeleteLesson={handleDeleteLesson}
            onExportLesson={handleExportLesson}
            onImportZip={handleImportZip}
          />
        )}
      </main>

      <OfflineIndicator />
    </div>
  );
}

export default App;
