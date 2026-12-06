'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import {
  X,
  CheckCircle2,
  ThumbsUp,
  Send,
  Award,
  Check,
  Bookmark,
  ExternalLink,
  Flag,
} from 'lucide-react';
import { ErrorBlock, FieldError, LoadingBlock } from '@/components/async-state';
import { POST_TYPE_LABEL, ROLE_LABEL, authorInitials, authorName, timeAgo } from '../community-config';
import { canAcceptOn, useCommunityThread } from '../use-community-thread';
import PollWidget from './poll-widget';
import ModerationStatusChip from './moderation-status';

export default function ThreadDrawer({
  post: initialPost,
  viewer,
  postAs,
  onClose,
  onPostChange,
  onOpenReport,
  onShowToast,
}) {
  const thread = useCommunityThread(initialPost.id, {
    initialPost,
    onPostChange,
    onToast: onShowToast,
  });
  const { post, comments } = thread;
  const [replyText, setReplyText] = useState('');
  const [replyErrors, setReplyErrors] = useState({});
  const [sending, setSending] = useState(false);

  const handlePostReply = async (e) => {
    e.preventDefault();
    if (!replyText.trim() || sending) return;
    setSending(true);
    const errors = await thread.addComment(replyText.trim(), postAs);
    setSending(false);
    setReplyErrors(errors);
    if (Object.keys(errors).length === 0) setReplyText('');
  };

  const isLocked = Boolean(post?.locked_at);
  const voteBlocked = !post || post.is_mine || isLocked;

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#0F1B2D]/40 backdrop-blur-xs animate-in fade-in">
      <div className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl">
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-[#E5E1D8] px-6 py-4">
          <div className="flex items-center gap-2">
            <span className="rounded bg-[#FAF8F4] px-2 py-0.5 text-xs font-bold text-[#0F1B2D] border border-[#E5E1D8]">
              #{post.space.name}
            </span>
            <span className="text-xs text-[#7B8CA3]">• {POST_TYPE_LABEL[post.post_type] || post.post_type}</span>
            <Link
              href={`/community/posts/${post.id}`}
              className="ml-1 text-[#7B8CA3] hover:text-[#0F1B2D]"
              title="Open the full thread"
            >
              <ExternalLink size={13} />
            </Link>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#7B8CA3] hover:bg-[#FAF8F4] hover:text-[#0F1B2D]"
          >
            <X size={20} />
          </button>
        </div>

        {/* Drawer Body (Scrollable) */}
        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {thread.status === 'error' || thread.status === 'missing' ? (
            <ErrorBlock title="Could not load this thread" message={thread.error} onRetry={thread.retry} />
          ) : (
            <>
              {/* Post Author & Content */}
              <div>
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#0F1B2D] font-serif font-bold text-white text-xs">
                      {authorInitials(post.author)}
                    </div>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-[#0F1B2D]">
                          {authorName(post.author, post.is_mine)}
                        </span>
                        {post.author?.verified && (
                          <CheckCircle2 size={13} className="text-[#B8955A]" />
                        )}
                        {post.author && (
                          <span className="rounded bg-[#FAF8F4] px-1.5 text-[10px] text-[#5A6E85]">
                            {ROLE_LABEL[post.author.role] || post.author.role}
                          </span>
                        )}
                      </div>
                      {post.author?.headline && (
                        <p className="text-[11px] text-[#7B8CA3]">{post.author.headline}</p>
                      )}
                    </div>
                  </div>
                  <span className="text-[11px] text-[#7B8CA3]">{timeAgo(post.created_at)}</span>
                </div>

                <ModerationStatusChip post={post} className="mt-4" />
                <h1 className="mt-4 font-serif text-lg font-bold text-[#0F1B2D] leading-snug">
                  {post.title}
                </h1>
                <p className="mt-2.5 text-xs leading-relaxed text-[#334155] whitespace-pre-line">
                  {post.content}
                </p>
                {post.poll && <PollWidget poll={post.poll} onVote={thread.votePoll} onClose={thread.closePoll} />}
              </div>

              {/* Action Bar */}
              <div className="flex items-center justify-between border-y border-[#F2EFE9] py-2.5 text-xs text-[#5A6E85]">
                <button
                  onClick={thread.toggleHelpfulPost}
                  disabled={voteBlocked}
                  title={post.is_mine ? 'You cannot vote on your own post' : isLocked ? 'This thread is locked' : undefined}
                  className="flex items-center gap-1.5 font-semibold text-[#0F1B2D] hover:text-[#B8955A] disabled:cursor-default disabled:hover:text-[#0F1B2D]"
                >
                  <ThumbsUp
                    size={14}
                    className={post.is_helpful_by_me ? 'fill-current text-[#B8955A]' : ''}
                  />
                  Helpful ({post.helpful_votes})
                </button>
                <div className="flex items-center gap-3">
                  <button
                    onClick={thread.toggleBookmark}
                    className={`flex items-center gap-1 ${post.is_bookmarked_by_me ? 'text-[#B8955A]' : 'text-[#7B8CA3] hover:text-[#0F1B2D]'}`}
                  >
                    <Bookmark size={13} className={post.is_bookmarked_by_me ? 'fill-current' : ''} />
                    {post.is_bookmarked_by_me ? 'Saved' : 'Save'}
                  </button>
                  {onOpenReport && !post.is_mine && (
                    <button
                      onClick={() => onOpenReport(post)}
                      className="text-[#7B8CA3] hover:text-red-600 flex items-center gap-1"
                    >
                      <Flag size={13} /> Report
                    </button>
                  )}
                </div>
              </div>

              {/* Verified Accepted Solution Card */}
              {post.accepted_answer && (
                <div className="rounded-xl border border-emerald-300 bg-emerald-50/50 p-4 text-xs space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="flex items-center gap-1.5 font-bold text-emerald-900">
                      <CheckCircle2 size={16} className="text-emerald-700" />
                      Accepted Solution
                    </span>
                    {post.accepted_answer.expert_label && (
                      <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                        {post.accepted_answer.expert_label}
                      </span>
                    )}
                  </div>
                  <p className="text-xs leading-relaxed text-[#1E293B] whitespace-pre-line">
                    {post.accepted_answer.body}
                  </p>
                </div>
              )}

              {/* Answers & Discussion Feed */}
              <div className="space-y-4">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#7B8CA3]">
                  Answers & Insights ({post.comment_count})
                </h3>

                {comments.status === 'loading' ? (
                  <LoadingBlock label="Loading answers…" rows={2} />
                ) : comments.status === 'error' ? (
                  <ErrorBlock title="Could not load the answers" message={comments.error} onRetry={thread.retry} />
                ) : comments.items.length === 0 ? (
                  <p className="text-xs text-[#7B8CA3] italic">
                    No answers yet. Share your experience or playbook below!
                  </p>
                ) : (
                  comments.items.map((comm) => {
                    const isAccepted = post.accepted_comment_id === comm.id;
                    const canAccept = canAcceptOn(post, comm);

                    return (
                      <div
                        key={comm.id}
                        className={`rounded-xl border p-4 text-xs transition ${
                          isAccepted
                            ? 'border-emerald-400 bg-emerald-50/20'
                            : 'border-[#E5E1D8] bg-white'
                        }`}
                      >
                        <div className="flex items-start justify-between">
                          <div className="flex items-center gap-2.5">
                            <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#0F1B2D] text-[11px] font-bold text-white">
                              {comm.is_deleted ? '–' : authorInitials(comm.author)}
                            </div>
                            <div>
                              <div className="flex items-center gap-1.5">
                                <span className="font-bold text-[#0F1B2D]">
                                  {comm.is_deleted ? 'Deleted' : authorName(comm.author, comm.is_mine)}
                                </span>
                                {comm.expert_label && (
                                  <span className="flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[9px] font-bold text-[#8C6D37] border border-amber-200">
                                    <Award size={10} /> {comm.expert_label}
                                  </span>
                                )}
                              </div>
                              <span className="text-[10px] text-[#7B8CA3]">
                                {timeAgo(comm.created_at)}
                              </span>
                            </div>
                          </div>

                          {/* Accept Answer CTA (asker or space staff) */}
                          {canAccept && !isAccepted && (
                            <button
                              onClick={() => thread.toggleAccepted(comm)}
                              className="flex items-center gap-1 rounded border border-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-50"
                            >
                              <Check size={11} /> Mark as Accepted
                            </button>
                          )}
                          {canAccept && isAccepted && (
                            <button
                              onClick={() => thread.toggleAccepted(comm)}
                              className="flex items-center gap-1 rounded-full bg-emerald-100 hover:bg-emerald-200 px-2 py-0.5 text-[10px] font-bold text-emerald-800 transition"
                              title="Click to unmark"
                            >
                              <CheckCircle2 size={12} /> Accepted Solution (Click to Unmark)
                            </button>
                          )}
                          {!canAccept && isAccepted && (
                            <span className="flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                              <CheckCircle2 size={12} /> Accepted Solution
                            </span>
                          )}
                        </div>

                        <p className="mt-3 text-xs leading-relaxed text-[#334155] whitespace-pre-line">
                          {comm.is_deleted ? 'This answer was deleted.' : comm.body}
                        </p>
                        {comm.reply_count > 0 && (
                          <p className="mt-2 text-[10px] text-[#7B8CA3]">
                            {comm.reply_count} {comm.reply_count === 1 ? 'reply' : 'replies'}
                          </p>
                        )}
                      </div>
                    );
                  })
                )}
                {comments.next && (
                  <button
                    type="button"
                    onClick={thread.loadMoreComments}
                    disabled={comments.status === 'more'}
                    className="text-xs font-semibold text-[#B8955A] hover:underline disabled:opacity-50"
                  >
                    {comments.status === 'more' ? 'Loading…' : 'Show more answers'}
                  </button>
                )}
                {comments.status === 'ready' && comments.error && (
                  <p className="text-[11px] text-[#B42318]" role="alert">{comments.error}</p>
                )}
              </div>
            </>
          )}
        </div>

        {/* Drawer Footer: Reply Composer */}
        {thread.status === 'ready' && (
          <form onSubmit={handlePostReply} className="border-t border-[#E5E1D8] bg-[#FAF8F4] p-4">
            {isLocked ? (
              <p className="text-xs text-[#5A6E85]">This thread is locked. New answers are closed.</p>
            ) : (
              <>
                <div className="flex items-start gap-2.5">
                  <textarea
                    rows={2}
                    required
                    maxLength={5000}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    aria-invalid={Boolean(replyErrors.body)}
                    placeholder={`Answer as ${viewer.name} (${viewer.roleLabel})...`}
                    className="flex-1 rounded-lg border border-[#E5E1D8] bg-white px-3 py-2 text-xs text-[#0F1B2D] placeholder:text-[#A0AEC0] focus:border-[#0F1B2D] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={sending}
                    className="flex items-center gap-1 rounded-lg bg-[#0F1B2D] px-4 py-2 text-xs font-bold text-white hover:bg-[#1C2B42] transition disabled:opacity-50"
                  >
                    <Send size={13} />
                    <span>{sending ? 'Posting…' : 'Post'}</span>
                  </button>
                </div>
                <FieldError>{replyErrors.body || replyErrors.author_role || replyErrors._form}</FieldError>
              </>
            )}
          </form>
        )}
      </div>
    </div>
  );
}
