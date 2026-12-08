'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  X,
  CheckCircle2,
  ThumbsUp,
  Flag,
  Send,
  Award,
  Check,
  Lock,
  CornerDownRight,
  Users,
  Pencil,
  Trash2,
} from 'lucide-react';
import { api } from '@/lib/api/client';
import { buildCommentTree, isApiId, mapComment } from '../community-api';

export default function ThreadDrawer({
  post,
  activePersona,
  onClose,
  onUpvotePost,
  onToggleJoinDiscussion,
  onEditPost,
  onOpenReport,
  onShowToast,
}) {
  const [replyText, setReplyText] = useState('');
  const [replyingTo, setReplyingTo] = useState(null);
  const [replyError, setReplyError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [editingCommentId, setEditingCommentId] = useState(null);
  const [editCommentBody, setEditCommentBody] = useState('');
  const [editCommentBusy, setEditCommentBusy] = useState(false);

  // Real posts (UUID ids) load their comments from the API; demo feed
  // records keep the inline comments until Step 10e wires the feed.
  const apiMode = isApiId(post.id);
  const [apiComments, setApiComments] = useState([]);
  const [apiAcceptedId, setApiAcceptedId] = useState(post.acceptedAnswerId || null);
  const [commentsLoading, setCommentsLoading] = useState(apiMode);
  const [commentsError, setCommentsError] = useState(null);

  const loadComments = useCallback(async ({ silent = false } = {}) => {
    if (!apiMode) return;
    if (!silent) {
      setCommentsLoading(true);
      setCommentsError(null);
    }
    try {
      const collected = [];
      let cursor;
      for (let page = 0; page < 10; page += 1) {
        const out = await api.community.listComments(post.id, { limit: 100, cursor });
        collected.push(...out.items.map(mapComment));
        if (!out.has_more || !out.next_cursor) break;
        cursor = out.next_cursor;
      }
      setApiComments(collected);
    } catch (err) {
      if (!silent) setCommentsError(err?.message || 'Could not load the answers.');
    } finally {
      if (!silent) setCommentsLoading(false);
    }
  }, [apiMode, post.id]);

  useEffect(() => {
    loadComments();
  }, [loadComments]);

  // Poll for new replies every 12s while an active Discussion room is open.
  useEffect(() => {
    if (!apiMode || post.type !== 'Discussion') return undefined;
    const id = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        loadComments({ silent: true });
      }
    }, 12000);
    return () => clearInterval(id);
  }, [apiMode, post.type, loadComments]);

  const isDiscussion = post.type === 'Discussion';
  const isAuthor = apiMode
    ? Boolean(post.author?.id && post.author.id === activePersona.id)
    : post.author?.handle === activePersona.handle;
  const isAdmin = (activePersona.roles || []).includes('admin') || activePersona.roleKey === 'admin';
  const canAccept = (isAuthor || isAdmin) && (!apiMode || post.type === 'Question');

  const handlePostReply = async (e) => {
    e.preventDefault();
    if (!replyText.trim() || submitting) return;
    setSubmitting(true);
    setReplyError('');
    try {
      const created = await api.community.createComment(post.id, {
        author_role: activePersona.roleKey,
        body: replyText.trim(),
        ...(replyingTo?.id ? { parent_id: replyingTo.id } : {}),
      });
      setApiComments((prev) => [...prev, mapComment(created)]);
      setReplyText('');
      setReplyingTo(null);
      onShowToast?.(isDiscussion ? 'Reply posted to discussion' : 'Your answer has been published');
    } catch (err) {
      setReplyError(err?.message || 'Could not publish the reply.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAccept = async (commentId) => {
    try {
      const updated =
        apiAcceptedId === commentId
          ? await api.community.clearAcceptedAnswer(post.id)
          : await api.community.acceptAnswer(post.id, commentId);
      setApiAcceptedId(updated.accepted_comment_id || null);
      setApiComments((prev) =>
        prev.map((c) => ({ ...c, isAccepted: c.id === updated.accepted_comment_id }))
      );
      onShowToast?.('Accepted solution updated');
    } catch (err) {
      onShowToast?.(err?.message || 'Could not update the accepted solution.');
    }
  };

  const handleSaveCommentEdit = async (commentId) => {
    if (!editCommentBody.trim() || editCommentBusy) return;
    setEditCommentBusy(true);
    try {
      const updated = await api.community.updateComment(commentId, {
        body: editCommentBody.trim(),
      });
      const mapped = mapComment(updated);
      setApiComments((prev) => prev.map((c) => (c.id === commentId ? mapped : c)));
      setEditingCommentId(null);
      setEditCommentBody('');
      onShowToast?.('Comment updated');
    } catch (err) {
      onShowToast?.(err?.message || 'Could not update the comment.');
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
      setApiComments((prev) => prev.filter((c) => c.id !== commentId));
      if (apiAcceptedId === commentId) setApiAcceptedId(null);
      onShowToast?.('Comment deleted');
    } catch (err) {
      onShowToast?.(err?.message || 'Could not delete the comment.');
    }
  };

  const comments = apiMode ? apiComments : post.comments || post.answers || [];
  const commentTree = buildCommentTree(comments);
  const acceptedId = apiMode ? apiAcceptedId : post.acceptedAnswerId;
  const locked = Boolean(post.isLocked);

  const renderCommentNode = (comm, depth = 0) => {
    const isAccepted = acceptedId === comm.id;
    return (
      <div
        key={comm.id}
        className={depth > 0 ? 'ml-5 border-l-2 border-[#E5E1D8] pl-3 mt-2.5' : ''}
      >
        <div
          className={`rounded-xl border p-4 text-xs transition ${
            isAccepted ? 'border-emerald-400 bg-emerald-50/20' : 'border-[#E5E1D8] bg-white'
          }`}
        >
          <div className="flex items-start justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#0F1B2D] text-[11px] font-bold text-white">
                {comm.author?.avatar || 'U'}
              </div>
              <div>
                <div className="flex items-center gap-1.5">
                  {comm.author?.id ? (
                    <Link
                      href={`/community/profile/${comm.author.id}`}
                      className="font-bold text-[#0F1B2D] hover:underline"
                    >
                      {comm.author?.name}
                    </Link>
                  ) : (
                    <span className="font-bold text-[#0F1B2D]">{comm.author?.name}</span>
                  )}
                  {comm.isExpertAnswer && (
                    <span className="flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[9px] font-bold text-[#8C6D37] border border-amber-200">
                      <Award size={10} /> {comm.expertBadge || 'Expert'}
                    </span>
                  )}
                </div>
                <span className="text-[10px] text-[#7B8CA3]">
                  {comm.timestamp || comm.createdAt}
                </span>
              </div>
            </div>

            {canAccept && !isAccepted && (
              <button
                onClick={() => handleAccept(comm.id)}
                className="flex items-center gap-1 rounded border border-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-50"
              >
                <Check size={11} /> Mark as Accepted
              </button>
            )}
            {canAccept && isAccepted && (
              <button
                onClick={() => handleAccept(comm.id)}
                className="flex items-center gap-1 rounded-full bg-emerald-100 hover:bg-emerald-200 px-2 py-0.5 text-[10px] font-bold text-emerald-800 transition"
                title="Click to unmark"
              >
                <CheckCircle2 size={12} /> Accepted Solution (Click to Unmark)
              </button>
            )}
            {!canAccept && isAccepted && (
              <span className="flex items-center gap-1 rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                <CheckCircle2 size={12} /> Accepted
              </span>
            )}
          </div>

          {editingCommentId === comm.id ? (
            <div className="mt-3 space-y-2">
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
                  onClick={() => handleSaveCommentEdit(comm.id)}
                  className="rounded-md bg-[#0F1B2D] px-3 py-1 text-[11px] font-semibold text-white disabled:opacity-40"
                >
                  {editCommentBusy ? 'Saving…' : 'Save'}
                </button>
              </div>
            </div>
          ) : (
            <p className="mt-3 text-xs leading-relaxed text-[#334155] whitespace-pre-line">
              {comm.content || comm.body}
            </p>
          )}

          {apiMode && editingCommentId !== comm.id && (
            <div className="mt-2.5 flex items-center justify-end gap-3">
              {comm.canEdit && !locked && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingCommentId(comm.id);
                    setEditCommentBody(comm.content || comm.body || '');
                  }}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#5A6E85] hover:text-[#0F1B2D]"
                >
                  <Pencil size={11} /> Edit
                </button>
              )}
              {comm.author?.id && comm.author.id === activePersona.id && (
                <button
                  type="button"
                  onClick={() => handleDeleteComment(comm.id)}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#7B8CA3] hover:text-red-600"
                >
                  <Trash2 size={11} /> Delete
                </button>
              )}
              {!locked && (
                <button
                  type="button"
                  onClick={() => setReplyingTo({ id: comm.id, name: comm.author?.name || 'Member' })}
                  className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#5A6E85] hover:text-[#0F1B2D]"
                >
                  <CornerDownRight size={11} /> Reply
                </button>
              )}
            </div>
          )}
        </div>
        {(comm.replies || []).map((child) => renderCommentNode(child, depth + 1))}
      </div>
    );
  };

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-[#0F1B2D]/40 backdrop-blur-xs animate-in fade-in">
      <div className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl">
        {/* Drawer Header */}
        <div className="flex items-center justify-between border-b border-[#E5E1D8] px-6 py-4">
          <div className="flex items-center gap-2">
            <span className="rounded bg-[#FAF8F4] px-2 py-0.5 text-xs font-bold text-[#0F1B2D] border border-[#E5E1D8]">
              #{post.spaceName}
            </span>
            <span className="text-xs text-[#7B8CA3]">• {post.type}</span>
            {locked && (
              <span className="flex items-center gap-1 rounded bg-[#F2EFE9] px-1.5 py-0.5 text-[10px] font-semibold text-[#7B8CA3]">
                <Lock size={10} /> Locked
              </span>
            )}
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
          {/* Post Author & Content */}
          <div>
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#0F1B2D] font-serif font-bold text-white text-xs">
                  {post.author?.avatar || 'U'}
                </div>
                <div>
                  <div className="flex items-center gap-1.5">
                    {post.author?.id ? (
                      <Link
                        href={`/community/profile/${post.author.id}`}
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
                      <CheckCircle2 size={13} className="text-[#B8955A]" />
                    )}
                    {post.author?.role && (
                      <span className="rounded bg-[#FAF8F4] px-1.5 text-[10px] text-[#5A6E85]">
                        {post.author?.role}
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-[#7B8CA3]">{post.author?.organization}</p>
                </div>
              </div>

            </div>

            <h1 className="mt-4 font-serif text-lg font-bold text-[#0F1B2D] leading-snug">
              {post.title}
            </h1>
            <p className="mt-2.5 text-xs leading-relaxed text-[#334155] whitespace-pre-line">
              {post.content || post.body}
            </p>
          </div>

          {/* Action Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 border-y border-[#F2EFE9] py-2.5 text-xs text-[#5A6E85]">
            <div className="flex items-center gap-3">
              <button
                onClick={() => onUpvotePost(post.id)}
                className="flex items-center gap-1.5 font-semibold text-[#0F1B2D] hover:text-[#B8955A]"
              >
                <ThumbsUp
                  size={14}
                  className={post.userUpvoted ? 'fill-current text-[#B8955A]' : ''}
                />
                Helpful ({post.helpfulVotes ?? post.helpfulCount ?? 0})
              </button>
              {isDiscussion && onToggleJoinDiscussion && (
                <button
                  type="button"
                  onClick={() => onToggleJoinDiscussion(post.id)}
                  className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                    post.isJoinedDiscussion
                      ? 'bg-indigo-50 text-indigo-800 border border-indigo-200'
                      : 'border border-[#E5E1D8] text-[#0F1B2D] hover:bg-[#FAF8F4]'
                  }`}
                >
                  <Users size={13} />
                  {post.isJoinedDiscussion ? 'Joined Topic' : 'Join Discussion'} (
                  {post.participantCount ?? 0})
                </button>
              )}
            </div>
            {/* Edit / Report */}
            <div className="flex items-center gap-3">
              {apiMode && isAuthor && post.canEdit && onEditPost && (
                <button
                  type="button"
                  onClick={() => onEditPost(post)}
                  className="flex items-center gap-1 font-semibold text-[#0F1B2D] hover:text-[#B8955A]"
                >
                  <Pencil size={13} /> Edit
                </button>
              )}
              <button
                onClick={() => onOpenReport(post)}
                className="text-[#7B8CA3] hover:text-red-600 flex items-center gap-1"
              >
                <Flag size={13} /> Report
              </button>
            </div>
          </div>

          {/* Verified Accepted Solution Card (demo records carry a preview) */}
          {!apiMode && post.acceptedAnswer && (
            <div className="rounded-xl border border-emerald-300 bg-emerald-50/50 p-4 text-xs space-y-2">
              <div className="flex items-center justify-between">
                <span className="flex items-center gap-1.5 font-bold text-emerald-900">
                  <CheckCircle2 size={16} className="text-emerald-700" />
                  Accepted Solution
                </span>
                {post.acceptedAnswer.isExpert && (
                  <span className="rounded bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
                    {post.acceptedAnswer.expertBadge}
                  </span>
                )}
              </div>
              <p className="text-xs leading-relaxed text-[#1E293B] whitespace-pre-line">
                {post.acceptedAnswer.preview}
              </p>
            </div>
          )}

          {/* Answers & Discussion Feed */}
          <div className="space-y-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-[#7B8CA3]">
              {isDiscussion
                ? `Topic Discussion (${comments.length})`
                : `Answers & Insights (${comments.length})`}
            </h3>

            {commentsLoading ? (
              <div className="space-y-3" aria-label="Loading answers">
                {[0, 1].map((i) => (
                  <div key={i} className="h-20 animate-pulse rounded-xl bg-[#F2EFE9]" />
                ))}
              </div>
            ) : commentsError ? (
              <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-[11px] text-red-800">
                <p>{commentsError}</p>
                <button onClick={() => loadComments()} className="mt-1 font-semibold underline">
                  Try again
                </button>
              </div>
            ) : comments.length === 0 ? (
              <p className="text-xs text-[#7B8CA3] italic">
                {isDiscussion
                  ? 'No messages yet. Join the topic and start the discussion below!'
                  : 'No answers yet. Share your experience or playbook below!'}
              </p>
            ) : (
              commentTree.map((comm) => renderCommentNode(comm, 0))
            )}
          </div>
        </div>

        {/* Drawer Footer: Reply Composer */}
        {locked ? (
          <div className="border-t border-[#E5E1D8] bg-[#FAF8F4] p-4 text-center text-xs text-[#7B8CA3]">
            <Lock size={13} className="mr-1 inline-block" />
            This thread is locked by a moderator. New answers are disabled.
          </div>
        ) : (
          <form onSubmit={handlePostReply} className="border-t border-[#E5E1D8] bg-[#FAF8F4] p-4">
            {replyingTo && (
              <div className="mb-2 flex items-center justify-between rounded-md bg-white px-2.5 py-1 text-[11px] text-[#5A6E85] border border-[#E5E1D8]">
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
            {replyError && (
              <p className="mb-2 text-[11px] text-red-700">{replyError}</p>
            )}
            <div className="flex items-start gap-2.5">
              <textarea
                rows={2}
                required
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder={
                  isDiscussion
                    ? `Discuss as ${activePersona.name} (${activePersona.role})...`
                    : `Answer as ${activePersona.name} (${activePersona.role})...`
                }
                className="flex-1 rounded-lg border border-[#E5E1D8] bg-white px-3 py-2 text-xs text-[#0F1B2D] placeholder:text-[#A0AEC0] focus:border-[#0F1B2D] focus:outline-none"
              />
              <button
                type="submit"
                disabled={submitting}
                className="flex items-center gap-1 rounded-lg bg-[#0F1B2D] px-4 py-2 text-xs font-bold text-white hover:bg-[#1C2B42] disabled:opacity-40 transition"
              >
                <Send size={13} />
                <span>{submitting ? 'Posting…' : 'Post'}</span>
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
