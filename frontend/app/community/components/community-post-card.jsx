'use client';

import React from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  ThumbsUp,
  MessageCircle,
  Bookmark,
  Share2,
  Flag,
  Award,
  ChevronRight,
  AlertTriangle,
  Check,
  Trash2,
  Users,
  Pencil,
  ArrowUpRight,
} from 'lucide-react';
import PollWidget from './poll-widget';
import { authorDiscoveryLink } from '../community-api';

export default function CommunityPostCard({
  post,
  activePersona,
  onOpenThread,
  onUpvote,
  onToggleBookmark,
  onToggleJoinDiscussion,
  onSelectTag,
  onEditPost,
  onPollVote,
  onOpenReport,
  onDismissFlag,
  onRemovePost,
  onShowToast,
}) {
  const isPostAuthor = Boolean(post.author?.id && post.author.id === activePersona.id);
  const isAdmin = activePersona.roleKey === 'admin';
  const authorProfileHref = post.author?.id ? `/community/profile/${post.author.id}` : null;
  const discoveryLink = authorDiscoveryLink(post.author, activePersona.roleKey);

  return (
    <article
      className={`rounded-xl border bg-white p-4 sm:p-5 shadow-xs transition hover:border-[#CBD5E1] ${
        post.isFlagged ? 'border-amber-300 ring-1 ring-amber-200' : 'border-[#E5E1D8]'
      }`}
    >
      {/* Moderation Alert Banner if Flagged / in the reported queue */}
      {post.isFlagged && (
        <div className="mb-3.5">
          {isAdmin ? (
            <div className="rounded-lg border border-red-200 bg-red-50/90 p-3 text-xs text-red-900">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-bold">
                  <AlertTriangle size={14} className="text-red-600" />
                  {post.queueMeta
                    ? `Reported: ${post.reportReason}`
                    : 'Flagged by the content scanner'}
                </span>
                <span className="text-[10px] text-red-700">
                  {post.queueMeta
                    ? `Status: ${post.queueMeta.status}`
                    : 'Status: flagged'}
                </span>
              </div>
              {post.reportNotes && (
                <p className="mt-1 text-[11px] text-red-800 italic">
                  &ldquo;{post.reportNotes}&rdquo;
                </p>
              )}
              <div className="mt-2 flex items-center justify-end gap-2 border-t border-red-200/60 pt-2">
                {(!post.queueMeta || post.queueMeta.status !== 'published') && (
                  <button
                    onClick={() => onDismissFlag(post)}
                    className="flex items-center gap-1 rounded border border-red-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0F1B2D] hover:bg-red-50 transition"
                  >
                    <Check size={12} className="text-emerald-600" />
                    Dismiss & restore
                  </button>
                )}
                {(!post.queueMeta || post.queueMeta.status !== 'removed') && (
                  <button
                    onClick={() => onRemovePost(post)}
                    className="flex items-center gap-1 rounded bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700 transition"
                  >
                    <Trash2 size={12} />
                    Remove
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800">
              <AlertTriangle size={12} className="text-amber-600" />
              <span>Under Trust & Safety review.</span>
            </div>
          )}
        </div>
      )}

      {/* Top Header: Author + Meta */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          {authorProfileHref ? (
            <Link
              href={authorProfileHref}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0F1B2D] font-serif font-bold text-white text-xs shadow-xs hover:opacity-90 transition"
            >
              {post.author?.avatar || 'U'}
            </Link>
          ) : (
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0F1B2D] font-serif font-bold text-white text-xs shadow-xs">
              {post.author?.avatar || 'U'}
            </div>
          )}
          <div>
            <div className="flex items-center gap-1.5">
              {authorProfileHref ? (
                <Link
                  href={authorProfileHref}
                  className="text-xs font-bold text-[#0F1B2D] hover:underline"
                >
                  {post.author?.name}
                </Link>
              ) : (
                <span className="text-xs font-bold text-[#0F1B2D]">
                  {post.author?.name}
                </span>
              )}
              {post.author?.verified && (
                <CheckCircle2 size={12} className="text-[#B8955A]" />
              )}
              <span className="rounded bg-[#FAF8F4] px-1.5 py-0.2 text-[9px] font-semibold text-[#5A6E85] border border-[#E5E1D8]">
                {post.author?.role}
              </span>
            </div>
            <div className="flex items-center gap-1.5 text-[10px] text-[#7B8CA3]">
              <span>{post.timestamp || post.createdAt}</span>
              <span>•</span>
              <span className="text-[#B8955A] font-medium">#{post.spaceName}</span>
            </div>
          </div>
        </div>

        {/* Post Type Pill & ERP Deep-Link */}
        <div className="flex items-center gap-2 shrink-0">
          {post.type === 'Looking for' && (
            <Link
              href={activePersona.roleKey === 'jobseeker' ? '/jobseeker/jobs' : '/startup/hiring'}
              className="inline-flex items-center gap-1 rounded-full border border-[#E5E1D8] bg-white px-2.5 py-0.5 text-[10px] font-semibold text-[#0F1B2D] hover:border-[#0F1B2D] transition"
            >
              <span>{activePersona.roleKey === 'jobseeker' ? 'Browse Jobs' : 'Hiring Hub'}</span>
              <ArrowUpRight size={10} />
            </Link>
          )}
          {discoveryLink && (
            <Link
              href={discoveryLink.href}
              className="inline-flex items-center gap-1 rounded-full border border-[#E5E1D8] bg-white px-2.5 py-0.5 text-[10px] font-semibold text-[#0F1B2D] hover:border-[#0F1B2D] transition"
            >
              <span>{discoveryLink.label}</span>
              <ArrowUpRight size={10} />
            </Link>
          )}
          <span className="rounded-full bg-[#FAF8F4] px-2 py-0.5 text-[10px] font-semibold text-[#0F1B2D] border border-[#E5E1D8]">
            {post.type}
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
          {post.content || post.body}
        </p>
      </div>

      {/* Interactive Poll Widget (10f) */}
      {post.pollData && (
        <div className="mt-3">
          <PollWidget
            poll={post.pollData}
            onVote={(optionId) => onPollVote(post.id, optionId)}
          />
        </div>
      )}

      {/* Accepted Solution Highlight Card */}
      {post.acceptedAnswer && (
        <div className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50/50 p-2.5 text-xs">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-bold text-emerald-900 text-[11px]">
              <CheckCircle2 size={13} className="text-emerald-700" />
              <span>Accepted Solution</span>
            </div>
            {post.acceptedAnswer.isExpert && (
              <span className="text-[10px] font-semibold text-emerald-800">
                Verified Expert
              </span>
            )}
          </div>
          <p className="mt-1 text-xs text-[#2D3748] line-clamp-2">
            {post.acceptedAnswer.preview}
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
            <button
              key={tag}
              type="button"
              onClick={() => onSelectTag?.(tag)}
              className="rounded bg-[#FAF8F4] px-1.5 py-0.5 text-[10px] font-medium text-[#5A6E85] border border-[#E5E1D8] hover:border-[#0F1B2D] hover:text-[#0F1B2D] transition"
            >
              #{tag}
            </button>
          ))}
        </div>
      )}

      {/* Action Bar */}
      <div className="mt-3 flex items-center justify-between border-t border-[#F2EFE9] pt-2.5 text-xs text-[#5A6E85]">
        <div className="flex items-center gap-2">
          {/* Helpful Upvote Button */}
          <button
            onClick={() => onUpvote(post.id)}
            className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition ${
              post.userUpvoted
                ? 'bg-[#B8955A]/20 text-[#8C6D37]'
                : 'hover:bg-[#FAF8F4] hover:text-[#0F1B2D]'
            }`}
          >
            <ThumbsUp size={13} className={post.userUpvoted ? 'fill-current' : ''} />
            <span>Helpful ({post.helpfulVotes ?? post.helpfulCount ?? 0})</span>
          </button>

          {/* Comments Button */}
          <button
            onClick={() => onOpenThread(post)}
            className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium hover:bg-[#FAF8F4] hover:text-[#0F1B2D] transition"
          >
            <MessageCircle size={13} />
            <span>
              {post.commentsCount || (post.comments?.length || 0)}{' '}
              {post.type === 'Discussion' ? 'Replies' : 'Answers'}
            </span>
          </button>

          {/* Join Topic Room (Discussion posts) */}
          {post.type === 'Discussion' && onToggleJoinDiscussion && (
            <button
              type="button"
              onClick={() => onToggleJoinDiscussion(post.id)}
              className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                post.isJoinedDiscussion
                  ? 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                  : 'border border-[#E5E1D8] text-[#0F1B2D] hover:bg-[#FAF8F4]'
              }`}
            >
              <Users size={12} />
              <span>
                {post.isJoinedDiscussion ? 'Joined' : 'Join Topic'} ({post.participantCount ?? 0})
              </span>
            </button>
          )}
        </div>

        {/* Right Action Icons: Edit, Bookmark, Share, Flag */}
        <div className="flex items-center gap-1">
          {isPostAuthor && post.canEdit && onEditPost && (
            <button
              type="button"
              onClick={() => onEditPost(post)}
              title="Edit post"
              className="rounded p-1.5 text-[#7B8CA3] hover:text-[#0F1B2D] transition"
            >
              <Pencil size={14} />
            </button>
          )}
          <button
            onClick={() => onToggleBookmark(post.id)}
            title="Bookmark"
            className={`rounded p-1.5 transition ${
              post.userBookmarked
                ? 'text-[#B8955A]'
                : 'text-[#7B8CA3] hover:text-[#0F1B2D]'
            }`}
          >
            <Bookmark size={14} className={post.userBookmarked ? 'fill-current' : ''} />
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

          <button
            onClick={() => onOpenReport(post)}
            title="Report"
            className="rounded p-1.5 text-[#7B8CA3] hover:text-red-600 transition"
          >
            <Flag size={14} />
          </button>
        </div>
      </div>
    </article>
  );
}
