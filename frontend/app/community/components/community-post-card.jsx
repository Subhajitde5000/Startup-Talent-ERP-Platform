'use client';

import React from 'react';
import {
  CheckCircle2,
  ThumbsUp,
  MessageCircle,
  Bookmark,
  Share2,
  ChevronRight,
  AlertTriangle,
  Lock,
  Pin,
  Flag,
} from 'lucide-react';
import PollWidget from './poll-widget';
import { authorName, initials, postTypeLabel, roleLabel, timeAgo } from '../community-format';

/**
 * One post from the API (10b), with the helpful and bookmark buttons (10d),
 * poll voting (10f) and Report (10g). The moderator menu arrives with 10h.
 */
export default function CommunityPostCard({
  post,
  viewer,
  onOpenThread,
  onUpvote,
  onToggleBookmark,
  onPollVote,
  onOpenReport,
  onShowToast,
}) {
  const anonymous = post.is_anonymous || !post.author;
  const accepted = post.accepted_answer;

  return (
    <article
      className={`rounded-xl border bg-white p-4 sm:p-5 shadow-xs transition hover:border-[#CBD5E1] ${
        post.status === 'flagged' ? 'border-amber-300 ring-1 ring-amber-200' : 'border-[#E5E1D8]'
      }`}
    >
      {/* Moderation notice when the post is under review */}
      {post.status === 'flagged' && (
        <div className="mb-3.5">
          <div className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800">
            <AlertTriangle size={12} className="text-amber-600" />
            <span>Under Trust & Safety review.</span>
          </div>
        </div>
      )}

      {/* Top Header: Author + Meta */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0F1B2D] font-serif font-bold text-white text-xs shadow-xs">
            {anonymous ? '?' : initials(post.author)}
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-[#0F1B2D]">
                {authorName(post)}
              </span>
              {!anonymous && post.author.verified && (
                <CheckCircle2 size={12} className="text-[#B8955A]" />
              )}
              {!anonymous && post.author.role && (
                <span className="rounded bg-[#FAF8F4] px-1.5 py-0.2 text-[9px] font-semibold text-[#5A6E85] border border-[#E5E1D8]">
                  {roleLabel(post.author.role)}
                </span>
              )}
              {post.is_mine && (
                <span className="rounded bg-[#B8955A]/15 px-1.5 py-0.2 text-[9px] font-semibold text-[#8C6D37]">
                  You
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-[10px] text-[#7B8CA3]">
              <span title={new Date(post.created_at).toLocaleString('en-IN')}>{timeAgo(post.created_at)}</span>
              {post.edited_at && <span>• edited</span>}
              <span>•</span>
              <span className="text-[#B8955A] font-medium">#{post.space.name}</span>
            </div>
          </div>
        </div>

        {/* Post Type Pill */}
        <div className="flex items-center gap-1 shrink-0">
          {post.pinned_at && (
            <span className="flex items-center gap-0.5 rounded-full bg-[#B8955A]/15 px-2 py-0.5 text-[10px] font-semibold text-[#8C6D37]">
              <Pin size={10} /> Pinned
            </span>
          )}
          {post.locked_at && (
            <span className="flex items-center gap-0.5 rounded-full bg-[#F2EFE9] px-2 py-0.5 text-[10px] font-semibold text-[#5A6E85]">
              <Lock size={10} /> Locked
            </span>
          )}
          <span className="rounded-full bg-[#FAF8F4] px-2 py-0.5 text-[10px] font-semibold text-[#0F1B2D] border border-[#E5E1D8]">
            {postTypeLabel(post.post_type)}
          </span>
        </div>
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

      {/* Interactive Poll Widget */}
      {post.poll && <PollWidget post={post} viewer={viewer} onVote={onPollVote} />}

      {/* Accepted Solution Highlight Card */}
      {accepted && (
        <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50/50 p-2.5 text-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-bold text-emerald-900 text-[11px]">
              <CheckCircle2 size={13} className="text-emerald-700" />
              <span>Accepted Solution</span>
            </div>
            {accepted.expert_label && (
              <span className="text-[10px] font-semibold text-emerald-800">
                {accepted.expert_label}
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-[#2D3748] line-clamp-2">
            {accepted.body}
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
            disabled={post.is_mine}
            title={post.is_mine ? 'You cannot vote on your own post' : 'Helpful'}
            aria-pressed={post.is_helpful_by_me}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition disabled:cursor-not-allowed ${
              post.is_helpful_by_me
                ? 'bg-[#B8955A]/20 text-[#8C6D37]'
                : 'hover:bg-[#FAF8F4] hover:text-[#0F1B2D]'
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
            <span>{post.comment_count} {post.comment_count === 1 ? 'Answer' : 'Answers'}</span>
          </button>
        </div>

        {/* Right Action Icons: Bookmark, Share, Flag */}
        <div className="flex items-center gap-1">
          <button
            onClick={() => onToggleBookmark(post)}
            title={post.is_bookmarked_by_me ? 'Remove bookmark' : 'Bookmark'}
            aria-pressed={post.is_bookmarked_by_me}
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

          {!post.is_mine && onOpenReport && (
            <button
              onClick={() => onOpenReport({ type: 'post', id: post.id })}
              title="Report"
              aria-label="Report this post"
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
