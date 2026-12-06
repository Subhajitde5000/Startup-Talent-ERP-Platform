'use client';

import React, { useState, useRef, useEffect } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft,
  CheckCircle2,
  ThumbsUp,
  Share2,
  Send,
  Sparkles,
  ChevronRight,
  ShieldCheck,
  Bookmark,
  Lock,
  Flag,
  AlertTriangle,
} from 'lucide-react';
import CommunityHeader from '../../components/community-header';
import ReportModal from '../../components/report-modal';
import PollWidget from '../../components/poll-widget';
import ModeratorMenu from '../../components/moderator-menu';
import { postModeratorActions } from '../../community-actions';
import RoleGuard from '@/components/role-guard';
import { EmptyBlock, ErrorBlock, FieldError, LoadingBlock } from '@/components/async-state';
import {
  COMMUNITY_ROLES,
  POST_TYPE_LABEL,
  ROLE_LABEL,
  authorInitials,
  authorName,
  timeAgo,
} from '../../community-config';
import { canAcceptOn, useCommunityThread } from '../../use-community-thread';
import { useCommunityViewer } from '../../use-community-viewer';

export default function SinglePostThreadPage() {
  return (
    <RoleGuard roles={COMMUNITY_ROLES}>
      <SinglePostThread />
    </RoleGuard>
  );
}

function SinglePostThread() {
  const params = useParams();
  const router = useRouter();
  const postId = params?.postId;
  const { viewer, heldRoles, postAs, setPostAs } = useCommunityViewer('global');

  const [newAnswerText, setNewAnswerText] = useState('');
  const [answerErrors, setAnswerErrors] = useState({});
  const [sending, setSending] = useState(false);
  const [toastMessage, setToastMessage] = useState('');
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const toastTimer = useRef(null);

  const showToast = (msg) => {
    setToastMessage(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMessage(''), 2700);
  };
  useEffect(() => () => clearTimeout(toastTimer.current), []);

  const thread = useCommunityThread(postId, { onToast: showToast });
  const { post, comments } = thread;

  // Submit Answer
  const handleAddAnswer = async (e) => {
    e.preventDefault();
    if (!newAnswerText.trim() || sending) return;
    setSending(true);
    const errors = await thread.addComment(newAnswerText.trim(), postAs);
    setSending(false);
    setAnswerErrors(errors);
    if (Object.keys(errors).length === 0) setNewAnswerText('');
  };

  const accepted = post?.accepted_answer || null;
  const isLocked = Boolean(post?.locked_at);
  const voteBlocked = !post || post.is_mine || isLocked;

  return (
    <div className="min-h-screen bg-[#FAF8F4] text-[#0F1B2D]">
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 rounded-xl bg-[#0F1B2D] text-[#FAF8F4] px-4 py-3 text-xs font-semibold shadow-2xl border border-[#B8955A] flex items-center gap-2">
          <CheckCircle2 size={16} className="text-[#B8955A]" />
          <span>{toastMessage}</span>
        </div>
      )}

      <CommunityHeader
        viewer={viewer}
        heldRoles={heldRoles}
        postAs={postAs}
        onSelectPostAs={setPostAs}
        onOpenCompose={() => router.push('/community')}
      />

      <main className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 py-8">
        {/* Navigation Breadcrumb */}
        <div className="flex items-center justify-between text-xs text-[#64748B] mb-5">
          <div className="flex items-center gap-2">
            <Link href="/community" className="hover:text-[#0F1B2D]">Community</Link>
            <span>/</span>
            <Link href="/community" className="hover:text-[#0F1B2D]">
              #{post?.space.name || '…'}
            </Link>
            <span>/</span>
            <span className="font-semibold text-[#0F1B2D] truncate max-w-[200px]">Thread</span>
          </div>

          <Link
            href="/community"
            className="inline-flex items-center gap-1 font-semibold text-[#0F1B2D] hover:text-[#B8955A]"
          >
            <ArrowLeft size={13} />
            <span>Back to Feed</span>
          </Link>
        </div>

        {thread.status === 'loading' ? (
          <LoadingBlock label="Loading thread…" rows={3} />
        ) : thread.status === 'missing' ? (
          <EmptyBlock
            title="This thread is not available"
            hint="It may have been deleted, or it is in a role lounge you cannot enter."
          >
            <Link
              href="/community"
              className="rounded-lg bg-[#0F1B2D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1C2B42]"
            >
              Back to Community
            </Link>
          </EmptyBlock>
        ) : thread.status === 'error' ? (
          <ErrorBlock title="Could not load this thread" message={thread.error} onRetry={thread.retry} />
        ) : (
          <>
          {/* Flagged Status Banner (10g) / hidden or removed, with the moderator's note (10h) */}
          {(post.status === 'flagged' || post.status === 'hidden' || post.status === 'removed') && (
            <div className="mb-6 rounded-xl border border-amber-300 bg-amber-50/80 p-4 text-xs text-amber-900 flex items-start gap-2.5">
              <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-bold">Trust & Safety Notice</p>
                <p className="text-[11px] leading-snug">
                  {post.status === 'flagged'
                    ? 'This discussion is under review by Trust & Safety. It stays visible while moderators look at it.'
                    : `Moderators ${post.status === 'hidden' ? 'hid' : 'removed'} this post, so only you${
                        post.can_moderate ? ' and the space staff' : ''
                      } can see it.${post.moderation_note ? ` Note: "${post.moderation_note}"` : ''}`}
                </p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Main Thread Content (8 Cols) */}
            <div className="lg:col-span-8 space-y-6">
              {/* Question / Main Post Card */}
              <article className="rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-xs space-y-4">
                {/* Post Meta */}
                <div className="flex items-start justify-between gap-3 pb-3 border-b border-[#E5E1D8]">
                  <div className="flex items-center gap-3">
                    <span className="grid h-10 w-10 shrink-0 place-items-center rounded-full bg-[#0F1B2D] text-xs font-bold text-white">
                      {authorInitials(post.author)}
                    </span>
                    <div>
                      <div className="flex items-center gap-1.5">
                        <span className="font-bold text-sm text-[#0F1B2D]">{authorName(post.author, post.is_mine)}</span>
                        {post.author?.verified && (
                          <CheckCircle2 size={13} className="text-[#B8955A]" title="Verified" />
                        )}
                      </div>
                      <span className="text-xs text-[#64748B] block">
                        {[post.author && (ROLE_LABEL[post.author.role] || post.author.role), post.author?.headline, timeAgo(post.created_at)]
                          .filter(Boolean)
                          .join(' • ')}
                      </span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    {isLocked && (
                      <span className="flex items-center gap-1 rounded bg-[#FAF8F4] border border-[#E5E1D8] px-2 py-0.5 text-[10px] font-medium text-[#5A6E85]">
                        <Lock size={10} /> Locked
                      </span>
                    )}
                    <span className="rounded bg-[#FAF8F4] border border-[#E5E1D8] px-2.5 py-0.5 text-[11px] font-semibold text-[#0F1B2D]">
                      {POST_TYPE_LABEL[post.post_type] || post.post_type}
                    </span>
                    {post.stage_badge && (
                      <span className="rounded bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                        {post.stage_badge}
                      </span>
                    )}
                  </div>
                </div>

                {/* Title & Body */}
                <div>
                  <h1 className="font-serif text-xl sm:text-2xl font-bold text-[#0F1B2D] leading-snug">
                    {post.title}
                  </h1>
                  <div className="mt-4 text-xs text-[#1E293B] leading-relaxed whitespace-pre-line">
                    {post.content}
                  </div>
                  {post.poll && <PollWidget poll={post.poll} onVote={thread.votePoll} onClose={thread.closePoll} />}
                </div>

                {/* Tags */}
                <div className="pt-2 flex flex-wrap items-center gap-1.5">
                  {post.tags.map((tag) => (
                    <span
                      key={tag}
                      className="rounded bg-[#FAF8F4] border border-[#E5E1D8] px-2 py-0.5 text-[10px] font-mono text-[#475569]"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>

                {/* Action Bar */}
                <div className="pt-4 border-t border-[#E5E1D8] flex items-center justify-between text-xs text-[#64748B]">
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      onClick={thread.toggleHelpfulPost}
                      disabled={voteBlocked}
                      title={post.is_mine ? 'You cannot vote on your own post' : isLocked ? 'This thread is locked' : undefined}
                      className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition disabled:cursor-default ${
                        post.is_helpful_by_me
                          ? 'bg-[#0F1B2D] text-white'
                          : 'bg-[#FAF8F4] text-[#475569] hover:bg-[#E5E1D8] disabled:hover:bg-[#FAF8F4]'
                      }`}
                    >
                      <ThumbsUp size={13} className={post.is_helpful_by_me ? 'text-[#B8955A]' : ''} />
                      <span>Helpful ({post.helpful_votes})</span>
                    </button>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={thread.toggleBookmark}
                      className={`p-1.5 ${post.is_bookmarked_by_me ? 'text-[#B8955A]' : 'text-[#94A3B8] hover:text-[#0F1B2D]'}`}
                      title={post.is_bookmarked_by_me ? 'Remove from saved' : 'Save'}
                    >
                      <Bookmark size={15} className={post.is_bookmarked_by_me ? 'fill-current' : ''} />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (typeof window !== 'undefined') {
                          navigator.clipboard?.writeText(window.location.href);
                          showToast('Thread link copied!');
                        }
                      }}
                      className="p-1.5 text-[#94A3B8] hover:text-[#0F1B2D]"
                      title="Share"
                    >
                      <Share2 size={15} />
                    </button>
                    {post.can_moderate && (
                      <ModeratorMenu actions={postModeratorActions(post)} onAction={thread.moderate} />
                    )}
                    {!post.is_mine && (
                      <button
                        type="button"
                        onClick={() => setReportModalOpen(true)}
                        className="p-1.5 text-[#94A3B8] hover:text-rose-600"
                        title="Report"
                      >
                        <Flag size={14} />
                      </button>
                    )}
                  </div>
                </div>
              </article>

              {/* Accepted Answer Highlight */}
              {accepted && (
                <div className="rounded-2xl border-2 border-emerald-400 bg-emerald-50/60 p-5 space-y-2.5 shadow-xs">
                  <div className="flex items-center justify-between text-xs">
                    <div className="flex items-center gap-1.5 font-bold text-emerald-900">
                      <CheckCircle2 size={16} className="text-emerald-600" />
                      <span>Official Accepted Solution</span>
                    </div>
                    {accepted.expert_label && (
                      <span className="rounded-full bg-white border border-emerald-300 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-900">
                        {accepted.expert_label}
                      </span>
                    )}
                  </div>

                  <div className="text-xs text-[#0F1B2D] leading-relaxed whitespace-pre-line">
                    {accepted.body}
                  </div>

                  <div className="pt-2 border-t border-emerald-200 text-[11px] text-emerald-800 flex items-center justify-between">
                    <span>Answered by {authorName(accepted.author, accepted.is_mine)}</span>
                    <span>{accepted.helpful_votes} helpful {accepted.helpful_votes === 1 ? 'vote' : 'votes'}</span>
                  </div>
                </div>
              )}

              {/* All Answers Feed */}
              <div className="space-y-4">
                <h2 className="font-serif text-lg font-bold text-[#0F1B2D] flex items-center justify-between">
                  <span>All Answers & Discussion ({post.comment_count})</span>
                  <span className="text-xs font-normal text-[#64748B]">Oldest first</span>
                </h2>

                {comments.status === 'loading' ? (
                  <LoadingBlock label="Loading answers…" rows={2} />
                ) : comments.status === 'error' ? (
                  <ErrorBlock title="Could not load the answers" message={comments.error} onRetry={thread.retry} />
                ) : comments.items.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-[#E5E1D8] bg-white p-6 text-center text-xs text-[#7B8CA3]">
                    No answers yet. Share your experience below to help this member!
                  </div>
                ) : (
                  comments.items.map((ans) => {
                    const isAccepted = post.accepted_comment_id === ans.id;
                    const canAccept = canAcceptOn(post, ans);
                    const ansVoteBlocked = ans.is_mine || ans.is_deleted || isLocked;

                    return (
                      <div
                        key={ans.id}
                        className={`rounded-xl border p-4 space-y-3 bg-white ${
                          isAccepted ? 'border-emerald-300 bg-emerald-50/20' : 'border-[#E5E1D8]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <span className="grid h-8 w-8 place-items-center rounded-full bg-[#0F1B2D] text-xs font-bold text-white">
                              {ans.is_deleted ? '–' : authorInitials(ans.author)}
                            </span>
                            <div>
                              <div className="flex items-center gap-1.5">
                                <span className="font-bold text-xs text-[#0F1B2D]">
                                  {ans.is_deleted ? 'Deleted' : authorName(ans.author, ans.is_mine)}
                                </span>
                                {ans.author?.verified && (
                                  <CheckCircle2 size={12} className="text-[#B8955A]" />
                                )}
                              </div>
                              <span className="text-[10px] text-[#64748B]">
                                {[ans.author && (ROLE_LABEL[ans.author.role] || ans.author.role), timeAgo(ans.created_at)]
                                  .filter(Boolean)
                                  .join(' • ')}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            {isAccepted && (
                              <span className="rounded bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[10px] font-bold flex items-center gap-1">
                                <CheckCircle2 size={11} /> Accepted
                              </span>
                            )}
                            {canAccept && (
                              <button
                                type="button"
                                onClick={() => thread.toggleAccepted(ans)}
                                className="text-[11px] font-semibold text-[#B8955A] hover:underline"
                              >
                                {isAccepted ? 'Unmark' : 'Mark as Accepted'}
                              </button>
                            )}
                          </div>
                        </div>

                        {ans.expert_label && (
                          <div className="rounded bg-white border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 w-fit">
                            {ans.expert_label}
                          </div>
                        )}

                        <div className="text-xs text-[#1E293B] leading-relaxed whitespace-pre-line">
                          {ans.is_deleted ? 'This answer was deleted.' : ans.body}
                        </div>

                        <div className="pt-2 border-t border-[#E5E1D8] flex items-center justify-between text-xs text-[#64748B]">
                          <button
                            type="button"
                            onClick={() => thread.toggleHelpfulComment(ans)}
                            disabled={ansVoteBlocked}
                            title={ans.is_mine ? 'You cannot vote on your own answer' : undefined}
                            className={`flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-semibold transition disabled:cursor-default ${
                              ans.is_helpful_by_me
                                ? 'bg-[#0F1B2D] text-white'
                                : 'bg-[#FAF8F4] text-[#475569] hover:bg-[#E5E1D8] disabled:hover:bg-[#FAF8F4]'
                            }`}
                          >
                            <ThumbsUp size={12} />
                            <span>Helpful ({ans.helpful_votes})</span>
                          </button>
                          {ans.reply_count > 0 && (
                            <span className="text-[10px] text-[#7B8CA3]">
                              {ans.reply_count} {ans.reply_count === 1 ? 'reply' : 'replies'}
                            </span>
                          )}
                        </div>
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

              {/* Answer Composer */}
              {isLocked ? (
                <div className="rounded-2xl border border-[#E5E1D8] bg-white p-5 text-xs text-[#5A6E85]">
                  This thread is locked. New answers are closed.
                </div>
              ) : (
                <form onSubmit={handleAddAnswer} className="rounded-2xl border border-[#E5E1D8] bg-white p-5 space-y-3 shadow-xs">
                  <label htmlFor="answer-body" className="block text-xs font-bold text-[#0F1B2D] uppercase tracking-wider">
                    Your Answer as {viewer.name} ({viewer.roleLabel})
                  </label>
                  <textarea
                    id="answer-body"
                    rows={4}
                    maxLength={5000}
                    value={newAnswerText}
                    onChange={(e) => setNewAnswerText(e.target.value)}
                    aria-invalid={Boolean(answerErrors.body)}
                    placeholder="Share your technical experience, reference legal circulars, or provide step-by-step guidance..."
                    className="w-full rounded-lg border border-[#E5E1D8] p-3 text-xs text-[#0F1B2D] outline-none focus:border-[#B8955A] leading-relaxed"
                    required
                  />
                  <FieldError>{answerErrors.body || answerErrors.author_role || answerErrors._form}</FieldError>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[11px] text-[#64748B]">
                      Remember: Keep answers professional and constructive.
                    </span>
                    <button
                      type="submit"
                      disabled={sending}
                      className="rounded-lg bg-[#0F1B2D] px-5 py-2 text-xs font-bold text-white hover:bg-[#1C2B42] shadow-xs flex items-center gap-1.5 disabled:opacity-50"
                    >
                      <Send size={13} />
                      <span>{sending ? 'Posting…' : 'Post Answer'}</span>
                    </button>
                  </div>
                </form>
              )}
            </div>

            {/* Right Context Sidebar (4 Cols) */}
            <div className="lg:col-span-4 space-y-5">
              <div className="rounded-xl border border-[#B8955A]/40 bg-gradient-to-br from-[#FAF8F4] to-[#F3EBDD]/50 p-4 shadow-2xs space-y-3">
                <span className="text-[11px] font-bold uppercase tracking-wider text-[#0F1B2D] flex items-center gap-1.5">
                  <Sparkles size={14} className="text-[#B8955A]" />
                  <span>Need Personalized Guidance?</span>
                </span>
                <p className="text-xs text-[#475569] leading-relaxed">
                  Connect 1-on-1 with accredited mentors specializing in Indian startup taxation, venture scaling, and system architecture.
                </p>
                <Link
                  href="/mentor/community"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F1B2D] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#1C2B42] shadow-xs w-full justify-center"
                >
                  <span>Browse Mentor Insights</span>
                  <ChevronRight size={13} />
                </Link>
              </div>

              <div className="rounded-xl border border-[#E5E1D8] bg-white p-4 text-xs text-[#64748B] space-y-2">
                <span className="font-bold text-[#0F1B2D] flex items-center gap-1.5">
                  <ShieldCheck size={14} className="text-[#B8955A]" />
                  <span>Statutory Advice Disclaimer</span>
                </span>
                <p className="text-[11px] leading-relaxed">
                  Discussions and answers in the Community represent peer opinions and operational experiences, not professional legal, tax, or financial advisory.
                </p>
              </div>
            </div>
          </div>
          </>
        )}
      </main>

      {reportModalOpen && post && (
        <ReportModal
          post={post}
          onClose={() => setReportModalOpen(false)}
          onReported={() => {
            setReportModalOpen(false);
            showToast('Report submitted. Flagged for Trust & Safety review.');
          }}
        />
      )}
    </div>
  );
}
