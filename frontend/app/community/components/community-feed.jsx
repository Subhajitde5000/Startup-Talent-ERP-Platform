'use client';

import React from 'react';
import {
  HelpCircle,
  Sparkles,
  UserPlus,
  BookOpen,
  Vote,
  MessageSquare,
  AlertTriangle,
  Search,
  X,
} from 'lucide-react';
import CommunityPostCard from './community-post-card';

export default function CommunityFeed({
  posts,
  spaces,
  activePersona,
  selectedSpaceSlug,
  onClearSpaceFilter,
  selectedTag = null,
  onSelectTag,
  searchQuery = '',
  onSearchChange,
  activeTab,
  onTabChange,
  postTypeFilter,
  onPostTypeFilterChange,
  onOpenComposeWithType,
  onOpenThread,
  onUpvote,
  onToggleBookmark,
  onToggleJoinDiscussion,
  onEditPost,
  onPollVote,
  onOpenReport,
  onDismissFlag,
  onRemovePost,
  onShowToast,
  flaggedCount,
  loading = false,
  error = null,
  onRetry,
  hasMore = false,
  loadingMore = false,
  onLoadMore,
}) {
  const isAdmin = activePersona.roleKey === 'admin';

  return (
    <section className="space-y-4">
      {/* Quick Compose Prompt Bar */}
      <div className="rounded-xl border border-[#E5E1D8] bg-white p-3.5 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0F1B2D] font-serif font-bold text-white text-xs">
            {activePersona.avatar}
          </div>
          <button
            onClick={() => onOpenComposeWithType('Question')}
            className="flex-1 rounded-full border border-[#E5E1D8] bg-[#FAF8F4] px-4 py-2 text-left text-xs text-[#7B8CA3] hover:border-[#0F1B2D] hover:bg-white transition"
          >
            Start a discussion, ask a question, or create a poll...
          </button>
        </div>

        <div className="mt-3 flex items-center justify-between border-t border-[#F2EFE9] pt-2 text-xs">
          <div className="flex items-center gap-1 sm:gap-2">
            <button
              onClick={() => onOpenComposeWithType('Question')}
              className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-[#5A6E85] hover:bg-[#FAF8F4] hover:text-[#0F1B2D] transition"
            >
              <HelpCircle size={14} className="text-amber-600" />
              <span>Question</span>
            </button>
            <button
              onClick={() => onOpenComposeWithType('Poll')}
              className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-[#5A6E85] hover:bg-[#FAF8F4] hover:text-[#0F1B2D] transition"
            >
              <Vote size={14} className="text-rose-600" />
              <span>Poll</span>
            </button>
            <button
              onClick={() => onOpenComposeWithType('Milestone')}
              className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-[#5A6E85] hover:bg-[#FAF8F4] hover:text-[#0F1B2D] transition"
            >
              <Sparkles size={14} className="text-purple-600" />
              <span>Milestone</span>
            </button>
            <button
              onClick={() => onOpenComposeWithType('Discussion')}
              className="hidden sm:flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-[#5A6E85] hover:bg-[#FAF8F4] hover:text-[#0F1B2D] transition"
            >
              <MessageSquare size={14} className="text-indigo-600" />
              <span>Discussion</span>
            </button>
          </div>

          <button
            onClick={() => onOpenComposeWithType('Question')}
            className="rounded-lg bg-[#0F1B2D] px-3.5 py-1 text-xs font-bold text-white hover:bg-[#1C2B42] transition shadow-xs"
          >
            Post
          </button>
        </div>
      </div>

      {/* Server-side Search Bar */}
      {onSearchChange && (
        <div className="relative">
          <Search
            size={14}
            className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#7B8CA3]"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Search all posts, topics, and #tags..."
            className="w-full rounded-xl border border-[#E5E1D8] bg-white py-2 pl-9 pr-8 text-xs text-[#0F1B2D] placeholder:text-[#A0AEC0] focus:border-[#0F1B2D] focus:outline-none shadow-2xs transition"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear search"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[#7B8CA3] hover:text-[#0F1B2D]"
            >
              <X size={14} />
            </button>
          )}
        </div>
      )}

      {/* Filter Tabs & Post Type Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E1D8] pb-1 text-xs">
        <div className="flex flex-wrap items-center gap-1 sm:gap-2">
          {[
            { id: 'for-you', label: 'For You' },
            { id: 'joined', label: 'Joined Discussions' },
            { id: 'unanswered', label: 'Unanswered Q&A' },
            { id: 'top', label: 'Top This Week' },
            ...(isAdmin
              ? [
                  {
                    id: 'reported',
                    // The count appears only once the queue has loaded.
                    label:
                      flaggedCount == null
                        ? 'Flagged Queue'
                        : `Flagged Queue (${flaggedCount})`,
                    isAdminTab: true,
                  },
                ]
              : []),
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => onTabChange(tab.id)}
              className={`px-3 py-2 font-semibold transition border-b-2 flex items-center gap-1.5 ${
                activeTab === tab.id
                  ? tab.isAdminTab
                    ? 'border-red-600 text-red-600'
                    : 'border-[#B8955A] text-[#0F1B2D]'
                  : tab.isAdminTab
                  ? 'border-transparent text-red-600 hover:text-red-700'
                  : 'border-transparent text-[#7B8CA3] hover:text-[#0F1B2D]'
              }`}
            >
              {tab.isAdminTab && <AlertTriangle size={12} className="text-red-600" />}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        {/* Post Type Dropdown Filter */}
        <div className="flex items-center gap-1">
          <select
            value={postTypeFilter}
            onChange={(e) => onPostTypeFilterChange(e.target.value)}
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
      </div>

      {/* Active Space / Tag Indicator Banner */}
      {(selectedSpaceSlug !== 'all' || selectedTag) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white border border-[#E5E1D8] p-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            {selectedSpaceSlug !== 'all' && (
              <span className="font-bold text-[#0F1B2D]">
                #{spaces.find((s) => s.slug === selectedSpaceSlug)?.name || selectedSpaceSlug}
              </span>
            )}
            {selectedTag && (
              <span className="rounded bg-[#FAF8F4] border border-[#E5E1D8] px-2 py-0.5 font-semibold text-[#0F1B2D]">
                Tag: #{selectedTag}
              </span>
            )}
            <span className="text-[#5A6E85]">• {posts.length} posts</span>
          </div>
          <div className="flex items-center gap-3">
            {selectedTag && onSelectTag && (
              <button
                type="button"
                onClick={() => onSelectTag(null)}
                className="text-xs font-semibold text-[#B8955A] hover:underline"
              >
                Clear tag
              </button>
            )}
            {selectedSpaceSlug !== 'all' && (
              <button
                type="button"
                onClick={onClearSpaceFilter}
                className="text-xs font-semibold text-[#B8955A] hover:underline"
              >
                Clear space
              </button>
            )}
          </div>
        </div>
      )}

      {/* Loading / error states (the feed is a real API call now) */}
      {loading ? (
        <div className="rounded-xl border border-[#E5E1D8] bg-white p-12 text-center text-xs text-[#7B8CA3]">
          Loading the feed…
        </div>
      ) : error ? (
        <div className="rounded-xl border border-red-200 bg-red-50/60 p-8 text-center text-xs">
          <p className="font-semibold text-red-800">{error}</p>
          {onRetry && (
            <button
              onClick={onRetry}
              className="mt-3 rounded-lg border border-red-300 bg-white px-4 py-1.5 font-semibold text-[#0F1B2D] hover:bg-red-50 transition"
            >
              Try again
            </button>
          )}
        </div>
      ) : posts.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#E5E1D8] bg-white p-12 text-center">
          <MessageSquare size={32} className="mx-auto text-[#7B8CA3] mb-3" />
          <h4 className="font-bold text-[#0F1B2D]">
            {activeTab === 'reported' ? 'Flagged queue is empty!' : 'No posts found in this view'}
          </h4>
          <p className="mt-1 text-xs text-[#5A6E85]">
            {activeTab === 'reported'
              ? 'All reported discussions have been triaged by platform moderators.'
              : 'Be the first to start a conversation or ask a question in this space.'}
          </p>
          {activeTab !== 'reported' && (
            <button
              onClick={() => onOpenComposeWithType('Question')}
              className="mt-4 rounded-lg bg-[#0F1B2D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1C2B42]"
            >
              Start Conversation
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {posts.map((post) => (
            <CommunityPostCard
              key={post.queueMeta ? post.queueMeta.reportId : post.id}
              post={post}
              activePersona={activePersona}
              onOpenThread={onOpenThread}
              onUpvote={onUpvote}
              onToggleBookmark={onToggleBookmark}
              onToggleJoinDiscussion={onToggleJoinDiscussion}
              onSelectTag={onSelectTag}
              onEditPost={onEditPost}
              onPollVote={onPollVote}
              onOpenReport={onOpenReport}
              onDismissFlag={onDismissFlag}
              onRemovePost={onRemovePost}
              onShowToast={onShowToast}
            />
          ))}

          {hasMore && (
            <div className="pt-1 text-center">
              <button
                onClick={onLoadMore}
                disabled={loadingMore}
                className="rounded-lg border border-[#E5E1D8] bg-white px-5 py-2 text-xs font-semibold text-[#0F1B2D] hover:border-[#0F1B2D] hover:bg-[#FAF8F4] transition disabled:opacity-50"
              >
                {loadingMore ? 'Loading…' : 'Load more posts'}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
