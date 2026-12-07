'use client';

// Comments on one post (Step 10c) with helpful votes (10d) and Report (10g),
// shared by the thread drawer and the post page so both behave the same. The hook owns
// the data; CommentList and CommentComposer are placed by the host layout.

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  ThumbsUp,
  Send,
  Award,
  Check,
  Lock,
  CornerDownRight,
  Pencil,
  Trash2,
  Flag,
} from 'lucide-react';
import { api } from '@/lib/api/client';
import { ErrorBlock, FieldError, LoadingBlock, fieldErrorsFrom } from '@/components/async-state';
import { authorName, errorMessage, initials, roleLabel, timeAgo } from '../community-format';

const PAGE = 20;

/** The role to comment as: in a role lounge the server picks it. */
function commentRole(space, viewer) {
  return space?.kind === 'open' && viewer?.activeRole ? viewer.activeRole : undefined;
}

/**
 * Data and actions for a post's comments. `space` is the post's space summary
 * (kind, anonymous_allowed) when known. `onReport({ type: 'comment', id })`
 * opens the host's report dialog.
 */
export function useCommentThread({ post, viewer, space, onPostChange, onShowToast, onViewerChange, onReport }) {
  const postId = post?.id;
  const [threads, setThreads] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const viewed = useRef(null);

  const toast = useCallback((msg, tone) => onShowToast && onShowToast(msg, tone), [onShowToast]);

  useEffect(() => {
    if (!postId) return undefined;
    const ctrl = new AbortController();
    setLoading(true);
    setError('');
    api.community
      .comments(postId, { limit: PAGE }, ctrl.signal)
      .then((page) => {
        setThreads(page.items);
        setNextCursor(page.next_cursor);
        setLoading(false);
      })
      .catch((err) => {
        if (ctrl.signal.aborted) return;
        setError(errorMessage(err, 'Could not load the answers.'));
        setLoading(false);
      });
    return () => ctrl.abort();
  }, [postId, reloadKey]);

  // One view per opened post (the server counts once per member per day).
  useEffect(() => {
    if (!postId || viewed.current === postId) return;
    viewed.current = postId;
    if (!post.is_mine) api.community.recordView(postId).catch(() => {});
  }, [postId, post]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  /** Fresh counts and accepted answer on the post card. */
  const refreshPost = useCallback(async () => {
    try {
      const fresh = await api.community.post(postId);
      if (onPostChange) onPostChange(fresh);
    } catch {
      /* the list is still right; the counts catch up on the next load */
    }
  }, [postId, onPostChange]);

  const loadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await api.community.comments(postId, { cursor: nextCursor, limit: PAGE });
      setThreads((prev) => [...prev, ...page.items]);
      setNextCursor(page.next_cursor);
    } catch (err) {
      toast(errorMessage(err), 'error');
    } finally {
      setLoadingMore(false);
    }
  };

  const loadReplies = async (thread) => {
    try {
      const page = await api.community.replies(thread.id, {
        cursor: thread.replies_next_cursor || undefined,
        limit: PAGE,
      });
      setThreads((prev) =>
        prev.map((t) => {
          if (t.id !== thread.id) return t;
          const seen = new Set(t.replies.map((r) => r.id));
          return {
            ...t,
            replies: [...t.replies, ...page.items.filter((r) => !seen.has(r.id))],
            replies_next_cursor: page.next_cursor,
          };
        })
      );
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  /** Throws the ApiError so the form can show it on the field. */
  const addComment = async (body, { parentId = null, anonymous = false } = {}) => {
    const payload = { body, parent_id: parentId, is_anonymous: Boolean(anonymous) };
    const role = commentRole(space, viewer);
    if (role) payload.author_role = role;
    const created = await api.community.createComment(postId, payload);
    if (parentId) {
      setThreads((prev) =>
        prev.map((t) =>
          t.id === parentId
            ? { ...t, replies: [...t.replies, created], reply_count: t.reply_count + 1 }
            : t
        )
      );
    } else {
      setThreads((prev) => [
        ...prev,
        { ...created, reply_count: 0, replies: [], replies_next_cursor: null },
      ]);
    }
    toast(parentId ? 'Reply posted' : 'Your answer has been published!');
    refreshPost();
    return created;
  };

  const replaceComment = (updated) =>
    setThreads((prev) =>
      prev.map((t) => {
        if (t.id === updated.id) return { ...t, ...updated };
        if (t.replies.some((r) => r.id === updated.id)) {
          return { ...t, replies: t.replies.map((r) => (r.id === updated.id ? updated : r)) };
        }
        return t;
      })
    );

  const patchComment = (id, fields) =>
    setThreads((prev) =>
      prev.map((t) => {
        if (t.id === id) return { ...t, ...fields };
        if (t.replies.some((r) => r.id === id)) {
          return { ...t, replies: t.replies.map((r) => (r.id === id ? { ...r, ...fields } : r)) };
        }
        return t;
      })
    );

  /** Throws the ApiError so the edit box can show it. */
  const editComment = async (comment, body) => {
    const updated = await api.community.updateComment(comment.id, { body });
    replaceComment(updated);
    toast('Comment updated');
    return updated;
  };

  const deleteComment = async (comment) => {
    if (typeof window !== 'undefined' && !window.confirm('Delete this comment?')) return;
    try {
      await api.community.deleteComment(comment.id);
      toast('Comment deleted');
      reload();
      refreshPost();
      if (onViewerChange) onViewerChange();
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const toggleHelpful = async (comment) => {
    try {
      const state = await api.community.reactComment(comment.id, !comment.is_helpful_by_me);
      const fields = { is_helpful_by_me: state.active };
      if (typeof state.helpful_votes === 'number') fields.helpful_votes = state.helpful_votes;
      patchComment(comment.id, fields);
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  const toggleAccepted = async (comment) => {
    try {
      const updated = comment.is_accepted
        ? await api.community.clearAnswer(postId)
        : await api.community.acceptAnswer(postId, comment.id);
      setThreads((prev) =>
        prev.map((t) => ({ ...t, is_accepted: t.id === updated.accepted_comment_id }))
      );
      if (onPostChange) onPostChange(updated);
      if (onViewerChange) onViewerChange();
      toast(updated.accepted_comment_id ? 'Marked as Accepted Solution' : 'Removed accepted solution mark');
    } catch (err) {
      toast(errorMessage(err), 'error');
    }
  };

  return {
    post,
    viewer,
    space,
    threads,
    loading,
    error,
    reload,
    nextCursor,
    loadingMore,
    loadMore,
    loadReplies,
    addComment,
    editComment,
    deleteComment,
    toggleHelpful,
    toggleAccepted,
    onReport,
  };
}

/** Who may mark an answer: the question's author or space staff, never on their own comment. */
function canAccept(post, comment) {
  if (post.post_type !== 'question' || post.locked_at) return false;
  if (!(post.is_mine || post.can_moderate)) return false;
  if (comment.is_mine || comment.is_deleted || comment.parent_id) return false;
  if (post.author && comment.author && post.author.id === comment.author.id) return false;
  return true;
}

function BodyForm({ initial = '', placeholder, submitLabel, onSubmit, onCancel, rows = 2, allowAnonymous }) {
  const [text, setText] = useState(initial);
  const [anonymous, setAnonymous] = useState(false);
  const [busy, setBusy] = useState(false);
  const [fieldError, setFieldError] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    if (!text.trim() || busy) return;
    setBusy(true);
    setFieldError('');
    try {
      await onSubmit(text.trim(), anonymous);
      setText('');
      setAnonymous(false);
    } catch (err) {
      const fields = fieldErrorsFrom(err);
      setFieldError(fields.body || errorMessage(err, 'Could not save.'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-1.5" noValidate>
      <div className="flex items-start gap-2.5">
        <textarea
          rows={rows}
          required
          maxLength={5000}
          aria-label={placeholder}
          aria-invalid={Boolean(fieldError)}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={placeholder}
          className="flex-1 rounded-lg border border-[#E5E1D8] bg-white px-3 py-2 text-xs text-[#0F1B2D] placeholder:text-[#A0AEC0] focus:border-[#0F1B2D] focus:outline-none"
        />
        <div className="flex flex-col gap-1">
          <button
            type="submit"
            disabled={busy || !text.trim()}
            className="flex items-center gap-1 rounded-lg bg-[#0F1B2D] px-4 py-2 text-xs font-bold text-white hover:bg-[#1C2B42] disabled:opacity-40 transition"
          >
            <Send size={13} />
            <span>{busy ? 'Saving…' : submitLabel}</span>
          </button>
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="rounded-lg px-4 py-1 text-[11px] font-semibold text-[#5A6E85] hover:text-[#0F1B2D]"
            >
              Cancel
            </button>
          )}
        </div>
      </div>
      {allowAnonymous && (
        <label className="flex items-center gap-2 text-[11px] text-[#5A6E85]">
          <input
            type="checkbox"
            checked={anonymous}
            onChange={(e) => setAnonymous(e.target.checked)}
            className="rounded border-[#E5E1D8]"
          />
          Reply anonymously
        </label>
      )}
      <FieldError>{fieldError}</FieldError>
    </form>
  );
}

function CommentItem({ thread, comment, isReply = false, parent = null }) {
  const { post, viewer, space } = thread;
  const [editing, setEditing] = useState(false);
  const [replying, setReplying] = useState(false);
  const writable = !post.locked_at && viewer?.emailVerified;

  if (comment.is_deleted) {
    return (
      <div className={`rounded-xl border border-dashed border-[#E5E1D8] p-3 text-[11px] italic text-[#7B8CA3] ${isReply ? 'ml-6' : ''}`}>
        This comment was deleted.
      </div>
    );
  }

  const anonymous = comment.is_anonymous || !comment.author;

  return (
    <div
      className={`rounded-xl border p-4 text-xs transition ${
        comment.is_accepted ? 'border-emerald-400 bg-emerald-50/20' : 'border-[#E5E1D8] bg-white'
      } ${isReply ? 'ml-6' : ''}`}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-full bg-[#0F1B2D] text-[11px] font-bold text-white">
            {anonymous ? '?' : initials(comment.author)}
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="font-bold text-[#0F1B2D]">{authorName(comment)}</span>
              {!anonymous && comment.author.verified && (
                <CheckCircle2 size={12} className="text-[#B8955A]" />
              )}
              {comment.expert_label && (
                <span className="flex items-center gap-1 rounded bg-amber-50 px-1.5 py-0.5 text-[9px] font-bold text-[#8C6D37] border border-amber-200">
                  <Award size={10} /> {comment.expert_label}
                </span>
              )}
            </div>
            <span className="text-[10px] text-[#7B8CA3]">
              {!anonymous && comment.author.role ? `${roleLabel(comment.author.role)} • ` : ''}
              {timeAgo(comment.created_at)}
              {comment.edited_at ? ' • edited' : ''}
            </span>
          </div>
        </div>

        {canAccept(post, comment) ? (
          comment.is_accepted ? (
            <button
              onClick={() => thread.toggleAccepted(comment)}
              className="flex items-center gap-1 rounded-full bg-emerald-100 hover:bg-emerald-200 px-2 py-0.5 text-[10px] font-bold text-emerald-800 transition"
              title="Click to unmark"
            >
              <CheckCircle2 size={12} /> Accepted Solution (Click to Unmark)
            </button>
          ) : (
            <button
              onClick={() => thread.toggleAccepted(comment)}
              className="flex items-center gap-1 rounded border border-emerald-600 px-2 py-0.5 text-[10px] font-semibold text-emerald-800 hover:bg-emerald-50"
            >
              <Check size={11} /> Mark as Accepted
            </button>
          )
        ) : (
          comment.is_accepted && (
            <span className="rounded bg-emerald-100 text-emerald-800 px-2 py-0.5 text-[10px] font-bold flex items-center gap-1">
              <CheckCircle2 size={11} /> Accepted
            </span>
          )
        )}
      </div>

      {editing ? (
        <div className="mt-3">
          <BodyForm
            initial={comment.body || ''}
            placeholder="Edit your comment"
            submitLabel="Save"
            onSubmit={async (body) => {
              await thread.editComment(comment, body);
              setEditing(false);
            }}
            onCancel={() => setEditing(false)}
          />
        </div>
      ) : (
        <p className="mt-3 text-xs leading-relaxed text-[#334155] whitespace-pre-line">{comment.body}</p>
      )}

      <div className="mt-3 flex flex-wrap items-center gap-3 text-[11px] text-[#5A6E85]">
        <button
          onClick={() => thread.toggleHelpful(comment)}
          disabled={comment.is_mine}
          aria-pressed={comment.is_helpful_by_me}
          title={comment.is_mine ? 'You cannot vote on your own comment' : 'Helpful'}
          className={`flex items-center gap-1.5 rounded-lg px-2 py-1 font-semibold transition disabled:cursor-not-allowed ${
            comment.is_helpful_by_me
              ? 'bg-[#0F1B2D] text-white'
              : 'bg-[#FAF8F4] text-[#475569] hover:bg-[#E5E1D8]'
          }`}
        >
          <ThumbsUp size={12} className={comment.is_helpful_by_me ? 'text-[#B8955A]' : ''} />
          <span>Helpful ({comment.helpful_votes})</span>
        </button>
        {!isReply && writable && (
          <button
            onClick={() => setReplying((v) => !v)}
            className="flex items-center gap-1 font-semibold hover:text-[#0F1B2D]"
          >
            <CornerDownRight size={12} /> Reply
          </button>
        )}
        {comment.can_edit && !editing && (
          <button
            onClick={() => setEditing(true)}
            className="flex items-center gap-1 font-semibold hover:text-[#0F1B2D]"
          >
            <Pencil size={11} /> Edit
          </button>
        )}
        {comment.is_mine && (
          <button
            onClick={() => thread.deleteComment(comment)}
            className="flex items-center gap-1 font-semibold hover:text-red-700"
          >
            <Trash2 size={11} /> Delete
          </button>
        )}
        {!comment.is_mine && thread.onReport && (
          <button
            onClick={() => thread.onReport({ type: 'comment', id: comment.id })}
            title="Report"
            aria-label="Report this comment"
            className="ml-auto flex items-center gap-1 text-[#7B8CA3] hover:text-red-600"
          >
            <Flag size={11} />
          </button>
        )}
      </div>

      {replying && (
        <div className="mt-3">
          <BodyForm
            placeholder={`Reply to ${authorName(comment)}…`}
            submitLabel="Reply"
            allowAnonymous={Boolean(space?.anonymous_allowed)}
            onSubmit={async (body, anon) => {
              await thread.addComment(body, { parentId: (parent || comment).id, anonymous: anon });
              setReplying(false);
            }}
            onCancel={() => setReplying(false)}
          />
        </div>
      )}
    </div>
  );
}

/** The comment list with replies, Load more, and loading/empty/error states. */
export function CommentList({ thread, emptyText = 'No answers yet. Share your experience or playbook below!' }) {
  if (thread.loading) return <LoadingBlock label="Loading answers" rows={2} />;
  if (thread.error) {
    return <ErrorBlock title="Could not load the answers" message={thread.error} onRetry={thread.reload} />;
  }
  if (thread.threads.length === 0) {
    return <p className="text-xs text-[#7B8CA3] italic">{emptyText}</p>;
  }
  return (
    <div className="space-y-4">
      {thread.threads.map((t) => {
        const hiddenReplies = t.reply_count - t.replies.length;
        return (
          <div key={t.id} className="space-y-2">
            <CommentItem thread={thread} comment={t} />
            {t.replies.map((r) => (
              <CommentItem key={r.id} thread={thread} comment={r} isReply parent={t} />
            ))}
            {hiddenReplies > 0 && (
              <button
                onClick={() => thread.loadReplies(t)}
                className="ml-6 text-[11px] font-semibold text-[#B8955A] hover:underline"
              >
                Show {hiddenReplies} more {hiddenReplies === 1 ? 'reply' : 'replies'}
              </button>
            )}
          </div>
        );
      })}
      {thread.nextCursor && (
        <div className="text-center">
          <button
            onClick={thread.loadMore}
            disabled={thread.loadingMore}
            className="rounded-lg border border-[#E5E1D8] bg-white px-4 py-2 text-xs font-semibold text-[#0F1B2D] hover:border-[#0F1B2D] disabled:opacity-50"
          >
            {thread.loadingMore ? 'Loading…' : 'Load more answers'}
          </button>
        </div>
      )}
    </div>
  );
}

/** The top-level answer box, or why the member cannot answer. */
export function CommentComposer({ thread, rows = 2, placeholder }) {
  const { post, viewer, space } = thread;
  if (!viewer) return null;
  if (post.locked_at) {
    return (
      <p className="flex items-center gap-2 text-xs text-[#5A6E85]">
        <Lock size={13} /> This thread is locked. New answers are closed.
      </p>
    );
  }
  if (!viewer.emailVerified) {
    return (
      <p className="text-xs text-[#5A6E85]">Verify your email address to answer or reply.</p>
    );
  }
  return (
    <BodyForm
      rows={rows}
      placeholder={placeholder || `Answer as ${viewer.name} (${roleLabel(viewer.activeRole)})...`}
      submitLabel="Post"
      allowAnonymous={Boolean(space?.anonymous_allowed)}
      onSubmit={(body, anon) => thread.addComment(body, { anonymous: anon })}
    />
  );
}
