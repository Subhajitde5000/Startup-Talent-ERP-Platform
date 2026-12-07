'use client';

import React from 'react';
import {
  Calendar,
  HelpCircle,
  Sparkles,
  ChevronRight,
} from 'lucide-react';

export default function CommunityRightRail({
  activePersona,
  roleHelpQuestions,
  spaces,
  onToggleJoinSpace,
  onOpenThread,
}) {
  return (
    <aside className="space-y-5">
      {/* Scheduled AMAs Card — real AMA sessions arrive with a later
          update (Step 10i); until then the card shows an honest empty
          state instead of demo events. */}
      <div className="rounded-xl border border-[#E5E1D8] bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F1B2D] flex items-center gap-1.5">
            <Calendar size={14} className="text-[#B8955A]" />
            Scheduled AMAs
          </h3>
        </div>
        <p className="rounded-lg border border-dashed border-[#E5E1D8] bg-[#FAF8F4] p-3 text-[11px] leading-relaxed text-[#7B8CA3]">
          No AMA sessions are scheduled yet. Live AMA scheduling and RSVPs
          arrive with an upcoming update.
        </p>
      </div>

      {/* Role-Aware Questions to Help With */}
      <div className="rounded-xl border border-[#E5E1D8] bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F1B2D] flex items-center gap-1.5">
            <HelpCircle size={14} className="text-[#B8955A]" />
            Questions to Help With
          </h3>
          <span className="text-[10px] font-semibold text-[#B8955A]">
            {activePersona.role?.split(' ')[0]} Match
          </span>
        </div>

        <div className="space-y-2.5">
          {roleHelpQuestions.length === 0 ? (
            <p className="text-xs text-[#7B8CA3] italic py-2 text-center">
              All relevant questions have accepted solutions!
            </p>
          ) : (
            roleHelpQuestions.map((q) => (
              <div
                key={q.id}
                onClick={() => onOpenThread(q)}
                className="cursor-pointer rounded-lg border border-[#F2EFE9] p-2.5 text-xs hover:border-[#B8955A] hover:bg-[#FAF8F4] transition"
              >
                <p className="font-medium text-[#0F1B2D] line-clamp-2 leading-snug">
                  {q.title}
                </p>
                <div className="mt-1.5 flex items-center justify-between text-[10px] text-[#7B8CA3]">
                  <span>#{q.spaceName}</span>
                  <span className="font-semibold text-amber-700">Needs Answer</span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Suggested Spaces to Join */}
      <div className="rounded-xl border border-[#E5E1D8] bg-white p-4 shadow-sm">
        <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-[#0F1B2D]">
          Suggested Spaces for You
        </h3>
        <div className="space-y-2.5">
          {spaces
            .filter((s) => !s.isJoined && s.categoryKey === 'open')
            .slice(0, 3)
            .map((space) => (
              <div
                key={space.id}
                className="flex items-center justify-between text-xs rounded-lg border border-[#F2EFE9] p-2"
              >
                <div>
                  <p className="font-semibold text-[#0F1B2D]">#{space.name}</p>
                  <p className="text-[10px] text-[#7B8CA3]">{space.memberCount} members</p>
                </div>
                <button
                  onClick={() => onToggleJoinSpace(space.id)}
                  className="rounded border border-[#0F1B2D] px-2.5 py-1 text-[11px] font-semibold text-[#0F1B2D] hover:bg-[#0F1B2D] hover:text-white transition"
                >
                  Join
                </button>
              </div>
            ))}
        </div>
      </div>
    </aside>
  );
}
