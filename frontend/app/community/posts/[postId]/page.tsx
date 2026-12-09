'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import '@/styles/forma.css';
import { api, fileFieldErrors } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import {
  buildCommentTree,
  mapComment,
  mapPoll,
  mapPost,
  viewerFromUser,
} from '../../community-api';
import {
  AppShell,
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHeader,
  SkeletonCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { PostThreadSkeleton } from './loading';

interface AuthorInfo {
  id: string | null;
  name: string;
  handle: string | null;
  role: string;
  roleKey: string | null;
  avatar: string;
  avatarUrl?: string | null;
  verified: boolean;
  organization: string;
}

interface PollOption {
  id: string;
  text: string;
  votes: number | null;
}

interface CommunityPoll {
  postId: string;
  closesAt: string | null;
  isClosed: boolean;
  resultsVisible: boolean;
  totalVotes: number | null;
  userVotedOptionId: string | null;
  options: PollOption[];
}

interface ThreadComment {
  id: string;
  postId: string;
  parentId: string | null;
  author: AuthorInfo;
  content: string;
  body: string;
  timestamp: string;
  createdAt: string;
  helpfulVotes: number;
  userUpvoted: boolean;
  isAccepted: boolean;
  isExpertAnswer: boolean;
  expertBadge: string | null;
  isAnonymous: boolean;
  canEdit: boolean;
  replies: ThreadComment[];
}

interface ThreadPost {
  id: string;
  spaceId: string;
  spaceSlug: string;
  spaceName: string;
  type: string;
  title: string;
  content: string;
  body: string;
  tags: string[];
  stageBadge: string | null;
  author: AuthorInfo;
  isAnonymous: boolean;
  timestamp: string;
  createdAt: string;
  helpfulVotes: number;
  helpfulCount: number;
  userUpvoted: boolean;
  userBookmarked: boolean;
  commentsCount: number;
  participantCount: number;
  isJoinedDiscussion: boolean;
  isUnanswered: boolean;
  pollData: CommunityPoll | null;
  acceptedAnswerId: string | null;
  hasAcceptedAnswer: boolean;
  isPinned: boolean;
  isLocked: boolean;
  canEdit: boolean;
  status: string;
  isFlagged: boolean;
  isRemoved: boolean;
  removedReason?: string | null;
}

interface ParticipantItem {
  user: {
    id: string;
    display_name: string;
  };
}

interface CommunityViewer {
  id: string;
  name: string;
  role: string;
  roleKey: string | null;
  roles: string[];
}

interface ComplianceIssue {
  message: string;
}

function PollCard({
  poll,
  onVote,
}: {
  poll: CommunityPoll;
  onVote: (optionId: string) => void;
}) {
  const resultsVisible = Boolean(poll.resultsVisible);
  const hasVoted = Boolean(poll.userVotedOptionId);
  const closed = Boolean(poll.isClosed);
  const totalVotes = poll.totalVotes;

  return (
    <div
      style={{
        marginTop: 12,
        padding: 14,
        borderRadius: 'var(--fm-r-sm)',
        background: 'var(--fm-bg)',
        border: '1px solid var(--fm-border)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          marginBottom: 10,
          fontSize: 12,
          color: 'var(--fm-muted)',
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, color: 'var(--fm-ink)' }}>
          <Icon name="analytics" size={14} />
          Poll
          {closed && <Badge variant="neutral">Closed</Badge>}
        </span>
        <span>
          {resultsVisible && totalVotes != null
            ? `${totalVotes} vote${totalVotes === 1 ? '' : 's'}`
            : 'Results after voting'}
        </span>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {poll.options.map((option) => {
          const isMine = poll.userVotedOptionId === option.id;
          const votes = option.votes;
          const pct =
            resultsVisible && totalVotes && totalVotes > 0 && votes != null
              ? Math.round((votes / totalVotes) * 100)
              : null;

          return (
            <button
              key={option.id}
              type="button"
              disabled={hasVoted || closed}
              onClick={() => onVote(option.id)}
              style={{
                position: 'relative',
                overflow: 'hidden',
                width: '100%',
                minHeight: 40,
                padding: '8px 12px',
                borderRadius: 'var(--fm-r-sm)',
                border: `1px solid ${isMine ? 'var(--fm-green)' : 'var(--fm-border)'}`,
                background: isMine ? 'var(--fm-green-soft)' : 'var(--fm-surface)',
                color: 'var(--fm-ink)',
                textAlign: 'left',
                cursor: hasVoted || closed ? 'default' : 'pointer',
                font: '500 13px var(--fm-font-ui)',
              }}
            >
              {pct != null && (
                <span
                  aria-hidden="true"
                  style={{
                    position: 'absolute',
                    inset: '0 auto 0 0',
                    width: `${pct}%`,
                    background: 'rgba(31, 92, 70, 0.12)',
                    pointerEvents: 'none',
                  }}
                />
              )}
              <span style={{ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  {isMine && <Icon name="done" size={14} />}
                  {option.text}
                </span>
                <span style={{ fontSize: 12, fontWeight: 600, color: isMine ? 'var(--fm-green-deep)' : 'var(--fm-muted)' }}>
                  {pct != null ? `${pct}% (${votes})` : closed ? '—' : 'Vote'}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

function SinglePostThreadContent() {
  const params = useParams();
  const router = useRouter();
  const rawPostId = params?.postId;
  const postId = Array.isArray(rawPostId) ? rawPostId[0] : rawPostId || '';

  const { toast } = useToast();
  const { user, loading: authLoading } = useAuth();
  const viewer = useMemo(() => viewerFromUser(user, 'startup') as CommunityViewer | null, [user]);

  const notify = useCallback(
    (title: string, variant: 'default' | 'warn' = 'default') => {
      toast({ title, variant });
    },
    [toast]
  );

  const [post, setPost] = useState<ThreadPost | null>(null);
  const [postError, setPostError] = useState<{ status: number; message: string } | null>(null);
  const [postLoading, setPostLoading] = useState(true);
  const [editingPostOpen, setEditingPostOpen] = useState(false);

  const [comments, setComments] = useState<ThreadComment[]>([]);
  const [commentsLoading, setCommentsLoading] = useState(true);
  const [commentsError, setCommentsError] = useState<string | null>(null);
  const [mySpaceRole, setMySpaceRole] = useState<string | null>(null);

  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editCommentBody, setEditCommentBody] = useState('');
  const [editCommentBusy, setEditCommentBusy] = useState(false);
  const [replyingTo, setReplyingTo] = useState<{ id: string; name: string } | null>(null);

  const [participants, setParticipants] = useState<ParticipantItem[]>([]);
  const [showParticipants, setShowParticipants] = useState(false);

  const [newAnswerText, setNewAnswerText] = useState('');
  const [answerError, setAnswerError] = useState('');
  const [answerFieldErrors, setAnswerFieldErrors] = useState<Record<string, string>>({});
  const [answerSubmitting, setAnswerSubmitting] = useState(false);

  const loadPost = useCallback(async () => {
    if (!postId) return;
    setPostLoading(true);
    setPostError(null);
    try {
      const data = await api.community.getPost(postId);
      setPost(mapPost(data) as ThreadPost);
    } catch (err) {
      const e = err as { status?: number; message?: string };
      setPostError({
        status: e?.status || 0,
        message: e?.message || 'Could not load the thread.',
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
      const collected: ThreadComment[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < 10; page += 1) {
        const out = await api.community.listComments(postId, { limit: 100, cursor });
        collected.push(...((out.items || []).map(mapComment) as ThreadComment[]));
        if (!out.has_more || !out.next_cursor) break;
        cursor = out.next_cursor;
      }
      setComments(collected);
    } catch (err) {
      setCommentsError((err as Error)?.message || 'Could not load the answers.');
    } finally {
      setCommentsLoading(false);
    }
  }, [postId]);

  useEffect(() => {
    if (!user || !postId) return;
    loadPost();
    loadComments();
    api.community.recordView(postId).catch(() => {});
  }, [user, postId, loadPost, loadComments]);

  // Poll for new replies every 12s while an active Discussion room is open.
  useEffect(() => {
    if (!user || !postId || post?.type !== 'Discussion') return undefined;
    const id = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        api.community
          .listComments(postId, { limit: 100 })
          .then((out: { items?: unknown[] }) => setComments((out.items || []).map(mapComment) as ThreadComment[]))
          .catch(() => {});
      }
    }, 12000);
    return () => clearInterval(id);
  }, [user, postId, post?.type]);

  useEffect(() => {
    if (!post?.spaceSlug || !user) return undefined;
    let cancelled = false;
    api.community
      .getSpace(post.spaceSlug)
      .then((s: { my_role_in_space?: string | null }) => {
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

  const handleToggleHelpfulPost = async () => {
    if (!post) return;
    const was = post.userUpvoted;
    try {
      if (was) await api.community.removePostReaction(post.id, 'helpful');
      else await api.community.addPostReaction(post.id, 'helpful');
    } catch (err) {
      notify((err as Error)?.message || 'Could not record the vote.', 'warn');
      return;
    }
    setPost((p) => {
      if (!p) return p;
      const count = Math.max(0, (p.helpfulVotes ?? 0) + (was ? -1 : 1));
      return { ...p, userUpvoted: !was, helpfulVotes: count, helpfulCount: count };
    });
    notify('Vote recorded');
  };

  const handlePollVote = async (optionId: string) => {
    if (!post) return;
    try {
      const updated = await api.community.votePoll(post.id, optionId);
      setPost((p) => (p ? { ...p, pollData: mapPoll(updated) as CommunityPoll } : p));
      notify('Your poll vote has been counted');
    } catch (err) {
      notify((err as Error)?.message || 'Could not record the poll vote.', 'warn');
    }
  };

  const handleToggleBookmark = async () => {
    if (!post) return;
    const was = post.userBookmarked;
    try {
      if (was) await api.community.removeBookmark(post.id);
      else await api.community.addBookmark(post.id);
    } catch (err) {
      notify((err as Error)?.message || 'Could not update the bookmark.', 'warn');
      return;
    }
    setPost((p) => (p ? { ...p, userBookmarked: !was } : p));
    notify(was ? 'Bookmark removed' : 'Saved to your bookmarks');
  };

  const handleToggleHelpfulAnswer = async (ansId: string) => {
    const target = comments.find((c) => c.id === ansId);
    if (!target) return;
    const was = target.userUpvoted;
    try {
      if (was) await api.community.removeCommentReaction(ansId, 'helpful');
      else await api.community.addCommentReaction(ansId, 'helpful');
    } catch (err) {
      notify((err as Error)?.message || 'Could not record the vote.', 'warn');
      return;
    }
    setComments((prev) =>
      prev.map((c) => {
        if (c.id !== ansId) return c;
        const count = Math.max(0, (c.helpfulVotes ?? 0) + (was ? -1 : 1));
        return { ...c, userUpvoted: !was, helpfulVotes: count };
      })
    );
    notify('Answer vote updated');
  };

  const handleToggleAcceptAnswer = async (ansId: string) => {
    if (!post) return;
    try {
      const updated =
        post.acceptedAnswerId === ansId
          ? await api.community.clearAcceptedAnswer(post.id)
          : await api.community.acceptAnswer(post.id, ansId);
      const acceptedId = updated.accepted_comment_id || null;
      setPost((p) => (p ? { ...p, acceptedAnswerId: acceptedId, hasAcceptedAnswer: Boolean(acceptedId) } : p));
      setComments((prev) => prev.map((c) => ({ ...c, isAccepted: c.id === acceptedId })));
      notify(acceptedId ? 'Marked as Accepted Solution' : 'Removed accepted solution mark');
    } catch (err) {
      notify((err as Error)?.message || 'Could not update the accepted solution.', 'warn');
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
          .then((res: { items?: ParticipantItem[] }) => setParticipants(res.items || []))
          .catch(() => {});
      }
      notify(updated.is_joined ? 'Joined topic discussion' : 'Left topic discussion');
    } catch (err) {
      notify((err as Error)?.message || 'Could not update topic membership.', 'warn');
    }
  };

  const handleToggleParticipants = async () => {
    if (!post) return;
    const next = !showParticipants;
    setShowParticipants(next);
    if (next) {
      try {
        const res = await api.community.listParticipants(post.id, { limit: 20 });
        setParticipants((res.items || []) as ParticipantItem[]);
      } catch {
        setParticipants([]);
      }
    }
  };

  const handleAddAnswer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAnswerText.trim() || answerSubmitting || !post || !viewer) return;
    setAnswerSubmitting(true);
    setAnswerError('');
    setAnswerFieldErrors({});
    try {
      const created = await api.community.createComment(post.id, {
        author_role: (viewer.roleKey || 'startup') as Parameters<typeof api.community.createComment>[1]['author_role'],
        body: newAnswerText.trim(),
        ...(replyingTo?.id ? { parent_id: replyingTo.id } : {}),
      });
      setComments((prev) => [...prev, mapComment(created) as ThreadComment]);
      setPost((p) => (p ? { ...p, commentsCount: (p.commentsCount ?? 0) + 1, isUnanswered: false } : p));
      setNewAnswerText('');
      setReplyingTo(null);
      notify(post.type === 'Discussion' ? 'Reply posted to discussion!' : 'Your answer has been published!');
    } catch (err) {
      setAnswerError((err as Error)?.message || 'Could not publish the reply.');
      setAnswerFieldErrors(fileFieldErrors(err) as Record<string, string>);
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
      notify('Post deleted');
      router.push('/startup/community');
    } catch (err) {
      notify((err as Error)?.message || 'Could not delete the post.', 'warn');
    }
  };

  const handleSaveCommentEdit = async (commentId: string) => {
    if (!editCommentBody.trim() || editCommentBusy) return;
    setEditCommentBusy(true);
    try {
      const updated = await api.community.updateComment(commentId, { body: editCommentBody.trim() });
      const mapped = mapComment(updated) as ThreadComment;
      setComments((prev) => prev.map((c) => (c.id === commentId ? mapped : c)));
      setEditingCommentId(null);
      setEditCommentBody('');
      notify('Comment updated');
    } catch (err) {
      notify((err as Error)?.message || 'Could not update the comment.', 'warn');
    } finally {
      setEditCommentBusy(false);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    if (typeof window !== 'undefined' && !window.confirm('Delete this comment? This cannot be undone.')) {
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
              hasAcceptedAnswer: p.acceptedAnswerId === commentId ? false : p.hasAcceptedAnswer,
            }
          : p
      );
      notify('Comment deleted');
    } catch (err) {
      notify((err as Error)?.message || 'Could not delete the comment.', 'warn');
    }
  };

  if (authLoading || (user && postLoading)) {
    return <PostThreadSkeleton />;
  }

  if (!user) {
    return (
      <Card variant="lg">
        <EmptyState
          icon="community"
          title="Sign in to read this thread"
          description="Community threads and peer discussions are visible to signed-in members."
          actionLabel="Sign in"
          actionHref="/login"
        />
      </Card>
    );
  }

  if (postError || !post) {
    const notFound = postError?.status === 404;
    return (
      <Card variant="warn">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 16 }}>
              {notFound ? 'Thread not found' : 'Could not load the thread'}
            </div>
            <div style={{ fontSize: 13, marginTop: 4 }}>
              {notFound
                ? 'This post does not exist, was removed, or lives in a lounge your roles cannot enter.'
                : postError?.message}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            {!notFound && (
              <Button variant="ghost" onClick={loadPost}>
                Retry
              </Button>
            )}
            <Link href="/startup/community" className="fm-btn fm-btn--dark">
              Back to community
            </Link>
          </div>
        </div>
      </Card>
    );
  }

  const acceptedAnswer = comments.find((a) => a.id === post.acceptedAnswerId) || null;
  const commentTree = buildCommentTree(comments) as ThreadComment[];

  const renderNode = (ans: ThreadComment, depth = 0): React.ReactNode => {
    const isAccepted = post.acceptedAnswerId === ans.id;
    return (
      <div
        key={ans.id}
        style={{
          marginLeft: depth > 0 ? 20 : 0,
          paddingLeft: depth > 0 ? 14 : 0,
          borderLeft: depth > 0 ? '2px solid var(--fm-border)' : 'none',
          marginTop: 12,
        }}
      >
        <Card
          style={{
            borderColor: isAccepted ? 'var(--fm-green)' : 'var(--fm-border)',
            background: isAccepted ? 'var(--fm-green-soft)' : 'var(--fm-surface)',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Avatar name={ans.author?.name || 'Member'} src={ans.author?.avatarUrl || undefined} size={34} />
              <div>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                  {ans.author?.id ? (
                    <Link href={`/community/profile/${ans.author.id}`} className="fm-link" style={{ color: 'var(--fm-ink)', fontSize: 14 }}>
                      {ans.author.name}
                    </Link>
                  ) : (
                    <span style={{ fontWeight: 700, fontSize: 14 }}>{ans.author?.name}</span>
                  )}
                  {ans.author?.verified && <Badge variant="soft">Verified</Badge>}
                  {ans.expertBadge && <Badge variant="warn">{ans.expertBadge}</Badge>}
                </div>
                <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                  {[ans.author?.role, ans.timestamp].filter(Boolean).join(' · ')}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              {isAccepted && !canAccept && <Badge variant="soft">Accepted</Badge>}
              {canAccept && (
                <Button
                  variant={isAccepted ? 'primary' : 'sm'}
                  onClick={() => handleToggleAcceptAnswer(ans.id)}
                  style={{ minHeight: 32, padding: '0 12px', fontSize: 12 }}
                >
                  <Icon name="done" size={13} />
                  {isAccepted ? 'Accepted' : 'Mark accepted'}
                </Button>
              )}
            </div>
          </div>

          {editingCommentId === ans.id ? (
            <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <textarea
                rows={3}
                value={editCommentBody}
                onChange={(e) => setEditCommentBody(e.target.value)}
                className="fm-textarea"
              />
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setEditingCommentId(null);
                    setEditCommentBody('');
                  }}
                  style={{ minHeight: 34, padding: '0 12px', fontSize: 13 }}
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  loading={editCommentBusy}
                  disabled={!editCommentBody.trim()}
                  onClick={() => handleSaveCommentEdit(ans.id)}
                  style={{ minHeight: 34, padding: '0 12px', fontSize: 13 }}
                >
                  Save
                </Button>
              </div>
            </div>
          ) : (
            <p style={{ margin: '12px 0 0', fontSize: 14, lineHeight: 1.6, whiteSpace: 'pre-line' }}>
              {ans.content}
            </p>
          )}

          <div
            style={{
              marginTop: 12,
              paddingTop: 10,
              borderTop: '1px solid var(--fm-track)',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <Button
              variant={ans.userUpvoted ? 'primary' : 'sm'}
              onClick={() => handleToggleHelpfulAnswer(ans.id)}
              style={{ minHeight: 32, padding: '0 12px', fontSize: 12 }}
            >
              <Icon name="revenue" size={13} />
              Helpful ({ans.helpfulVotes ?? 0})
            </Button>

            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              {ans.canEdit && !post.isLocked && editingCommentId !== ans.id && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingCommentId(ans.id);
                    setEditCommentBody(ans.content || '');
                  }}
                  className="fm-link"
                  style={{ background: 'none', border: 0, cursor: 'pointer', fontSize: 12 }}
                >
                  Edit
                </button>
              )}
              {ans.author?.id && ans.author.id === viewer?.id && (
                <button
                  type="button"
                  onClick={() => handleDeleteComment(ans.id)}
                  className="fm-link"
                  style={{ background: 'none', border: 0, cursor: 'pointer', fontSize: 12, color: 'var(--fm-amber-ink)' }}
                >
                  Delete
                </button>
              )}
              {!post.isLocked && (
                <button
                  type="button"
                  onClick={() => setReplyingTo({ id: ans.id, name: ans.author?.name || 'Member' })}
                  className="fm-link"
                  style={{ background: 'none', border: 0, cursor: 'pointer', fontSize: 12 }}
                >
                  Reply
                </button>
              )}
            </div>
          </div>
        </Card>
        {(ans.replies || []).map((child) => renderNode(child, depth + 1))}
      </div>
    );
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      {/* 1. Page Header */}
      <PageHeader
        breadcrumbs={[
          { label: 'Startup', href: '/startup/dashboard' },
          { label: 'Community', href: '/startup/community' },
          { label: `#${post.spaceName}` },
        ]}
        title={post.title}
        subtitle={`${post.type} · ${post.author?.name || 'Member'}${post.timestamp ? ` · ${post.timestamp}` : ''}`}
        actions={
          <Link href="/startup/community" className="fm-btn fm-btn--ghost">
            <Icon name="community" size={16} />
            Back to feed
          </Link>
        }
      />

      {/* Status / Moderation Banners */}
      {post.isFlagged && (
        <Banner>
          <strong>Trust &amp; Safety Notice:</strong> This discussion has been reported and is pending moderation review.
        </Banner>
      )}
      {post.isRemoved && (
        <Banner>
          <strong>{post.status === 'removed' ? 'Removed by moderators:' : 'Hidden pending moderation:'}</strong>{' '}
          {post.status === 'removed'
            ? `Only you can still see this post. Reason: ${post.removedReason || 'violates community guidelines'}.`
            : 'Only you can still see this post while moderators review it.'}
        </Banner>
      )}

      {/* 2. Content Row (1.8:1) */}
      <div className="fm-row" style={{ alignItems: 'flex-start' }}>
        {/* Left: Main Post + Accepted Solution + Comments + Composer */}
        <section style={{ flex: '1.8 1 560px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <Card variant="lg">
            {/* Author & Badges */}
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
                gap: 12,
                paddingBottom: 14,
                borderBottom: '1px solid var(--fm-track)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <Avatar name={post.author?.name || 'Member'} src={post.author?.avatarUrl || undefined} size={40} />
                <div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                    {post.author?.id ? (
                      <Link href={`/community/profile/${post.author.id}`} className="fm-link" style={{ color: 'var(--fm-ink)', fontSize: 15 }}>
                        {post.author.name}
                      </Link>
                    ) : (
                      <span style={{ fontWeight: 700, fontSize: 15 }}>{post.author?.name}</span>
                    )}
                    {post.author?.verified && <Badge variant="soft">Verified</Badge>}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                    {[post.author?.role, post.author?.organization, post.timestamp].filter(Boolean).join(' · ')}
                  </div>
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                {post.isPinned && <Badge variant="warn">Pinned</Badge>}
                {post.isLocked && <Badge variant="neutral">Locked</Badge>}
                <Badge variant="neutral">{post.type}</Badge>
                {post.stageBadge && <Badge variant="warn">{post.stageBadge}</Badge>}
              </div>
            </div>

            {/* Body */}
            <p style={{ margin: '16px 0 0', fontSize: 14, lineHeight: 1.65, whiteSpace: 'pre-line' }}>
              {post.content}
            </p>

            {/* Poll */}
            {post.pollData && <PollCard poll={post.pollData} onVote={handlePollVote} />}

            {/* Tags */}
            {post.tags && post.tags.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 14 }}>
                {post.tags.map((tag) => (
                  <span
                    key={tag}
                    style={{
                      padding: '3px 10px',
                      borderRadius: 'var(--fm-r-pill)',
                      border: '1px solid var(--fm-border)',
                      background: 'var(--fm-bg)',
                      color: 'var(--fm-muted)',
                      fontSize: 12,
                      fontWeight: 500,
                    }}
                  >
                    #{tag}
                  </span>
                ))}
              </div>
            )}

            {/* Action Bar */}
            <div
              style={{
                marginTop: 16,
                paddingTop: 14,
                borderTop: '1px solid var(--fm-track)',
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                <Button
                  variant={post.userUpvoted ? 'primary' : 'sm'}
                  onClick={handleToggleHelpfulPost}
                  style={{ minHeight: 36, padding: '0 14px', fontSize: 13 }}
                >
                  <Icon name="revenue" size={14} />
                  Helpful ({post.helpfulVotes ?? 0})
                </Button>

                {post.type === 'Discussion' && (
                  <>
                    <Button
                      variant={post.isJoinedDiscussion ? 'primary' : 'sm'}
                      onClick={handleToggleJoinDiscussion}
                      style={{ minHeight: 36, padding: '0 14px', fontSize: 13 }}
                    >
                      <Icon name="team" size={14} />
                      {post.isJoinedDiscussion ? 'Joined topic' : 'Join discussion'} ({post.participantCount ?? 0})
                    </Button>
                    <button
                      type="button"
                      onClick={handleToggleParticipants}
                      className="fm-link"
                      style={{ background: 'none', border: 0, cursor: 'pointer', fontSize: 13 }}
                    >
                      {showParticipants ? 'Hide members' : 'View members'}
                    </button>
                  </>
                )}

                {isAuthor && post.canEdit && (
                  <Button
                    variant="ghost"
                    onClick={() => setEditingPostOpen(true)}
                    style={{ minHeight: 36, padding: '0 12px', fontSize: 13 }}
                  >
                    <Icon name="edit" size={14} />
                    Edit
                  </Button>
                )}

                {isAuthor && (
                  <Button
                    variant="ghost"
                    onClick={handleDeletePost}
                    style={{ minHeight: 36, padding: '0 12px', fontSize: 13, color: 'var(--fm-amber-ink)' }}
                  >
                    <Icon name="delete" size={14} />
                    Delete
                  </Button>
                )}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <Button
                  variant="ghost"
                  iconOnly
                  aria-label={post.userBookmarked ? 'Remove bookmark' : 'Bookmark post'}
                  aria-pressed={post.userBookmarked}
                  onClick={handleToggleBookmark}
                  style={{
                    minHeight: 36,
                    width: 36,
                    ...(post.userBookmarked ? { borderColor: 'var(--fm-green)', color: 'var(--fm-green)' } : {}),
                  }}
                >
                  <Icon name="shortlist" size={15} />
                </Button>
                <Button
                  variant="ghost"
                  iconOnly
                  aria-label="Share thread link"
                  style={{ minHeight: 36, width: 36 }}
                  onClick={() => {
                    if (typeof window !== 'undefined' && navigator.clipboard) {
                      navigator.clipboard.writeText(window.location.href);
                      notify('Thread link copied!');
                    }
                  }}
                >
                  <Icon name="integrations" size={15} />
                </Button>
              </div>
            </div>

            {post.type === 'Discussion' && showParticipants && (
              <div
                style={{
                  marginTop: 14,
                  padding: 12,
                  borderRadius: 'var(--fm-r-sm)',
                  background: 'var(--fm-bg)',
                  border: '1px solid var(--fm-border)',
                }}
              >
                <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8 }}>
                  Topic participants ({post.participantCount ?? 0})
                </div>
                {participants.length === 0 ? (
                  <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)' }}>
                    No members have joined this topic yet.
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {participants.map((p) => (
                      <Link
                        key={p.user.id}
                        href={`/community/profile/${p.user.id}`}
                        className="fm-btn fm-btn--ghost"
                        style={{ minHeight: 30, padding: '0 10px', fontSize: 12 }}
                      >
                        {p.user.display_name}
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            )}
          </Card>

          {/* Accepted Solution */}
          {acceptedAnswer && (
            <Card variant="soft">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 700, color: 'var(--fm-green-deep)' }}>
                  <Icon name="done" size={16} />
                  Official accepted solution
                </span>
                {acceptedAnswer.expertBadge && <Badge variant="warn">{acceptedAnswer.expertBadge}</Badge>}
              </div>
              <p style={{ margin: '10px 0 12px', fontSize: 14, lineHeight: 1.6, whiteSpace: 'pre-line', color: 'var(--fm-ink)' }}>
                {acceptedAnswer.content}
              </p>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--fm-green-deep)', paddingTop: 10, borderTop: '1px solid rgba(31, 92, 70, 0.16)' }}>
                <span>Answered by {acceptedAnswer.author?.name}</span>
                <span>{acceptedAnswer.helpfulVotes ?? 0} helpful votes</span>
              </div>
            </Card>
          )}

          {/* Answers / Replies */}
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
              <h2 className="fm-display" style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>
                {post.type === 'Discussion'
                  ? `Topic discussion (${comments.length})`
                  : `Answers & discussion (${comments.length})`}
              </h2>
              <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Oldest first</span>
            </div>

            {commentsLoading ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <SkeletonCard lines={3} />
                <SkeletonCard lines={3} />
              </div>
            ) : commentsError ? (
              <Card variant="warn">
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <span style={{ fontSize: 13 }}>{commentsError}</span>
                  <Button variant="ghost" onClick={loadComments}>
                    Retry
                  </Button>
                </div>
              </Card>
            ) : comments.length === 0 ? (
              <Card>
                <EmptyState
                  icon="message"
                  title={post.type === 'Discussion' ? 'No replies yet' : 'No answers yet'}
                  description={
                    post.type === 'Discussion'
                      ? 'Join the topic and start the discussion below.'
                      : 'Share your experience below to help this founder.'
                  }
                />
              </Card>
            ) : (
              <div>{commentTree.map((root) => renderNode(root, 0))}</div>
            )}
          </div>

          {/* Answer Composer */}
          {post.isLocked ? (
            <Card>
              <div style={{ textAlign: 'center', fontSize: 13, color: 'var(--fm-muted)' }}>
                This thread is locked by a moderator. New answers are disabled.
              </div>
            </Card>
          ) : (
            <Card variant="lg">
              <form onSubmit={handleAddAnswer} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {replyingTo && (
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '8px 12px',
                      borderRadius: 'var(--fm-r-sm)',
                      background: 'var(--fm-bg)',
                      fontSize: 12,
                    }}
                  >
                    <span>
                      Replying to <strong>{replyingTo.name}</strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => setReplyingTo(null)}
                      className="fm-link"
                      style={{ background: 'none', border: 0, cursor: 'pointer', fontSize: 12 }}
                    >
                      Cancel
                    </button>
                  </div>
                )}

                <label htmlFor="thread-answer-input" style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fm-muted)' }}>
                  {post.type === 'Discussion'
                    ? `Discuss as ${viewer?.name || 'Founder'} (${viewer?.role || 'Startup Founder'})`
                    : `Your answer as ${viewer?.name || 'Founder'} (${viewer?.role || 'Startup Founder'})`}
                </label>

                <textarea
                  id="thread-answer-input"
                  rows={4}
                  value={newAnswerText}
                  onChange={(e) => setNewAnswerText(e.target.value)}
                  placeholder="Share your technical experience, reference circulars, or provide step-by-step guidance…"
                  className="fm-textarea"
                  required
                />

                {(answerFieldErrors.body || answerError) && (
                  <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                    {answerFieldErrors.body || answerError}
                  </p>
                )}

                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                    Keep answers constructive and specific.
                  </span>
                  <Button type="submit" variant="primary" loading={answerSubmitting} disabled={!newAnswerText.trim()}>
                    <Icon name="next" size={16} />
                    {answerSubmitting ? 'Posting…' : post.type === 'Discussion' ? 'Post reply' : 'Post answer'}
                  </Button>
                </div>
              </form>
            </Card>
          )}
        </section>

        {/* Right Context Column */}
        <aside style={{ flex: '1 1 320px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <Card variant="hero" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fm-gold)' }}>
              <Icon name="mentor" size={15} />
              Need personalized guidance?
            </div>
            <p style={{ margin: 0, fontSize: 14, color: 'rgba(246, 241, 231, 0.86)', lineHeight: 1.55 }}>
              Connect 1-on-1 with accredited mentors specializing in Indian startup taxation, venture scaling, and system architecture.
            </p>
            <Link
              href="/startup/mentors"
              className="fm-btn fm-btn--light"
              style={{ width: '100%', color: 'var(--fm-green-deep)' }}
            >
              <Icon name="mentor" size={16} />
              Browse mentors
            </Link>
          </Card>

          <Card>
            <h3 className="fm-display" style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>
              Thread details
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--fm-muted)' }}>Space</span>
                <strong>#{post.spaceName}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--fm-muted)' }}>Type</span>
                <strong>{post.type}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--fm-muted)' }}>Helpful votes</span>
                <strong>{post.helpfulVotes ?? 0}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--fm-muted)' }}>{post.type === 'Discussion' ? 'Replies' : 'Answers'}</span>
                <strong>{comments.length}</strong>
              </div>
            </div>
          </Card>

          <Card variant="soft">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 14, color: 'var(--fm-green-deep)' }}>
              <Icon name="trust" size={16} />
              Statutory advice disclaimer
            </div>
            <p style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--fm-green-deep)', lineHeight: 1.55 }}>
              Discussions and answers in the Community represent peer opinions and operational experiences, not professional legal, tax, or financial advisory.
            </p>
          </Card>
        </aside>
      </div>

      {/* Edit Post Modal */}
      <EditThreadPostModal
        open={editingPostOpen}
        onOpenChange={setEditingPostOpen}
        post={post}
        onSaved={(mapped) => {
          setPost((prev) => (prev ? { ...prev, ...mapped } : mapped));
          setEditingPostOpen(false);
          notify('Post updated');
        }}
      />
    </div>
  );
}

function EditThreadPostModal({
  open,
  onOpenChange,
  post,
  onSaved,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  post: ThreadPost;
  onSaved: (mapped: ThreadPost) => void;
}) {
  const [title, setTitle] = useState(post.title);
  const [content, setContent] = useState(post.content);
  const [tagsInput, setTagsInput] = useState((post.tags || []).join(', '));
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [scanIssues, setScanIssues] = useState<ComplianceIssue[]>([]);
  const [scanVerdict, setScanVerdict] = useState('allow');
  const scanAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(post.title || '');
    setContent(post.content || '');
    setTagsInput((post.tags || []).join(', '));
    setServerError('');
    setFieldErrors({});
    setScanIssues([]);
    setScanVerdict('allow');
  }, [open, post]);

  useEffect(() => {
    if (!open || !content.trim()) {
      setScanIssues([]);
      setScanVerdict('allow');
      return undefined;
    }
    const timer = setTimeout(() => {
      if (scanAbortRef.current) scanAbortRef.current.abort();
      const controller = new AbortController();
      scanAbortRef.current = controller;
      api.community
        .composeScan({ title: title.trim() ? title : null, content }, controller.signal)
        .then((out: { issues?: ComplianceIssue[]; verdict?: string }) => {
          setScanIssues(out.issues || []);
          setScanVerdict(out.verdict || 'allow');
        })
        .catch(() => {});
    }, 600);
    return () => clearTimeout(timer);
  }, [open, title, content]);

  const hasCriticalIssue = scanVerdict === 'block';

  const handleSave = async () => {
    if (!title.trim() || !content.trim() || hasCriticalIssue || submitting) return;
    const tags = tagsInput
      .split(',')
      .map((t) => t.trim().replace(/^#/, ''))
      .filter(Boolean);

    setSubmitting(true);
    setServerError('');
    setFieldErrors({});
    try {
      const updated = await api.community.updatePost(post.id, {
        title: title.trim(),
        content: content.trim(),
        tags,
      });
      onSaved(mapPost(updated) as ThreadPost);
    } catch (err) {
      setServerError((err as Error)?.message || 'Could not update the post.');
      setFieldErrors(fileFieldErrors(err) as Record<string, string>);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Edit post"
      description={`In #${post.spaceName} · ${post.type}`}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={submitting}>
            Cancel
          </Button>
          <Button
            variant="primary"
            loading={submitting}
            disabled={!title.trim() || !content.trim() || hasCriticalIssue}
            onClick={handleSave}
          >
            Save changes
          </Button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {serverError && <Banner>{serverError}</Banner>}

        <div>
          <label htmlFor="edit-post-title" style={{ display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--fm-muted)', marginBottom: 6 }}>
            Title
          </label>
          <input
            id="edit-post-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="fm-input"
          />
          {fieldErrors.title && (
            <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-amber-ink)' }}>{fieldErrors.title}</p>
          )}
        </div>

        <div>
          <label htmlFor="edit-post-content" style={{ display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--fm-muted)', marginBottom: 6 }}>
            Details
          </label>
          <textarea
            id="edit-post-content"
            rows={5}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            className="fm-textarea"
          />
          {fieldErrors.content && (
            <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-amber-ink)' }}>{fieldErrors.content}</p>
          )}
        </div>

        <div>
          <label htmlFor="edit-post-tags" style={{ display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--fm-muted)', marginBottom: 6 }}>
            Tags (comma-separated)
          </label>
          <input
            id="edit-post-tags"
            type="text"
            value={tagsInput}
            onChange={(e) => setTagsInput(e.target.value)}
            className="fm-input"
          />
        </div>

        {scanIssues.length > 0 && (
          <Banner>
            <div>
              <strong>{hasCriticalIssue ? 'Blocked by community safety rules:' : 'Safety notice:'}</strong>{' '}
              {scanIssues.map((i) => i.message).join(' ')}
            </div>
          </Banner>
        )}
      </div>
    </Modal>
  );
}

export default function SinglePostThreadPage() {
  return (
    <AppShell role="startup">
      <ToastProvider>
        <Suspense fallback={<PostThreadSkeleton />}>
          <SinglePostThreadContent />
        </Suspense>
      </ToastProvider>
    </AppShell>
  );
}
