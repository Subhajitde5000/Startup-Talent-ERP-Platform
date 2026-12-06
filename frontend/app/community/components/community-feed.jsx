'use client';

import React from 'react';
import {
  HelpCircle,
  Sparkles,
  MessageSquare,
  ShieldCheck,
  Vote,
  AlertTriangle,
  X,
} from 'lucide-react';
import CommunityPostCard from './community-post-card';
import ReportedItemCard from './reported-item-card';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';

// Ranked feed tabs (Step 10e) plus the member's own posts and saved posts (10b / 10d).
export const FEED_TABS = [
  { id: 'for-you', label: 'For You', api: 'for_you' },
  { id: 'following', label: 'Following Spaces', api: 'following' },
  { id: 'unanswered', label: 'Unanswered Q&A', api: 'unanswered' },
  { id: 'top', label: 'Top This Week', api: 'top_week' },
  { id: 'mine', label: 'My Posts' },
  { id: 'saved', label: 'Saved' },
];

const POST_TYPE_OPTIONS = [
  { value: 'all', label: 'All Types' },
  { value: 'question', label: 'Questions' },
  { value: 'discussion', label: 'Discussions' },
  { value: 'resource', label: 'Resources' },
  { value: 'showcase', label: 'Milestones' },
  { value: 'looking_for', label: 'Looking for' },
  { value: 'poll', label: 'Polls' },
];
const ADMIN_TYPE_OPTIONS = [
  { value: 'all', label: 'All Types' },
  { value: 'post', label: 'Posts' },
  { value: 'comment', label: 'Comments' },
];

const FEED_EMPTY = {
  'for-you': ['No posts yet', 'Be the first to start a conversation or ask a question.'],
  following: ['Nothing from your spaces yet', 'Join a few spaces: their newest posts show here.'],
  unanswered: ['No unanswered questions', 'Every open question has an answer. Check back later.'],
  top: ['Nothing on top this week yet', 'Posts with the most helpful votes in the last 7 days show here.'],
};

function LoadMore({ status, error, onClick }) {
  return (
    <div className="text-center">
      <button
        type="button"
        disabled={status === 'more'}
        onClick={onClick}
        className="rounded-lg border border-[#E5E1D8] bg-white px-4 py-2 text-xs font-semibold text-[#0F1B2D] hover:bg-[#FAF8F4] disabled:opacity-50"
      >
        {status === 'more' ? 'Loading…' : 'Load more'}
      </button>
      {error && <p className="mt-1 text-[11px] text-[#B42318]" role="alert">{error}</p>}
    </div>
  );
}

export default function CommunityFeed({
  viewer,
  isAdminView = false,
  lists,
  onLoadMore,
  onRetry,
  feed,
  onLoadMoreFeed,
  onRetryFeed,
  reported,
  canSeeReported = false,
  onLoadMoreReported,
  onRetryReported,
  onOpenReported,
  reportedMenuActions,
  onReportedAction,
  adminQueue,
  adminCaps = {},
  onLoadMoreAdmin,
  onRetryAdmin,
  adminMenuActions,
  onAdminAction,
  onAdminDismiss,
  onAdminRemove,
  spaces,
  selectedSpaceSlug,
  selectedSpace,
  onClearSpaceFilter,
  onToggleJoinSpace,
  activeTab,
  onTabChange,
  postTypeFilter = 'all',
  onPostTypeFilterChange,
  selectedTag = null,
  onClearTag,
  onOpenComposeWithType,
  onOpenThread,
  onUpvote,
  onToggleBookmark,
  onPollVote,
  onClosePoll,
  onOpenReport,
  onModerate,
  onShowToast,
}) {
  const spaceName =
    selectedSpace?.data?.name ||
    spaces.find((s) => s.slug === selectedSpaceSlug)?.name ||
    selectedSpaceSlug;

  if (isAdminView) {
    return (
      <AdminQueue
        queue={adminQueue}
        caps={adminCaps}
        spaceName={selectedSpaceSlug === 'all' ? null : spaceName}
        onClearSpaceFilter={onClearSpaceFilter}
        typeFilter={postTypeFilter}
        onTypeFilterChange={onPostTypeFilterChange}
        onLoadMore={onLoadMoreAdmin}
        onRetry={onRetryAdmin}
        menuActions={adminMenuActions}
        onMenuAction={onAdminAction}
        onDismiss={onAdminDismiss}
        onRemove={onAdminRemove}
      />
    );
  }

  const isListTab = activeTab === 'mine' || activeTab === 'saved';
  const isReportedTab = activeTab === 'reported' && canSeeReported;
  const list = isListTab ? lists[activeTab] : null;
  // My posts / Saved are filtered to the selected space, type and tag on the loaded pages.
  const tagKey = selectedTag ? selectedTag.toLowerCase() : null;
  const posts = list
    ? list.items.filter(
        (p) =>
          (selectedSpaceSlug === 'all' || p.space.slug === selectedSpaceSlug) &&
          (postTypeFilter === 'all' || p.post_type === postTypeFilter) &&
          (!tagKey || p.tags.some((t) => t.toLowerCase() === tagKey)),
      )
    : [];
  const space = selectedSpace?.data;
  const tabs = canSeeReported ? [...FEED_TABS, { id: 'reported', label: 'Reported', isModTab: true }] : FEED_TABS;
  const filtered = postTypeFilter !== 'all' || Boolean(selectedTag);
  const cardProps = {
    onOpenThread,
    onUpvote,
    onToggleBookmark,
    onPollVote,
    onClosePoll,
    onOpenReport,
    onModerate,
    onShowToast,
  };

  return (
    <section className="space-y-4">
      {/* Quick Compose Prompt Bar */}
      <div className="rounded-xl border border-[#E5E1D8] bg-white p-3.5 shadow-xs">
        <div className="flex items-center gap-3">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0F1B2D] font-serif font-bold text-white text-xs">
            {viewer.avatar}
          </div>
          <button
            onClick={() => onOpenComposeWithType('question')}
            className="flex-1 rounded-full border border-[#E5E1D8] bg-[#FAF8F4] px-4 py-2 text-left text-xs text-[#7B8CA3] hover:border-[#0F1B2D] hover:bg-white transition"
          >
            Start a discussion, ask a question, or create a poll...
          </button>
        </div>

        <div className="mt-3 flex items-center justify-between border-t border-[#F2EFE9] pt-2 text-xs">
          <div className="flex items-center gap-1 sm:gap-2">
            <button
              onClick={() => onOpenComposeWithType('question')}
              className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-[#5A6E85] hover:bg-[#FAF8F4] hover:text-[#0F1B2D] transition"
            >
              <HelpCircle size={14} className="text-amber-600" />
              <span>Question</span>
            </button>
            <button
              onClick={() => onOpenComposeWithType('poll')}
              className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-[#5A6E85] hover:bg-[#FAF8F4] hover:text-[#0F1B2D] transition"
            >
              <Vote size={14} className="text-rose-600" />
              <span>Poll</span>
            </button>
            <button
              onClick={() => onOpenComposeWithType('showcase')}
              className="flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-[#5A6E85] hover:bg-[#FAF8F4] hover:text-[#0F1B2D] transition"
            >
              <Sparkles size={14} className="text-purple-600" />
              <span>Milestone</span>
            </button>
            <button
              onClick={() => onOpenComposeWithType('discussion')}
              className="hidden sm:flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium text-[#5A6E85] hover:bg-[#FAF8F4] hover:text-[#0F1B2D] transition"
            >
              <MessageSquare size={14} className="text-indigo-600" />
              <span>Discussion</span>
            </button>
          </div>

          <button
            onClick={() => onOpenComposeWithType('question')}
            className="rounded-lg bg-[#0F1B2D] px-3.5 py-1 text-xs font-bold text-white hover:bg-[#1C2B42] transition shadow-xs"
          >
            Post
          </button>
        </div>
      </div>

      {/* Filter Tabs & Post Type Selector */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E1D8] pb-1 text-xs">
        <div className="flex flex-wrap items-center gap-1 sm:gap-2">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => onTabChange(tab.id)}
              className={`px-3 py-2 font-semibold transition border-b-2 flex items-center gap-1.5 ${
                activeTab === tab.id
                  ? tab.isModTab
                    ? 'border-red-600 text-red-600'
                    : 'border-[#B8955A] text-[#0F1B2D]'
                  : tab.isModTab
                  ? 'border-transparent text-red-600 hover:text-red-700'
                  : 'border-transparent text-[#7B8CA3] hover:text-[#0F1B2D]'
              }`}
            >
              {tab.isModTab && <AlertTriangle size={12} className="text-red-600" />}
              <span>{tab.label}</span>
            </button>
          ))}
        </div>

        {/* Post Type Dropdown Filter */}
        <div className="flex items-center gap-1">
          <select
            value={postTypeFilter}
            disabled={isReportedTab}
            onChange={(e) => onPostTypeFilterChange(e.target.value)}
            className="rounded-lg border border-[#E5E1D8] bg-white px-2.5 py-1 text-xs text-[#0F1B2D] focus:border-[#0F1B2D] focus:outline-none disabled:opacity-60"
          >
            {POST_TYPE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Active Tag Filter (trending tags, 10e) */}
      {selectedTag && !isReportedTab && (
        <div className="flex items-center justify-between rounded-lg bg-white border border-[#E5E1D8] p-3 text-xs">
          <span className="text-[#5A6E85]">
            Tagged <span className="font-mono font-semibold text-[#0F1B2D]">#{selectedTag}</span>
            {isListTab && ' (on the loaded posts)'}
          </span>
          <button
            type="button"
            onClick={onClearTag}
            className="flex items-center gap-1 text-xs font-semibold text-[#B8955A] hover:underline"
          >
            <X size={12} /> Clear tag
          </button>
        </div>
      )}

      {/* Active Space Indicator Banner: rules and join / leave (10a) */}
      {selectedSpaceSlug !== 'all' && (
        <div className="rounded-lg bg-white border border-[#E5E1D8] p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <span className="truncate font-bold text-[#0F1B2D]">#{spaceName}</span>
              {space && (
                <span className="shrink-0 text-[#5A6E85]">
                  • {space.member_count} {space.member_count === 1 ? 'member' : 'members'}
                </span>
              )}
            </div>
            <div className="flex shrink-0 items-center gap-3">
              {space && space.has_access && space.role_in_space !== 'host' && space.role_in_space !== 'moderator' && (
                <button
                  type="button"
                  onClick={() => onToggleJoinSpace(space)}
                  className={`rounded border px-2.5 py-1 text-[11px] font-semibold transition ${
                    space.is_member
                      ? 'border-[#E5E1D8] text-[#5A6E85] hover:border-[#0F1B2D] hover:text-[#0F1B2D]'
                      : 'border-[#0F1B2D] text-[#0F1B2D] hover:bg-[#0F1B2D] hover:text-white'
                  }`}
                >
                  {space.is_member ? 'Leave' : 'Join'}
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
          {selectedSpace?.status === 'loading' && (
            <p className="mt-2 text-[11px] text-[#7B8CA3]" role="status">Loading space…</p>
          )}
          {selectedSpace?.status === 'error' && (
            <p className="mt-2 text-[11px] text-[#B42318]" role="alert">{selectedSpace.error}</p>
          )}
          {space?.description && <p className="mt-2 text-[11px] text-[#5A6E85]">{space.description}</p>}
          {space?.rules?.length > 0 && (
            <ul className="mt-2 space-y-0.5 border-t border-[#F2EFE9] pt-2 text-[11px] text-[#5A6E85]">
              {space.rules.map((rule) => (
                <li key={rule} className="flex items-start gap-1.5">
                  <ShieldCheck size={12} className="mt-0.5 shrink-0 text-[#B8955A]" />
                  <span>{rule}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Post List */}
      {isReportedTab ? (
        reported.status === 'idle' || reported.status === 'loading' ? (
          <LoadingBlock label="Loading reported items…" />
        ) : reported.status === 'error' ? (
          <ErrorBlock title="Could not load the reported items" message={reported.error} onRetry={onRetryReported} />
        ) : reported.items.length === 0 ? (
          <EmptyBlock
            title="Nothing reported in this space"
            hint="Posts and comments that members report, or that the content scan flags, show here."
          />
        ) : (
          <div className="space-y-4">
            {reported.items.map((item) => (
              <ReportedItemCard
                key={`${item.target_type}:${item.target_id}`}
                item={item}
                mode="space"
                onOpen={onOpenReported}
                menuActions={reportedMenuActions(item)}
                onMenuAction={onReportedAction}
              />
            ))}
          </div>
        )
      ) : !isListTab ? (
        feed.status === 'idle' || feed.status === 'loading' ? (
          <LoadingBlock label="Loading posts…" />
        ) : feed.status === 'error' ? (
          <ErrorBlock title="Could not load the feed" message={feed.error} onRetry={onRetryFeed} />
        ) : feed.items.length === 0 && feed.pinned.length === 0 ? (
          <EmptyBlock
            title={filtered ? 'No posts match these filters' : FEED_EMPTY[activeTab][0]}
            hint={
              filtered
                ? 'Try another type or clear the tag.'
                : selectedSpaceSlug !== 'all'
                ? `Nothing in #${spaceName} for this tab yet.`
                : FEED_EMPTY[activeTab][1]
            }
          >
            {activeTab !== 'unanswered' && (
              <button
                type="button"
                onClick={() => onOpenComposeWithType('question')}
                className="rounded-lg bg-[#0F1B2D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1C2B42]"
              >
                Start Conversation
              </button>
            )}
          </EmptyBlock>
        ) : (
          <div className="space-y-4">
            {[...feed.pinned, ...feed.items].map((post) => (
              <CommunityPostCard key={post.id} post={post} {...cardProps} />
            ))}
          </div>
        )
      ) : list.status === 'idle' || list.status === 'loading' ? (
        <LoadingBlock label={activeTab === 'mine' ? 'Loading your posts…' : 'Loading saved posts…'} />
      ) : list.status === 'error' ? (
        <ErrorBlock
          title={activeTab === 'mine' ? 'Could not load your posts' : 'Could not load saved posts'}
          message={list.error}
          onRetry={() => onRetry(activeTab)}
        />
      ) : posts.length === 0 ? (
        <EmptyBlock
          title={
            list.items.length > 0
              ? 'Nothing matches here yet'
              : activeTab === 'mine'
              ? 'You have not posted yet'
              : 'No saved posts'
          }
          hint={
            list.items.length > 0
              ? 'None of the posts loaded here match the space, type or tag filter.'
              : activeTab === 'mine'
              ? 'Ask a question or start a discussion: it shows here, including anonymous posts.'
              : 'Use the bookmark on any post to keep it here. Only you can see what you save.'
          }
        >
          {activeTab === 'mine' && (
            <button
              type="button"
              onClick={() => onOpenComposeWithType('question')}
              className="rounded-lg bg-[#0F1B2D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1C2B42]"
            >
              Start Conversation
            </button>
          )}
        </EmptyBlock>
      ) : (
        <div className="space-y-4">
          {posts.map((post) => (
            <CommunityPostCard key={post.id} post={post} {...cardProps} />
          ))}
        </div>
      )}

      {isListTab && list.next && (list.status === 'ready' || list.status === 'more') && (
        <LoadMore status={list.status} error={list.error} onClick={() => onLoadMore(activeTab)} />
      )}
      {!isListTab && !isReportedTab && feed.next && (feed.status === 'ready' || feed.status === 'more') && (
        <LoadMore status={feed.status} error={feed.error} onClick={onLoadMoreFeed} />
      )}
      {isReportedTab && reported.next && (reported.status === 'ready' || reported.status === 'more') && (
        <LoadMore status={reported.status} error={reported.error} onClick={onLoadMoreReported} />
      )}
    </section>
  );
}

/** The admin view (Step 10h): the Flagged Queue only, from the admin API (support+). */
function AdminQueue({
  queue,
  caps,
  spaceName,
  onClearSpaceFilter,
  typeFilter,
  onTypeFilterChange,
  onLoadMore,
  onRetry,
  menuActions,
  onMenuAction,
  onDismiss,
  onRemove,
}) {
  const label = caps.canModerate && queue.status !== 'loading' && queue.status !== 'error'
    ? `Flagged Queue (${queue.total})`
    : 'Flagged Queue';

  return (
    <section className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E1D8] pb-1 text-xs">
        <div className="flex flex-wrap items-center gap-1 sm:gap-2">
          <button className="px-3 py-2 font-semibold transition border-b-2 flex items-center gap-1.5 border-red-600 text-red-600">
            <AlertTriangle size={12} className="text-red-600" />
            <span>{label}</span>
          </button>
        </div>
        <div className="flex items-center gap-1">
          <select
            value={typeFilter}
            disabled={!caps.canModerate}
            onChange={(e) => onTypeFilterChange(e.target.value)}
            className="rounded-lg border border-[#E5E1D8] bg-white px-2.5 py-1 text-xs text-[#0F1B2D] focus:border-[#0F1B2D] focus:outline-none disabled:opacity-60"
          >
            {ADMIN_TYPE_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {spaceName && (
        <div className="flex items-center justify-between rounded-lg bg-white border border-[#E5E1D8] p-3 text-xs">
          <span className="font-bold text-[#0F1B2D]">#{spaceName}</span>
          <button onClick={onClearSpaceFilter} className="text-xs font-semibold text-[#B8955A] hover:underline">
            Clear filter
          </button>
        </div>
      )}

      {!caps.canModerate ? (
        <EmptyBlock
          title="The Flagged Queue needs support access"
          hint="Your access level can browse the spaces. Reviewing reported posts and comments needs support level or above."
        />
      ) : queue.status === 'idle' || queue.status === 'loading' ? (
        <LoadingBlock label="Loading the flagged queue…" />
      ) : queue.status === 'error' ? (
        <ErrorBlock title="Could not load the flagged queue" message={queue.error} onRetry={onRetry} />
      ) : queue.items.length === 0 ? (
        <EmptyBlock
          title="Flagged queue is empty!"
          hint="All reported discussions have been triaged by platform moderators."
        />
      ) : (
        <div className="space-y-4">
          {queue.items.map((item) => (
            <ReportedItemCard
              key={`${item.target_type}:${item.target_id}`}
              item={item}
              mode="admin"
              canTriage={caps.canTriage}
              canEnforce={caps.canEnforce}
              onDismiss={onDismiss}
              onRemove={onRemove}
              menuActions={menuActions(item)}
              onMenuAction={onMenuAction}
            />
          ))}
        </div>
      )}

      {caps.canModerate && queue.items.length < queue.total && (queue.status === 'ready' || queue.status === 'more') && (
        <LoadMore status={queue.status} error={queue.error} onClick={onLoadMore} />
      )}
    </section>
  );
}
