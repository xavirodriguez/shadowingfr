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
  generateSystemDesignDocument,
  patchRun,
  recordAttempt,
  refreshDailyQueue,
  startSessionGeneration,
} from './api/client.ts';
import { OfflineIndicator } from './components/OfflineIndicator.tsx';
import { PracticeStudio } from './components/PracticeStudio.tsx';
import { RoundHistory } from './components/RoundHistory.tsx';
import { SessionComposer, type ComposerPrefill } from './components/SessionComposer.tsx';
import { SessionLibrary } from './components/SessionLibrary.tsx';
import { SystemDesignStudio } from './components/SystemDesignStudio.tsx';
import { TopBar, type AppView } from './components/TopBar.tsx';
import type {
  Attempt,
  DailyCandidate,
  DailyQueueState,
  GenerationProgress,
  Run,
  RunConfig,
  SegmentState,
  Session,
  SourceAttribution,
  SpeechProfile,
  SystemDesignDocument,
  SystemDesignProgressMap,
  VoiceId,
  VoicesResponse,
} from './shared/types.ts';
import {
  cacheAudioFromUrl,
  deleteLocalSessionCascade,
  deleteSystemDesignDoc,
  getAllLocalSessions,
  getAllSystemDesignDocs,
  getLocalAudioBlob,
  getLocalCachedAudioIds,
  getLocalDailyQueue,
  getLocalRunsForSession,
  getSystemDesignProgress,
  mergeRunsByRecency,
  mergeSessionsByRecency,
  saveLocalDailyQueue,
  saveLocalRun,
  saveLocalRuns,
  saveLocalSession,
  saveLocalSessions,
  saveSystemDesignDoc,
  saveSystemDesignProgress,
} from './storage/localDb.ts';

function computeLocalRunStatus(
  segmentStates: Record<string, SegmentState>,
): 'in_progress' | 'completed' {
  const values = Object.values(segmentStates);
  if (values.length > 0 && values.every((st) => st !== 'pending')) {
    return 'completed';
  }
  return 'in_progress';
}

export default function App() {
  const [view, setView] = useState<AppView>('library');
  const [voicesInfo, setVoicesInfo] = useState<VoicesResponse | null>(null);
  const [sessions, setSessions] = useState<Session[]>([]);
  const [cachedAudioIds, setCachedAudioIds] = useState<Set<string>>(() => new Set());
  const [loadingSessions, setLoadingSessions] = useState(true);
  const [dailyQueue, setDailyQueue] = useState<DailyQueueState | null>(null);
  const [loadingDaily, setLoadingDaily] = useState(true);
  const [refreshingDaily, setRefreshingDaily] = useState(false);
  const [useAiScoring, setUseAiScoring] = useState(true);
  const [composerPrefill, setComposerPrefill] = useState<ComposerPrefill | null>(null);

  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [activeAudioBlob, setActiveAudioBlob] = useState<Blob | null>(null);
  const [activeRuns, setActiveRuns] = useState<Run[]>([]);
  const [progressById, setProgressById] = useState<Record<string, GenerationProgress>>({});
  const [submitting, setSubmitting] = useState(false);
  const [composerError, setComposerError] = useState<string | null>(null);
  const [systemDesignDocs, setSystemDesignDocs] = useState<SystemDesignDocument[]>([]);
  const [systemDesignProgress, setSystemDesignProgress] = useState<SystemDesignProgressMap>({});
  const [loadingSystemDesign, setLoadingSystemDesign] = useState(true);

  const pollTimersRef = useRef<Map<string, number>>(new Map());
  const activeRunsRef = useRef<Run[]>([]);
  activeRunsRef.current = activeRuns;

  const activeSession = sessions.find((s) => s.id === activeSessionId) ?? null;

  const markAudioCached = useCallback((sessionId: string) => {
    setCachedAudioIds((prev) => {
      if (prev.has(sessionId)) return prev;
      const next = new Set(prev);
      next.add(sessionId);
      return next;
    });
  }, []);

  const cacheSessionAudioInBackground = useCallback(
    async (session: Session) => {
      if (session.status !== 'ready' || !session.audio?.url) return;
      const existing = await getLocalAudioBlob(session.id);
      if (existing) {
        markAudioCached(session.id);
        return;
      }
      const blob = await cacheAudioFromUrl(session.id, session.audio.url);
      if (blob) {
        markAudioCached(session.id);
      }
    },
    [markAudioCached],
  );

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
          await saveLocalSession(session);
          if (session.status !== 'generating') {
            stopPolling(sessionId);
            if (session.status === 'ready') {
              void cacheSessionAudioInBackground(session);
            }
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
    [cacheSessionAudioInBackground, stopPolling],
  );

  useEffect(() => {
    let mounted = true;

    const loadInitial = async () => {
      // 1. Hydrate immediately from Dexie.js IndexedDB
      const [localSessions, localCachedIds, localQueue, localSdDocs, localSdProgress] =
        await Promise.all([
          getAllLocalSessions(),
          getLocalCachedAudioIds(),
          getLocalDailyQueue(),
          getAllSystemDesignDocs(),
          getSystemDesignProgress(),
        ]);
      if (mounted) {
        if (localSessions.length > 0) {
          setSessions(localSessions);
        }
        setCachedAudioIds(localCachedIds);
        if (localQueue && localQueue.candidates.length > 0) {
          setDailyQueue(localQueue);
          setLoadingDaily(false);
        }
        if (localSessions.length > 0) {
          setLoadingSessions(false);
        }
        setSystemDesignDocs(localSdDocs);
        setSystemDesignProgress(localSdProgress);
        setLoadingSystemDesign(false);
      }

      // 2. Sync with server API and merge recency without losing local-only Dexie sessions
      try {
        const [voicesRes, serverSessions] = await Promise.all([
          fetchVoices(),
          fetchSessions(),
        ]);
        if (!mounted) return;
        setVoicesInfo(voicesRes);

        const merged = mergeSessionsByRecency(localSessions, serverSessions);
        setSessions(merged);
        await saveLocalSessions(merged);

        for (const s of merged) {
          if (s.status === 'generating' && serverSessions.some((srv) => srv.id === s.id)) {
            pollSessionProgress(s.id);
          } else if (s.status === 'ready' && s.audio?.url && !localCachedIds.has(s.id)) {
            void cacheSessionAudioInBackground(s);
          }
        }
      } catch {
        // Stay gracefully on local Dexie data if server is temporarily unreachable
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
          await saveLocalDailyQueue(queue);
        }
      } catch {
        // Keep cached Dexie queue if available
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
  }, [cacheSessionAudioInBackground, pollSessionProgress]);

  const handleRefreshDaily = async () => {
    if (refreshingDaily) return;
    setRefreshingDaily(true);
    try {
      const updated = await refreshDailyQueue(useAiScoring);
      setDailyQueue(updated);
      await saveLocalDailyQueue(updated);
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

    const localRuns = await getLocalRunsForSession(session.id);
    setActiveRuns(localRuns);

    if (targetView === 'studio') {
      const storedAudio = await getLocalAudioBlob(session.id);
      if (storedAudio) {
        setActiveAudioBlob(storedAudio.blob);
        markAudioCached(session.id);
      } else if (session.audio?.url) {
        setActiveAudioBlob(null);
        const fetched = await cacheAudioFromUrl(session.id, session.audio.url);
        if (fetched) {
          setActiveAudioBlob(fetched);
          markAudioCached(session.id);
        }
      } else {
        setActiveAudioBlob(null);
      }
    }

    setView(targetView);

    // Best-effort merge with server runs without failing local-only sessions
    try {
      const serverRuns = await fetchRunsForSession(session.id);
      const mergedRuns = mergeRunsByRecency(localRuns, serverRuns);
      setActiveRuns(mergedRuns);
      await saveLocalRuns(mergedRuns);
    } catch {
      // Session may exist only in local Dexie memory after a container restart
    }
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
      await saveLocalSession(created);
      setActiveSessionId(created.id);
      setComposerPrefill(null);

      if (payload.source) {
        const pageId = payload.source.pageId;
        setDailyQueue((prev) => {
          if (!prev || prev.usedPageIds.includes(pageId)) return prev;
          const nextQueue: DailyQueueState = {
            ...prev,
            usedPageIds: [...prev.usedPageIds, pageId],
          };
          void saveLocalDailyQueue(nextQueue);
          return nextQueue;
        });
      }

      if (payload.generateImmediately && voicesInfo?.ttsAvailable) {
        const res = await startSessionGeneration(created.id);
        setProgressById((prev) => ({ ...prev, [created.id]: res.progress }));
        const generatingSession: Session = { ...created, status: 'generating' };
        setSessions((prev) =>
          prev.map((s) => (s.id === created.id ? generatingSession : s)),
        );
        await saveLocalSession(generatingSession);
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
      setSessions((prev) => {
        const next = prev.map((s) =>
          s.id === sessionId ? { ...s, status: 'generating' as const, error: undefined } : s,
        );
        const updated = next.find((s) => s.id === sessionId);
        if (updated) void saveLocalSession(updated);
        return next;
      });
      pollSessionProgress(sessionId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to start generation.';
      setSessions((prev) => {
        const next = prev.map((s) =>
          s.id === sessionId
            ? {
                ...s,
                error: { code: 'TTS_ERROR', message: msg, retryable: true },
              }
            : s,
        );
        const updated = next.find((s) => s.id === sessionId);
        if (updated) void saveLocalSession(updated);
        return next;
      });
    }
  };

  const handleCancelGeneration = async (sessionId: string) => {
    stopPolling(sessionId);
    const { session } = await cancelSessionGeneration(sessionId);
    setSessions((prev) => prev.map((s) => (s.id === sessionId ? session : s)));
    await saveLocalSession(session);
  };

  const handleDeleteSession = async (sessionId: string) => {
    stopPolling(sessionId);
    await deleteLocalSessionCascade(sessionId);
    setSessions((prev) => prev.filter((s) => s.id !== sessionId));
    setCachedAudioIds((prev) => {
      if (!prev.has(sessionId)) return prev;
      const next = new Set(prev);
      next.delete(sessionId);
      return next;
    });
    if (activeSessionId === sessionId) {
      setActiveSessionId(null);
      setActiveAudioBlob(null);
      setActiveRuns([]);
      if (view === 'studio' || view === 'history') {
        setView('library');
      }
    }
    try {
      await deleteSession(sessionId);
    } catch {
      // Session may already be absent on the server
    }
  };

  const handleStartRun = async (config: RunConfig): Promise<Run> => {
    if (!activeSession) {
      throw new Error('No active session');
    }

    try {
      const serverRun = await createRun(activeSession.id, config);
      await saveLocalRun(serverRun);
      setActiveRuns((prev) => [serverRun, ...prev]);
      return serverRun;
    } catch {
      // Create run purely in Dexie if server restarted and lacks this session
      const now = Date.now();
      const segmentStates: Record<string, SegmentState> = {};
      for (const seg of activeSession.segments) {
        segmentStates[seg.id] = 'pending';
      }
      const localRun: Run = {
        id: crypto.randomUUID(),
        sessionId: activeSession.id,
        status: 'in_progress',
        config,
        segmentStates,
        attempts: [],
        startedAt: now,
        updatedAt: now,
      };
      await saveLocalRun(localRun);
      setActiveRuns((prev) => [localRun, ...prev]);
      return localRun;
    }
  };

  const handleRecordAttempt = async (runId: string, attempt: Attempt): Promise<Run> => {
    const existing = activeRunsRef.current.find((r) => r.id === runId);
    if (!existing) {
      const serverUpdated = await recordAttempt(runId, attempt);
      await saveLocalRun(serverUpdated);
      setActiveRuns((prev) => prev.map((r) => (r.id === runId ? serverUpdated : r)));
      return serverUpdated;
    }

    const nextSegmentStates: Record<string, SegmentState> = { ...existing.segmentStates };
    if (attempt.result === 'spoken') {
      nextSegmentStates[attempt.segmentId] = 'passed';
    } else if (attempt.attemptNumber >= existing.config.maxAttempts) {
      nextSegmentStates[attempt.segmentId] = 'skipped';
    }
    const nextStatus =
      existing.status === 'abandoned'
        ? 'abandoned'
        : computeLocalRunStatus(nextSegmentStates);
    const now = Date.now();
    const localUpdated: Run = {
      ...existing,
      attempts: [...existing.attempts, attempt],
      segmentStates: nextSegmentStates,
      status: nextStatus,
      updatedAt: now,
      endedAt: nextStatus === 'completed' ? now : existing.endedAt,
    };

    await saveLocalRun(localUpdated);
    setActiveRuns((prev) => prev.map((r) => (r.id === runId ? localUpdated : r)));

    try {
      const synced = await recordAttempt(runId, attempt);
      await saveLocalRun(synced);
      setActiveRuns((prev) => prev.map((r) => (r.id === runId ? synced : r)));
      return synced;
    } catch {
      return localUpdated;
    }
  };

  const handlePatchRun = async (
    runId: string,
    patch: { skipSegmentId?: string; status?: 'abandoned'; config?: Partial<RunConfig> },
  ): Promise<Run> => {
    const existing = activeRunsRef.current.find((r) => r.id === runId);
    if (!existing) {
      const serverUpdated = await patchRun(runId, patch);
      await saveLocalRun(serverUpdated);
      setActiveRuns((prev) => prev.map((r) => (r.id === runId ? serverUpdated : r)));
      return serverUpdated;
    }

    const nextStates: Record<string, SegmentState> = { ...existing.segmentStates };
    let nextStatus = existing.status;
    let endedAt = existing.endedAt;
    const now = Date.now();

    if (patch.skipSegmentId && patch.skipSegmentId in nextStates) {
      nextStates[patch.skipSegmentId] = 'skipped';
      if (nextStatus !== 'abandoned') {
        nextStatus = computeLocalRunStatus(nextStates);
        if (nextStatus === 'completed') endedAt = now;
      }
    }
    if (patch.status === 'abandoned') {
      nextStatus = 'abandoned';
      endedAt = now;
    }
    const nextConfig: RunConfig = patch.config
      ? { ...existing.config, ...patch.config }
      : existing.config;

    const localUpdated: Run = {
      ...existing,
      segmentStates: nextStates,
      status: nextStatus,
      config: nextConfig,
      updatedAt: now,
      endedAt,
    };

    await saveLocalRun(localUpdated);
    setActiveRuns((prev) => prev.map((r) => (r.id === runId ? localUpdated : r)));

    try {
      const synced = await patchRun(runId, patch);
      await saveLocalRun(synced);
      setActiveRuns((prev) => prev.map((r) => (r.id === runId ? synced : r)));
      return synced;
    } catch {
      return localUpdated;
    }
  };

  const handleGenerateSystemDesign = async (
    week: number,
    focusNote?: string,
  ): Promise<SystemDesignDocument> => {
    const doc = await generateSystemDesignDocument({ week, focusNote });
    await saveSystemDesignDoc(doc);
    setSystemDesignDocs((prev) => [doc, ...prev]);
    return doc;
  };

  const handleDeleteSystemDesignDoc = async (docId: string): Promise<void> => {
    await deleteSystemDesignDoc(docId);
    setSystemDesignDocs((prev) => prev.filter((d) => d.id !== docId));
  };

  const handleToggleSystemDesignComplete = async (week: number): Promise<void> => {
    const next: SystemDesignProgressMap = { ...systemDesignProgress };
    if (next[week]) {
      delete next[week];
    } else {
      next[week] = Date.now();
    }
    setSystemDesignProgress(next);
    await saveSystemDesignProgress(next);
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
            cachedAudioIds={cachedAudioIds}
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
            localAudioBlob={activeAudioBlob}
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

        {view === 'system-design' && (
          <SystemDesignStudio
            docs={systemDesignDocs}
            progressMap={systemDesignProgress}
            loadingLocal={loadingSystemDesign}
            aiAvailable={voicesInfo?.ttsAvailable ?? false}
            onGenerate={handleGenerateSystemDesign}
            onDeleteDoc={handleDeleteSystemDesignDoc}
            onToggleComplete={handleToggleSystemDesignComplete}
          />
        )}
      </main>
      <OfflineIndicator />
    </div>
  );
}
