'use client';

import React from 'react';
import {
  CheckCircle2,
  ThumbsUp,
  MessageCircle,
  Bookmark,
  Share2,
  ChevronRight,
  Lock,
  Pin,
  Flag,
} from 'lucide-react';
import { POST_TYPE_LABEL, ROLE_LABEL, authorInitials, authorName, timeAgo } from '../community-config';
import { postModeratorActions } from '../community-actions';
import ModeratorMenu from './moderator-menu';
import ModerationStatusChip from './moderation-status';
import PollWidget from './poll-widget';

export default function CommunityPostCard({
  post,
  onOpenThread,
  onUpvote,
  onToggleBookmark,
  onPollVote,
  onClosePoll,
  onOpenReport,
  onModerate,
  onShowToast,
}) {
  // You cannot vote your own post (409 OWN_CONTENT) or a locked one (409 POST_LOCKED).
  const voteBlocked = post.is_mine || Boolean(post.locked_at);
  const isFlagged = post.status === 'flagged';
  const modActions = onModerate ? postModeratorActions(post) : [];

  return (
    <article
      className={`rounded-xl border bg-white p-4 sm:p-5 shadow-xs transition hover:border-[#CBD5E1] ${
        isFlagged ? 'border-amber-300 ring-1 ring-amber-200' : 'border-[#E5E1D8]'
      }`}
    >
      {/* Moderation status: under review (10g), or hidden / removed with the moderator's note (10h) */}
      {(isFlagged || post.status === 'hidden' || post.status === 'removed') && (
        <div className="mb-3.5">
          <ModerationStatusChip post={post} />
        </div>
      )}

      {/* Top Header: Author + Meta */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0F1B2D] font-serif font-bold text-white text-xs shadow-xs">
            {authorInitials(post.author)}
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-[#0F1B2D]">
                {authorName(post.author, post.is_mine)}
              </span>
              {post.author?.verified && (
                <CheckCircle2 size={12} className="text-[#B8955A]" />
              )}
              {post.author && (
                <span className="rounded bg-[#FAF8F4] px-1.5 py-0.2 text-[9px] font-semibold text-[#5A6E85] border border-[#E5E1D8]">
                  {ROLE_LABEL[post.author.role] || post.author.role}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-[10px] text-[#7B8CA3]">
              <span>{timeAgo(post.created_at)}</span>
              <span>•</span>
              <span className="text-[#B8955A] font-medium">#{post.space.name}</span>
            </div>
          </div>
        </div>

        {/* Post Type Pill */}
        <span className="flex shrink-0 items-center gap-1 rounded-full bg-[#FAF8F4] px-2 py-0.5 text-[10px] font-semibold text-[#0F1B2D] border border-[#E5E1D8]">
          {post.pinned_at && <Pin size={10} className="text-[#B8955A]" aria-label="Pinned" />}
          {post.locked_at && <Lock size={10} className="text-[#7B8CA3]" aria-label="Locked" />}
          {POST_TYPE_LABEL[post.post_type] || post.post_type}
        </span>
      </div>

      {/* Post Title & Content */}
      <div className="mt-2.5">
        <h2
          onClick={() => onOpenThread(post)}
          className="cursor-pointer font-serif text-sm sm:text-base font-bold text-[#0F1B2D] hover:text-[#B8955A] transition leading-snug"
        >
          {post.title}
        </h2>
        <p className="mt-1.5 text-xs leading-relaxed text-[#4A5568] line-clamp-3 whitespace-pre-line">
          {post.content}
        </p>
      </div>

      {/* Poll (10f) */}
      {post.poll && (
        <PollWidget
          poll={post.poll}
          onVote={onPollVote ? (optionId) => onPollVote(post, optionId) : undefined}
          onClose={onClosePoll ? () => onClosePoll(post) : undefined}
        />
      )}

      {/* Accepted Solution Highlight Card */}
      {post.accepted_answer && (
        <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50/50 p-2.5 text-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-bold text-emerald-900 text-[11px]">
              <CheckCircle2 size={13} className="text-emerald-700" />
              <span>Accepted Solution</span>
            </div>
            {post.accepted_answer.expert_label && (
              <span className="text-[10px] font-semibold text-emerald-800">
                {post.accepted_answer.expert_label}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-[#2D3748] line-clamp-2">
            {post.accepted_answer.body}
          </p>
          <button
            onClick={() => onOpenThread(post)}
            className="mt-1.5 text-[10px] font-bold text-emerald-800 hover:underline flex items-center gap-0.5"
          >
            View full solution <ChevronRight size={11} />
          </button>
        </div>
      )}

      {/* Tags */}
      {post.tags && post.tags.length > 0 && (
        <div className="mt-2.5 flex flex-wrap gap-1">
          {post.tags.map((tag) => (
            <span
              key={tag}
              className="rounded bg-[#FAF8F4] px-1.5 py-0.5 text-[10px] font-medium text-[#5A6E85] border border-[#E5E1D8]"
            >
              #{tag}
            </span>
          ))}
        </div>
      )}

      {/* Action Bar */}
      <div className="mt-3 flex items-center justify-between border-t border-[#F2EFE9] pt-2.5 text-xs text-[#5A6E85]">
        <div className="flex items-center gap-2">
          {/* Helpful Upvote Button */}
          <button
            onClick={() => onUpvote(post)}
            disabled={voteBlocked}
            title={post.is_mine ? 'You cannot vote on your own post' : post.locked_at ? 'This thread is locked' : undefined}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition disabled:cursor-default ${
              post.is_helpful_by_me
                ? 'bg-[#B8955A]/20 text-[#8C6D37]'
                : 'hover:bg-[#FAF8F4] hover:text-[#0F1B2D] disabled:hover:bg-transparent disabled:hover:text-[#5A6E85]'
            }`}
          >
            <ThumbsUp size={13} className={post.is_helpful_by_me ? 'fill-current' : ''} />
            <span>Helpful ({post.helpful_votes})</span>
          </button>

          {/* Comments Button */}
          <button
            onClick={() => onOpenThread(post)}
            className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium hover:bg-[#FAF8F4] hover:text-[#0F1B2D] transition"
          >
            <MessageCircle size={13} />
            <span>{post.comment_count} {post.post_type === 'question' ? 'Answers' : 'Comments'}</span>
          </button>
        </div>

        {/* Right Action Icons: Bookmark, Share, moderator menu, Report */}
        <div className="flex items-center gap-1">
          <button
            onClick={() => onToggleBookmark(post)}
            title={post.is_bookmarked_by_me ? 'Remove from saved' : 'Save'}
            className={`rounded p-1.5 transition ${
              post.is_bookmarked_by_me
                ? 'text-[#B8955A]'
                : 'text-[#7B8CA3] hover:text-[#0F1B2D]'
            }`}
          >
            <Bookmark size={14} className={post.is_bookmarked_by_me ? 'fill-current' : ''} />
          </button>

          <button
            onClick={() => {
              if (typeof window !== 'undefined' && navigator.clipboard) {
                navigator.clipboard.writeText(
                  window.location.origin + `/community/posts/${post.id}`
                );
                onShowToast('Link copied to clipboard');
              }
            }}
            title="Share Link"
            className="rounded p-1.5 text-[#7B8CA3] hover:text-[#0F1B2D] transition"
          >
            <Share2 size={14} />
          </button>

          {modActions.length > 0 && (
            <ModeratorMenu actions={modActions} onAction={(key, reason) => onModerate(post, key, reason)} />
          )}

          {onOpenReport && !post.is_mine && (
            <button
              onClick={() => onOpenReport(post)}
              title="Report"
              className="rounded p-1.5 text-[#7B8CA3] hover:text-red-600 transition"
            >
              <Flag size={14} />
            </button>
          )}
        </div>
      </div>
    </article>
  );
}
