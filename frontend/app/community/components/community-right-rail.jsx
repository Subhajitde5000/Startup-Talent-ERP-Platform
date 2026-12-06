'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Calendar,
  HelpCircle,
  Hash,
  ChevronRight,
} from 'lucide-react';
import { api } from '@/lib/api/client';
import { timeAgo } from '../community-config';

export default function CommunityRightRail({
  isAdminView = false,
  spaces,
  spacesStatus,
  onToggleJoinSpace,
  selectedSpaceSlug = 'all',
  selectedTag = null,
  onSelectTag,
  onOpenThread,
  adminQueue,
  adminCaps = {},
}) {
  if (isAdminView) {
    return <AdminModerationCard queue={adminQueue} caps={adminCaps} />;
  }
  return (
    <MemberRail
      spaces={spaces}
      spacesStatus={spacesStatus}
      onToggleJoinSpace={onToggleJoinSpace}
      selectedSpaceSlug={selectedSpaceSlug}
      selectedTag={selectedTag}
      onSelectTag={onSelectTag}
      onOpenThread={onOpenThread}
    />
  );
}

/** Admin rail (10h): the open count comes from the admin reported list (support+). */
function AdminModerationCard({ queue, caps }) {
  return (
    <aside className="space-y-5">
      <div className="rounded-xl border border-[#E5E1D8] bg-white p-4 shadow-sm">
        <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F1B2D]">
          Moderation
        </h3>
        {!caps.canModerate ? (
          <p className="mt-2 text-xs text-[#7B8CA3]">
            Reviewing reported posts and comments needs support level or above.
          </p>
        ) : queue.status === 'ready' || queue.status === 'more' ? (
          <p className="mt-2 text-xs text-[#5A6E85]">
            <span className="font-bold text-[#0F1B2D]">{queue.total}</span>{' '}
            {queue.total === 1 ? 'post or comment is' : 'posts or comments are'} reported or flagged
            {queue.spaceFiltered ? ' in this space' : ''}.
          </p>
        ) : queue.status === 'error' ? (
          <p className="mt-2 text-xs text-[#7B8CA3]">The queue could not be loaded.</p>
        ) : (
          <p className="mt-2 text-xs text-[#7B8CA3]" role="status">Loading…</p>
        )}
        <div className="mt-3 space-y-1.5 border-t border-[#F2EFE9] pt-3 text-xs">
          <Link href="/admin/moderation" className="flex items-center justify-between font-semibold text-[#0F1B2D] hover:text-[#B8955A]">
            <span>Moderation queue & appeals</span>
            <ChevronRight size={13} />
          </Link>
        </div>
      </div>
    </aside>
  );
}

function useRailData(load, deps) {
  const [state, setState] = useState({ status: 'loading', data: null });
  useEffect(() => {
    const controller = new AbortController();
    setState({ status: 'loading', data: null });
    load(controller.signal)
      .then((data) => setState({ status: 'ready', data }))
      .catch(() => {
        if (!controller.signal.aborted) setState({ status: 'error', data: null });
      });
    return () => controller.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return state;
}

function MemberRail({
  spaces,
  spacesStatus,
  onToggleJoinSpace,
  selectedSpaceSlug,
  selectedTag,
  onSelectTag,
  onOpenThread,
}) {
  // The three newest open questions you could answer (not your own), 10e.
  const questions = useRailData(
    (signal) => api.community.feed({ tab: 'unanswered', limit: 3 }, signal).then((page) => page.items),
    [],
  );
  // Most used tags in the last days, for the selected space when there is one.
  const trending = useRailData(
    (signal) =>
      api.community.trendingTags(
        { limit: 10, ...(selectedSpaceSlug !== 'all' ? { space: selectedSpaceSlug } : {}) },
        signal,
      ),
    [selectedSpaceSlug],
  );

  // Open spaces this member can enter and has not joined yet.
  const suggested = spaces
    .filter((s) => s.kind === 'open' && s.has_access && !s.is_member && !s.is_archived)
    .slice(0, 3);

  return (
    <aside className="space-y-5">
      {/* Scheduled AMAs Card (Step 10i) */}
      <div className="rounded-xl border border-[#E5E1D8] bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F1B2D] flex items-center gap-1.5">
            <Calendar size={14} className="text-[#B8955A]" />
            Scheduled AMAs
          </h3>
        </div>
        <p className="py-2 text-center text-xs italic text-[#7B8CA3]">
          AMA scheduling and RSVPs arrive in Step 10i.
        </p>
      </div>

      {/* Questions to Help With: the newest unanswered questions (10e) */}
      <div className="rounded-xl border border-[#E5E1D8] bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F1B2D] flex items-center gap-1.5">
            <HelpCircle size={14} className="text-[#B8955A]" />
            Questions to Help With
          </h3>
        </div>
        {questions.status === 'loading' && (
          <p className="text-xs text-[#7B8CA3]" role="status">Loading questions…</p>
        )}
        {questions.status === 'error' && (
          <p className="text-xs text-[#7B8CA3]">Questions could not be loaded.</p>
        )}
        {questions.status === 'ready' && questions.data.length === 0 && (
          <p className="py-2 text-center text-xs italic text-[#7B8CA3]">
            No unanswered questions right now.
          </p>
        )}
        {questions.status === 'ready' && questions.data.length > 0 && (
          <div className="space-y-2.5">
            {questions.data.map((q) => (
              <button
                key={q.id}
                type="button"
                onClick={() => onOpenThread(q)}
                className="block w-full rounded-lg border border-[#F2EFE9] p-2 text-left text-xs hover:border-[#E5E1D8] hover:bg-[#FAF8F4] transition"
              >
                <p className="font-semibold text-[#0F1B2D] line-clamp-2 leading-snug">{q.title}</p>
                <p className="mt-0.5 text-[10px] text-[#7B8CA3]">
                  #{q.space.name} • {timeAgo(q.created_at)}
                </p>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Trending Tags (10e): pick one to filter the feed */}
      <div className="rounded-xl border border-[#E5E1D8] bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F1B2D] flex items-center gap-1.5">
            <Hash size={14} className="text-[#B8955A]" />
            Trending Tags
          </h3>
          {trending.status === 'ready' && (
            <span className="text-[10px] text-[#7B8CA3]">Last {trending.data.window_days} days</span>
          )}
        </div>
        {trending.status === 'loading' && (
          <p className="text-xs text-[#7B8CA3]" role="status">Loading tags…</p>
        )}
        {trending.status === 'error' && (
          <p className="text-xs text-[#7B8CA3]">Tags could not be loaded.</p>
        )}
        {trending.status === 'ready' && trending.data.items.length === 0 && (
          <p className="py-2 text-center text-xs italic text-[#7B8CA3]">No tagged posts recently.</p>
        )}
        {trending.status === 'ready' && trending.data.items.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {trending.data.items.map((t) => {
              const active = selectedTag && selectedTag.toLowerCase() === t.key;
              return (
                <button
                  key={t.key}
                  type="button"
                  onClick={() => onSelectTag(active ? null : t.tag)}
                  title={`${t.post_count} ${t.post_count === 1 ? 'post' : 'posts'}`}
                  className={`rounded px-1.5 py-0.5 text-[10px] font-medium border transition ${
                    active
                      ? 'border-[#0F1B2D] bg-[#0F1B2D] text-white'
                      : 'border-[#E5E1D8] bg-[#FAF8F4] text-[#5A6E85] hover:border-[#0F1B2D] hover:text-[#0F1B2D]'
                  }`}
                >
                  #{t.tag} <span className={active ? 'text-white/70' : 'text-[#7B8CA3]'}>{t.post_count}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Suggested Spaces to Join */}
      <div className="rounded-xl border border-[#E5E1D8] bg-white p-4 shadow-sm">
        <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-[#0F1B2D]">
          Suggested Spaces for You
        </h3>
        <div className="space-y-2.5">
          {spacesStatus === 'loading' && (
            <p className="text-xs text-[#7B8CA3]" role="status">Loading spaces…</p>
          )}
          {spacesStatus === 'error' && (
            <p className="text-xs text-[#7B8CA3]">Spaces could not be loaded.</p>
          )}
          {spacesStatus === 'ready' && suggested.length === 0 && (
            <p className="py-2 text-center text-xs italic text-[#7B8CA3]">
              You have joined every open space.
            </p>
          )}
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
    </aside>
  );
}
