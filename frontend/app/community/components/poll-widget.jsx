'use client';

import React, { useState } from 'react';
import { Vote } from 'lucide-react';
import { errorMessage, pollClosesLabel } from '../community-config';

/**
 * A poll (Step 10f), laid out like the old demo widget. Everything comes from
 * the server's `PollRead`: counts are null until you vote (or it closes),
 * votes are final, and `can_vote` / `can_close` say what you may do.
 * `onVote(optionId)` and `onClose()` return promises that resolve to the new
 * `PollRead`; errors show under the options.
 */
export default function PollWidget({ poll, onVote, onClose }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  if (!poll) return null;

  const run = async (fn) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err, 'Could not update the poll.'));
    } finally {
      setBusy(false);
    }
  };

  const total = poll.total_votes;
  const shown = poll.results_visible;

  return (
    <div className="mt-3 rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 text-xs">
      <div className="mb-2 flex items-center justify-between text-[11px] text-[#7B8CA3]">
        <span className="font-semibold text-[#0F1B2D] flex items-center gap-1.5">
          <Vote size={13} className="text-[#B8955A]" />
          Poll
          <span className="font-normal text-[#7B8CA3]">• {pollClosesLabel(poll)}</span>
        </span>
        <span className="flex items-center gap-2">
          {shown ? (
            <span>
              {total} {total === 1 ? 'vote' : 'votes'}
            </span>
          ) : (
            <span>Vote to see results</span>
          )}
          {poll.can_close && onClose && (
            <button
              type="button"
              disabled={busy}
              onClick={() => run(onClose)}
              className="font-semibold text-[#B8955A] hover:underline disabled:opacity-50"
            >
              Close poll
            </button>
          )}
        </span>
      </div>
      <div className="space-y-1.5">
        {poll.options.map((option) => {
          const count = option.vote_count ?? 0;
          const pct = shown && total > 0 ? Math.round((count / total) * 100) : 0;
          const hasVoted = poll.my_option_id === option.id;

          return (
            <button
              key={option.id}
              type="button"
              disabled={!poll.can_vote || busy || !onVote}
              onClick={() => run(() => onVote(option.id))}
              className={`relative block w-full overflow-hidden rounded-lg border p-2 text-left text-xs transition disabled:cursor-default ${
                hasVoted
                  ? 'border-[#B8955A] bg-amber-50/60 font-semibold'
                  : 'border-[#E5E1D8] bg-white hover:border-[#0F1B2D] disabled:hover:border-[#E5E1D8]'
              }`}
            >
              {shown && (
                <span
                  className="absolute inset-y-0 left-0 bg-[#B8955A]/15 transition-all pointer-events-none"
                  style={{ width: `${pct}%` }}
                />
              )}
              <span className="relative flex items-center justify-between">
                <span className="font-medium text-[#0F1B2D]">
                  {option.label} {hasVoted && '✓'}
                </span>
                {shown && (
                  <span className="text-[11px] font-bold text-[#0F1B2D]">
                    {pct}% ({count})
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
      {error && (
        <p className="mt-1.5 text-[11px] text-[#B42318]" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
