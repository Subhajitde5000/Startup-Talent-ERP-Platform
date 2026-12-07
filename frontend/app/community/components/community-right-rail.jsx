'use client';

import React from 'react';
import { Calendar, HelpCircle } from 'lucide-react';

/**
 * Right rail. Scheduled AMAs arrive with Step 10i (empty state until then).
 * "Questions to help with" is the newest three of the Unanswered feed (10e):
 * `questions` is `{ items, loading, error, reload }`. The suggested spaces
 * are real: open spaces the member has not joined (10a).
 */
export default function CommunityRightRail({ spaces, questions, onOpenThread, onToggleJoinSpace }) {
  const suggested = spaces
    .filter((s) => s.kind === 'open' && s.has_access && !s.is_member)
    .slice(0, 3);

  return (
    <aside className="space-y-5">
      {/* Scheduled AMAs Card */}
      <div className="rounded-xl border border-[#E5E1D8] bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F1B2D] flex items-center gap-1.5">
            <Calendar size={14} className="text-[#B8955A]" />
            Scheduled AMAs
          </h3>
        </div>
        <p className="text-xs text-[#7B8CA3] italic py-2 text-center">
          No AMAs scheduled yet.
        </p>
      </div>

      {/* Questions to Help With (the Unanswered feed) */}
      {questions && (
        <div className="rounded-xl border border-[#E5E1D8] bg-white p-4 shadow-sm">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F1B2D] flex items-center gap-1.5">
              <HelpCircle size={14} className="text-[#B8955A]" />
              Questions to Help With
            </h3>
          </div>

          <div className="space-y-2.5">
            {questions.loading ? (
              <div className="space-y-2" aria-label="Loading questions">
                {[0, 1].map((i) => (
                  <div key={i} className="h-12 animate-pulse rounded-lg border border-[#F2EFE9] bg-[#FAF8F4]" />
                ))}
              </div>
            ) : questions.error ? (
              <p className="text-xs text-[#7B8CA3] py-2 text-center">
                Could not load the questions.{' '}
                <button onClick={questions.reload} className="font-semibold text-[#B8955A] hover:underline">
                  Try again
                </button>
              </p>
            ) : questions.items.length === 0 ? (
              <p className="text-xs text-[#7B8CA3] italic py-2 text-center">
                All open questions have accepted solutions!
              </p>
            ) : (
              questions.items.map((q) => (
                <div
                  key={q.id}
                  role="button"
                  tabIndex={0}
                  onClick={() => onOpenThread(q)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') onOpenThread(q);
                  }}
                  className="cursor-pointer rounded-lg border border-[#F2EFE9] p-2.5 text-xs hover:border-[#B8955A] hover:bg-[#FAF8F4] transition"
                >
                  <p className="font-medium text-[#0F1B2D] line-clamp-2 leading-snug">{q.title}</p>
                  <div className="mt-1.5 flex items-center justify-between text-[10px] text-[#7B8CA3]">
                    <span>#{q.space.name}</span>
                    <span className="font-semibold text-amber-700">Needs Answer</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}

      {/* Suggested Spaces to Join */}
      {suggested.length > 0 && (
        <div className="rounded-xl border border-[#E5E1D8] bg-white p-4 shadow-sm">
          <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-[#0F1B2D]">
            Suggested Spaces for You
          </h3>
          <div className="space-y-2.5">
            {suggested.map((space) => (
              <div
                key={space.id}
                className="flex items-center justify-between text-xs rounded-lg border border-[#F2EFE9] p-2"
              >
                <div>
                  <p className="font-semibold text-[#0F1B2D]">#{space.name}</p>
                  <p className="text-[10px] text-[#7B8CA3]">
                    {space.member_count} {space.member_count === 1 ? 'member' : 'members'}
                  </p>
                </div>
                <button
                  onClick={() => onToggleJoinSpace(space)}
                  className="rounded border border-[#0F1B2D] px-2.5 py-1 text-[11px] font-semibold text-[#0F1B2D] hover:bg-[#0F1B2D] hover:text-white transition"
                >
                  Join
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </aside>
  );
}
