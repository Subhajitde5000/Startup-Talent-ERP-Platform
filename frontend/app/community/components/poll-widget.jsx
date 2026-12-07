'use client';

import React, { useState } from 'react';
import { Vote } from 'lucide-react';
import { pollClosesLabel } from '../community-format';

/**
 * A poll post's options (10f). Counts per option come from the server only
 * after I voted or once the poll closed (`results_visible`); before that the
 * options are plain buttons. One vote, final. `onVote(post, optionId)`
 * resolves when the server has answered.
 */
export default function PollWidget({ post, viewer, onVote }) {
  const poll = post.poll;
  const [voting, setVoting] = useState(null);
  if (!poll) return null;

  const canVote =
    !poll.my_option_id &&
    !poll.is_closed &&
    !post.locked_at &&
    Boolean(viewer?.emailVerified) &&
    Boolean(onVote);
  let hint = '';
  if (!poll.my_option_id && !poll.is_closed) {
    if (post.locked_at) hint = 'This thread is locked, so voting is closed.';
    else if (viewer && !viewer.emailVerified) hint = 'Verify your email address to vote.';
    else hint = 'Results show after you vote. Votes are final.';
  }

  const vote = async (optionId) => {
    if (!canVote || voting) return;
    setVoting(optionId);
    try {
      await onVote(post, optionId);
    } finally {
      setVoting(null);
    }
  };

  return (
    <div className="mt-3 rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 text-xs">
      <div className="mb-2 flex items-center justify-between text-[11px] text-[#7B8CA3]">
        <span className="font-semibold text-[#0F1B2D] flex items-center gap-1.5">
          <Vote size={13} className="text-[#B8955A]" />
          Poll
        </span>
        <span>
          {poll.total_votes} {poll.total_votes === 1 ? 'vote' : 'votes'} • {pollClosesLabel(poll)}
        </span>
      </div>
      <div className="space-y-1.5">
        {poll.options.map((option) => {
          const shown = poll.results_visible && typeof option.vote_count === 'number';
          const pct =
            shown && poll.total_votes > 0 ? Math.round((option.vote_count / poll.total_votes) * 100) : 0;
          const mine = poll.my_option_id === option.id;

          return (
            <button
              key={option.id}
              type="button"
              disabled={!canVote || Boolean(voting)}
              onClick={() => vote(option.id)}
              aria-pressed={mine}
              className={`relative block w-full overflow-hidden rounded-lg border p-2 text-left text-xs transition disabled:cursor-default ${
                mine
                  ? 'border-[#B8955A] bg-amber-50/60 font-semibold'
                  : canVote
                    ? 'border-[#E5E1D8] bg-white hover:border-[#0F1B2D]'
                    : 'border-[#E5E1D8] bg-white'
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
                  {option.label} {mine && '✓'}
                  {voting === option.id && ' …'}
                </span>
                {shown && (
                  <span className="text-[11px] font-bold text-[#0F1B2D]">
                    {pct}% ({option.vote_count})
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
      {hint && <p className="mt-2 text-[10px] text-[#7B8CA3]">{hint}</p>}
    </div>
  );
}
