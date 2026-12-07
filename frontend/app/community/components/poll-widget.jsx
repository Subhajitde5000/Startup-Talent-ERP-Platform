'use client';

import React from 'react';
import { Vote, Lock } from 'lucide-react';

/**
 * Poll widget (Step 10f). Renders a real poll from GET /community/posts/
 * {id}/poll (mapped by mapPoll). Vote counts are null until the results
 * are visible to the caller (voted / closed / author / moderator) — in
 * that state the widget shows plain vote buttons and never invents
 * percentages.
 */
export default function PollWidget({ poll, onVote, disabled = false }) {
  if (!poll) return null;

  const resultsVisible = Boolean(poll.resultsVisible);
  const hasVoted = Boolean(poll.userVotedOptionId);
  const closed = Boolean(poll.isClosed);
  const totalVotes = poll.totalVotes;

  return (
    <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 text-xs">
      <div className="mb-2 flex items-center justify-between text-[11px] text-[#7B8CA3]">
        <span className="font-semibold text-[#0F1B2D] flex items-center gap-1.5">
          <Vote size={13} className="text-[#B8955A]" />
          Poll
          {closed && (
            <span className="flex items-center gap-1 rounded bg-[#E5E1D8] px-1.5 py-0.5 text-[9px] font-bold text-[#5A6E85]">
              <Lock size={9} /> Closed
            </span>
          )}
        </span>
        <span>
          {resultsVisible && totalVotes != null
            ? `${totalVotes} vote${totalVotes === 1 ? '' : 's'}`
            : 'Results after voting'}
        </span>
      </div>
      <div className="space-y-1.5">
        {poll.options.map((option) => {
          const isMine = poll.userVotedOptionId === option.id;
          const votes = option.votes;
          const pct =
            resultsVisible && totalVotes > 0 && votes != null
              ? Math.round((votes / totalVotes) * 100)
              : null;

          return (
            <button
              key={option.id}
              disabled={disabled || hasVoted || closed}
              onClick={() => onVote(option.id)}
              className={`relative block w-full overflow-hidden rounded-lg border p-2 text-left text-xs transition ${
                isMine
                  ? 'border-[#B8955A] bg-amber-50/60 font-semibold'
                  : hasVoted || closed
                  ? 'border-[#E5E1D8] bg-white'
                  : 'border-[#E5E1D8] bg-white hover:border-[#0F1B2D]'
              }`}
            >
              {pct != null && (
                <span
                  className="absolute inset-y-0 left-0 bg-[#B8955A]/15 transition-all pointer-events-none"
                  style={{ width: `${pct}%` }}
                />
              )}
              <span className="relative flex items-center justify-between">
                <span className="font-medium text-[#0F1B2D]">
                  {option.text} {isMine && '✓'}
                </span>
                {pct != null ? (
                  <span className="text-[11px] font-bold text-[#0F1B2D]">
                    {pct}% ({votes})
                  </span>
                ) : (
                  <span className="text-[10px] text-[#7B8CA3]">
                    {closed ? '—' : 'Vote'}
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
