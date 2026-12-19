import React, { useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Loader2,
  RefreshCw,
} from 'lucide-react';
import type { DailyCandidate, DailyQueueState } from '../shared/types.ts';

interface DailyPicksPanelProps {
  queue: DailyQueueState | null;
  loading: boolean;
  refreshing: boolean;
  useAiScoring: boolean;
  onToggleAiScoring: (enabled: boolean) => void;
  onRefresh: () => void;
  onUseCandidate: (candidate: DailyCandidate) => void;
}

export const DailyPicksPanel: React.FC<DailyPicksPanelProps> = ({
  queue,
  loading,
  refreshing,
  useAiScoring,
  onToggleAiScoring,
  onRefresh,
  onUseCandidate,
}) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const usedSet = new Set<number>(queue?.usedPageIds ?? []);

  return (
    <section
      aria-labelledby="daily-picks-heading"
      className="mb-10 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF]"
    >
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E4E4E7] px-6 py-4">
        <div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-[#52525B]">
            <BookOpen className="h-3.5 w-3.5 text-[#1D4ED8]" />
            <span>French Wikipedia · Technology, AI &amp; Computing</span>
            {queue?.dateKey && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">{queue.dateKey}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>CC BY-SA 4.0</span>
          </div>
          <h2
            id="daily-picks-heading"
            className="mt-1 font-serif text-xl font-semibold text-[#18181B]"
          >
            Today&apos;s Tech &amp; AI Reading Queue
          </h2>
          <p className="mt-0.5 text-xs text-[#52525B]">
            {queue && queue.candidates.length > 0
              ? `${queue.candidates.length} distinct topics · 1 per category · targeting 600–950 words`
              : 'Up to 8 distinct tech topics · 1 per category · targeting 600–950 words'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <label className="inline-flex items-center gap-2 text-xs font-medium text-[#52525B] cursor-pointer">
            <input
              type="checkbox"
              checked={useAiScoring}
              onChange={(e) => onToggleAiScoring(e.target.checked)}
              className="h-4 w-4 rounded border-[#D4D4D8] accent-[#1D4ED8]"
            />
            <span className="whitespace-nowrap">Score paragraphs with Gemini</span>
          </label>

          <button
            type="button"
            disabled={loading || refreshing}
            onClick={onRefresh}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-3.5 py-2 text-xs font-medium text-[#18181B] whitespace-nowrap shrink-0 hover:bg-[#F4F4F5] disabled:cursor-not-allowed disabled:text-[#A1A1AA] transition-colors"
          >
            <RefreshCw className={`h-3.5 w-3.5 shrink-0 ${refreshing ? 'animate-spin' : ''}`} />
            <span>{refreshing ? 'Fetching…' : 'Refresh Picks'}</span>
          </button>
        </div>
      </div>

      {queue?.lastError && (
        <div className="flex items-start gap-2.5 border-b border-[#E4E4E7] bg-[#FFFBEB] px-6 py-3 text-xs text-[#92400E]">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#B45309]" />
          <span>{queue.lastError}</span>
        </div>
      )}

      {loading ? (
        <div className="flex items-center gap-2 px-6 py-8 text-sm text-[#52525B]">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Discovering French Wikipedia tech passages…</span>
        </div>
      ) : !queue || queue.candidates.length === 0 ? (
        <div className="px-6 py-8 text-sm text-[#52525B]">
          No daily candidates loaded yet. Click <strong>Refresh Picks</strong> to pull clean French
          computing passages from Wikipedia.
        </div>
      ) : (
        <div className="divide-y divide-[#E4E4E7]">
          {queue.candidates.map((candidate) => {
            const isExpanded = expandedId === candidate.id;
            const alreadyUsed = usedSet.has(candidate.pageId);

            return (
              <div key={candidate.id} className="px-6 py-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#52525B]">
                      <span>{candidate.category}</span>
                      {candidate.qualityBadge && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-[#047857]">
                            {candidate.qualityBadge}
                          </span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>{candidate.sectionTitle}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">{candidate.wordCount} words</span>
                      {alreadyUsed && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-[#71717A]">Used in a session</span>
                        </>
                      )}
                    </div>

                    <h3 className="font-serif text-lg font-semibold text-[#18181B]">
                      {candidate.title}
                    </h3>

                    {candidate.scorerNote && (
                      <p className="text-xs text-[#52525B]">
                        {candidate.scorerUsedAi ? 'Gemini selector: ' : ''}
                        {candidate.scorerNote}
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setExpandedId(isExpanded ? null : candidate.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#18181B] whitespace-nowrap hover:bg-[#F4F4F5] transition-colors"
                    >
                      <span>{isExpanded ? 'Hide Text' : 'Preview'}</span>
                      {isExpanded ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => onUseCandidate(candidate)}
                      className="rounded-lg bg-[#1D4ED8] px-3.5 py-1.5 text-xs font-medium text-white whitespace-nowrap hover:bg-[#1E40AF] transition-colors"
                    >
                      Use Passage
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="mt-4 rounded-lg border border-[#E4E4E7] bg-[#FAF9F6] p-4 space-y-3">
                    <p className="whitespace-pre-line font-serif text-base leading-relaxed text-[#18181B]">
                      {candidate.passageText}
                    </p>
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#E4E4E7] pt-2.5 text-xs text-[#52525B]">
                      <span className="font-mono tabular-nums">
                        Revision #{candidate.revisionId} · {candidate.license}
                      </span>
                      <a
                        href={candidate.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 font-medium text-[#1D4ED8] hover:underline"
                      >
                        <span>View on French Wikipedia</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
