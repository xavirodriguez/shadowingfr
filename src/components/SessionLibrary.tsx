import React from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Clock,
  ExternalLink,
  Loader2,
  Play,
  RefreshCw,
  Trash2,
  Volume2,
  XCircle,
} from 'lucide-react';
import type {
  DailyCandidate,
  DailyQueueState,
  GenerationProgress,
  Session,
  SessionStatus,
} from '../shared/types.ts';
import { DailyPicksPanel } from './DailyPicksPanel.tsx';

interface SessionLibraryProps {
  sessions: Session[];
  cachedAudioIds: Set<string>;
  loading: boolean;
  ttsAvailable: boolean;
  progressById: Record<string, GenerationProgress>;
  dailyQueue: DailyQueueState | null;
  loadingDaily: boolean;
  refreshingDaily: boolean;
  useAiScoring: boolean;
  onToggleAiScoring: (enabled: boolean) => void;
  onRefreshDaily: () => void;
  onUseCandidate: (candidate: DailyCandidate) => void;
  onCreateNew: () => void;
  onOpenStudio: (session: Session) => void;
  onViewHistory: (session: Session) => void;
  onGenerate: (sessionId: string) => void;
  onCancelGeneration: (sessionId: string) => void;
  onDelete: (sessionId: string) => void;
}

function formatDurationMs(ms?: number): string {
  if (!ms || ms <= 0) return '0:00';
  const totalSec = Math.round(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

function formatStageLabel(progress: GenerationProgress | undefined): string {
  if (!progress) return 'Preparing…';
  switch (progress.stage) {
    case 'validating':
      return 'Validating passage…';
    case 'preparing_text':
      return 'Normalizing French speech…';
    case 'segmenting':
      return 'Segmenting breath groups…';
    case 'generating_audio':
      return `Synthesizing audio (${progress.completedUnits}/${progress.totalUnits} segments)…`;
    case 'preparing_session':
      return 'Encoding 96 kbps MP3…';
    default:
      return 'Generating audio…';
  }
}

function StatusLabel({ status }: { status: SessionStatus }) {
  switch (status) {
    case 'ready':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#047857]">
          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
          <span>Audio ready</span>
        </span>
      );
    case 'generating':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1D4ED8]">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          <span>Generating</span>
        </span>
      );
    case 'partially_ready':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#B45309]">
          <AlertCircle className="h-3.5 w-3.5 shrink-0" />
          <span>Partially ready</span>
        </span>
      );
    case 'failed':
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#BE123C]">
          <XCircle className="h-3.5 w-3.5 shrink-0" />
          <span>Failed</span>
        </span>
      );
    case 'draft':
    default:
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#52525B]">
          <Clock className="h-3.5 w-3.5 shrink-0" />
          <span>Draft</span>
        </span>
      );
  }
}

export const SessionLibrary: React.FC<SessionLibraryProps> = ({
  sessions,
  cachedAudioIds,
  loading,
  ttsAvailable,
  progressById,
  dailyQueue,
  loadingDaily,
  refreshingDaily,
  useAiScoring,
  onToggleAiScoring,
  onRefreshDaily,
  onUseCandidate,
  onCreateNew,
  onOpenStudio,
  onViewHistory,
  onGenerate,
  onCancelGeneration,
  onDelete,
}) => {
  return (
    <section className="mx-auto max-w-[1120px] px-6 py-10">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-[#E4E4E7] pb-6">
        <div>
          <h1 className="font-serif text-3xl font-semibold text-[#18181B]">
            Practice Sessions
          </h1>
          <p className="mt-1.5 text-sm text-[#52525B]">
            Listen to each French phrase, then repeat it aloud. Speech detection verifies effort
            locally in your browser—no audio is uploaded or graded.
          </p>
        </div>

        <button
          type="button"
          onClick={onCreateNew}
          className="rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#1E40AF] transition-colors"
        >
          Create French Session
        </button>
      </div>

      <DailyPicksPanel
        queue={dailyQueue}
        loading={loadingDaily}
        refreshing={refreshingDaily}
        useAiScoring={useAiScoring}
        onToggleAiScoring={onToggleAiScoring}
        onRefresh={onRefreshDaily}
        onUseCandidate={onUseCandidate}
      />

      {loading ? (
        <div className="flex items-center gap-2 py-12 text-sm text-[#52525B]">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Loading saved sessions…</span>
        </div>
      ) : sessions.length === 0 ? (
        <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-8 py-14 text-center">
          <h2 className="font-serif text-xl font-semibold text-[#18181B]">
            No French practice sessions yet
          </h2>
          <p className="mx-auto mt-2 max-w-md text-sm text-[#52525B]">
            Paste a French passage or pick one of our starter texts to generate paced native
            audio and begin speaking practice.
          </p>
          <button
            type="button"
            onClick={onCreateNew}
            className="mt-6 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white hover:bg-[#1E40AF] transition-colors"
          >
            Start Your First Session
          </button>
        </div>
      ) : (
        <div className="divide-y divide-[#E4E4E7] rounded-lg border border-[#E4E4E7] bg-[#FFFFFF]">
          {sessions.map((session) => {
            const progress = progressById[session.id];
            const isGenerating = session.status === 'generating';
            const canPractice =
              session.status === 'ready' &&
              (Boolean(session.audio?.url) || cachedAudioIds.has(session.id));
            const canGenerate =
              session.status === 'draft' ||
              session.status === 'partially_ready' ||
              session.status === 'failed';

            return (
              <article
                key={session.id}
                className="flex flex-col gap-4 px-6 py-5 sm:flex-row sm:items-start sm:justify-between"
              >
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <StatusLabel status={session.status} />
                    <span className="text-xs text-[#71717A] tabular-nums">
                      {new Date(session.createdAt).toLocaleDateString('en-US', {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                    </span>
                  </div>

                  <h2 className="font-serif text-xl font-semibold text-[#18181B] truncate">
                    {session.title}
                  </h2>

                  <div className="flex flex-wrap items-center gap-2 text-xs text-[#52525B]">
                    <span>{session.voice.voiceId}</span>
                    <span aria-hidden="true">·</span>
                    <span>{session.voice.profile}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">
                      {session.segments.length} segments
                    </span>
                    {session.audio && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {formatDurationMs(session.audio.durationMs)}
                        </span>
                      </>
                    )}
                    {session.status === 'ready' && cachedAudioIds.has(session.id) && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#047857]">Saved in browser</span>
                      </>
                    )}
                    {session.source && (
                      <>
                        <span aria-hidden="true">·</span>
                        <a
                          href={session.source.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[#1D4ED8] hover:underline"
                        >
                          <span>
                            Wikipedia (rev #{session.source.revisionId} · {session.source.license})
                          </span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      </>
                    )}
                  </div>

                  <p className="line-clamp-2 text-sm leading-relaxed text-[#52525B]">
                    {session.sourceText}
                  </p>

                  {isGenerating && (
                    <div className="pt-1">
                      <div className="flex items-center justify-between text-xs text-[#1D4ED8]">
                        <span>{formatStageLabel(progress)}</span>
                        {progress && progress.totalUnits > 0 && (
                          <span className="font-mono tabular-nums">
                            {Math.round((progress.completedUnits / progress.totalUnits) * 100)}%
                          </span>
                        )}
                      </div>
                      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#E4E4E7]">
                        <div
                          className="h-full bg-[#1D4ED8] transition-all duration-300"
                          style={{
                            width:
                              progress && progress.totalUnits > 0
                                ? `${Math.round((progress.completedUnits / progress.totalUnits) * 100)}%`
                                : '15%',
                          }}
                        />
                      </div>
                    </div>
                  )}

                  {session.error && !isGenerating && (
                    <p className="text-xs text-[#BE123C]">
                      {session.error.message}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 flex-wrap items-center gap-2 sm:pt-1">
                  {canPractice && (
                    <button
                      type="button"
                      onClick={() => onOpenStudio(session)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-3.5 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 hover:bg-[#1E40AF] transition-colors"
                    >
                      <Play className="h-3.5 w-3.5 shrink-0" />
                      <span>Practice</span>
                    </button>
                  )}

                  {isGenerating && (
                    <button
                      type="button"
                      onClick={() => onCancelGeneration(session.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-2 text-xs font-medium text-[#18181B] whitespace-nowrap shrink-0 hover:bg-[#F4F4F5] transition-colors"
                    >
                      <span>Cancel</span>
                    </button>
                  )}

                  {canGenerate && (
                    <button
                      type="button"
                      disabled={!ttsAvailable}
                      onClick={() => onGenerate(session.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#1D4ED8] bg-[#FFFFFF] px-3.5 py-2 text-xs font-medium text-[#1D4ED8] whitespace-nowrap shrink-0 hover:bg-[#EFF6FF] disabled:cursor-not-allowed disabled:border-[#E4E4E7] disabled:text-[#A1A1AA] transition-colors"
                    >
                      {session.status === 'partially_ready' || session.status === 'failed' ? (
                        <>
                          <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                          <span>Retry Missing</span>
                        </>
                      ) : (
                        <>
                          <Volume2 className="h-3.5 w-3.5 shrink-0" />
                          <span>Generate Audio</span>
                        </>
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => onViewHistory(session)}
                    className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-2 text-xs font-medium text-[#18181B] whitespace-nowrap shrink-0 hover:bg-[#F4F4F5] transition-colors"
                  >
                    History
                  </button>

                  <button
                    type="button"
                    aria-label={`Delete ${session.title}`}
                    onClick={() => onDelete(session.id)}
                    className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] p-2 text-[#52525B] hover:border-[#BE123C]/40 hover:text-[#BE123C] transition-colors"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
};
