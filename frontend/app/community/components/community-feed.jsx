'use client';

import React from 'react';
import {
  HelpCircle,
  Sparkles,
  MessageSquare,
} from 'lucide-react';
import CommunityPostCard from './community-post-card';
import { ErrorBlock, LoadingBlock } from '@/components/async-state';

const TABS = [
  { id: 'for-you', label: 'For You' },
  { id: 'following', label: 'Following Spaces' },
  { id: 'unanswered', label: 'Unanswered Q&A' },
  { id: 'top', label: 'Top This Week' },
  { id: 'saved', label: 'Saved' },
];

/** What an empty tab says (and whether it offers the compose button). */
const EMPTY = {
  'for-you': {
    title: 'No posts found in this view',
    hint: 'Be the first to start a conversation or ask a question in this space.',
    compose: true,
  },
  following: {
    title: 'Nothing from your spaces yet',
    hint: 'Join a space to follow it. New posts in the spaces you joined show up here.',
    compose: false,
  },
  unanswered: {
    title: 'No open questions here',
    hint: 'Every question in this view has an accepted answer. Ask one of your own!',
    compose: true,
  },
  top: {
    title: 'No posts this week yet',
    hint: 'The most helpful posts of the last 7 days show up here.',
    compose: true,
  },
  saved: {
    title: 'No saved posts yet',
    hint: 'Use the bookmark icon on a post to save it here.',
    compose: false,
  },
};

/**
 * The post list (10e): For You (newest in all my spaces), Following (spaces
 * I joined), Unanswered (questions without an accepted answer), Top (most
 * helpful of the last 7 days) and Saved (my bookmarks). Space and type
 * filters apply to every tab but Saved; `pinned` posts of a space come first.
 */
export default function CommunityFeed({
  posts,
  spaces,
  viewer,
  selectedSpaceSlug,
  onClearSpaceFilter,
  pinned = [],
  activeTab,
  onTabChange,
  postTypeFilter,
  onPostTypeFilterChange,
  loading,
  error,
  onRetry,
  hasMore,
  loadingMore,
  onLoadMore,
  onOpenComposeWithType,
  onOpenThread,
  onUpvote,
  onToggleBookmark,
  onPollVote,
  onOpenReport,
  onToggleJoinSpace,
  onShowToast,
}) {
  const selectedSpace =
    selectedSpaceSlug !== 'all' ? spaces.find((s) => s.slug === selectedSpaceSlug) : null;
  const filtersApply = activeTab !== 'saved';
  const empty = EMPTY[activeTab] || EMPTY['for-you'];
  const shown = [...pinned, ...posts];

  let body;
  if (loading) {
    body = <LoadingBlock label="Loading posts" rows={3} />;
  } else if (error) {
    body = <ErrorBlock title="Could not load the posts" message={error} onRetry={onRetry} />;
  } else if (shown.length === 0) {
    body = (
      <div className="rounded-xl border border-dashed border-[#E5E1D8] bg-white p-12 text-center">
        <MessageSquare size={32} className="mx-auto text-[#7B8CA3] mb-3" />
        <h4 className="font-bold text-[#0F1B2D]">{empty.title}</h4>
        <p className="mt-1 text-xs text-[#5A6E85]">{empty.hint}</p>
        {empty.compose && (
          <button
            onClick={() => onOpenComposeWithType('Question')}
            disabled={!viewer}
            className="mt-4 rounded-lg bg-[#0F1B2D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1C2B42] disabled:opacity-40"
          >
            Start Conversation
          </button>
        )}
      </div>
    );
  } else {
    body = (
      <div className="space-y-4">
        {shown.map((post) => (
          <CommunityPostCard
            key={post.id}
            post={post}
            viewer={viewer}
            onOpenThread={onOpenThread}
            onUpvote={onUpvote}
            onToggleBookmark={onToggleBookmark}
            onPollVote={onPollVote}
            onOpenReport={onOpenReport}
            onShowToast={onShowToast}
          />
        ))}
        {hasMore && (
          <div className="text-center">
            <button
              onClick={onLoadMore}
              disabled={loadingMore}
              className="rounded-lg border border-[#E5E1D8] bg-white px-4 py-2 text-xs font-semibold text-[#0F1B2D] hover:border-[#0F1B2D] disabled:opacity-50 transition"
            >
              {loadingMore ? 'Loading…' : 'Load more posts'}
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <section className="space-y-4">
      {/* Quick Compose Prompt Bar */}
      <div className="rounded-xl border border-[#E5E1D8] bg-white p-3.5 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0F1B2D] font-serif font-bold text-white text-xs">
            {viewer?.avatar || ''}
          </div>
          <button
            onClick={() => onOpenComposeWithType('Question')}
            disabled={!viewer}
            className="flex-1 rounded-full border border-[#E5E1D8] bg-[#FAF8F4] px-4 py-2 text-left text-xs text-[#7B8CA3] hover:border-[#0F1B2D] hover:bg-white transition"
          >
            Start a discussion, ask a question, or share a milestone...
          </button>
        </div>

        <div className="mt-3 flex items-center justify-between border-t border-[#F2EFE9] pt-2 text-xs">
          <div className="flex items-center gap-1 sm:gap-2">
            <button
              onClick={() => onOpenComposeWithType('Question')}
              disabled={!viewer}
              className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-[#5A6E85] hover:bg-[#FAF8F4] hover:text-[#0F1B2D] transition"
            >
              <HelpCircle size={14} className="text-amber-600" />
              <span>Question</span>
            </button>
            <button
              onClick={() => onOpenComposeWithType('Milestone')}
              disabled={!viewer}
              className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-[#5A6E85] hover:bg-[#FAF8F4] hover:text-[#0F1B2D] transition"
            >
              <Sparkles size={14} className="text-purple-600" />
              <span>Milestone</span>
            </button>
            <button
              onClick={() => onOpenComposeWithType('Discussion')}
              disabled={!viewer}
              className="hidden sm:flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-[#5A6E85] hover:bg-[#FAF8F4] hover:text-[#0F1B2D] transition"
            >
              <MessageSquare size={14} className="text-indigo-600" />
              <span>Discussion</span>
            </button>
          </div>

          <button
            onClick={() => onOpenComposeWithType('Question')}
            disabled={!viewer}
            className="rounded-lg bg-[#0F1B2D] px-3.5 py-1 text-xs font-bold text-white hover:bg-[#1C2B42] transition shadow-xs disabled:opacity-40"
          >
            Post
          </button>
        </div>
      </div>

      {/* Filter Tabs & Post Type Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E1D8] pb-1 text-xs">
        <div className="flex flex-wrap items-center gap-1 sm:gap-2">
          {TABS.map((tab) => (
            <button
              key={tab.id}
              onClick={() => onTabChange(tab.id)}
              className={`px-3 py-2 font-semibold transition border-b-2 flex items-center gap-1.5 ${
                activeTab === tab.id
                  ? 'border-[#B8955A] text-[#0F1B2D]'
                  : 'border-transparent text-[#7B8CA3] hover:text-[#0F1B2D]'
              }`}
            >
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        {/* Post Type Dropdown Filter */}
        {filtersApply && (
          <div className="flex items-center gap-1">
            <select
              value={postTypeFilter}
              onChange={(e) => onPostTypeFilterChange(e.target.value)}
              aria-label="Filter by post type"
              className="rounded-lg border border-[#E5E1D8] bg-white px-2.5 py-1 text-xs text-[#0F1B2D] focus:border-[#0F1B2D] focus:outline-none"
            >
              <option value="all">All Types</option>
              <option value="Question">Questions</option>
              <option value="Discussion">Discussions</option>
              <option value="Resource">Resources</option>
              <option value="Milestone">Milestones</option>
              <option value="Looking for">Looking for</option>
              <option value="Poll">Polls</option>
            </select>
          </div>
        )}
      </div>

      {/* Active Space Indicator Banner */}
      {filtersApply && selectedSpaceSlug !== 'all' && (
        <div className="flex items-center justify-between rounded-lg bg-white border border-[#E5E1D8] p-3 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-bold text-[#0F1B2D]">
              #{selectedSpace?.name || selectedSpaceSlug}
            </span>
            {selectedSpace && (
              <span className="text-[#5A6E85]">
                • {selectedSpace.member_count} {selectedSpace.member_count === 1 ? 'member' : 'members'}
              </span>
            )}
          </div>
          <div className="flex items-center gap-3">
            {selectedSpace?.has_access && (
              <button
                onClick={() => onToggleJoinSpace(selectedSpace)}
                className={`rounded border px-2.5 py-0.5 text-[11px] font-semibold transition ${
                  selectedSpace.is_member
                    ? 'border-[#E5E1D8] text-[#5A6E85] hover:border-red-300 hover:text-red-700'
                    : 'border-[#0F1B2D] text-[#0F1B2D] hover:bg-[#0F1B2D] hover:text-white'
                }`}
              >
                {selectedSpace.is_member ? 'Leave space' : 'Join space'}
              </button>
            )}
            <button
              onClick={onClearSpaceFilter}
              className="text-xs font-semibold text-[#B8955A] hover:underline"
            >
              Clear filter
            </button>
          </div>
        </div>
      )}

      {/* Post List */}
      {body}
    </section>
  );
}
