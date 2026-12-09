'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import '@/styles/forma.css';
import { api, fileFieldErrors } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { postTypeLabel } from '../community-api';
import {
  AppShell,
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  Modal,
  PageHeader,
  SkeletonTable,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { CommunityProfileSkeleton } from './loading';

const PAGE_SIZE = 20;

interface ProfileUser {
  id: string;
  display_name: string;
  handle: string | null;
  avatar_url: string | null;
  avatar_initials: string | null;
  verified: boolean;
  headline: string | null;
}

interface CommunityProfileData {
  user: ProfileUser;
  joined_at: string;
  post_count: number;
  follower_count: number;
  following_count: number;
  is_following: boolean;
  follows_me: boolean;
  is_me: boolean;
}

interface ProfilePostItem {
  id: string;
  space_id: string;
  space_name: string;
  post_type: string;
  title: string;
  content: string;
  tags: string[];
  is_anonymous: boolean;
  status: string;
  helpful_votes: number;
  comment_count: number;
  created_at: string;
  updated_at: string;
}

interface SavedBookmarkItem {
  post_id: string;
  space_name: string;
  post_type: string;
  title: string;
  helpful_votes: number;
  comment_count: number;
  bookmarked_at: string;
  author?: { display_name?: string } | null;
}

interface FollowRowItem {
  user: ProfileUser;
  followed_at: string;
  is_following: boolean;
  is_me: boolean;
}

interface MyStats {
  helpful_votes_received: number;
  accepted_answers: number;
}

interface DraftToEdit {
  id: string;
  spaceId: string;
  spaceName: string;
  type: string;
  title: string;
  content: string;
  tags: string[];
  isAnonymous: boolean;
}

interface ComplianceIssue {
  message: string;
}

function memberSince(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
}

function postDate(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

function usePagedList<T>(
  fetchPage: (cursor: string | null, signal?: AbortSignal) => Promise<{ items: T[]; has_more: boolean; next_cursor: string | null }>,
  deps: React.DependencyList
) {
  const [items, setItems] = useState<T[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(
    async (after: string | null, signal?: AbortSignal) => {
      if (after) setLoadingMore(true);
      try {
        const page = await fetchPage(after, signal);
        setItems((prev) => (after ? [...prev, ...(page.items || [])] : page.items || []));
        setCursor(page.has_more ? page.next_cursor : null);
        setError('');
      } catch (err) {
        if ((err as Error)?.name === 'AbortError') return;
        setError((err as Error)?.message || 'Could not load this list.');
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    deps
  );

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setItems([]);
    load(null, controller.signal);
    return () => controller.abort();
  }, [load]);

  return {
    items,
    setItems,
    cursor,
    loading,
    loadingMore,
    error,
    retry: () => {
      setLoading(true);
      load(null);
    },
    loadMore: () => load(cursor),
  };
}

function CommunityProfileContent() {
  const { toast } = useToast();
  const { user, loading: authLoading } = useAuth();
  const profileId = (user as { id?: string } | null)?.id || null;

  const notify = useCallback(
    (title: string, variant: 'default' | 'warn' = 'default') => {
      toast({ title, variant });
    },
    [toast]
  );

  const [profile, setProfile] = useState<CommunityProfileData | null>(null);
  const [myStats, setMyStats] = useState<MyStats | null>(null);
  const [profileError, setProfileError] = useState<{ status: number; message: string } | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [tab, setTab] = useState<'Posts' | 'Drafts' | 'Saved' | 'Followers' | 'Following'>('Posts');
  const [editingDraft, setEditingDraft] = useState<DraftToEdit | null>(null);

  const loadProfile = useCallback(
    (signal?: AbortSignal) => {
      if (!profileId || !user) return;
      setProfileLoading(true);
      setProfileError(null);
      api.communityProfiles
        .get(profileId, signal)
        .then((out: CommunityProfileData) => setProfile(out))
        .catch((err: { name?: string; status?: number; message?: string }) => {
          if (err?.name === 'AbortError') return;
          setProfileError({
            status: err?.status || 0,
            message: err?.message || 'Could not load this profile.',
          });
        })
        .finally(() => setProfileLoading(false));
    },
    [profileId, user]
  );

  useEffect(() => {
    if (!profileId || !user) return undefined;
    const controller = new AbortController();
    loadProfile(controller.signal);
    api.community
      .getMyStats()
      .then((out: MyStats) => setMyStats(out))
      .catch(() => {});
    return () => controller.abort();
  }, [profileId, user, loadProfile]);

  const isMe = Boolean(profile?.is_me);
  const canFetch = Boolean(profileId && user);
  const canFetchOwn = Boolean(canFetch && isMe);

  const emptyPage = () => Promise.resolve({ items: [], has_more: false, next_cursor: null });

  const posts = usePagedList<ProfilePostItem>(
    (cursor, signal) =>
      canFetch && profileId
        ? api.communityProfiles.posts(profileId, { limit: PAGE_SIZE, cursor: cursor || undefined }, signal)
        : emptyPage(),
    [profileId, canFetch]
  );
  const followers = usePagedList<FollowRowItem>(
    (cursor, signal) =>
      canFetch && profileId
        ? api.communityProfiles.followers(profileId, { limit: PAGE_SIZE, cursor: cursor || undefined }, signal)
        : emptyPage(),
    [profileId, canFetch]
  );
  const following = usePagedList<FollowRowItem>(
    (cursor, signal) =>
      canFetch && profileId
        ? api.communityProfiles.following(profileId, { limit: PAGE_SIZE, cursor: cursor || undefined }, signal)
        : emptyPage(),
    [profileId, canFetch]
  );
  const drafts = usePagedList<ProfilePostItem>(
    (cursor, signal) =>
      canFetchOwn && profileId
        ? api.communityProfiles.posts(
            profileId,
            { limit: PAGE_SIZE, cursor: cursor || undefined, status: 'draft' },
            signal
          )
        : emptyPage(),
    [profileId, canFetchOwn]
  );
  const saved = usePagedList<SavedBookmarkItem>(
    (cursor, signal) =>
      canFetchOwn
        ? api.community.listBookmarks({ limit: PAGE_SIZE, cursor: cursor || undefined }, signal)
        : emptyPage(),
    [canFetchOwn]
  );

  const toggleRowFollow = async (row: FollowRowItem, listState: typeof followers) => {
    try {
      const updated = row.is_following
        ? await api.communityProfiles.unfollow(row.user.id)
        : await api.communityProfiles.follow(row.user.id);
      listState.setItems((prev) =>
        prev.map((r) => (r.user.id === row.user.id ? { ...r, is_following: updated.is_following } : r))
      );
      if (isMe) {
        setProfile((p) =>
          p ? { ...p, following_count: Math.max(0, p.following_count + (updated.is_following ? 1 : -1)) } : p
        );
      }
    } catch (err) {
      notify((err as Error)?.message || 'Could not update the follow.', 'warn');
    }
  };

  const removeFollower = async (row: FollowRowItem) => {
    if (typeof window !== 'undefined' && !window.confirm(`Remove ${row.user.display_name} from your followers?`)) {
      return;
    }
    try {
      await api.communityProfiles.removeFollower(row.user.id);
      followers.setItems((prev) => prev.filter((r) => r.user.id !== row.user.id));
      setProfile((p) => (p ? { ...p, follower_count: Math.max(0, p.follower_count - 1) } : p));
      notify(`${row.user.display_name} no longer follows you.`);
    } catch (err) {
      notify((err as Error)?.message || 'Could not remove the follower.', 'warn');
    }
  };

  const unfollowFromList = async (row: FollowRowItem) => {
    try {
      await api.communityProfiles.unfollow(row.user.id);
      following.setItems((prev) => prev.filter((r) => r.user.id !== row.user.id));
      setProfile((p) => (p ? { ...p, following_count: Math.max(0, p.following_count - 1) } : p));
      notify(`Unfollowed ${row.user.display_name}.`);
    } catch (err) {
      notify((err as Error)?.message || 'Could not unfollow.', 'warn');
    }
  };

  const deletePost = async (post: ProfilePostItem, { isDraft = false } = {}) => {
    if (
      typeof window !== 'undefined' &&
      !window.confirm(
        isDraft
          ? 'Delete this draft? This cannot be undone.'
          : 'Delete this post? It will disappear from the community.'
      )
    ) {
      return;
    }
    try {
      await api.community.deletePost(post.id);
      if (isDraft) {
        drafts.setItems((prev) => prev.filter((p) => p.id !== post.id));
        notify('Draft deleted.');
      } else {
        posts.setItems((prev) => prev.filter((p) => p.id !== post.id));
        setProfile((p) => (p ? { ...p, post_count: Math.max(0, p.post_count - 1) } : p));
        notify('Post deleted.');
      }
    } catch (err) {
      notify((err as Error)?.message || 'Could not delete the post.', 'warn');
    }
  };

  const publishDraft = async (draft: ProfilePostItem) => {
    try {
      const published = await api.community.publishPost(draft.id);
      drafts.setItems((prev) => prev.filter((p) => p.id !== draft.id));
      posts.setItems((prev) => [published, ...prev]);
      setProfile((p) => (p ? { ...p, post_count: p.post_count + 1 } : p));
      notify(`Published to #${published.space_name}.`);
    } catch (err) {
      notify((err as Error)?.message || 'Could not publish the draft.', 'warn');
    }
  };

  const unsavePost = async (item: SavedBookmarkItem) => {
    try {
      await api.community.removeBookmark(item.post_id);
      saved.setItems((prev) => prev.filter((s) => s.post_id !== item.post_id));
      notify('Removed from saved posts.');
    } catch (err) {
      notify((err as Error)?.message || 'Could not remove saved post.', 'warn');
    }
  };

  const tabOptions = useMemo(
    () => [
      { value: 'Posts', label: 'Posts', count: profile?.post_count || undefined },
      ...(isMe
        ? [
            { value: 'Drafts', label: 'Drafts', count: drafts.items.length || undefined },
            { value: 'Saved', label: 'Saved', count: saved.items.length || undefined },
          ]
        : []),
      { value: 'Followers', label: 'Followers', count: profile?.follower_count || undefined },
      { value: 'Following', label: 'Following', count: profile?.following_count || undefined },
    ],
    [isMe, profile?.post_count, profile?.follower_count, profile?.following_count, drafts.items.length, saved.items.length]
  );

  if (authLoading || (user && profileLoading)) {
    return <CommunityProfileSkeleton />;
  }

  if (!user) {
    return (
      <Card variant="lg">
        <EmptyState
          icon="community"
          title="Sign in to view your community profile"
          description="Manage your posts, drafts, saved discussions, and followers after signing in."
          actionLabel="Sign in"
          actionHref="/login"
        />
      </Card>
    );
  }

  if (profileError || !profile) {
    const notFound = profileError?.status === 404;
    return (
      <Card variant="warn">
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 16 }}>
              {notFound ? 'Member not found' : 'Could not load this profile'}
            </div>
            <div style={{ fontSize: 13, marginTop: 4 }}>
              {notFound
                ? 'This member does not exist or has left the platform.'
                : profileError?.message || 'Please try again.'}
            </div>
          </div>
          {!notFound && (
            <Button variant="ghost" onClick={() => loadProfile()}>
              Retry
            </Button>
          )}
        </div>
      </Card>
    );
  }

  const renderFollowList = (state: typeof followers, emptyTitle: string, emptyDesc: string, manage: 'followers' | 'unfollow') => {
    if (state.loading) return <SkeletonTable rows={4} />;
    if (state.error) {
      return (
        <Card variant="warn">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <span style={{ fontSize: 13 }}>{state.error}</span>
            <Button variant="ghost" onClick={state.retry}>
              Retry
            </Button>
          </div>
        </Card>
      );
    }
    if (state.items.length === 0) {
      return (
        <EmptyState
          icon="team"
          title={emptyTitle}
          description={emptyDesc}
          actionLabel="Explore community"
          actionHref="/startup/community"
        />
      );
    }
    return (
      <div>
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {state.items.map((row, idx) => (
            <li
              key={row.user.id}
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                padding: '14px 0',
                borderTop: idx === 0 ? 'none' : '1px solid var(--fm-track)',
              }}
            >
              <Link
                href={`/community/profile/${row.user.id}`}
                style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: 1 }}
              >
                <Avatar name={row.user.display_name} src={row.user.avatar_url || undefined} size={38} />
                <div style={{ minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <span style={{ fontWeight: 700, fontSize: 14 }}>{row.user.display_name}</span>
                    {row.user.verified && <Badge variant="soft">Verified</Badge>}
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                    {row.user.headline || `Member since ${memberSince(row.followed_at)}`}
                  </div>
                </div>
              </Link>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                {!row.is_me &&
                  (manage === 'unfollow' ? (
                    <Button variant="ghost" onClick={() => unfollowFromList(row)} style={{ minHeight: 34, padding: '0 12px', fontSize: 12 }}>
                      Unfollow
                    </Button>
                  ) : (
                    <Button
                      variant={row.is_following ? 'ghost' : 'primary'}
                      onClick={() => toggleRowFollow(row, state)}
                      style={{ minHeight: 34, padding: '0 12px', fontSize: 12 }}
                    >
                      {row.is_following ? 'Following' : 'Follow back'}
                    </Button>
                  ))}
                {manage === 'followers' && isMe && !row.is_me && (
                  <Button
                    variant="ghost"
                    onClick={() => removeFollower(row)}
                    style={{ minHeight: 34, padding: '0 12px', fontSize: 12 }}
                  >
                    Remove
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
        {state.cursor && (
          <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 12 }}>
            <Button variant="ghost" loading={state.loadingMore} onClick={state.loadMore}>
              Load more
            </Button>
          </div>
        )}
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
          { label: 'My profile' },
        ]}
        title="My community profile"
        subtitle="Manage your published posts, drafts, saved bookmarks, and community connections."
        actions={
          <Link href="/startup/community" className="fm-btn fm-btn--ghost">
            <Icon name="community" size={16} />
            Back to community
          </Link>
        }
      />

      {/* 2. Hero Row (2:1) */}
      <div className="fm-row">
        <Card variant="hero" style={{ flex: '2 1 520px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 18 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16, minWidth: 0 }}>
            <Avatar name={profile.user.display_name} src={profile.user.avatar_url || undefined} size={64} />
            <div style={{ minWidth: 0 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                <h2 className="fm-display" style={{ margin: 0, fontSize: 24, fontWeight: 800, color: 'var(--fm-cream)' }}>
                  {profile.user.display_name}
                </h2>
                {profile.user.verified && (
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      padding: '3px 10px',
                      borderRadius: 'var(--fm-r-pill)',
                      background: 'var(--fm-gold)',
                      color: 'var(--fm-ink)',
                      fontSize: 12,
                      fontWeight: 700,
                    }}
                  >
                    <Icon name="done" size={13} />
                    Verified
                  </span>
                )}
              </div>
              {profile.user.headline && (
                <p style={{ margin: '6px 0 0', fontSize: 14, color: 'rgba(246, 241, 231, 0.88)' }}>
                  {profile.user.headline}
                </p>
              )}
              <p style={{ margin: '6px 0 0', fontSize: 12, color: 'rgba(246, 241, 231, 0.72)' }}>
                {profile.user.handle ? `@${profile.user.handle} · ` : ''}
                Member since {memberSince(profile.joined_at)}
              </p>
            </div>
          </div>

          <Link href="/startup/community" className="fm-btn fm-btn--light">
            Start conversation
            <Icon name="next" size={16} />
          </Link>
        </Card>

        <Card variant="lg" style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12 }}>
          <div className="fm-display" style={{ fontSize: 16, fontWeight: 700 }}>
            Community impact
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <div style={{ flex: 1, padding: '12px 14px', borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-bg)' }}>
              <div className="fm-display" style={{ fontSize: 24, fontWeight: 700 }}>
                {myStats?.helpful_votes_received ?? '—'}
              </div>
              <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Helpful votes</div>
            </div>
            <div style={{ flex: 1, padding: '12px 14px', borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-bg)' }}>
              <div className="fm-display" style={{ fontSize: 24, fontWeight: 700, color: 'var(--fm-green)' }}>
                {myStats?.accepted_answers ?? '—'}
              </div>
              <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Accepted answers</div>
            </div>
          </div>
        </Card>
      </div>

      {/* 3. Stat Row */}
      <div className="fm-row">
        <div style={{ flex: '1 1 220px' }}>
          <StatCard
            icon="message"
            label="Published posts"
            value={profile.post_count > 0 ? profile.post_count : null}
            actionLabel={profile.post_count === 0 ? 'Write your first post' : 'View posts'}
            actionHref={profile.post_count === 0 ? '/startup/community' : undefined}
            onAction={profile.post_count > 0 ? () => setTab('Posts') : undefined}
          />
        </div>
        <div style={{ flex: '1 1 220px' }}>
          <StatCard
            icon="team"
            label="Followers"
            value={profile.follower_count > 0 ? profile.follower_count : null}
            actionLabel="View followers"
            onAction={() => setTab('Followers')}
          />
        </div>
        <div style={{ flex: '1 1 220px' }}>
          <StatCard
            icon="candidates"
            label="Following"
            value={profile.following_count > 0 ? profile.following_count : null}
            actionLabel="Manage following"
            onAction={() => setTab('Following')}
          />
        </div>
      </div>

      {/* 4. Tabs + List Card */}
      <FilterChips
        options={tabOptions}
        value={tab}
        onChange={(v) => setTab(v as typeof tab)}
        ariaLabel="Profile sections"
      />

      <Card variant="lg">
        {tab === 'Posts' &&
          (posts.loading ? (
            <SkeletonTable rows={4} />
          ) : posts.error ? (
            <Card variant="warn">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <span style={{ fontSize: 13 }}>{posts.error}</span>
                <Button variant="ghost" onClick={posts.retry}>
                  Retry
                </Button>
              </div>
            </Card>
          ) : posts.items.length === 0 ? (
            <EmptyState
              icon="message"
              title="No published posts yet"
              description="Questions, milestones, and discussions you publish will appear here."
              actionLabel="Start a conversation"
              actionHref="/startup/community"
            />
          ) : (
            <div>
              <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {posts.items.map((post, idx) => (
                  <li
                    key={post.id}
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'flex-start',
                      justifyContent: 'space-between',
                      gap: 12,
                      padding: '14px 0',
                      borderTop: idx === 0 ? 'none' : '1px solid var(--fm-track)',
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                        <Badge variant="neutral">{postTypeLabel(post.post_type)}</Badge>
                        <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>in #{post.space_name}</span>
                        {post.is_anonymous && <Badge variant="warn">Anonymous</Badge>}
                        {post.status !== 'published' && post.status !== 'flagged' && (
                          <Badge variant="warn">{post.status}</Badge>
                        )}
                      </div>
                      <Link
                        href={`/community/posts/${post.id}`}
                        className="fm-link fm-display"
                        style={{ display: 'block', marginTop: 6, fontSize: 16, fontWeight: 700, color: 'var(--fm-ink)' }}
                      >
                        {post.title}
                      </Link>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginTop: 6, fontSize: 12, color: 'var(--fm-muted)' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Icon name="revenue" size={13} />
                          {post.helpful_votes}
                        </span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Icon name="message" size={13} />
                          {post.comment_count}
                        </span>
                        <span>{postDate(post.created_at)}</span>
                      </div>
                    </div>
                    {isMe && (
                      <Button
                        variant="ghost"
                        iconOnly
                        aria-label={`Delete post ${post.title}`}
                        style={{ minHeight: 36, width: 36 }}
                        onClick={() => deletePost(post)}
                      >
                        <Icon name="delete" size={15} />
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
              {posts.cursor && (
                <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 12 }}>
                  <Button variant="ghost" loading={posts.loadingMore} onClick={posts.loadMore}>
                    Load more posts
                  </Button>
                </div>
              )}
            </div>
          ))}

        {tab === 'Drafts' &&
          isMe &&
          (drafts.loading ? (
            <SkeletonTable rows={3} />
          ) : drafts.error ? (
            <Card variant="warn">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <span style={{ fontSize: 13 }}>{drafts.error}</span>
                <Button variant="ghost" onClick={drafts.retry}>
                  Retry
                </Button>
              </div>
            </Card>
          ) : drafts.items.length === 0 ? (
            <EmptyState
              icon="edit"
              title="No saved drafts"
              description="Use Save draft when composing a post to keep work in progress here."
              actionLabel="Compose a post"
              actionHref="/startup/community"
            />
          ) : (
            <div>
              <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {drafts.items.map((draft, idx) => (
                  <li
                    key={draft.id}
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'flex-start',
                      justifyContent: 'space-between',
                      gap: 12,
                      padding: '14px 0',
                      borderTop: idx === 0 ? 'none' : '1px solid var(--fm-track)',
                    }}
                  >
                    <div style={{ minWidth: 0, flex: '1 1 280px' }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                        <Badge variant="neutral">{postTypeLabel(draft.post_type)}</Badge>
                        <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>in #{draft.space_name}</span>
                        <Badge variant="warn">Draft</Badge>
                      </div>
                      <div className="fm-display" style={{ marginTop: 6, fontSize: 16, fontWeight: 700 }}>
                        {draft.title}
                      </div>
                      <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>{draft.content}</p>
                      <div style={{ marginTop: 6, fontSize: 12, color: 'var(--fm-muted)' }}>
                        Updated {postDate(draft.updated_at)}
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Button
                        variant="ghost"
                        onClick={() =>
                          setEditingDraft({
                            id: draft.id,
                            spaceId: draft.space_id,
                            spaceName: draft.space_name,
                            type: postTypeLabel(draft.post_type),
                            title: draft.title,
                            content: draft.content,
                            tags: draft.tags || [],
                            isAnonymous: draft.is_anonymous,
                          })
                        }
                        style={{ minHeight: 36, padding: '0 12px', fontSize: 13 }}
                      >
                        <Icon name="edit" size={14} />
                        Edit
                      </Button>
                      <Button
                        variant="primary"
                        onClick={() => publishDraft(draft)}
                        style={{ minHeight: 36, padding: '0 14px', fontSize: 13 }}
                      >
                        <Icon name="next" size={14} />
                        Publish
                      </Button>
                      <Button
                        variant="ghost"
                        iconOnly
                        aria-label={`Delete draft ${draft.title}`}
                        style={{ minHeight: 36, width: 36 }}
                        onClick={() => deletePost(draft, { isDraft: true })}
                      >
                        <Icon name="delete" size={15} />
                      </Button>
                    </div>
                  </li>
                ))}
              </ul>
              {drafts.cursor && (
                <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 12 }}>
                  <Button variant="ghost" loading={drafts.loadingMore} onClick={drafts.loadMore}>
                    Load more
                  </Button>
                </div>
              )}
            </div>
          ))}

        {tab === 'Saved' &&
          isMe &&
          (saved.loading ? (
            <SkeletonTable rows={3} />
          ) : saved.error ? (
            <Card variant="warn">
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <span style={{ fontSize: 13 }}>{saved.error}</span>
                <Button variant="ghost" onClick={saved.retry}>
                  Retry
                </Button>
              </div>
            </Card>
          ) : saved.items.length === 0 ? (
            <EmptyState
              icon="shortlist"
              title="No saved posts yet"
              description="Bookmark posts in the community feed to revisit them quickly here."
              actionLabel="Browse feed"
              actionHref="/startup/community"
            />
          ) : (
            <div>
              <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
                {saved.items.map((item, idx) => (
                  <li
                    key={item.post_id}
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'flex-start',
                      justifyContent: 'space-between',
                      gap: 12,
                      padding: '14px 0',
                      borderTop: idx === 0 ? 'none' : '1px solid var(--fm-track)',
                    }}
                  >
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                        <Badge variant="neutral">{postTypeLabel(item.post_type)}</Badge>
                        <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                          in #{item.space_name} · by {item.author?.display_name || 'Anonymous'}
                        </span>
                      </div>
                      <Link
                        href={`/community/posts/${item.post_id}`}
                        className="fm-link fm-display"
                        style={{ display: 'block', marginTop: 6, fontSize: 16, fontWeight: 700, color: 'var(--fm-ink)' }}
                      >
                        {item.title}
                      </Link>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginTop: 6, fontSize: 12, color: 'var(--fm-muted)' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Icon name="revenue" size={13} />
                          {item.helpful_votes}
                        </span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                          <Icon name="message" size={13} />
                          {item.comment_count}
                        </span>
                        <span>Saved {postDate(item.bookmarked_at)}</span>
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      onClick={() => unsavePost(item)}
                      style={{ minHeight: 36, padding: '0 12px', fontSize: 13 }}
                    >
                      <Icon name="shortlist" size={14} />
                      Remove
                    </Button>
                  </li>
                ))}
              </ul>
              {saved.cursor && (
                <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 12 }}>
                  <Button variant="ghost" loading={saved.loadingMore} onClick={saved.loadMore}>
                    Load more
                  </Button>
                </div>
              )}
            </div>
          ))}

        {tab === 'Followers' &&
          renderFollowList(
            followers,
            'No followers yet',
            'When founders, mentors, or investors follow your profile, they appear here.',
            'followers'
          )}

        {tab === 'Following' &&
          renderFollowList(
            following,
            'Not following anyone yet',
            'Follow founders and mentors from their community profiles.',
            'unfollow'
          )}
      </Card>

      {/* Edit Draft Modal */}
      <EditDraftModal
        draft={editingDraft}
        onClose={() => setEditingDraft(null)}
        onSavedDraft={(updated) => {
          drafts.setItems((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
          setEditingDraft(null);
          notify('Draft updated.');
        }}
        onPublished={(published) => {
          drafts.setItems((prev) => prev.filter((d) => d.id !== published.id));
          posts.setItems((prev) => [published, ...prev]);
          setProfile((p) => (p ? { ...p, post_count: p.post_count + 1 } : p));
          setEditingDraft(null);
          notify(`Published to #${published.space_name}.`);
        }}
      />
    </div>
  );
}

function EditDraftModal({
  draft,
  onClose,
  onSavedDraft,
  onPublished,
}: {
  draft: DraftToEdit | null;
  onClose: () => void;
  onSavedDraft: (updated: ProfilePostItem) => void;
  onPublished: (published: ProfilePostItem) => void;
}) {
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submittingDraft, setSubmittingDraft] = useState(false);
  const [serverError, setServerError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [scanIssues, setScanIssues] = useState<ComplianceIssue[]>([]);
  const [scanVerdict, setScanVerdict] = useState('allow');
  const scanAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!draft) return;
    setTitle(draft.title || '');
    setContent(draft.content || '');
    setTagsInput(Array.isArray(draft.tags) ? draft.tags.join(', ') : '');
    setServerError('');
    setFieldErrors({});
    setScanIssues([]);
    setScanVerdict('allow');
  }, [draft]);

  useEffect(() => {
    if (!draft || !content.trim()) {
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
  }, [draft, title, content]);

  const hasCriticalIssue = scanVerdict === 'block';

  const handleSave = async (keepDraft: boolean) => {
    if (!draft || !title.trim() || !content.trim() || submitting) return;
    if (!keepDraft && hasCriticalIssue) return;

    const tags = tagsInput
      .split(',')
      .map((t) => t.trim().replace(/^#/, ''))
      .filter(Boolean);

    setSubmitting(true);
    setSubmittingDraft(keepDraft);
    setServerError('');
    setFieldErrors({});
    try {
      const updated = (await api.community.updatePost(draft.id, {
        title: title.trim(),
        content: content.trim(),
        tags,
      })) as ProfilePostItem;
      if (keepDraft) {
        onSavedDraft(updated);
      } else {
        const published = (await api.community.publishPost(updated.id)) as ProfilePostItem;
        onPublished(published);
      }
    } catch (err) {
      setServerError((err as Error)?.message || 'Could not update the draft.');
      setFieldErrors(fileFieldErrors(err) as Record<string, string>);
    } finally {
      setSubmitting(false);
      setSubmittingDraft(false);
    }
  };

  return (
    <Modal
      open={Boolean(draft)}
      onOpenChange={(open) => !open && onClose()}
      title="Edit draft"
      description={draft ? `In #${draft.spaceName} · ${draft.type}` : undefined}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            variant="ghost"
            disabled={!title.trim() || !content.trim() || submitting}
            loading={submitting && submittingDraft}
            onClick={() => handleSave(true)}
          >
            Save draft
          </Button>
          <Button
            variant="primary"
            disabled={!title.trim() || !content.trim() || hasCriticalIssue || submitting}
            loading={submitting && !submittingDraft}
            onClick={() => handleSave(false)}
          >
            Publish post
          </Button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {serverError && <Banner>{serverError}</Banner>}

        <div>
          <label htmlFor="draft-title" style={{ display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--fm-muted)', marginBottom: 6 }}>
            Title
          </label>
          <input
            id="draft-title"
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
          <label htmlFor="draft-content" style={{ display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--fm-muted)', marginBottom: 6 }}>
            Details
          </label>
          <textarea
            id="draft-content"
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
          <label htmlFor="draft-tags" style={{ display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--fm-muted)', marginBottom: 6 }}>
            Tags (comma-separated)
          </label>
          <input
            id="draft-tags"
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

export default function CommunityProfilePage() {
  return (
    <AppShell role="startup">
      <ToastProvider>
        <Suspense fallback={<CommunityProfileSkeleton />}>
          <CommunityProfileContent />
        </Suspense>
      </ToastProvider>
    </AppShell>
  );
}
