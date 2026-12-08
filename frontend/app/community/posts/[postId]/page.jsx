'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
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
  AlertTriangle,
  Bookmark,
  Lock,
  Trash2,
  CornerDownRight,
  Users,
  Pencil,
} from 'lucide-react';
import CommunityHeader from '../../components/community-header';
import ComposeModal from '../../components/compose-modal';
import PollWidget from '../../components/poll-widget';
import { api, fileFieldErrors } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { buildCommentTree, mapPost, mapComment, mapPoll, viewerFromUser } from '../../community-api';

export default function SinglePostThreadPage() {
  const params = useParams();
  const router = useRouter();
  const postId = params?.postId;

  const { user, loading: authLoading } = useAuth();
  const viewer = useMemo(() => viewerFromUser(user, 'global'), [user]);

  const [post, setPost] = useState(null);
  const [postError, setPostError] = useState(null); // {status, message}
  const [editingPostOpen, setEditingPostOpen] = useState(false);
  const [editingCommentId, setEditingCommentId] = useState(null);
  const [editCommentBody, setEditCommentBody] = useState('');
  const [editCommentBusy, setEditCommentBusy] = useState(false);
  const [replyingTo, setReplyingTo] = useState(null);
  const [participants, setParticipants] = useState([]);
  const [showParticipants, setShowParticipants] = useState(false);
  const [postLoading, setPostLoading] = useState(true);
  const [comments, setComments] = useState([]);
  const [commentsLoading, setCommentsLoading] = useState(true);
  const [commentsError, setCommentsError] = useState(null);
  const [mySpaceRole, setMySpaceRole] = useState(null);

  const [newAnswerText, setNewAnswerText] = useState('');
  const [answerError, setAnswerError] = useState('');
  const [answerFieldErrors, setAnswerFieldErrors] = useState({});
  const [answerSubmitting, setAnswerSubmitting] = useState(false);
  const [toastMessage, setToastMessage] = useState('');

  const showToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(''), 2700);
  };

  const loadPost = useCallback(async () => {
    if (!postId) return;
    setPostLoading(true);
    setPostError(null);
    try {
      const data = await api.community.getPost(postId);
      setPost(mapPost(data));
    } catch (err) {
      setPostError({
        status: err?.status || 0,
        message: err?.message || 'Could not load the thread.',
      });
    } finally {
      setPostLoading(false);
    }
  }, [postId]);

  const loadComments = useCallback(async () => {
    if (!postId) return;
    setCommentsLoading(true);
    setCommentsError(null);
    try {
      const collected = [];
      let cursor;
      for (let page = 0; page < 10; page += 1) {
        const out = await api.community.listComments(postId, { limit: 100, cursor });
        collected.push(...out.items.map(mapComment));
        if (!out.has_more || !out.next_cursor) break;
        cursor = out.next_cursor;
      }
      setComments(collected);
    } catch (err) {
      setCommentsError(err?.message || 'Could not load the answers.');
    } finally {
      setCommentsLoading(false);
    }
  }, [postId]);

  useEffect(() => {
    if (!user) return;
    loadPost();
    loadComments();
    // Deduplicated view ping — fire and forget.
    if (postId) api.community.recordView(postId).catch(() => {});
  }, [user, postId, loadPost, loadComments]);

  // Poll for new replies every 12s while an active Discussion room is open.
  useEffect(() => {
    if (!user || !postId || post?.type !== 'Discussion') return undefined;
    const id = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        api.community
          .listComments(postId, { limit: 100 })
          .then((out) => setComments(out.items.map(mapComment)))
          .catch(() => {});
      }
    }, 12000);
    return () => clearInterval(id);
  }, [user, postId, post?.type]);

  // The viewer's role in the post's space decides moderator powers (accept).
  useEffect(() => {
    if (!post?.spaceSlug || !user) return;
    let cancelled = false;
    api.community
      .getSpace(post.spaceSlug)
      .then((s) => {
        if (!cancelled) setMySpaceRole(s.my_role_in_space || null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [post?.spaceSlug, user]);

  const isAuthor = Boolean(post?.author?.id && post.author.id === viewer?.id);
  const isAdmin = Boolean(viewer?.roles?.includes('admin'));
  const isModerator = mySpaceRole === 'moderator' || mySpaceRole === 'host';
  const canAccept = post?.type === 'Question' && (isAuthor || isAdmin || isModerator);

  // ---------------------------------------------------------------- actions

  const handleToggleHelpfulPost = async () => {
    if (!post) return;
    const was = post.userUpvoted;
    try {
      if (was) await api.community.removePostReaction(post.id, 'helpful');
      else await api.community.addPostReaction(post.id, 'helpful');
    } catch (err) {
      showToast(err?.message || 'Could not record the vote.');
      return;
    }
    setPost((p) => {
      const count = Math.max(0, (p.helpfulVotes ?? 0) + (was ? -1 : 1));
      return { ...p, userUpvoted: !was, isHelpfulByMe: !was, helpfulVotes: count, helpfulCount: count };
    });
    showToast('Vote recorded');
  };

  // Poll vote (10f): one vote per member, final; the server returns the
  // poll with the results now visible.
  const handlePollVote = async (optionId) => {
    if (!post) return;
    try {
      const updated = await api.community.votePoll(post.id, optionId);
      setPost((p) => ({ ...p, pollData: mapPoll(updated) }));
      showToast('Your poll vote has been counted');
    } catch (err) {
      showToast(err?.message || 'Could not record the poll vote.');
    }
  };

  const handleToggleBookmark = async () => {
    if (!post) return;
    const was = post.userBookmarked;
    try {
      if (was) await api.community.removeBookmark(post.id);
      else await api.community.addBookmark(post.id);
    } catch (err) {
      showToast(err?.message || 'Could not update the bookmark.');
      return;
    }
    setPost((p) => ({ ...p, userBookmarked: !was, isSavedByMe: !was }));
    showToast(was ? 'Bookmark removed' : 'Saved to your bookmarks');
  };

  const handleToggleHelpfulAnswer = async (ansId) => {
    const target = comments.find((c) => c.id === ansId);
    if (!target) return;
    const was = target.userUpvoted;
    try {
      if (was) await api.community.removeCommentReaction(ansId, 'helpful');
      else await api.community.addCommentReaction(ansId, 'helpful');
    } catch (err) {
      showToast(err?.message || 'Could not record the vote.');
      return;
    }
    setComments((prev) =>
      prev.map((c) => {
        if (c.id !== ansId) return c;
        const count = Math.max(0, (c.helpfulVotes ?? 0) + (was ? -1 : 1));
        return { ...c, userUpvoted: !was, isUpvotedByMe: !was, helpfulVotes: count, helpfulCount: count };
      })
    );
    showToast('Answer vote updated');
  };

  const handleToggleAcceptAnswer = async (ansId) => {
    if (!post) return;
    try {
      const updated =
        post.acceptedAnswerId === ansId
          ? await api.community.clearAcceptedAnswer(post.id)
          : await api.community.acceptAnswer(post.id, ansId);
      const acceptedId = updated.accepted_comment_id || null;
      setPost((p) => ({ ...p, acceptedAnswerId: acceptedId, hasAcceptedAnswer: Boolean(acceptedId) }));
      setComments((prev) => prev.map((c) => ({ ...c, isAccepted: c.id === acceptedId })));
      showToast(acceptedId ? 'Marked as Accepted Solution' : 'Removed accepted solution mark');
    } catch (err) {
      showToast(err?.message || 'Could not update the accepted solution.');
    }
  };

  const handleToggleJoinDiscussion = async () => {
    if (!post) return;
    const wasJoined = Boolean(post.isJoinedDiscussion);
    try {
      const updated = wasJoined
        ? await api.community.leaveDiscussion(post.id)
        : await api.community.joinDiscussion(post.id);
      setPost((p) =>
        p
          ? {
              ...p,
              isJoinedDiscussion: Boolean(updated.is_joined),
              participantCount: updated.participant_count ?? p.participantCount ?? 0,
            }
          : p
      );
      if (showParticipants) {
        api.community
          .listParticipants(post.id, { limit: 20 })
          .then((res) => setParticipants(res.items || []))
          .catch(() => {});
      }
      showToast(updated.is_joined ? 'Joined topic discussion' : 'Left topic discussion');
    } catch (err) {
      showToast(err?.message || 'Could not update topic membership.');
    }
  };

  const handleToggleParticipants = async () => {
    if (!post) return;
    const next = !showParticipants;
    setShowParticipants(next);
    if (next) {
      try {
        const res = await api.community.listParticipants(post.id, { limit: 20 });
        setParticipants(res.items || []);
      } catch {
        setParticipants([]);
      }
    }
  };

  const handleAddAnswer = async (e) => {
    e.preventDefault();
    if (!newAnswerText.trim() || answerSubmitting || !post) return;
    setAnswerSubmitting(true);
    setAnswerError('');
    setAnswerFieldErrors({});
    try {
      const created = await api.community.createComment(post.id, {
        author_role: viewer.roleKey,
        body: newAnswerText.trim(),
        ...(replyingTo?.id ? { parent_id: replyingTo.id } : {}),
      });
      setComments((prev) => [...prev, mapComment(created)]);
      setPost((p) => ({ ...p, commentsCount: (p.commentsCount ?? 0) + 1, isUnanswered: false }));
      setNewAnswerText('');
      setReplyingTo(null);
      showToast(post.type === 'Discussion' ? 'Reply posted to discussion!' : 'Your answer has been published!');
    } catch (err) {
      setAnswerError(err?.message || 'Could not publish the reply.');
      setAnswerFieldErrors(fileFieldErrors(err));
    } finally {
      setAnswerSubmitting(false);
    }
  };

  const handleDeletePost = async () => {
    if (!post) return;
    if (typeof window !== 'undefined' && !window.confirm('Delete this post? It will disappear from the community.')) {
      return;
    }
    try {
      await api.community.deletePost(post.id);
      showToast('Post deleted');
      router.push('/community');
    } catch (err) {
      showToast(err?.message || 'Could not delete the post.');
    }
  };

  const handleSaveEditedPost = async (formData) => {
    if (!post) return;
    const updated = await api.community.updatePost(post.id, {
      title: formData.title,
      content: formData.content,
      tags: formData.tags || [],
    });
    const mapped = mapPost(updated);
    setPost((prev) => (prev ? { ...prev, ...mapped } : mapped));
    setEditingPostOpen(false);
    showToast('Post updated');
  };

  const handleSaveCommentEdit = async (commentId) => {
    if (!editCommentBody.trim() || editCommentBusy) return;
    setEditCommentBusy(true);
    try {
      const updated = await api.community.updateComment(commentId, {
        body: editCommentBody.trim(),
      });
      const mapped = mapComment(updated);
      setComments((prev) => prev.map((c) => (c.id === commentId ? mapped : c)));
      setEditingCommentId(null);
      setEditCommentBody('');
      showToast('Comment updated');
    } catch (err) {
      showToast(err?.message || 'Could not update the comment.');
    } finally {
      setEditCommentBusy(false);
    }
  };

  const handleDeleteComment = async (commentId) => {
    if (
      typeof window !== 'undefined' &&
      !window.confirm('Delete this comment? This cannot be undone.')
    ) {
      return;
    }
    try {
      await api.community.deleteComment(commentId);
      setComments((prev) => prev.filter((c) => c.id !== commentId));
      setPost((p) =>
        p
          ? {
              ...p,
              commentsCount: Math.max(0, (p.commentsCount ?? 1) - 1),
              acceptedAnswerId: p.acceptedAnswerId === commentId ? null : p.acceptedAnswerId,
              hasAcceptedAnswer:
                p.acceptedAnswerId === commentId ? false : p.hasAcceptedAnswer,
            }
          : p
      );
      showToast('Comment deleted');
    } catch (err) {
      showToast(err?.message || 'Could not delete the comment.');
    }
  };

  // ------------------------------------------------------------------ views

  const acceptedAnswer = comments.find((a) => a.id === post?.acceptedAnswerId) || null;

  const pageFrame = (children) => (
    <div className="min-h-screen bg-[#FAF8F4] text-[#0F1B2D]">
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 rounded-xl bg-[#0F1B2D] text-[#FAF8F4] px-4 py-3 text-xs font-semibold shadow-2xl border border-[#B8955A] flex items-center gap-2">
          <CheckCircle2 size={16} className="text-[#B8955A]" />
          <span>{toastMessage}</span>
        </div>
      )}
      <CommunityHeader
        activePersona={viewer}
        onOpenCompose={() => router.push('/community')}
        searchQuery=""
        onSearchChange={() => {}}
      />
      <main className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8 py-8">{children}</main>
    </div>
  );

  if (authLoading || (user && postLoading)) {
    return pageFrame(
      <div className="space-y-4" aria-label="Loading thread">
        <div className="h-8 w-56 animate-pulse rounded bg-[#F2EFE9]" />
        <div className="h-64 animate-pulse rounded-2xl bg-[#F2EFE9]" />
        <div className="h-32 animate-pulse rounded-2xl bg-[#F2EFE9]" />
      </div>
    );
  }

  if (!user) {
    return pageFrame(
      <div className="mx-auto mt-10 max-w-md rounded-xl border border-[#E5E1D8] bg-white p-6 text-center shadow-sm">
        <h2 className="font-serif text-lg font-bold text-[#0F1B2D]">Sign in to read this thread</h2>
        <p className="mt-2 text-xs text-[#5A6E85]">Community threads are only visible to members.</p>
        <Link
          href="/login"
          className="mt-4 inline-block rounded-lg bg-[#0F1B2D] px-5 py-2 text-xs font-bold text-white hover:bg-[#1C2B42] transition"
        >
          Sign in
        </Link>
      </div>
    );
  }

  if (postError || !post) {
    const notFound = postError?.status === 404;
    return pageFrame(
      <div className="mx-auto mt-10 max-w-md rounded-xl border border-[#E5E1D8] bg-white p-6 text-center shadow-sm">
        <h2 className="font-serif text-lg font-bold text-[#0F1B2D]">
          {notFound ? 'Thread not found' : 'Could not load the thread'}
        </h2>
        <p className="mt-2 text-xs text-[#5A6E85]">
          {notFound
            ? 'This post does not exist, was removed, or lives in a lounge your roles cannot enter.'
            : postError?.message}
        </p>
        <div className="mt-4 flex items-center justify-center gap-2">
          {!notFound && (
            <button
              onClick={loadPost}
              className="rounded-lg border border-[#E5E1D8] px-4 py-2 text-xs font-semibold text-[#0F1B2D] hover:bg-[#FAF8F4]"
            >
              Try again
            </button>
          )}
          <Link
            href="/community"
            className="rounded-lg bg-[#0F1B2D] px-4 py-2 text-xs font-bold text-white hover:bg-[#1C2B42] transition"
          >
            Back to Community
          </Link>
        </div>
      </div>
    );
  }

  return pageFrame(
    <>
      {/* Navigation Breadcrumb */}
      <div className="flex items-center justify-between text-xs text-[#64748B] mb-5">
        <div className="flex items-center gap-2">
          <Link href="/community" className="hover:text-[#0F1B2D]">Community</Link>
          <span>/</span>
          <Link href="/community" className="hover:text-[#0F1B2D]">
            #{post.spaceName}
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

      {/* Flagged Status Banner (status=flagged stays visible pending review) */}
      {post.isFlagged && (
        <div className="mb-6 rounded-xl border border-amber-300 bg-amber-50/80 p-4 text-xs text-amber-900 flex items-start gap-2.5">
          <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">Trust & Safety Notice</p>
            <p className="text-[11px] leading-snug">
              This discussion has been reported and is pending moderation review.
            </p>
          </div>
        </div>
      )}

      {/* Hidden/removed banner — only the author (or a moderator) ever
          receives these statuses; everyone else gets a 404 (10h, D5). */}
      {post.isRemoved && (
        <div className="mb-6 rounded-xl border border-red-300 bg-red-50/80 p-4 text-xs text-red-900 flex items-start gap-2.5">
          <AlertTriangle size={16} className="text-red-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold">
              {post.status === 'removed'
                ? 'Removed by moderators'
                : 'Hidden pending moderation'}
            </p>
            <p className="text-[11px] leading-snug">
              {post.status === 'removed'
                ? `Only you can still see this post. Reason: ${
                    post.removedReason || 'violates community guidelines'
                  }`
                : 'Only you can still see this post while moderators review it.'}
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
                  {post.author?.avatar || 'CM'}
                </span>
                <div>
                  <div className="flex items-center gap-1.5">
                    {post.author?.id ? (
                      <Link
                        href={`/community/profile/${post.author.id}`}
                        className="font-bold text-sm text-[#0F1B2D] hover:underline"
                      >
                        {post.author?.name}
                      </Link>
                    ) : (
                      <span className="font-bold text-sm text-[#0F1B2D]">{post.author?.name}</span>
                    )}
                    {post.author?.verified && (
                      <CheckCircle2 size={13} className="text-[#B8955A]" title="Verified" />
                    )}
                  </div>
                  <span className="text-xs text-[#64748B] block">
                    {[post.author?.role, post.author?.organization].filter(Boolean).join(' • ')}
                    {post.timestamp ? ` • ${post.timestamp}` : ''}
                  </span>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {post.isPinned && (
                  <span className="rounded bg-[#B8955A]/15 border border-[#B8955A]/40 px-2 py-0.5 text-[10px] font-semibold text-[#8C6D37]">
                    Pinned
                  </span>
                )}
                {post.isLocked && (
                  <span className="flex items-center gap-1 rounded bg-[#F2EFE9] px-2 py-0.5 text-[10px] font-semibold text-[#7B8CA3]">
                    <Lock size={10} /> Locked
                  </span>
                )}
                <span className="rounded bg-[#FAF8F4] border border-[#E5E1D8] px-2.5 py-0.5 text-[11px] font-semibold text-[#0F1B2D]">
                  {post.type}
                </span>
                {post.stageBadge && (
                  <span className="rounded bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-medium text-amber-800">
                    {post.stageBadge}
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
            </div>

            {/* Poll (10f) */}
            {post.pollData && (
              <PollWidget poll={post.pollData} onVote={handlePollVote} />
            )}

            {/* Tags */}
            <div className="pt-2 flex flex-wrap items-center gap-1.5">
              {(post.tags || []).map((tag) => (
                <span
                  key={tag}
                  className="rounded bg-[#FAF8F4] border border-[#E5E1D8] px-2 py-0.5 text-[10px] font-mono text-[#475569]"
                >
                  #{tag}
                </span>
              ))}
            </div>

            {/* Action Bar */}
            <div className="pt-4 border-t border-[#E5E1D8] flex flex-wrap items-center justify-between gap-2 text-xs text-[#64748B]">
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={handleToggleHelpfulPost}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition ${
                    post.userUpvoted
                      ? 'bg-[#0F1B2D] text-white'
                      : 'bg-[#FAF8F4] text-[#475569] hover:bg-[#E5E1D8]'
                  }`}
                >
                  <ThumbsUp size={13} className={post.userUpvoted ? 'text-[#B8955A]' : ''} />
                  <span>Helpful ({post.helpfulVotes ?? 0})</span>
                </button>

                {post.type === 'Discussion' && (
                  <>
                    <button
                      type="button"
                      onClick={handleToggleJoinDiscussion}
                      className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition ${
                        post.isJoinedDiscussion
                          ? 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                          : 'border border-[#E5E1D8] bg-white text-[#0F1B2D] hover:bg-[#FAF8F4]'
                      }`}
                    >
                      <Users size={13} />
                      <span>
                        {post.isJoinedDiscussion ? 'Joined Topic' : 'Join Discussion'} (
                        {post.participantCount ?? 0})
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={handleToggleParticipants}
                      className="text-[11px] font-semibold text-[#5A6E85] hover:text-[#0F1B2D] underline"
                    >
                      {showParticipants ? 'Hide members' : 'View members'}
                    </button>
                  </>
                )}

                {isAuthor && post.canEdit && (
                  <button
                    type="button"
                    onClick={() => setEditingPostOpen(true)}
                    className="flex items-center gap-1 rounded-lg border border-[#E5E1D8] px-2.5 py-1.5 text-[11px] font-semibold text-[#0F1B2D] hover:bg-[#FAF8F4]"
                  >
                    <Pencil size={12} />
                    Edit
                  </button>
                )}

                {isAuthor && (
                  <button
                    type="button"
                    onClick={handleDeletePost}
                    className="flex items-center gap-1 rounded-lg border border-[#E5E1D8] px-2.5 py-1.5 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                  >
                    <Trash2 size={12} />
                    Delete
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleToggleBookmark}
                  className={`p-1.5 transition ${
                    post.userBookmarked ? 'text-[#B8955A]' : 'text-[#94A3B8] hover:text-[#0F1B2D]'
                  }`}
                  title={post.userBookmarked ? 'Remove bookmark' : 'Bookmark'}
                >
                  <Bookmark size={15} className={post.userBookmarked ? 'fill-current' : ''} />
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
              </div>
            </div>
            {post.type === 'Discussion' && showParticipants && (
              <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 text-xs">
                <p className="font-bold text-[#0F1B2D] mb-2">
                  Topic Participants ({post.participantCount ?? 0})
                </p>
                {participants.length === 0 ? (
                  <p className="text-[11px] text-[#7B8CA3]">No members have joined this topic yet.</p>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {participants.map((p) => (
                      <Link
                        key={p.user.id}
                        href={`/community/profile/${p.user.id}`}
                        className="inline-flex items-center gap-1.5 rounded-full border border-[#E5E1D8] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0F1B2D] hover:border-[#0F1B2D]"
                      >
                        {p.user.display_name}
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            )}
          </article>

          {/* Accepted Answer Highlight */}
          {acceptedAnswer && (
            <div className="rounded-2xl border-2 border-emerald-400 bg-emerald-50/60 p-5 space-y-2.5 shadow-xs">
              <div className="flex items-center justify-between text-xs">
                <div className="flex items-center gap-1.5 font-bold text-emerald-900">
                  <CheckCircle2 size={16} className="text-emerald-600" />
                  <span>Official Accepted Solution</span>
                </div>
                {acceptedAnswer.expertBadge && (
                  <span className="rounded-full bg-white border border-emerald-300 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-900">
                    {acceptedAnswer.expertBadge}
                  </span>
                )}
              </div>

              <div className="text-xs text-[#0F1B2D] leading-relaxed whitespace-pre-line">
                {acceptedAnswer.content}
              </div>

              <div className="pt-2 border-t border-emerald-200 text-[11px] text-emerald-800 flex items-center justify-between">
                <span>Answered by {acceptedAnswer.author?.name}</span>
                <span>{acceptedAnswer.helpfulVotes ?? 0} helpful votes</span>
              </div>
            </div>
          )}

          {/* All Answers Feed */}
          <div className="space-y-4">
            <h2 className="font-serif text-lg font-bold text-[#0F1B2D] flex items-center justify-between">
              <span>
                {post.type === 'Discussion'
                  ? `Topic Discussion (${comments.length})`
                  : `All Answers & Discussion (${comments.length})`}
              </span>
              <span className="text-xs font-normal text-[#64748B]">Oldest first</span>
            </h2>

            {commentsLoading ? (
              <div className="space-y-3" aria-label="Loading answers">
                {[0, 1].map((i) => (
                  <div key={i} className="h-24 animate-pulse rounded-xl bg-[#F2EFE9]" />
                ))}
              </div>
            ) : commentsError ? (
              <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-xs text-red-800">
                <p>{commentsError}</p>
                <button onClick={loadComments} className="mt-1.5 font-semibold underline">
                  Try again
                </button>
              </div>
            ) : comments.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[#E5E1D8] bg-white p-6 text-center text-xs text-[#7B8CA3]">
                {post.type === 'Discussion'
                  ? 'No messages yet. Join the topic and start the discussion below!'
                  : 'No answers yet. Share your experience below to help this member!'}
              </div>
            ) : (
              (() => {
                const renderNode = (ans, depth = 0) => {
                  const isAccepted = post.acceptedAnswerId === ans.id;
                  return (
                    <div
                      key={ans.id}
                      className={depth > 0 ? 'ml-6 border-l-2 border-[#E5E1D8] pl-3 mt-3' : ''}
                    >
                      <div
                        className={`rounded-xl border p-4 space-y-3 bg-white ${
                          isAccepted ? 'border-emerald-300 bg-emerald-50/20' : 'border-[#E5E1D8]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="flex items-center gap-2.5">
                            <span className="grid h-8 w-8 place-items-center rounded-full bg-[#0F1B2D] text-xs font-bold text-white">
                              {ans.author?.avatar || 'CM'}
                            </span>
                            <div>
                              <div className="flex items-center gap-1.5">
                                {ans.author?.id ? (
                                  <Link
                                    href={`/community/profile/${ans.author.id}`}
                                    className="font-bold text-xs text-[#0F1B2D] hover:underline"
                                  >
                                    {ans.author?.name}
                                  </Link>
                                ) : (
                                  <span className="font-bold text-xs text-[#0F1B2D]">
                                    {ans.author?.name}
                                  </span>
                                )}
                                {ans.author?.verified && (
                                  <CheckCircle2 size={12} className="text-[#B8955A]" />
                                )}
                              </div>
                              <span className="text-[10px] text-[#64748B]">
                                {[ans.author?.role, ans.timestamp].filter(Boolean).join(' • ')}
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
                                onClick={() => handleToggleAcceptAnswer(ans.id)}
                                className="text-[11px] font-semibold text-[#B8955A] hover:underline"
                              >
                                {isAccepted ? 'Unmark' : 'Mark as Accepted'}
                              </button>
                            )}
                          </div>
                        </div>

                        {ans.expertBadge && (
                          <div className="rounded bg-white border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 w-fit">
                            {ans.expertBadge}
                          </div>
                        )}

                        {editingCommentId === ans.id ? (
                          <div className="space-y-2">
                            <textarea
                              rows={3}
                              value={editCommentBody}
                              onChange={(e) => setEditCommentBody(e.target.value)}
                              className="w-full rounded-lg border border-[#E5E1D8] p-2.5 text-xs text-[#0F1B2D] focus:border-[#0F1B2D] focus:outline-none"
                            />
                            <div className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCommentId(null);
                                  setEditCommentBody('');
                                }}
                                className="rounded-md border border-[#E5E1D8] px-2.5 py-1 text-[11px] font-semibold text-[#5A6E85]"
                              >
                                Cancel
                              </button>
                              <button
                                type="button"
                                disabled={!editCommentBody.trim() || editCommentBusy}
                                onClick={() => handleSaveCommentEdit(ans.id)}
                                className="rounded-md bg-[#0F1B2D] px-3 py-1 text-[11px] font-semibold text-white disabled:opacity-40"
                              >
                                {editCommentBusy ? 'Saving…' : 'Save'}
                              </button>
                            </div>
                          </div>
                        ) : (
                          <div className="text-xs text-[#1E293B] leading-relaxed whitespace-pre-line">
                            {ans.content}
                          </div>
                        )}

                        <div className="pt-2 border-t border-[#E5E1D8] flex items-center justify-between text-xs text-[#64748B]">
                          <button
                            type="button"
                            onClick={() => handleToggleHelpfulAnswer(ans.id)}
                            className={`flex items-center gap-1.5 rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                              ans.userUpvoted
                                ? 'bg-[#0F1B2D] text-white'
                                : 'bg-[#FAF8F4] text-[#475569] hover:bg-[#E5E1D8]'
                            }`}
                          >
                            <ThumbsUp size={12} />
                            <span>Helpful ({ans.helpfulVotes ?? 0})</span>
                          </button>
                          <div className="flex items-center gap-3">
                            {ans.canEdit && !post.isLocked && editingCommentId !== ans.id && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingCommentId(ans.id);
                                  setEditCommentBody(ans.content || '');
                                }}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#5A6E85] hover:text-[#0F1B2D]"
                              >
                                <Pencil size={11} /> Edit
                              </button>
                            )}
                            {ans.author?.id && ans.author.id === viewer?.id && (
                              <button
                                type="button"
                                onClick={() => handleDeleteComment(ans.id)}
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#7B8CA3] hover:text-red-600"
                              >
                                <Trash2 size={11} /> Delete
                              </button>
                            )}
                            {!post.isLocked && (
                              <button
                                type="button"
                                onClick={() =>
                                  setReplyingTo({ id: ans.id, name: ans.author?.name || 'Member' })
                                }
                                className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#5A6E85] hover:text-[#0F1B2D]"
                              >
                                <CornerDownRight size={11} /> Reply
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                      {(ans.replies || []).map((child) => renderNode(child, depth + 1))}
                    </div>
                  );
                };
                return buildCommentTree(comments).map((root) => renderNode(root, 0));
              })()
            )}
          </div>

          {/* Answer Composer */}
          {post.isLocked ? (
            <div className="rounded-2xl border border-[#E5E1D8] bg-white p-5 text-center text-xs text-[#7B8CA3]">
              <Lock size={14} className="mr-1 inline-block" />
              This thread is locked by a moderator. New answers are disabled.
            </div>
          ) : (
            <form onSubmit={handleAddAnswer} className="rounded-2xl border border-[#E5E1D8] bg-white p-5 space-y-3 shadow-xs">
              {replyingTo && (
                <div className="flex items-center justify-between rounded-md bg-[#FAF8F4] px-3 py-1.5 text-[11px] text-[#5A6E85] border border-[#E5E1D8]">
                  <span>
                    Replying to <strong className="text-[#0F1B2D]">{replyingTo.name}</strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => setReplyingTo(null)}
                    className="text-[#7B8CA3] hover:text-[#0F1B2D]"
                  >
                    Cancel
                  </button>
                </div>
              )}
              <label className="block text-xs font-bold text-[#0F1B2D] uppercase tracking-wider">
                {post.type === 'Discussion'
                  ? `Discuss as ${viewer?.name} (${viewer?.role})`
                  : `Your Answer as ${viewer?.name} (${viewer?.role})`}
              </label>
              <textarea
                rows={4}
                value={newAnswerText}
                onChange={(e) => setNewAnswerText(e.target.value)}
                placeholder="Share your technical experience, reference legal circulars, or provide step-by-step guidance..."
                className="w-full rounded-lg border border-[#E5E1D8] p-3 text-xs text-[#0F1B2D] outline-none focus:border-[#B8955A] leading-relaxed"
                required
              />
              {(answerFieldErrors.body || answerError) && (
                <p className="text-[11px] text-red-700">
                  {answerFieldErrors.body || answerError}
                </p>
              )}
              <div className="flex items-center justify-between pt-1">
                <span className="text-[11px] text-[#64748B]">
                  Remember: Keep answers professional and constructive.
                </span>
                <button
                  type="submit"
                  disabled={answerSubmitting}
                  className="rounded-lg bg-[#0F1B2D] px-5 py-2 text-xs font-bold text-white hover:bg-[#1C2B42] disabled:opacity-40 shadow-xs flex items-center gap-1.5"
                >
                  <Send size={13} />
                  <span>{answerSubmitting ? 'Posting…' : 'Post Answer'}</span>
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

      {editingPostOpen && viewer && post && (
        <ComposeModal
          activePersona={viewer}
          spaces={[]}
          initialDraft={{
            id: post.id,
            spaceId: post.spaceId,
            spaceName: post.spaceName,
            type: post.type,
            title: post.title,
            content: post.content,
            tags: post.tags || [],
            isAnonymous: post.isAnonymous,
            isPublished: true,
          }}
          onClose={() => setEditingPostOpen(false)}
          onSubmit={handleSaveEditedPost}
        />
      )}
    </>
  );
}
