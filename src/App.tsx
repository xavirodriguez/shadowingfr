import { useCallback, useEffect, useRef, useState } from 'react';
import {
  cancelSessionGeneration,
  createRun,
  createSession,
  deleteSession,
  fetchDailyQueue,
  fetchGenerationProgress,
  fetchRunsForSession,
  fetchSessions,
  fetchVoices,
  patchRun,
  recordAttempt,
  refreshDailyQueue,
  startSessionGeneration,
} from './api/client.ts';
import { PracticeStudio } from './components/PracticeStudio.tsx';
import { RoundHistory } from './components/RoundHistory.tsx';
import { SessionComposer, type ComposerPrefill } from './components/SessionComposer.tsx';
import { SessionLibrary } from './components/SessionLibrary.tsx';
import { TopBar, type AppView } from './components/TopBar.tsx';
import type {
  Attempt,
  DailyCandidate,
  DailyQueueState,
  GenerationProgress,
  Run,
  RunConfig,
  Session,
  SourceAttribution,
  SpeechProfile,
  VoiceId,
  VoicesResponse,
} from './shared/types.ts';

export default function App() {
  const [view, setView] = useState<AppView>('library');
  const [voicesInfo, setVoicesInfo] = useState<VoicesResponse | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [dailyQueue, setDailyQueue] = useState<DailyQueueState | null>(null);
  const [loadingDaily, setLoadingDaily] = useState(true);
  const [refreshingDaily, setRefreshingDaily] = useState(false);
  const [useAiScoring, setUseAiScoring] = useState(true);
  const [composerPrefill, setComposerPrefill] = useState<ComposerPrefill | null>(null);

  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [activeRuns, setActiveRuns] = useState<Run[]>([]);
  const [progressById, setProgressById] = useState<Record<string, GenerationProgress>>({});
  const [submitting, setSubmitting] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);

  const pollTimersRef = useRef<Map<string, number>>(new Map());

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;

  const stopPolling = useCallback((sessionId: string) => {
    const timer = pollTimersRef.current.get(sessionId);
    if (timer !== undefined) {
      clearInterval(timer);
      pollTimersRef.current.delete(sessionId);
    }
  }, []);

  const pollSessionProgress = useCallback(
    (sessionId: string) => {
      if (pollTimersRef.current.has(sessionId)) return;

      const tick = async () => {
        try {
          const { progress, session } = await fetchGenerationProgress(sessionId);
          setProgressById((prev) => ({ ...prev, [sessionId]: progress }));
          setSessions((prev) =>
            prev.map((item) => (item.id === sessionId ? session : item)),
          );
          if (session.status !== 'generating') {
            stopPolling(sessionId);
          }
        } catch {
          stopPolling(sessionId);
        }
      };

      void tick();
      const id = window.setInterval(() => {
        void tick();
      }, 450);
      pollTimersRef.current.set(sessionId, id);
    },
    [stopPolling],
  );

  useEffect(() => {
    let mounted = true;
    const loadInitial = async () => {
      try {
        const [voicesRes, sessionsList] = await Promise.all([
          fetchVoices(),
          fetchSessions(),
        ]);
        if (!mounted) return;
        setVoicesInfo(voicesRes);
        setSessions(sessionsList);
        for (const s of sessionsList) {
          if (s.status === 'generating') {
            pollSessionProgress(s.id);
          }
        }
      } finally {
        if (mounted) {
          setLoadingSessions(false);
        }
      }
    };

    const loadDaily = async () => {
      try {
        const queue = await fetchDailyQueue();
        if (mounted) {
          setDailyQueue(queue);
        }
      } catch {
        // Daily queue errors are surfaced cleanly inside queue state on refresh
      } finally {
        if (mounted) {
          setLoadingDaily(false);
        }
      }
    };

    void loadInitial();
    void loadDaily();

    return () => {
      mounted = false;
      for (const timer of pollTimersRef.current.values()) {
        clearInterval(timer);
      }
      pollTimersRef.current.clear();
    };
  }, [pollSessionProgress]);

  const handleRefreshDaily = async () => {
    if (refreshingDaily) return;
    setRefreshingDaily(true);
    try {
      const updated = await refreshDailyQueue(useAiScoring);
      setDailyQueue(updated);
    } finally {
      setRefreshingDaily(false);
    }
  };

  const handleUseCandidate = (candidate: DailyCandidate) => {
    setComposerError(null);
    setComposerPrefill({
      title: candidate.title,
      sourceText: candidate.passageText,
      source: {
        provider: 'wikipedia',
        title: candidate.title,
        url: candidate.url,
        pageId: candidate.pageId,
        revisionId: candidate.revisionId,
        license: candidate.license,
        qualityBadge: candidate.qualityBadge,
        category: candidate.category,
        retrievedAt: Date.now(),
      },
    });
    setView('compose');
  };

  const loadRunsAndOpen = async (session: Session, targetView: 'studio' | 'history') => {
    setActiveSessionId(session.id);
    const runs = await fetchRunsForSession(session.id);
    setActiveRuns(runs);
    setView(targetView);
  };

  const handleCreateSession = async (payload: {
    title: string;
    sourceText: string;
    voiceId: VoiceId;
    profile: SpeechProfile;
    generateImmediately: boolean;
    source?: SourceAttribution;
  }) => {
    setSubmitting(true);
    setComposerError(null);
    try {
      const created = await createSession({
        title: payload.title || undefined,
        sourceText: payload.sourceText,
        voiceId: payload.voiceId,
        profile: payload.profile,
        source: payload.source,
      });
      setSessions((prev) => [created, ...prev]);
      setActiveSessionId(created.id);
      setComposerPrefill(null);

      if (payload.source) {
        setDailyQueue((prev) =>
          prev && !prev.usedPageIds.includes(payload.source!.pageId)
            ? { ...prev, usedPageIds: [...prev.usedPageIds, payload.source!.pageId] }
            : prev,
        );
      }

      if (payload.generateImmediately && voicesInfo?.ttsAvailable) {
        const res = await startSessionGeneration(created.id);
        setProgressById((prev) => ({ ...prev, [created.id]: res.progress }));
        setSessions((prev) =>
          prev.map((s) => (s.id === created.id ? { ...s, status: 'generating' } : s)),
        );
        pollSessionProgress(created.id);
      }
      setView('library');
    } catch (err) {
      setComposerError(err instanceof Error ? err.message : 'Failed to create session.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleGenerate = async (sessionId: string) => {
    try {
      const res = await startSessionGeneration(sessionId);
      setProgressById((prev) => ({ ...prev, [sessionId]: res.progress }));
      setSessions((prev) =>
        prev.map((s) => (s.id === sessionId ? { ...s, status: 'generating', error: undefined } : s)),
      );
      pollSessionProgress(sessionId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start generation.';
      setSessions((prev) =>
        prev.map((s) =>
          s.id === sessionId
            ? {
                ...s,
                error: { code: 'TTS_ERROR', message: msg, retryable: true },
              }
            : s,
        ),
      );
    }
  };

  const handleCancelGeneration = async (sessionId: string) => {
    stopPolling(sessionId);
    const { session } = await cancelSessionGeneration(sessionId);
    setSessions((prev) => prev.map((s) => (s.id === sessionId ? session : s)));
  };

  const handleDeleteSession = async (sessionId: string) => {
    stopPolling(sessionId);
    await deleteSession(sessionId);
    setSessions((prev) => prev.filter((s) => s.id !== sessionId));
    if (activeSessionId === sessionId) {
      setActiveSessionId(null);
      setActiveRuns([]);
      if (view === 'studio' || view === 'history') {
        setView('library');
      }
    }
  };

  const handleStartRun = async (config: RunConfig): Promise<Run> => {
    if (!activeSession) {
      throw new Error('No active session');
    }
    const run = await createRun(activeSession.id, config);
    setActiveRuns((prev) => [run, ...prev]);
    return run;
  };

  const handleRecordAttempt = async (runId: string, attempt: Attempt): Promise<Run> => {
    const updated = await recordAttempt(runId, attempt);
    setActiveRuns((prev) => prev.map((r) => (r.id === runId ? updated : r)));
    return updated;
  };

  const handlePatchRun = async (
    runId: string,
    patch: { skipSegmentId?: string; status?: 'abandoned'; config?: Partial<RunConfig> },
  ): Promise<Run> => {
    const updated = await patchRun(runId, patch);
    setActiveRuns((prev) => prev.map((r) => (r.id === runId ? updated : r)));
    return updated;
  };

  return (
    <div className="min-h-screen bg-[#FAF9F6] text-[#18181B]">
      <TopBar
        activeView={view}
        hasActiveSession={Boolean(activeSession)}
        onNavigate={(nextView) => {
          if ((nextView === 'studio' || nextView === 'history') && activeSession) {
            void loadRunsAndOpen(activeSession, nextView);
          } else {
            setComposerError(null);
            if (nextView === 'compose') {
              setComposerPrefill(null);
            }
            setView(nextView);
          }
        }}
      />

      <main>
        {view === 'library' && (
          <SessionLibrary
            sessions={sessions}
            loading={loadingSessions}
            ttsAvailable={voicesInfo?.ttsAvailable ?? false}
            progressById={progressById}
            dailyQueue={dailyQueue}
            loadingDaily={loadingDaily}
            refreshingDaily={refreshingDaily}
            useAiScoring={useAiScoring}
            onToggleAiScoring={setUseAiScoring}
            onRefreshDaily={() => void handleRefreshDaily()}
            onUseCandidate={handleUseCandidate}
            onCreateNew={() => {
              setComposerError(null);
              setComposerPrefill(null);
              setView('compose');
            }}
            onOpenStudio={(session) => void loadRunsAndOpen(session, 'studio')}
            onViewHistory={(session) => void loadRunsAndOpen(session, 'history')}
            onGenerate={(id) => void handleGenerate(id)}
            onCancelGeneration={(id) => void handleCancelGeneration(id)}
            onDelete={(id) => void handleDeleteSession(id)}
          />
        )}

        {view === 'compose' && (
          <SessionComposer
            voicesInfo={voicesInfo}
            prefill={composerPrefill}
            submitting={submitting}
            serverError={composerError}
            onCancel={() => {
              setComposerPrefill(null);
              setView('library');
            }}
            onSubmit={(payload) => void handleCreateSession(payload)}
          />
        )}

        {view === 'studio' && activeSession && (
          <PracticeStudio
            key={activeSession.id}
            session={activeSession}
            existingRuns={activeRuns}
            onStartRun={handleStartRun}
            onRecordAttempt={handleRecordAttempt}
            onPatchRun={handlePatchRun}
            onBackToLibrary={() => setView('library')}
          />
        )}

        {view === 'history' && activeSession && (
          <RoundHistory
            session={activeSession}
            runs={activeRuns}
            onResumeRun={() => setView('studio')}
            onStartNewRound={() => setView('studio')}
          />
        )}
      </main>
    </div>
  );
}
