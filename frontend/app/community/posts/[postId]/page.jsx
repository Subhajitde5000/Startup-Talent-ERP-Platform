'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft,
  CheckCircle2,
  AlertCircle,
  ThumbsUp,
  Share2,
  Sparkles,
  ChevronRight,
  ShieldCheck,
  AlertTriangle,
  Bookmark,
  Pencil,
  Trash2,
  Lock,
  Flag,
} from 'lucide-react';
import CommunityHeader from '../../components/community-header';
import ComposeModal from '../../components/compose-modal';
import ReportModal from '../../components/report-modal';
import PollWidget from '../../components/poll-widget';
import { useCommentThread, CommentList, CommentComposer } from '../../components/comment-thread';
import { COMMUNITY_ROLES } from '../../community-shell';
import { useCommunityViewer } from '../../use-community-viewer';
import { authorName, errorMessage, initials, postTypeLabel, roleLabel, timeAgo } from '../../community-format';
import { api } from '@/lib/api/client';
import RoleGuard from '@/components/role-guard';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';

/** One post with its answers, on its own page (Steps 10b-10d), its poll (10f) and Report (10g). */
function PostThread({ postId }) {
  const router = useRouter();
  const { viewer, setActiveRole, bumpViewer } = useCommunityViewer(null);
  const [post, setPost] = useState(null);
  const [space, setSpace] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [editing, setEditing] = useState(false);
  const [reportTarget, setReportTarget] = useState(null);
  const [toast, setToast] = useState(null);

  const showToast = useCallback((msg, tone = 'ok') => {
    setToast({ msg, tone });
    setTimeout(() => setToast(null), 2700);
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    setLoading(true);
    setError(null);
    api.community
      .post(postId, ctrl.signal)
      .then((p) => {
        setPost(p);
        setLoading(false);
        // Kind and anonymity rules of the space, for the answer box.
        return api.community.space(p.space.slug, ctrl.signal).then(setSpace);
      })
      .catch((err) => {
        if (ctrl.signal.aborted) return;
        setError(err);
        setLoading(false);
      });
    return () => ctrl.abort();
  }, [postId, reloadKey]);

  if (loading) {
    return (
      <PageFrame viewer={viewer} onSelectRole={setActiveRole}>
        <LoadingBlock label="Loading the thread" rows={4} />
      </PageFrame>
    );
  }
  if (error || !post) {
    const notFound = error && error.status === 404;
    return (
      <PageFrame viewer={viewer} onSelectRole={setActiveRole}>
        {notFound ? (
          <EmptyBlock
            title="This post is not available"
            hint="It may have been deleted, or it is in a space you cannot open."
          >
            <Link href="/community" className="mt-3 inline-block text-xs font-semibold text-[#B8955A] hover:underline">
              Back to Feed
            </Link>
          </EmptyBlock>
        ) : (
          <ErrorBlock
            title="Could not load this thread"
            message={errorMessage(error)}
            onRetry={() => setReloadKey((k) => k + 1)}
          />
        )}
      </PageFrame>
    );
  }

  return (
    <PageFrame viewer={viewer} onSelectRole={setActiveRole} toast={toast} post={post}>
      <ThreadBody
        post={post}
        space={space}
        viewer={viewer}
        onPostChange={setPost}
        onShowToast={showToast}
        onViewerChange={bumpViewer}
        onEdit={() => setEditing(true)}
        onDeleted={() => router.push('/community')}
        onOpenReport={setReportTarget}
      />
      {editing && viewer && (
        <ComposeModal
          viewer={viewer}
          spaces={[]}
          editPost={post}
          onClose={() => setEditing(false)}
          onSubmit={async (payload) => {
            const updated = await api.community.updatePost(post.id, payload);
            setPost(updated);
            setEditing(false);
            showToast(
              updated.status === 'flagged'
                ? 'Post updated. It is held for a moderator review first.'
                : 'Post updated'
            );
          }}
        />
      )}
      {reportTarget && (
        <ReportModal
          target={reportTarget}
          onClose={() => setReportTarget(null)}
          onReported={() => {
            setReportTarget(null);
            showToast('Report submitted. Trust & Safety will review it.');
          }}
        />
      )}
    </PageFrame>
  );
}

function PageFrame({ viewer, onSelectRole, toast, post, children }) {
  return (
    <div className="min-h-screen bg-[#FAF8F4] text-[#0F1B2D]">
      {toast && (
        <div
          role="status"
          className={`fixed bottom-6 right-6 z-50 rounded-xl px-4 py-3 text-xs font-semibold shadow-2xl border flex items-center gap-2 text-[#FAF8F4] ${
            toast.tone === 'error' ? 'bg-[#B42318] border-[#B42318]' : 'bg-[#0F1B2D] border-[#B8955A]'
          }`}
        >
          {toast.tone === 'error' ? (
            <AlertCircle size={16} className="text-white" />
          ) : (
            <CheckCircle2 size={16} className="text-[#B8955A]" />
          )}
          <span>{toast.msg}</span>
        </div>
      )}

      <CommunityHeader viewer={viewer} onSelectRole={onSelectRole} />

      <main className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 py-8">
        {/* Navigation Breadcrumb */}
        <div className="flex items-center justify-between text-xs text-[#64748B] mb-5">
          <div className="flex items-center gap-2">
            <Link href="/community" className="hover:text-[#0F1B2D]">Community</Link>
            {post && (
              <>
                <span>/</span>
                <Link href="/community" className="hover:text-[#0F1B2D]">
                  #{post.space.name}
                </Link>
              </>
            )}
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

        {children}
      </main>
    </div>
  );
}

function ThreadBody({ post, space, viewer, onPostChange, onShowToast, onViewerChange, onEdit, onDeleted, onOpenReport }) {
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

  const toggle = async (kind) => {
    const on = kind === 'helpful' ? !post.is_helpful_by_me : !post.is_bookmarked_by_me;
    try {
      const state = await api.community.reactPost(post.id, kind, on);
      const fields =
        kind === 'helpful' ? { is_helpful_by_me: state.active } : { is_bookmarked_by_me: state.active };
      if (kind === 'helpful' && typeof state.helpful_votes === 'number') fields.helpful_votes = state.helpful_votes;
      onPostChange((prev) => ({ ...prev, ...fields }));
      onShowToast(kind === 'helpful' ? 'Vote recorded' : state.active ? 'Saved' : 'Removed from saved');
    } catch (err) {
      onShowToast(errorMessage(err), 'error');
    }
  };

  const vote = async (target, optionId) => {
    try {
      const poll = await api.community.votePoll(target.id, optionId);
      onPostChange((prev) => ({ ...prev, poll }));
      onShowToast('Your poll vote has been counted');
    } catch (err) {
      onShowToast(errorMessage(err), 'error');
    }
  };

  const remove = async () => {
    if (typeof window !== 'undefined' && !window.confirm('Delete this post? This cannot be undone.')) return;
    try {
      await api.community.deletePost(post.id);
      onDeleted();
    } catch (err) {
      onShowToast(errorMessage(err), 'error');
    }
  };

  return (
    <>
      {/* Moderation Status Banner */}
      {post.status === 'flagged' && (
        <div className="mb-6 rounded-xl border border-amber-300 bg-amber-50/80 p-4 text-xs text-amber-900 flex items-start gap-2.5">
          <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">Trust & Safety Notice</p>
            <p className="text-[11px] leading-snug">This discussion is under review by the moderation team.</p>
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
                  {anonymous ? '?' : initials(post.author)}
                </span>
                <div>
                  <div className="flex items-center gap-1.5">
                    <span className="font-bold text-sm text-[#0F1B2D]">{authorName(post)}</span>
                    {!anonymous && post.author.verified && (
                      <CheckCircle2 size={13} className="text-[#B8955A]" title="Verified" />
                    )}
                  </div>
                  <span className="text-xs text-[#64748B] block">
                    {anonymous
                      ? timeAgo(post.created_at)
                      : [roleLabel(post.author.role), post.author.headline, timeAgo(post.created_at)]
                          .filter(Boolean)
                          .join(' • ')}
                    {post.edited_at ? ' • edited' : ''}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {post.locked_at && (
                  <span className="flex items-center gap-1 rounded bg-[#F2EFE9] px-2 py-0.5 text-[10px] font-semibold text-[#5A6E85]">
                    <Lock size={10} /> Locked
                  </span>
                )}
                <span className="rounded bg-[#FAF8F4] border border-[#E5E1D8] px-2.5 py-0.5 text-[11px] font-semibold text-[#0F1B2D]">
                  {postTypeLabel(post.post_type)}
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
              {post.poll && <PollWidget post={post} viewer={viewer} onVote={vote} />}
            </div>

            {/* Tags */}
            {post.tags && post.tags.length > 0 && (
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
            )}

            {/* Action Bar */}
            <div className="pt-4 border-t border-[#E5E1D8] flex items-center justify-between text-xs text-[#64748B]">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => toggle('helpful')}
                  disabled={post.is_mine}
                  aria-pressed={post.is_helpful_by_me}
                  title={post.is_mine ? 'You cannot vote on your own post' : 'Helpful'}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition disabled:cursor-not-allowed ${
                    post.is_helpful_by_me
                      ? 'bg-[#0F1B2D] text-white'
                      : 'bg-[#FAF8F4] text-[#475569] hover:bg-[#E5E1D8]'
                  }`}
                >
                  <ThumbsUp size={13} className={post.is_helpful_by_me ? 'text-[#B8955A]' : ''} />
                  <span>Helpful ({post.helpful_votes})</span>
                </button>

                {post.can_edit && (
                  <button
                    type="button"
                    onClick={onEdit}
                    className="flex items-center gap-1 rounded-lg border border-[#E5E1D8] px-2.5 py-1.5 text-[11px] font-semibold text-[#0F1B2D] hover:bg-[#FAF8F4]"
                  >
                    <Pencil size={12} /> Edit
                  </button>
                )}
                {post.is_mine && (
                  <button
                    type="button"
                    onClick={remove}
                    className="flex items-center gap-1 rounded-lg border border-[#E5E1D8] px-2.5 py-1.5 text-[11px] font-semibold text-[#5A6E85] hover:border-red-300 hover:text-red-700"
                  >
                    <Trash2 size={12} /> Delete
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <span className="text-[11px] text-[#94A3B8]">
                  {post.view_count} {post.view_count === 1 ? 'view' : 'views'}
                </span>
                <button
                  type="button"
                  onClick={() => toggle('bookmark')}
                  aria-pressed={post.is_bookmarked_by_me}
                  className={`p-1.5 ${post.is_bookmarked_by_me ? 'text-[#B8955A]' : 'text-[#94A3B8] hover:text-[#0F1B2D]'}`}
                  title={post.is_bookmarked_by_me ? 'Remove bookmark' : 'Bookmark'}
                >
                  <Bookmark size={15} className={post.is_bookmarked_by_me ? 'fill-current' : ''} />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (typeof window !== 'undefined') {
                      navigator.clipboard?.writeText(window.location.href);
                      onShowToast('Thread link copied!');
                    }
                  }}
                  className="p-1.5 text-[#94A3B8] hover:text-[#0F1B2D]"
                  title="Share"
                >
                  <Share2 size={15} />
                </button>
                {!post.is_mine && (
                  <button
                    type="button"
                    onClick={() => onOpenReport({ type: 'post', id: post.id })}
                    className="p-1.5 text-[#94A3B8] hover:text-red-600"
                    title="Report"
                    aria-label="Report this post"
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
                <span>Answered by {authorName(accepted)}</span>
                <span>
                  {accepted.helpful_votes} helpful {accepted.helpful_votes === 1 ? 'vote' : 'votes'}
                </span>
              </div>
            </div>
          )}

          {/* All Answers Feed */}
          <div className="space-y-4">
            <h2 className="font-serif text-lg font-bold text-[#0F1B2D] flex items-center justify-between">
              <span>All Answers & Discussion ({post.comment_count})</span>
              <span className="text-xs font-normal text-[#64748B]">Oldest first</span>
            </h2>
            <CommentList
              thread={thread}
              emptyText="No answers yet. Share your experience below to help this member!"
            />
          </div>

          {/* Answer Composer */}
          <div className="rounded-2xl border border-[#E5E1D8] bg-white p-5 space-y-3 shadow-xs">
            {viewer && (
              <p className="block text-xs font-bold text-[#0F1B2D] uppercase tracking-wider">
                Your Answer as {viewer.name} ({roleLabel(viewer.activeRole)})
              </p>
            )}
            <CommentComposer
              thread={thread}
              rows={4}
              placeholder="Share your technical experience, reference legal circulars, or provide step-by-step guidance..."
            />
            <p className="text-[11px] text-[#64748B]">
              Remember: Keep answers professional and constructive.
            </p>
          </div>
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
  );
}

export default function SinglePostThreadPage() {
  const params = useParams();
  const postId = params?.postId;
  return (
    <RoleGuard roles={COMMUNITY_ROLES}>
      {postId ? <PostThread postId={postId} /> : null}
    </RoleGuard>
  );
}
