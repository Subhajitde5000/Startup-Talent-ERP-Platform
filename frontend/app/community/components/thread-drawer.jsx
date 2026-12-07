'use client';

import React from 'react';
import Link from 'next/link';
import {
  X,
  CheckCircle2,
  ThumbsUp,
  Pencil,
  Trash2,
  ExternalLink,
  Flag,
} from 'lucide-react';
import { useCommentThread, CommentList, CommentComposer } from './comment-thread';
import PollWidget from './poll-widget';
import { authorName, initials, postTypeLabel, roleLabel, timeAgo } from '../community-format';

/**
 * A post and its answers in a side drawer (10b/10c/10d), with its poll (10f)
 * and Report on the post and each comment (10g). Connect arrives with 10l.
 */
export default function ThreadDrawer({
  post,
  space,
  viewer,
  onClose,
  onUpvotePost,
  onPollVote,
  onOpenReport,
  onPostChange,
  onEditPost,
  onDeletePost,
  onShowToast,
  onViewerChange,
}) {
  const thread = useCommentThread({
    post,
    viewer,
    space,
    onPostChange,
    onShowToast,
    onViewerChange,
    onReport: onOpenReport,
  });
  const anonymous = post.is_anonymous || !post.author;
  const accepted = post.accepted_answer;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#0F1B2D]/40 backdrop-blur-xs animate-in fade-in">
      <div className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl" role="dialog" aria-label={post.title}>
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-[#E5E1D8] px-6 py-4">
          <div className="flex items-center gap-2">
            <span className="rounded bg-[#FAF8F4] px-2 py-0.5 text-xs font-bold text-[#0F1B2D] border border-[#E5E1D8]">
              #{post.space.name}
            </span>
            <span className="text-xs text-[#7B8CA3]">• {postTypeLabel(post.post_type)}</span>
          </div>
          <div className="flex items-center gap-1">
            <Link
              href={`/community/posts/${post.id}`}
              className="rounded-lg p-1.5 text-[#7B8CA3] hover:bg-[#FAF8F4] hover:text-[#0F1B2D]"
              title="Open full page"
            >
              <ExternalLink size={17} />
            </Link>
            <button
              onClick={onClose}
              aria-label="Close"
              className="rounded-lg p-1.5 text-[#7B8CA3] hover:bg-[#FAF8F4] hover:text-[#0F1B2D]"
            >
              <X size={20} />
            </button>
          </div>
        </div>

        {/* Drawer Body (Scrollable) */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Post Author & Content */}
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#0F1B2D] font-serif font-bold text-white text-xs">
                  {anonymous ? '?' : initials(post.author)}
                </div>
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs font-bold text-[#0F1B2D]">{authorName(post)}</span>
                    {!anonymous && post.author.verified && (
                      <CheckCircle2 size={13} className="text-[#B8955A]" />
                    )}
                    {!anonymous && post.author.role && (
                      <span className="rounded bg-[#FAF8F4] px-1.5 text-[10px] text-[#5A6E85]">
                        {roleLabel(post.author.role)}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#7B8CA3]">
                    {!anonymous && post.author.headline ? `${post.author.headline} • ` : ''}
                    {timeAgo(post.created_at)}
                    {post.edited_at ? ' • edited' : ''}
                  </p>
                </div>
              </div>

              {(post.can_edit || post.is_mine) && (
                <div className="flex items-center gap-1.5">
                  {post.can_edit && (
                    <button
                      onClick={() => onEditPost(post)}
                      className="flex items-center gap-1 rounded-lg border border-[#E5E1D8] px-2.5 py-1 text-xs font-semibold text-[#0F1B2D] hover:border-[#0F1B2D] transition"
                    >
                      <Pencil size={12} /> Edit
                    </button>
                  )}
                  {post.is_mine && (
                    <button
                      onClick={() => onDeletePost(post)}
                      className="flex items-center gap-1 rounded-lg border border-[#E5E1D8] px-2.5 py-1 text-xs font-semibold text-[#5A6E85] hover:border-red-300 hover:text-red-700 transition"
                    >
                      <Trash2 size={12} /> Delete
                    </button>
                  )}
                </div>
              )}
            </div>

            <h1 className="mt-4 font-serif text-lg font-bold text-[#0F1B2D] leading-snug">
              {post.title}
            </h1>
            <p className="mt-2.5 text-xs leading-relaxed text-[#334155] whitespace-pre-line">
              {post.content}
            </p>
            {post.tags && post.tags.length > 0 && (
              <div className="mt-3 flex flex-wrap gap-1">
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
            {post.poll && <PollWidget post={post} viewer={viewer} onVote={onPollVote} />}
          </div>

          {/* Action Bar */}
          <div className="flex items-center justify-between border-y border-[#F2EFE9] py-2.5 text-xs text-[#5A6E85]">
            <button
              onClick={() => onUpvotePost(post)}
              disabled={post.is_mine}
              aria-pressed={post.is_helpful_by_me}
              title={post.is_mine ? 'You cannot vote on your own post' : 'Helpful'}
              className="flex items-center gap-1.5 font-semibold text-[#0F1B2D] hover:text-[#B8955A] disabled:cursor-not-allowed disabled:hover:text-[#0F1B2D]"
            >
              <ThumbsUp
                size={14}
                className={post.is_helpful_by_me ? 'fill-current text-[#B8955A]' : ''}
              />
              Helpful ({post.helpful_votes})
            </button>
            <div className="flex items-center gap-3">
              <span className="text-[11px] text-[#7B8CA3]">
                {post.view_count} {post.view_count === 1 ? 'view' : 'views'}
              </span>
              {!post.is_mine && onOpenReport && (
                <button
                  onClick={() => onOpenReport({ type: 'post', id: post.id })}
                  className="flex items-center gap-1 hover:text-red-600"
                >
                  <Flag size={13} /> Report
                </button>
              )}
            </div>
          </div>

          {/* Verified Accepted Solution Card */}
          {accepted && (
            <div className="rounded-xl border border-emerald-300 bg-emerald-50/50 p-4 text-xs space-y-2">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-bold text-emerald-900">
                  <CheckCircle2 size={16} className="text-emerald-700" />
                  Accepted Solution
                </span>
                {accepted.expert_label && (
                  <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                    {accepted.expert_label}
                  </span>
                )}
              </div>
              <p className="text-xs leading-relaxed text-[#1E293B] whitespace-pre-line">
                {accepted.body}
              </p>
            </div>
          )}

          {/* Answers & Discussion Feed */}
          <div className="space-y-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#7B8CA3]">
              Answers & Insights ({post.comment_count})
            </h3>
            <CommentList thread={thread} />
          </div>
        </div>

        {/* Drawer Footer: Reply Composer */}
        <div className="border-t border-[#E5E1D8] bg-[#FAF8F4] p-4">
          <CommentComposer thread={thread} />
        </div>
      </div>
    </div>
  );
}
