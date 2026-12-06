'use client';
/**
 * One thread (post + top-level comments) for the drawer and the post page
 * (Steps 10b-10h). Everything comes from the API: counters, the accepted
 * answer, expert labels and the "can I do this" flags are server-owned, so
 * every action applies the server's response instead of guessing.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api/client';
import { fieldErrorsFrom } from '@/components/async-state';
import { errorMessage } from './community-config';
import { MODERATION_TOAST, moderatePost } from './community-actions';

export function useCommunityThread(postId, { initialPost = null, onPostChange, onToast } = {}) {
  const [post, setPost] = useState(initialPost);
  const [status, setStatus] = useState(initialPost ? 'ready' : 'loading');
  const [error, setError] = useState('');
  const [comments, setComments] = useState({ items: [], next: null, status: 'loading', error: '' });
  const [attempt, setAttempt] = useState(0);
  const busy = useRef(new Set());
  const changed = useRef(onPostChange);
  changed.current = onPostChange;
  const toast = useRef(onToast);
  toast.current = onToast;

  const applyPost = useCallback((next) => {
    setPost(next);
    if (changed.current) changed.current(next);
  }, []);

  useEffect(() => {
    if (!postId) return undefined;
    const controller = new AbortController();
    const { signal } = controller;
    if (!initialPost) setStatus('loading');
    setComments((prev) => ({ ...prev, status: 'loading', error: '' }));
    api.community
      .post(postId, signal)
      .then((data) => {
        applyPost(data);
        setStatus('ready');
        // One view per member, post and day; the author's own views never count.
        api.community.recordView(postId).catch(() => {});
      })
      .catch((err) => {
        if (signal.aborted) return;
        setError(errorMessage(err, 'Could not load this thread.'));
        setStatus(err && err.status === 404 ? 'missing' : 'error');
      });
    api.community
      .comments(postId, { limit: 20 }, signal)
      .then((page) => setComments({ items: page.items, next: page.next_cursor, status: 'ready', error: '' }))
      .catch((err) => {
        if (!signal.aborted) {
          setComments({ items: [], next: null, status: 'error', error: errorMessage(err, 'Could not load the answers.') });
        }
      });
    return () => controller.abort();
    // initialPost only seeds the first paint; refetch on id / retry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [postId, attempt]);

  const retry = () => setAttempt((n) => n + 1);

  const loadMoreComments = () => {
    if (!comments.next || comments.status === 'more') return;
    setComments((prev) => ({ ...prev, status: 'more', error: '' }));
    api.community
      .comments(postId, { cursor: comments.next, limit: 20 })
      .then((page) =>
        setComments((prev) => ({
          items: [...prev.items, ...page.items],
          next: page.next_cursor,
          status: 'ready',
          error: '',
        })),
      )
      .catch((err) => setComments((prev) => ({ ...prev, status: 'ready', error: errorMessage(err) })));
  };

  const once = async (key, fn) => {
    if (busy.current.has(key)) return;
    busy.current.add(key);
    try {
      await fn();
    } catch (err) {
      if (toast.current) toast.current(errorMessage(err));
    } finally {
      busy.current.delete(key);
    }
  };

  // Helpful (counted) and bookmark (private) on the post itself (10d).
  const toggleHelpfulPost = () =>
    once('helpful', async () => {
      const state = await api.community.reactPost(post.id, 'helpful', !post.is_helpful_by_me);
      applyPost({ ...post, is_helpful_by_me: state.active, helpful_votes: state.helpful_votes ?? post.helpful_votes });
    });

  const toggleBookmark = () =>
    once('bookmark', async () => {
      const state = await api.community.reactPost(post.id, 'bookmark', !post.is_bookmarked_by_me);
      applyPost({ ...post, is_bookmarked_by_me: state.active });
      if (toast.current) toast.current(state.active ? 'Saved' : 'Removed from saved');
    });

  const toggleHelpfulComment = (comment) =>
    once(`c:${comment.id}`, async () => {
      const state = await api.community.reactComment(comment.id, !comment.is_helpful_by_me);
      const patch = { is_helpful_by_me: state.active, helpful_votes: state.helpful_votes ?? comment.helpful_votes };
      setComments((prev) => ({
        ...prev,
        items: prev.items.map((c) => (c.id === comment.id ? { ...c, ...patch } : c)),
      }));
      setPost((prev) =>
        prev && prev.accepted_answer && prev.accepted_answer.id === comment.id
          ? { ...prev, accepted_answer: { ...prev.accepted_answer, ...patch } }
          : prev,
      );
    });

  /** Accept (or un-accept) a top-level answer on a question (10c). */
  const toggleAccepted = (comment) =>
    once('accept', async () => {
      const wasAccepted = post.accepted_comment_id === comment.id;
      const next = wasAccepted
        ? await api.community.clearAnswer(post.id)
        : await api.community.acceptAnswer(post.id, comment.id);
      applyPost(next);
      setComments((prev) => ({
        ...prev,
        items: prev.items.map((c) => ({ ...c, is_accepted: c.id === next.accepted_comment_id })),
      }));
      if (toast.current) toast.current(wasAccepted ? 'Removed accepted solution mark' : 'Marked as Accepted Solution');
    });

  /**
   * Add a top-level answer. Resolves to `{}` on success, or to field errors
   * (`{body: "…"}`) / a form error (`{_form: "…"}`) for the composer.
   */
  const addComment = async (body, authorRole) => {
    try {
      const created = await api.community.addComment(post.id, {
        body,
        ...(authorRole ? { author_role: authorRole } : {}),
      });
      const thread = { ...created, reply_count: 0, replies: [], replies_next_cursor: null };
      setComments((prev) => ({ ...prev, items: [...prev.items, thread] }));
      applyPost({ ...post, comment_count: post.comment_count + 1 });
      if (toast.current) toast.current('Your answer has been published');
      return {};
    } catch (err) {
      const fields = fieldErrorsFrom(err);
      return Object.keys(fields).length ? fields : { _form: errorMessage(err, 'Could not post your answer.') };
    }
  };

  // Poll (10f) and moderator menu (10h): errors go back to the widget / menu.
  const votePoll = async (optionId) => {
    const poll = await api.community.votePoll(post.id, optionId);
    applyPost({ ...post, poll });
    if (toast.current) toast.current('Vote recorded');
  };
  const closePoll = async () => {
    const poll = await api.community.closePoll(post.id);
    applyPost({ ...post, poll });
    if (toast.current) toast.current('Poll closed');
  };
  const moderate = async (key, reason) => {
    const next = await moderatePost(post, key, reason);
    applyPost(next);
    if (toast.current) toast.current(MODERATION_TOAST[key]);
  };

  return {
    post,
    setPost: applyPost,
    votePoll,
    closePoll,
    moderate,
    status,
    error,
    retry,
    comments,
    loadMoreComments,
    toggleHelpfulPost,
    toggleBookmark,
    toggleHelpfulComment,
    toggleAccepted,
    addComment,
  };
}

/** Who may mark an answer: the asker or space staff, on questions, never on your own answer (D10). */
export function canAcceptOn(post, comment) {
  return (
    Boolean(post) &&
    post.post_type === 'question' &&
    (post.is_mine || post.can_moderate) &&
    !post.locked_at &&
    !comment.is_mine &&
    !comment.is_deleted
  );
}
