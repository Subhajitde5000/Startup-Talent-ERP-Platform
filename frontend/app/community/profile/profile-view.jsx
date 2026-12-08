'use client';

// Community user profile: the public card with follow state, the
// member's posts, and their followers/following lists. The owner
// manages everything from here: delete own posts (including anonymous
// ones only they can see listed), remove followers, unfollow people.
// All data comes from api.communityProfiles — no demo records.

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  Bookmark,
  CheckCircle2,
  EyeOff,
  FileEdit,
  Lock,
  MessageSquare,
  Send,
  ThumbsUp,
  Trash2,
  UserCheck,
  UserMinus,
  UserPlus,
} from 'lucide-react';
import CommunityHeader from '../components/community-header';
import ComposeModal from '../components/compose-modal';
import { api } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { postTypeLabel, viewerFromUser } from '../community-api';

const PAGE_SIZE = 20;

function initialsOf(name) {
  return (name || '?')
    .split(/\s+/)
    .map((w) => w[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

function memberSince(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
}

function postDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

function Avatar({ name, size = 'h-11 w-11 text-sm' }) {
  return (
    <div
      className={`flex ${size} shrink-0 items-center justify-center rounded-full bg-[#0F1B2D] font-serif font-bold text-white`}
    >
      {initialsOf(name)}
    </div>
  );
}

/** One cursor-paginated list with loading/error/empty states. */
function usePagedList(fetchPage, deps) {
  const [items, setItems] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(
    async (after, signal) => {
      try {
        const page = await fetchPage(after, signal);
        setItems((prev) => (after ? [...prev, ...page.items] : page.items));
        setCursor(page.has_more ? page.next_cursor : null);
        setError('');
      } catch (err) {
        if (err?.name === 'AbortError') return;
        setError(err?.message || 'Could not load this list.');
      } finally {
        setLoading(false);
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

  return { items, setItems, cursor, loading, error, loadMore: () => load(cursor) };
}

export default function ProfileView({ userId }) {
  const router = useRouter();
  const { user, loading: authLoading } = useAuth();
  const viewer = useMemo(() => viewerFromUser(user, 'global'), [user]);

  const profileId = userId || user?.id || null;

  const [profile, setProfile] = useState(null);
  const [profileError, setProfileError] = useState(null); // {status, message}
  const [profileLoading, setProfileLoading] = useState(true);
  const [tab, setTab] = useState('Posts');
  const [followBusy, setFollowBusy] = useState(false);
  const [editingDraft, setEditingDraft] = useState(null);
  const [toast, setToast] = useState('');

  const showToast = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 2700);
  };

  useEffect(() => {
    if (!profileId || !user) return undefined;
    const controller = new AbortController();
    setProfileLoading(true);
    setProfileError(null);
    api.communityProfiles
      .get(profileId, controller.signal)
      .then(setProfile)
      .catch((err) => {
        if (err?.name === 'AbortError') return;
        setProfileError({
          status: err?.status || 0,
          message: err?.message || 'Could not load this profile.',
        });
      })
      .finally(() => setProfileLoading(false));
    return () => controller.abort();
  }, [profileId, user]);

  const isMe = Boolean(profile?.is_me);

  // ----------------------------------------------------------- tab lists

  // Lists only fetch for a signed-in viewer and a resolved profile id.
  const canFetch = Boolean(profileId && user);
  const emptyPage = () =>
    Promise.resolve({ items: [], has_more: false, next_cursor: null });

  const posts = usePagedList(
    (cursor, signal) =>
      canFetch
        ? api.communityProfiles.posts(profileId, { limit: PAGE_SIZE, cursor }, signal)
        : emptyPage(),
    [profileId, canFetch]
  );
  const followers = usePagedList(
    (cursor, signal) =>
      canFetch
        ? api.communityProfiles.followers(profileId, { limit: PAGE_SIZE, cursor }, signal)
        : emptyPage(),
    [profileId, canFetch]
  );
  const following = usePagedList(
    (cursor, signal) =>
      canFetch
        ? api.communityProfiles.following(profileId, { limit: PAGE_SIZE, cursor }, signal)
        : emptyPage(),
    [profileId, canFetch]
  );
  const canFetchOwn = Boolean(canFetch && isMe);
  const drafts = usePagedList(
    (cursor, signal) =>
      canFetchOwn
        ? api.communityProfiles.posts(
            profileId,
            { limit: PAGE_SIZE, cursor, status: 'draft' },
            signal
          )
        : emptyPage(),
    [profileId, canFetchOwn]
  );
  const saved = usePagedList(
    (cursor, signal) =>
      canFetchOwn
        ? api.community.listBookmarks({ limit: PAGE_SIZE, cursor }, signal)
        : emptyPage(),
    [canFetchOwn]
  );

  // ------------------------------------------------------------- actions

  const toggleHeaderFollow = async () => {
    if (!profile || followBusy) return;
    setFollowBusy(true);
    try {
      const updated = profile.is_following
        ? await api.communityProfiles.unfollow(profile.user.id)
        : await api.communityProfiles.follow(profile.user.id);
      setProfile(updated);
      followers.setItems((prev) => {
        if (!user?.id) return prev;
        if (updated.is_following) {
          if (prev.some((r) => r.user.id === user.id)) return prev;
          return [
            {
              user: {
                id: user.id,
                display_name: user.display_name,
                handle: user.handle || null,
                avatar_url: user.avatar_url || null,
                avatar_initials: user.avatar_initials || null,
                verified: user.verification === 'verified',
                headline: user.headline || null,
              },
              followed_at: new Date().toISOString(),
              is_following: false,
              is_me: true,
            },
            ...prev,
          ];
        }
        return prev.filter((r) => r.user.id !== user.id);
      });
      showToast(
        updated.is_following
          ? `You now follow ${updated.user.display_name}.`
          : `Unfollowed ${updated.user.display_name}.`
      );
    } catch (err) {
      showToast(err?.message || 'Could not update the follow.');
    } finally {
      setFollowBusy(false);
    }
  };

  // Follow/unfollow a member inside a list row (follow-back buttons).
  const toggleRowFollow = async (row, listState) => {
    try {
      const updated = row.is_following
        ? await api.communityProfiles.unfollow(row.user.id)
        : await api.communityProfiles.follow(row.user.id);
      listState.setItems((prev) =>
        prev.map((r) =>
          r.user.id === row.user.id ? { ...r, is_following: updated.is_following } : r
        )
      );
      // Keep the header "following" count honest on my own profile.
      if (isMe) {
        setProfile((p) =>
          p
            ? {
                ...p,
                following_count: p.following_count + (updated.is_following ? 1 : -1),
              }
            : p
        );
      }
    } catch (err) {
      showToast(err?.message || 'Could not update the follow.');
    }
  };

  const removeFollower = async (row) => {
    if (
      typeof window !== 'undefined' &&
      !window.confirm(`Remove ${row.user.display_name} from your followers?`)
    ) {
      return;
    }
    try {
      await api.communityProfiles.removeFollower(row.user.id);
      followers.setItems((prev) => prev.filter((r) => r.user.id !== row.user.id));
      setProfile((p) =>
        p ? { ...p, follower_count: Math.max(0, p.follower_count - 1) } : p
      );
      showToast(`${row.user.display_name} no longer follows you.`);
    } catch (err) {
      showToast(err?.message || 'Could not remove the follower.');
    }
  };

  const unfollowFromList = async (row) => {
    try {
      await api.communityProfiles.unfollow(row.user.id);
      following.setItems((prev) => prev.filter((r) => r.user.id !== row.user.id));
      setProfile((p) =>
        p ? { ...p, following_count: Math.max(0, p.following_count - 1) } : p
      );
      showToast(`Unfollowed ${row.user.display_name}.`);
    } catch (err) {
      showToast(err?.message || 'Could not unfollow.');
    }
  };

  const deletePost = async (post, { isDraft = false } = {}) => {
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
        showToast('Draft deleted.');
      } else {
        posts.setItems((prev) => prev.filter((p) => p.id !== post.id));
        setProfile((p) => (p ? { ...p, post_count: Math.max(0, p.post_count - 1) } : p));
        showToast('Post deleted.');
      }
    } catch (err) {
      showToast(err?.message || 'Could not delete the post.');
    }
  };

  const publishDraft = async (draft) => {
    try {
      const published = await api.community.publishPost(draft.id);
      drafts.setItems((prev) => prev.filter((p) => p.id !== draft.id));
      posts.setItems((prev) => [published, ...prev]);
      setProfile((p) => (p ? { ...p, post_count: p.post_count + 1 } : p));
      showToast(`Published to #${published.space_name}.`);
    } catch (err) {
      showToast(err?.message || 'Could not publish the draft.');
    }
  };

  const saveEditedDraft = async (formData) => {
    if (!editingDraft) return;
    const updated = await api.community.updatePost(editingDraft.id, {
      title: formData.title,
      content: formData.content,
      tags: formData.tags,
    });
    if (formData.isDraft) {
      drafts.setItems((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      setEditingDraft(null);
      showToast('Draft updated.');
      return;
    }
    const published = await api.community.publishPost(updated.id);
    drafts.setItems((prev) => prev.filter((d) => d.id !== published.id));
    posts.setItems((prev) => [published, ...prev]);
    setProfile((p) => (p ? { ...p, post_count: p.post_count + 1 } : p));
    setEditingDraft(null);
    showToast(`Published to #${published.space_name}.`);
  };

  const unsavePost = async (item) => {
    try {
      await api.community.removeBookmark(item.post_id);
      saved.setItems((prev) => prev.filter((s) => s.post_id !== item.post_id));
      showToast('Removed from saved posts.');
    } catch (err) {
      showToast(err?.message || 'Could not remove saved post.');
    }
  };

  // --------------------------------------------------------------- frame

  const pageFrame = (children) => (
    <div className="min-h-screen bg-[#FAF8F4] text-[#0F1B2D]">
      {toast && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-xl border border-[#B8955A] bg-[#0F1B2D] px-4 py-3 text-xs font-semibold text-[#FAF8F4] shadow-2xl">
          <CheckCircle2 size={16} className="text-[#B8955A]" />
          <span>{toast}</span>
        </div>
      )}
      <CommunityHeader
        activePersona={viewer}
        onOpenCompose={() => router.push('/community')}
        searchQuery=""
        onSearchChange={() => {}}
      />
      <main className="mx-auto max-w-5xl px-4 py-8 sm:px-6 lg:px-8">
        <Link
          href="/community"
          className="mb-5 inline-flex items-center gap-1.5 text-xs font-semibold text-[#5A6E85] transition hover:text-[#0F1B2D]"
        >
          <ArrowLeft size={14} /> Back to community
        </Link>
        {children}
      </main>
    </div>
  );

  if (authLoading || (user && profileLoading)) {
    return pageFrame(
      <div className="space-y-4" aria-label="Loading profile">
        <div className="h-36 animate-pulse rounded-2xl bg-[#F2EFE9]" />
        <div className="h-64 animate-pulse rounded-2xl bg-[#F2EFE9]" />
      </div>
    );
  }

  if (!user) {
    return pageFrame(
      <div className="mx-auto mt-10 max-w-md rounded-xl border border-[#E5E1D8] bg-white p-6 text-center shadow-sm">
        <h2 className="font-serif text-lg font-bold text-[#0F1B2D]">
          Sign in to view community profiles
        </h2>
        <p className="mt-2 text-xs text-[#5A6E85]">Profiles are only visible to members.</p>
        <Link
          href="/login"
          className="mt-4 inline-block rounded-lg bg-[#0F1B2D] px-5 py-2 text-xs font-bold text-white transition hover:bg-[#1C2B42]"
        >
          Sign in
        </Link>
      </div>
    );
  }

  if (profileError || !profile) {
    const notFound = profileError?.status === 404;
    return pageFrame(
      <div className="mx-auto mt-10 max-w-md rounded-xl border border-[#E5E1D8] bg-white p-6 text-center shadow-sm">
        <h2 className="font-serif text-lg font-bold text-[#0F1B2D]">
          {notFound ? 'Member not found' : 'Could not load this profile'}
        </h2>
        <p className="mt-2 text-xs text-[#5A6E85]">
          {notFound
            ? 'This member does not exist or has left the platform.'
            : profileError?.message}
        </p>
      </div>
    );
  }

  const tabs = [
    ['Posts', profile.post_count],
    ['Followers', profile.follower_count],
    ['Following', profile.following_count],
    ...(isMe
      ? [
          ['Drafts', drafts.items.length],
          ['Saved', saved.items.length],
        ]
      : []),
  ];

  const followRow = (row, manage) => (
    <li
      key={row.user.id}
      className="flex items-center justify-between gap-3 px-4 py-3"
    >
      <Link
        href={`/community/profile/${row.user.id}`}
        className="flex min-w-0 items-center gap-3 hover:opacity-90"
      >
        <Avatar name={row.user.display_name} size="h-9 w-9 text-xs" />
        <div className="min-w-0">
          <span className="flex items-center gap-1.5 text-sm font-bold text-[#0F1B2D]">
            <span className="truncate">{row.user.display_name}</span>
            {row.user.verified && (
              <CheckCircle2 size={13} className="shrink-0 text-[#B8955A]" />
            )}
          </span>
          <p className="truncate text-[11px] text-[#7B8CA3]">
            {row.user.headline || `Member since ${memberSince(row.followed_at)}`}
          </p>
        </div>
      </Link>
      <div className="flex shrink-0 items-center gap-2">
        {!row.is_me &&
          (manage === 'unfollow' ? (
            <button
              type="button"
              onClick={() => unfollowFromList(row)}
              className="inline-flex items-center gap-1 rounded-lg border border-[#E5E1D8] px-2.5 py-1.5 text-[11px] font-semibold text-[#5A6E85] transition hover:border-red-300 hover:text-red-600"
            >
              <UserMinus size={12} /> Unfollow
            </button>
          ) : (
            <button
              type="button"
              onClick={() =>
                toggleRowFollow(row, manage === 'followers' ? followers : following)
              }
              className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition ${
                row.is_following
                  ? 'border border-[#E5E1D8] text-[#5A6E85] hover:border-red-300 hover:text-red-600'
                  : 'bg-[#0F1B2D] text-white hover:bg-[#1C2B42]'
              }`}
            >
              {row.is_following ? (
                <>
                  <UserCheck size={12} /> Following
                </>
              ) : (
                <>
                  <UserPlus size={12} /> Follow
                </>
              )}
            </button>
          ))}
        {manage === 'followers' && isMe && !row.is_me && (
          <button
            type="button"
            onClick={() => removeFollower(row)}
            className="rounded-lg border border-[#E5E1D8] px-2.5 py-1.5 text-[11px] font-semibold text-[#5A6E85] transition hover:border-red-300 hover:text-red-600"
          >
            Remove
          </button>
        )}
      </div>
    </li>
  );

  const renderList = (state, { empty, manage }) => {
    if (state.loading) {
      return <p className="px-4 py-6 text-xs text-[#5A6E85]">Loading…</p>;
    }
    if (state.error) {
      return <p className="px-4 py-6 text-xs text-red-600">{state.error}</p>;
    }
    if (state.items.length === 0) {
      return <p className="px-4 py-6 text-xs text-[#5A6E85]">{empty}</p>;
    }
    return (
      <>
        <ul className="divide-y divide-[#F2EFE9]">
          {state.items.map((row) => followRow(row, manage))}
        </ul>
        {state.cursor && (
          <div className="border-t border-[#F2EFE9] p-3 text-center">
            <button
              type="button"
              onClick={state.loadMore}
              className="rounded-lg border border-[#E5E1D8] px-4 py-2 text-xs font-semibold text-[#0F1B2D] transition hover:bg-[#FAF8F4]"
            >
              Load more
            </button>
          </div>
        )}
      </>
    );
  };

  return pageFrame(
    <>
      {/* Profile card */}
      <section className="rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-sm">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            <Avatar name={profile.user.display_name} size="h-16 w-16 text-xl" />
            <div>
              <h1 className="flex items-center gap-2 font-serif text-xl font-bold text-[#0F1B2D]">
                {profile.user.display_name}
                {profile.user.verified && (
                  <CheckCircle2 size={16} className="text-[#B8955A]" />
                )}
                {profile.follows_me && (
                  <span className="rounded bg-[#FAF8F4] px-1.5 py-0.5 text-[10px] font-semibold text-[#5A6E85]">
                    Follows you
                  </span>
                )}
              </h1>
              {profile.user.headline && (
                <p className="mt-0.5 text-xs text-[#5A6E85]">{profile.user.headline}</p>
              )}
              <p className="mt-1 text-[11px] text-[#7B8CA3]">
                {profile.user.handle ? `@${profile.user.handle} · ` : ''}
                Member since {memberSince(profile.joined_at)}
              </p>
            </div>
          </div>
          {!isMe && (
            <button
              type="button"
              disabled={followBusy}
              onClick={toggleHeaderFollow}
              className={`inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-bold transition disabled:opacity-50 ${
                profile.is_following
                  ? 'border border-[#E5E1D8] text-[#5A6E85] hover:border-red-300 hover:text-red-600'
                  : 'bg-[#0F1B2D] text-white hover:bg-[#1C2B42]'
              }`}
            >
              {profile.is_following ? (
                <>
                  <UserCheck size={14} /> Following
                </>
              ) : (
                <>
                  <UserPlus size={14} /> Follow
                </>
              )}
            </button>
          )}
        </div>
      </section>

      {/* Tabs */}
      <div className="mt-6 flex gap-2">
        {tabs.map(([name, count]) => (
          <button
            key={name}
            type="button"
            onClick={() => setTab(name)}
            className={`rounded-lg px-4 py-2 text-xs font-semibold transition ${
              tab === name
                ? 'bg-[#0F1B2D] text-white'
                : 'border border-[#E5E1D8] bg-white text-[#5A6E85] hover:text-[#0F1B2D]'
            }`}
          >
            {name} <span className="ml-1 opacity-70">{count}</span>
          </button>
        ))}
      </div>

      <section className="mt-4 overflow-hidden rounded-2xl border border-[#E5E1D8] bg-white shadow-sm">
        {tab === 'Posts' &&
          (posts.loading ? (
            <p className="px-4 py-6 text-xs text-[#5A6E85]">Loading posts…</p>
          ) : posts.error ? (
            <p className="px-4 py-6 text-xs text-red-600">{posts.error}</p>
          ) : posts.items.length === 0 ? (
            <p className="px-4 py-6 text-xs text-[#5A6E85]">
              {isMe
                ? 'You have not posted yet. Start a discussion from the community feed.'
                : 'No visible posts yet.'}
            </p>
          ) : (
            <>
              <ul className="divide-y divide-[#F2EFE9]">
                {posts.items.map((post) => (
                  <li key={post.id} className="flex items-start justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
                        <span className="rounded bg-[#FAF8F4] px-1.5 py-0.5 text-[#5A6E85]">
                          {postTypeLabel(post.post_type)}
                        </span>
                        <span className="text-[#7B8CA3]">in {post.space_name}</span>
                        {post.is_anonymous && (
                          <span className="inline-flex items-center gap-1 rounded bg-[#F3EBDD] px-1.5 py-0.5 text-[#806236]">
                            <EyeOff size={10} /> Anonymous
                          </span>
                        )}
                        {post.status !== 'published' && post.status !== 'flagged' && (
                          <span className="inline-flex items-center gap-1 rounded bg-red-50 px-1.5 py-0.5 text-red-700">
                            <Lock size={10} /> {post.status}
                          </span>
                        )}
                      </div>
                      <Link
                        href={`/community/posts/${post.id}`}
                        className="mt-1 block truncate text-sm font-bold text-[#0F1B2D] hover:underline"
                      >
                        {post.title}
                      </Link>
                      <p className="mt-1 flex items-center gap-3 text-[11px] text-[#7B8CA3]">
                        <span className="inline-flex items-center gap-1">
                          <ThumbsUp size={11} /> {post.helpful_votes}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <MessageSquare size={11} /> {post.comment_count}
                        </span>
                        <span>{postDate(post.created_at)}</span>
                      </p>
                    </div>
                    {isMe && (
                      <button
                        type="button"
                        onClick={() => deletePost(post)}
                        aria-label={`Delete post ${post.title}`}
                        className="shrink-0 rounded-lg border border-[#E5E1D8] p-2 text-[#5A6E85] transition hover:border-red-300 hover:text-red-600"
                      >
                        <Trash2 size={13} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>
              {posts.cursor && (
                <div className="border-t border-[#F2EFE9] p-3 text-center">
                  <button
                    type="button"
                    onClick={posts.loadMore}
                    className="rounded-lg border border-[#E5E1D8] px-4 py-2 text-xs font-semibold text-[#0F1B2D] transition hover:bg-[#FAF8F4]"
                  >
                    Load more posts
                  </button>
                </div>
              )}
            </>
          ))}

        {tab === 'Followers' &&
          renderList(followers, {
            empty: isMe ? 'Nobody follows you yet.' : 'No followers yet.',
            manage: 'followers',
          })}

        {tab === 'Following' &&
          renderList(following, {
            empty: isMe
              ? 'You are not following anyone yet. Follow members from their profiles.'
              : 'Not following anyone yet.',
            manage: isMe ? 'unfollow' : 'following',
          })}

        {tab === 'Drafts' &&
          isMe &&
          (drafts.loading ? (
            <p className="px-4 py-6 text-xs text-[#5A6E85]">Loading drafts…</p>
          ) : drafts.error ? (
            <p className="px-4 py-6 text-xs text-red-600">{drafts.error}</p>
          ) : drafts.items.length === 0 ? (
            <p className="px-4 py-6 text-xs text-[#5A6E85]">
              No saved drafts yet. Use &ldquo;Save Draft&rdquo; when composing a post.
            </p>
          ) : (
            <>
              <ul className="divide-y divide-[#F2EFE9]">
                {drafts.items.map((draft) => (
                  <li key={draft.id} className="flex items-start justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
                        <span className="rounded bg-[#FAF8F4] px-1.5 py-0.5 text-[#5A6E85]">
                          {postTypeLabel(draft.post_type)}
                        </span>
                        <span className="text-[#7B8CA3]">in {draft.space_name}</span>
                        <span className="rounded bg-amber-50 px-1.5 py-0.5 text-amber-800">
                          Draft
                        </span>
                      </div>
                      <p className="mt-1 truncate text-sm font-bold text-[#0F1B2D]">
                        {draft.title}
                      </p>
                      <p className="mt-0.5 line-clamp-2 text-xs text-[#5A6E85]">
                        {draft.content}
                      </p>
                      <p className="mt-1 text-[11px] text-[#7B8CA3]">
                        Updated {postDate(draft.updated_at)}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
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
                        className="inline-flex items-center gap-1 rounded-lg border border-[#E5E1D8] px-2.5 py-1.5 text-[11px] font-semibold text-[#0F1B2D] transition hover:bg-[#FAF8F4]"
                      >
                        <FileEdit size={12} /> Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => publishDraft(draft)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#0F1B2D] px-2.5 py-1.5 text-[11px] font-semibold text-white transition hover:bg-[#1C2B42]"
                      >
                        <Send size={12} /> Publish
                      </button>
                      <button
                        type="button"
                        onClick={() => deletePost(draft, { isDraft: true })}
                        aria-label={`Delete draft ${draft.title}`}
                        className="rounded-lg border border-[#E5E1D8] p-1.5 text-[#5A6E85] transition hover:border-red-300 hover:text-red-600"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
              {drafts.cursor && (
                <div className="border-t border-[#F2EFE9] p-3 text-center">
                  <button
                    type="button"
                    onClick={drafts.loadMore}
                    className="rounded-lg border border-[#E5E1D8] px-4 py-2 text-xs font-semibold text-[#0F1B2D] transition hover:bg-[#FAF8F4]"
                  >
                    Load more
                  </button>
                </div>
              )}
            </>
          ))}

        {tab === 'Saved' &&
          isMe &&
          (saved.loading ? (
            <p className="px-4 py-6 text-xs text-[#5A6E85]">Loading saved posts…</p>
          ) : saved.error ? (
            <p className="px-4 py-6 text-xs text-red-600">{saved.error}</p>
          ) : saved.items.length === 0 ? (
            <p className="px-4 py-6 text-xs text-[#5A6E85]">
              No saved posts yet. Bookmark any post from the community feed to save it here.
            </p>
          ) : (
            <>
              <ul className="divide-y divide-[#F2EFE9]">
                {saved.items.map((item) => (
                  <li key={item.post_id} className="flex items-start justify-between gap-3 px-4 py-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
                        <span className="rounded bg-[#FAF8F4] px-1.5 py-0.5 text-[#5A6E85]">
                          {postTypeLabel(item.post_type)}
                        </span>
                        <span className="text-[#7B8CA3]">in {item.space_name}</span>
                        <span className="text-[#7B8CA3]">
                          by {item.author?.display_name || 'Anonymous'}
                        </span>
                      </div>
                      <Link
                        href={`/community/posts/${item.post_id}`}
                        className="mt-1 block truncate text-sm font-bold text-[#0F1B2D] hover:underline"
                      >
                        {item.title}
                      </Link>
                      <p className="mt-1 flex items-center gap-3 text-[11px] text-[#7B8CA3]">
                        <span className="inline-flex items-center gap-1">
                          <ThumbsUp size={11} /> {item.helpful_votes}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <MessageSquare size={11} /> {item.comment_count}
                        </span>
                        <span>Saved {postDate(item.bookmarked_at)}</span>
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => unsavePost(item)}
                      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-[#E5E1D8] px-2.5 py-1.5 text-[11px] font-semibold text-[#5A6E85] transition hover:border-red-300 hover:text-red-600"
                    >
                      <Bookmark size={12} /> Remove
                    </button>
                  </li>
                ))}
              </ul>
              {saved.cursor && (
                <div className="border-t border-[#F2EFE9] p-3 text-center">
                  <button
                    type="button"
                    onClick={saved.loadMore}
                    className="rounded-lg border border-[#E5E1D8] px-4 py-2 text-xs font-semibold text-[#0F1B2D] transition hover:bg-[#FAF8F4]"
                  >
                    Load more
                  </button>
                </div>
              )}
            </>
          ))}
      </section>

      {editingDraft && viewer && (
        <ComposeModal
          activePersona={viewer}
          spaces={[]}
          initialDraft={editingDraft}
          onClose={() => setEditingDraft(null)}
          onSubmit={saveEditedDraft}
        />
      )}
    </>
  );
}
