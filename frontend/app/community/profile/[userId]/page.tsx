'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import '@/styles/forma.css';
import { api } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { postTypeLabel } from '../../community-api';
import {
  AppShell,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  SkeletonTable,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { MemberProfileSkeleton } from './loading';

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

interface FollowRowItem {
  user: ProfileUser;
  followed_at: string;
  is_following: boolean;
  is_me: boolean;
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

function MemberProfileContent() {
  const params = useParams();
  const rawUserId = params?.userId;
  const routeUserId = Array.isArray(rawUserId) ? rawUserId[0] : rawUserId || null;

  const { toast } = useToast();
  const { user, loading: authLoading } = useAuth();
  const authUser = user as {
    id?: string;
    display_name?: string;
    handle?: string | null;
    avatar_url?: string | null;
    avatar_initials?: string | null;
    verification?: string;
    headline?: string | null;
  } | null;

  const profileId = routeUserId || authUser?.id || null;

  const notify = useCallback(
    (title: string, variant: 'default' | 'warn' = 'default') => {
      toast({ title, variant });
    },
    [toast]
  );

  const [profile, setProfile] = useState<CommunityProfileData | null>(null);
  const [profileError, setProfileError] = useState<{ status: number; message: string } | null>(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [tab, setTab] = useState<'Posts' | 'Followers' | 'Following'>('Posts');
  const [followBusy, setFollowBusy] = useState(false);

  const loadProfile = useCallback(
    (signal?: AbortSignal) => {
      if (!profileId || !authUser) return;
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
    [profileId, authUser]
  );

  useEffect(() => {
    if (!profileId || !authUser) return undefined;
    const controller = new AbortController();
    loadProfile(controller.signal);
    return () => controller.abort();
  }, [profileId, authUser, loadProfile]);

  const isMe = Boolean(profile?.is_me);
  const canFetch = Boolean(profileId && authUser);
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

  const toggleHeaderFollow = async () => {
    if (!profile || followBusy) return;
    setFollowBusy(true);
    try {
      const updated: CommunityProfileData = profile.is_following
        ? await api.communityProfiles.unfollow(profile.user.id)
        : await api.communityProfiles.follow(profile.user.id);
      setProfile(updated);
      followers.setItems((prev) => {
        if (!authUser?.id) return prev;
        if (updated.is_following) {
          if (prev.some((r) => r.user.id === authUser.id)) return prev;
          return [
            {
              user: {
                id: authUser.id,
                display_name: authUser.display_name || 'Member',
                handle: authUser.handle || null,
                avatar_url: authUser.avatar_url || null,
                avatar_initials: authUser.avatar_initials || null,
                verified: authUser.verification === 'verified',
                headline: authUser.headline || null,
              },
              followed_at: new Date().toISOString(),
              is_following: false,
              is_me: true,
            },
            ...prev,
          ];
        }
        return prev.filter((r) => r.user.id !== authUser.id);
      });
      notify(
        updated.is_following
          ? `You now follow ${updated.user.display_name}.`
          : `Unfollowed ${updated.user.display_name}.`
      );
    } catch (err) {
      notify((err as Error)?.message || 'Could not update the follow.', 'warn');
    } finally {
      setFollowBusy(false);
    }
  };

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

  const deletePost = async (post: ProfilePostItem) => {
    if (
      typeof window !== 'undefined' &&
      !window.confirm('Delete this post? It will disappear from the community.')
    ) {
      return;
    }
    try {
      await api.community.deletePost(post.id);
      posts.setItems((prev) => prev.filter((p) => p.id !== post.id));
      setProfile((p) => (p ? { ...p, post_count: Math.max(0, p.post_count - 1) } : p));
      notify('Post deleted.');
    } catch (err) {
      notify((err as Error)?.message || 'Could not delete the post.', 'warn');
    }
  };

  const tabOptions = useMemo(
    () => [
      { value: 'Posts', label: 'Posts', count: profile?.post_count || undefined },
      { value: 'Followers', label: 'Followers', count: profile?.follower_count || undefined },
      { value: 'Following', label: 'Following', count: profile?.following_count || undefined },
    ],
    [profile?.post_count, profile?.follower_count, profile?.following_count]
  );

  if (authLoading || (authUser && profileLoading)) {
    return <MemberProfileSkeleton />;
  }

  if (!authUser) {
    return (
      <Card variant="lg">
        <EmptyState
          icon="community"
          title="Sign in to view community profiles"
          description="Member profiles, discussions, and connections are visible to signed-in members."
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
          {!notFound ? (
            <Button variant="ghost" onClick={() => loadProfile()}>
              Retry
            </Button>
          ) : (
            <Link href="/startup/community" className="fm-btn fm-btn--ghost">
              Back to community
            </Link>
          )}
        </div>
      </Card>
    );
  }

  const renderFollowList = (
    state: typeof followers,
    emptyTitle: string,
    emptyDesc: string,
    manage: 'followers' | 'following' | 'unfollow'
  ) => {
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
          actionLabel="Back to community"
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
                      {row.is_following ? 'Following' : 'Follow'}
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
          { label: profile.user.display_name },
        ]}
        title={profile.user.display_name}
        subtitle={profile.user.headline || `Member since ${memberSince(profile.joined_at)}`}
        actions={
          <>
            <Link href="/startup/community" className="fm-btn fm-btn--ghost">
              <Icon name="community" size={16} />
              Back to community
            </Link>
            {!isMe ? (
              <Button
                variant={profile.is_following ? 'ghost' : 'dark'}
                loading={followBusy}
                onClick={toggleHeaderFollow}
              >
                <Icon name={profile.is_following ? 'done' : 'add'} size={16} />
                {profile.is_following ? 'Following' : 'Follow'}
              </Button>
            ) : (
              <Link href="/community/profile" className="fm-btn fm-btn--dark">
                Manage my profile
              </Link>
            )}
          </>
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
                {profile.follows_me && (
                  <span
                    style={{
                      padding: '3px 10px',
                      borderRadius: 'var(--fm-r-pill)',
                      background: 'rgba(246, 241, 231, 0.16)',
                      color: 'var(--fm-cream)',
                      fontSize: 12,
                      fontWeight: 600,
                    }}
                  >
                    Follows you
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

          {!isMe && (
            <Button variant="light" loading={followBusy} onClick={toggleHeaderFollow}>
              <Icon name={profile.is_following ? 'done' : 'add'} size={16} />
              {profile.is_following ? 'Following' : 'Follow member'}
            </Button>
          )}
        </Card>

        <Card variant="lg" style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <div className="fm-display" style={{ fontSize: 16, fontWeight: 700 }}>
              Member overview
            </div>
            <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--fm-muted)', lineHeight: 1.5 }}>
              {isMe
                ? 'This is how your public community profile appears to other members.'
                : `Browse ${profile.user.display_name}'s public discussions, followers, and connections.`}
            </p>
          </div>
          <Link href="/startup/community" className="fm-btn fm-btn--ghost" style={{ width: '100%', justifyContent: 'space-between' }}>
            <span>Explore community feed</span>
            <Icon name="chevronRight" size={16} />
          </Link>
        </Card>
      </div>

      {/* 3. Stat Row */}
      <div className="fm-row">
        <div style={{ flex: '1 1 220px' }}>
          <StatCard
            icon="message"
            label="Published posts"
            value={profile.post_count > 0 ? profile.post_count : null}
            actionLabel="View posts"
            onAction={() => setTab('Posts')}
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
            actionLabel="View following"
            onAction={() => setTab('Following')}
          />
        </div>
      </div>

      {/* 4. Tabs + List Card */}
      <FilterChips
        options={tabOptions}
        value={tab}
        onChange={(v) => setTab(v as typeof tab)}
        ariaLabel="Member profile sections"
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
              title="No visible posts yet"
              description={
                isMe
                  ? 'You have not posted yet. Start a discussion from the community feed.'
                  : `${profile.user.display_name} has not published any visible posts yet.`
              }
              actionLabel="Back to community"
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

        {tab === 'Followers' &&
          renderFollowList(
            followers,
            'No followers yet',
            isMe ? 'Nobody follows you yet.' : `${profile.user.display_name} has no followers yet.`,
            'followers'
          )}

        {tab === 'Following' &&
          renderFollowList(
            following,
            'Not following anyone yet',
            isMe ? 'You are not following anyone yet.' : `${profile.user.display_name} is not following anyone yet.`,
            isMe ? 'unfollow' : 'following'
          )}
      </Card>
    </div>
  );
}

export default function CommunityMemberProfilePage() {
  return (
    <AppShell role="startup">
      <ToastProvider>
        <Suspense fallback={<MemberProfileSkeleton />}>
          <MemberProfileContent />
        </Suspense>
      </ToastProvider>
    </AppShell>
  );
}
