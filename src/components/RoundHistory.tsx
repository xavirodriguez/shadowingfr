import React, { useState } from 'react';
import { CheckCircle2, ChevronDown, ChevronUp, Clock, Play, XCircle } from 'lucide-react';
import type { Run, Session } from '../shared/types.ts';

interface RoundHistoryProps {
  session: Session;
  runs: Run[];
  onResumeRun: () => void;
  onStartNewRound: () => void;
}

export const RoundHistory: React.FC<RoundHistoryProps> = ({
  session,
  runs,
  onResumeRun,
  onStartNewRound,
}) => {
  const [expandedRunId, setExpandedRunId] = useState<string | null>(runs[0]?.id ?? null);
  const segmentById = new Map(session.segments.map((s) => [s.id, s]));

  return (
    <section className="mx-auto max-w-[1120px] px-6 py-10">
      <div className="mb-8 flex flex-wrap items-end justify-between gap-4 border-b border-[#E4E4E7] pb-6">
        <div>
          <p className="text-xs font-medium text-[#52525B]">Round History &amp; Calibration Logs</p>
          <h1 className="mt-1 font-serif text-3xl font-semibold text-[#18181B]">
            {session.title}
          </h1>
        </div>

        <button
          type="button"
          disabled={session.status !== 'ready'}
          onClick={onStartNewRound}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#1D4ED8] px-4 py-2 text-sm font-medium text-white whitespace-nowrap hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:bg-[#93C5FD] transition-colors"
        >
          <Play className="h-4 w-4 shrink-0" />
          <span>Open Practice Studio</span>
        </button>
      </div>

      {runs.length === 0 ? (
        <div className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF] px-8 py-12 text-center">
          <p className="font-serif text-lg font-semibold text-[#18181B]">
            No practice rounds recorded yet
          </p>
          <p className="mt-1 text-sm text-[#52525B]">
            Start a practice round to record measured speaking durations and attempt logs.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {runs.map((run) => {
            const states = Object.values(run.segmentStates);
            const passed = states.filter((s) => s === 'passed').length;
            const skipped = states.filter((s) => s === 'skipped').length;
            const pending = states.filter((s) => s === 'pending').length;
            const totalVoicedMs = run.attempts.reduce((sum, a) => sum + a.voicedMs, 0);
            const isExpanded = expandedRunId === run.id;

            return (
              <div
                key={run.id}
                className="rounded-lg border border-[#E4E4E7] bg-[#FFFFFF]"
              >
                <div className="flex flex-wrap items-center justify-between gap-4 px-6 py-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {run.status === 'completed' && (
                        <span className="inline-flex items-center gap-1 font-medium text-[#047857]">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          <span>Completed</span>
                        </span>
                      )}
                      {run.status === 'in_progress' && (
                        <span className="inline-flex items-center gap-1 font-medium text-[#1D4ED8]">
                          <Clock className="h-3.5 w-3.5" />
                          <span>In progress</span>
                        </span>
                      )}
                      {run.status === 'abandoned' && (
                        <span className="inline-flex items-center gap-1 font-medium text-[#52525B]">
                          <XCircle className="h-3.5 w-3.5" />
                          <span>Abandoned</span>
                        </span>
                      )}
                      <span aria-hidden="true" className="text-[#D4D4D8]">
                        ·
                      </span>
                      <span className="font-mono text-[#52525B] tabular-nums">
                        {new Date(run.startedAt).toLocaleString('en-US')}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#52525B] font-mono tabular-nums">
                      <span>{passed} passed</span>
                      <span aria-hidden="true">·</span>
                      <span>{skipped} skipped</span>
                      <span aria-hidden="true">·</span>
                      <span>{pending} pending</span>
                      <span aria-hidden="true">·</span>
                      <span>{run.attempts.length} attempts</span>
                      <span aria-hidden="true">·</span>
                      <span>{(totalVoicedMs / 1000).toFixed(1)}s voiced</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {run.status === 'in_progress' && session.status === 'ready' && (
                      <button
                        type="button"
                        onClick={onResumeRun}
                        className="rounded-lg bg-[#1D4ED8] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#1E40AF] transition-colors"
                      >
                        Resume
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => setExpandedRunId(isExpanded ? null : run.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-[#E4E4E7] px-3 py-1.5 text-xs font-medium text-[#18181B] hover:bg-[#F4F4F5] transition-colors"
                    >
                      <span>Attempt Log</span>
                      {isExpanded ? (
                        <ChevronUp className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="border-t border-[#E4E4E7] overflow-x-auto">
                    {run.attempts.length === 0 ? (
                      <p className="px-6 py-4 text-xs text-[#52525B]">
                        No individual attempts logged in this round yet.
                      </p>
                    ) : (
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-[#E4E4E7] bg-[#FAF9F6] text-[#52525B]">
                          <tr>
                            <th className="px-4 py-2.5 font-medium">Segment</th>
                            <th className="px-4 py-2.5 font-medium">#</th>
                            <th className="px-4 py-2.5 font-medium">Voiced</th>
                            <th className="px-4 py-2.5 font-medium">Required</th>
                            <th className="px-4 py-2.5 font-medium">Window</th>
                            <th className="px-4 py-2.5 font-medium">Closed By</th>
                            <th className="px-4 py-2.5 font-medium">Result</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E4E4E7] font-mono tabular-nums">
                          {run.attempts.map((att, idx) => {
                            const seg = segmentById.get(att.segmentId);
                            return (
                              <tr key={`${att.segmentId}-${att.attemptNumber}-${idx}`}>
                                <td className="max-w-[260px] px-4 py-2.5 font-sans text-[#18181B]">
                                  <div className="truncate">
                                    {seg ? `${seg.order + 1}. ${seg.text}` : att.segmentId}
                                  </div>
                                  {att.transcript !== undefined && (
                                    <div
                                      className="mt-0.5 truncate text-[11px] text-[#52525B]"
                                      title={att.transcript}
                                    >
                                      Heard: {att.transcript || '(empty)'}
                                    </div>
                                  )}
                                </td>
                                <td className="px-4 py-2.5 text-[#52525B]">{att.attemptNumber}</td>
                                <td className="px-4 py-2.5 text-[#18181B]">{att.voicedMs} ms</td>
                                <td className="px-4 py-2.5 text-[#52525B]">
                                  {att.requiredVoicedMs} ms
                                </td>
                                <td className="px-4 py-2.5 text-[#52525B]">{att.windowMs} ms</td>
                                <td className="px-4 py-2.5 text-[#52525B]">{att.closedBy}</td>
                                <td className="px-4 py-2.5 font-sans font-medium">
                                  <span
                                    className={
                                      att.result === 'spoken'
                                        ? 'text-[#047857]'
                                        : att.result === 'too_short'
                                          ? 'text-[#B45309]'
                                          : 'text-[#BE123C]'
                                    }
                                  >
                                    {att.result}
                                    {att.matchRatio !== undefined
                                      ? ` (${Math.round(att.matchRatio * 100)}%)`
                                      : ''}
                                    {att.clipped ? ' (clipped)' : ''}
                                  </span>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    )}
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
