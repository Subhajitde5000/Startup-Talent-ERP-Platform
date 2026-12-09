'use client';

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Bell,
  CheckCircle2,
  Sliders,
} from 'lucide-react';
import CommunityHeader from './components/community-header';
import CommunitySidebar from './components/community-sidebar';
import CommunityFeed from './components/community-feed';
import CommunityRightRail from './components/community-right-rail';
import ComposeModal from './components/compose-modal';
import ThreadDrawer from './components/thread-drawer';
import ReportModal from './components/report-modal';
import { ROLE_COMMUNITY_CONFIG } from './community-data';
import { api } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import {
  mapSpace,
  mapPost,
  mapPoll,
  mapReportedItem,
  viewerFromUser,
  postTypeValue,
} from './community-api';

import {
  StartupShell,
  MentorShell,
  InvestorShell,
  EmployerShell,
  JobSeekerShell,
  AdminShell,
} from '@/components';

export default function CommunityShell({
  role = 'startup',
  shellMode = 'none', // 'none' | 'startup' | 'mentor' | 'investor' | 'employer' | 'jobseeker' | 'admin'
}) {
  const roleConfig = ROLE_COMMUNITY_CONFIG[role] || ROLE_COMMUNITY_CONFIG.startup;
  const router = useRouter();

  // The posting identity is the real signed-in account (Step 10a-10d wiring);
  // the old demo persona switcher is gone.
  const { user, loading: authLoading } = useAuth();
  const [myStats, setMyStats] = useState(null);
  const activePersona = useMemo(() => {
    const viewer =
      viewerFromUser(user, role) ||
      { name: '', role: '', roleKey: null, avatar: '', roles: [] };
    if (myStats) {
      viewer.helpfulAnswersCount = myStats.helpful_votes_received;
      viewer.acceptedAnswersCount = myStats.accepted_answers;
    }
    return viewer;
  }, [user, role, myStats]);

  // Contribution counters for the sidebar persona card (10e) + community notifications.
  const [notifications, setNotifications] = useState([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifOpen, setNotifOpen] = useState(false);

  const loadNotifications = useCallback(async () => {
    try {
      const res = await api.community.listNotifications({ limit: 15 });
      setNotifications(res.items || []);
      setUnreadCount(res.unread_count ?? 0);
    } catch {
      // silent
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;
    api.community
      .getMyStats()
      .then((out) => {
        if (!cancelled) setMyStats(out);
      })
      .catch(() => {}); // the card keeps its "—" placeholders
    loadNotifications();
    return () => {
      cancelled = true;
    };
  }, [user, loadNotifications]);

  // Spaces (10a) and the feed (10e) come from the real API.
  const [spaces, setSpaces] = useState([]);
  const [spacesLoading, setSpacesLoading] = useState(true);
  const [spacesError, setSpacesError] = useState(null);
  const [posts, setPosts] = useState([]);
  const [pinnedPosts, setPinnedPosts] = useState([]);
  const [postsLoading, setPostsLoading] = useState(true);
  const [postsError, setPostsError] = useState(null);
  const [nextCursor, setNextCursor] = useState(null);
  const [loadingMore, setLoadingMore] = useState(false);
  // The moderator/admin flagged queue (10h) is a separate list of reports.
  const [reportedItems, setReportedItems] = useState([]);
  const [reportedLoaded, setReportedLoaded] = useState(false);

  const loadSpaces = useCallback(async () => {
    setSpacesLoading(true);
    setSpacesError(null);
    try {
      const out = await api.community.listSpaces();
      setSpaces(out.items.map(mapSpace));
    } catch (err) {
      setSpacesError(err?.message || 'Could not load spaces.');
    } finally {
      setSpacesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) loadSpaces();
  }, [user, loadSpaces]);

  // Filter States
  const [selectedSpaceSlug, setSelectedSpaceSlug] = useState('all');
  const [selectedTag, setSelectedTag] = useState(null);
  const [activeTab, setActiveTab] = useState('for-you'); // 'for-you' | 'joined' | 'unanswered' | 'top' | 'reported'
  const [postTypeFilter, setPostTypeFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(searchQuery.trim()), 350);
    return () => clearTimeout(t);
  }, [searchQuery]);

  const [toastMessage, setToastMessage] = useState('');
  const showToast = (msg) => {
    setToastMessage(msg);
    setTimeout(() => setToastMessage(''), 3000);
  };

  // Feed loading (10e). Tabs and the space filter are server-side; the
  // post-type dropdown and the search box stay client-side on the loaded
  // page. The 'reported' tab loads the moderation queue instead (10h).
  const loadFeed = useCallback(async () => {
    setPostsLoading(true);
    setPostsError(null);
    try {
      if (activeTab === 'reported') {
        const out = await api.community.listReportedForModerator({ limit: 50 });
        setReportedItems(out.items.map(mapReportedItem));
        setReportedLoaded(true);
        setPosts([]);
        setPinnedPosts([]);
        setNextCursor(null);
      } else {
        const out = await api.community.getFeed({
          tab: activeTab,
          space: selectedSpaceSlug !== 'all' ? selectedSpaceSlug : undefined,
          tag: selectedTag || undefined,
          q: debouncedQuery || undefined,
          limit: 20,
        });
        setPosts(out.items.map(mapPost));
        setPinnedPosts((out.pinned || []).map(mapPost));
        setNextCursor(out.has_more ? out.next_cursor : null);
      }
    } catch (err) {
      setPostsError(err?.message || 'Could not load the feed.');
    } finally {
      setPostsLoading(false);
    }
  }, [activeTab, selectedSpaceSlug, selectedTag, debouncedQuery]);

  useEffect(() => {
    if (user) loadFeed();
  }, [user, loadFeed]);

  const loadMorePosts = useCallback(async () => {
    if (!nextCursor || loadingMore || activeTab === 'reported') return;
    setLoadingMore(true);
    try {
      const out = await api.community.getFeed({
        tab: activeTab,
        space: selectedSpaceSlug !== 'all' ? selectedSpaceSlug : undefined,
        tag: selectedTag || undefined,
        q: debouncedQuery || undefined,
        cursor: nextCursor,
        limit: 20,
      });
      setPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...out.items.map(mapPost).filter((p) => !seen.has(p.id))];
      });
      setNextCursor(out.has_more ? out.next_cursor : null);
    } catch (err) {
      showToast(err?.message || 'Could not load more posts.');
    } finally {
      setLoadingMore(false);
    }
  }, [nextCursor, loadingMore, activeTab, selectedSpaceSlug, selectedTag, debouncedQuery]);

  // Modals & Drawers
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeInitialType, setComposeInitialType] = useState('Question');
  const [editingPost, setEditingPost] = useState(null);
  const [selectedThread, setSelectedThread] = useState(null);
  const [reportPost, setReportPost] = useState(null);

  const openComposeWithType = (type = 'Question') => {
    setComposeInitialType(type);
    setComposeOpen(true);
  };

  // Upvote Post Handler (10d API; the feed itself is 10e).
  const handleUpvote = async (postId) => {
    const target = posts.find((p) => p.id === postId) || selectedThread;
    const wasUpvoted = Boolean(target?.userUpvoted);
    try {
      if (wasUpvoted) await api.community.removePostReaction(postId, 'helpful');
      else await api.community.addPostReaction(postId, 'helpful');
    } catch (err) {
      showToast(err?.message || 'Could not record the vote.');
      return;
    }

    const apply = (p) => {
      const alreadyUpvoted = p.userUpvoted;
      const newHelpfulVotes = alreadyUpvoted ? Math.max(0, p.helpfulVotes - 1) : p.helpfulVotes + 1;
      return {
        ...p,
        helpfulVotes: newHelpfulVotes,
        helpfulCount: newHelpfulVotes,
        userUpvoted: !alreadyUpvoted,
        isHelpfulByMe: !alreadyUpvoted,
      };
    };

    setPosts((prev) => prev.map((p) => (p.id === postId ? apply(p) : p)));
    setPinnedPosts((prev) => prev.map((p) => (p.id === postId ? apply(p) : p)));
    if (selectedThread && selectedThread.id === postId) {
      setSelectedThread((prev) => apply(prev));
    }
    showToast('Vote recorded');
  };

  const handleOpenNotification = async (n) => {
    if (n.unread) {
      api.community.markNotificationRead(n.id).catch(() => {});
      setNotifications((prev) =>
        prev.map((item) => (item.id === n.id ? { ...item, unread: false } : item))
      );
      setUnreadCount((c) => Math.max(0, c - 1));
    }
    setNotifOpen(false);
    router.push(`/community/posts/${n.post_id}`);
  };

  const handleMarkAllNotificationsRead = async () => {
    try {
      await api.community.markAllNotificationsRead();
      setNotifications((prev) => prev.map((item) => ({ ...item, unread: false })));
      setUnreadCount(0);
    } catch {
      // silent
    }
  };

  const handleToggleJoinDiscussion = async (postId) => {
    const target =
      posts.find((p) => p.id === postId) ||
      pinnedPosts.find((p) => p.id === postId) ||
      selectedThread;
    const wasJoined = Boolean(target?.isJoinedDiscussion);
    try {
      const updated = wasJoined
        ? await api.community.leaveDiscussion(postId)
        : await api.community.joinDiscussion(postId);
      const apply = (p) =>
        p.id === postId
          ? {
              ...p,
              isJoinedDiscussion: Boolean(updated.is_joined),
              participantCount: updated.participant_count ?? p.participantCount ?? 0,
            }
          : p;
      setPosts((prev) => prev.map(apply));
      setPinnedPosts((prev) => prev.map(apply));
      if (selectedThread && selectedThread.id === postId) {
        setSelectedThread((prev) => (prev ? apply(prev) : prev));
      }
      if (activeTab === 'joined' && !updated.is_joined) {
        setPosts((prev) => prev.filter((p) => p.id !== postId));
      }
      showToast(updated.is_joined ? 'Joined topic discussion' : 'Left topic discussion');
    } catch (err) {
      showToast(err?.message || 'Could not update topic membership.');
    }
  };

  // Toggle Bookmark Handler (10d API).
  const handleToggleBookmark = async (postId) => {
    const target = posts.find((p) => p.id === postId);
    const wasBookmarked = Boolean(target?.userBookmarked);
    try {
      if (wasBookmarked) await api.community.removeBookmark(postId);
      else await api.community.addBookmark(postId);
    } catch (err) {
      showToast(err?.message || 'Could not update the bookmark.');
      return;
    }
    const apply = (p) => {
      if (p.id !== postId) return p;
      const newStatus = !p.userBookmarked;
      return { ...p, userBookmarked: newStatus, isSavedByMe: newStatus };
    };
    setPosts((prev) => prev.map(apply));
    setPinnedPosts((prev) => prev.map(apply));
    showToast('Bookmark updated');
  };

  // Poll Vote Handler (10f API). One vote per member, final; the server
  // returns the poll with the results now visible.
  const handlePollVote = async (postId, optionId) => {
    try {
      const updatedPoll = await api.community.votePoll(postId, optionId);
      const mapped = mapPoll(updatedPoll);
      const apply = (p) => (p.id === postId ? { ...p, pollData: mapped } : p);
      setPosts((prev) => prev.map(apply));
      setPinnedPosts((prev) => prev.map(apply));
      if (selectedThread && selectedThread.id === postId) {
        setSelectedThread((prev) => ({ ...prev, pollData: mapped }));
      }
      showToast('Your poll vote has been counted');
    } catch (err) {
      showToast(err?.message || 'Could not record the poll vote.');
    }
  };

  // Create Post Handler — real API call (10b). On success we navigate to the
  // real post page; the demo feed (10e) is not touched. Errors propagate to
  // the compose modal, which renders the server message and field errors.
  const handleCreatePost = async (newPostData) => {
    const targetSpace = spaces.find((s) => s.id === newPostData.spaceId);
    const allowedRoles = targetSpace?.allowedRoles || ['all'];
    const heldRoles = activePersona.roles || [];
    const authorRole =
      !allowedRoles.includes('all') && !allowedRoles.includes(activePersona.roleKey)
        ? heldRoles.find((r) => allowedRoles.includes(r)) || activePersona.roleKey
        : activePersona.roleKey;

    const created = await api.community.createPost({
      space_id: newPostData.spaceId,
      author_role: authorRole,
      post_type: postTypeValue(newPostData.type),
      title: newPostData.title,
      content: newPostData.content,
      tags: newPostData.tags || [],
      is_anonymous: Boolean(newPostData.isAnonymous),
      is_draft: Boolean(newPostData.isDraft),
      // 10f: poll options ride along on poll posts (closes_at defaults
      // server-side to +7 days).
      ...(newPostData.pollOptions && newPostData.pollOptions.length >= 2
        ? { poll: { options: newPostData.pollOptions } }
        : {}),
    });
    setComposeOpen(false);
    if (newPostData.isDraft) {
      showToast('Draft saved. Manage it in your profile.');
      return;
    }
    showToast(`Post published to #${created.space_name}`);
    router.push(`/community/posts/${created.id}`);
  };

  const handleSaveEditedPost = async (formData) => {
    if (!editingPost) return;
    const updated = await api.community.updatePost(editingPost.id, {
      title: formData.title,
      content: formData.content,
      tags: formData.tags || [],
    });
    const mapped = mapPost(updated);
    const apply = (p) => (p.id === mapped.id ? { ...p, ...mapped } : p);
    setPosts((prev) => prev.map(apply));
    setPinnedPosts((prev) => prev.map(apply));
    if (selectedThread && selectedThread.id === mapped.id) {
      setSelectedThread((prev) => (prev ? { ...prev, ...mapped } : prev));
    }
    setEditingPost(null);
    showToast('Post updated');
  };

  // Toggle Space Join Handler — real API call (10a).
  const handleToggleJoinSpace = async (spaceId) => {
    const space = spaces.find((s) => s.id === spaceId);
    if (!space) return;
    try {
      const updated = space.isJoined
        ? await api.community.leaveSpace(space.slug)
        : await api.community.joinSpace(space.slug);
      const mapped = mapSpace(updated);
      setSpaces((prev) => prev.map((s) => (s.id === spaceId ? mapped : s)));
      showToast(mapped.isJoined ? `Joined #${mapped.name}` : `Left #${mapped.name}`);
    } catch (err) {
      showToast(err?.message || 'Could not update the space membership.');
    }
  };

  // Report Post Handler (10g API). Errors propagate to the report modal,
  // which renders the server message (409 SELF_REPORT / DUPLICATE_REPORT,
  // 422 validation) next to the fields.
  const handleReportPost = async (post, category, description) => {
    await api.userReports.create({
      target_type: 'post',
      target_id: post.id,
      category,
      description,
    });
    setReportPost(null);
    showToast('Report submitted. Flagged for Trust & Safety review.');
  };

  // Moderator/admin: clear a flag by restoring the content to published
  // (10h). The report row itself stays with Trust & Safety triage (15e).
  const handleDismissFlag = async (post) => {
    const meta = post.queueMeta;
    try {
      if (meta?.targetType === 'comment') {
        await api.community.restoreComment(meta.targetId);
      } else {
        await api.community.restorePost(meta?.targetId || post.id);
      }
      showToast('Content restored to published.');
    } catch (err) {
      showToast(err?.message || 'Could not restore the content.');
      return;
    }
    if (activeTab === 'reported') loadFeed();
  };

  // Moderator/admin: remove violating content with a reason the author
  // can read (10h).
  const handleRemovePost = async (post, reason = 'Violates community guidelines') => {
    const meta = post.queueMeta;
    try {
      if (meta?.targetType === 'comment') {
        await api.community.removeCommentAsModerator(meta.targetId, reason);
      } else {
        await api.community.removePostAsModerator(meta?.targetId || post.id, reason);
      }
      showToast('Content removed from the community feed.');
    } catch (err) {
      showToast(err?.message || 'Could not remove the content.');
      return;
    }
    if (activeTab === 'reported') {
      loadFeed();
    } else {
      setPosts((prev) => prev.filter((p) => p.id !== post.id));
      setPinnedPosts((prev) => prev.filter((p) => p.id !== post.id));
    }
  };

  // Role-Aware Questions to Help With (Smart Tag Match)
  const roleHelpQuestions = useMemo(() => {
    const unanswered = posts.filter(
      (p) => !p.isRemoved && p.isUnanswered && p.type === 'Question'
    );
    if (!activePersona || !activePersona.roleKey) return unanswered.slice(0, 3);

    const roleKeywords = {
      mentor: ['architecture', 'tech', 'nextjs', 'websockets', 'performance', 'distributed', 'scaling', 'engineering'],
      investor: ['safe', 'fundraising', 'valuation', 'equity', 'cap table', 'investor', 'due-diligence'],
      startup: ['gst', 'finance', 'export', 'taxes', 'stripe', 'invoicing', 'banking', 'incorporation'],
      employer: ['hiring', 'salary', 'esop', 'compensation', 'talent', 'offer', 'equity'],
      jobseeker: ['interview', 'frontend', 'resume', 'career', 'offer', 'portfolio', 'salary'],
      admin: ['compliance', 'rules', 'trust', 'safety', 'dispute'],
    };

    const keywords = roleKeywords[activePersona.roleKey] || [];
    const matched = unanswered.filter((p) => {
      const text = `${p.title} ${p.content || p.body} ${(p.tags || []).join(' ')}`.toLowerCase();
      return keywords.some((kw) => text.includes(kw));
    });

    return (matched.length > 0 ? matched : unanswered).slice(0, 3);
  }, [posts, activePersona]);

  // Filtered Posts Logic. Tabs and the space filter are already applied
  // server-side by GET /community/feed; only the post-type dropdown and
  // the search box filter the loaded page client-side. The 'reported'
  // tab renders the moderation queue (10h) instead of the feed.
  const filteredPosts = useMemo(() => {
    if (activeTab === 'reported') return reportedItems;

    const matches = (post) => {
      if (postTypeFilter !== 'all' && post.type !== postTypeFilter) {
        return false;
      }
      return true;
    };

    // Pinned posts lead the list in single-space view (plan D6).
    const pinned = selectedSpaceSlug !== 'all' ? pinnedPosts.filter(matches) : [];
    const pinnedIds = new Set(pinned.map((p) => p.id));
    return [...pinned, ...posts.filter((p) => !pinnedIds.has(p.id) && matches(p))];
  }, [posts, pinnedPosts, reportedItems, selectedSpaceSlug, activeTab, postTypeFilter]);

  // Null until the queue has actually been loaded — the tab label must
  // never show a number we have not fetched.
  const flaggedCount = reportedLoaded ? reportedItems.length : null;

  // Signed-out / loading gate: every community call needs a real account.
  const authGate = authLoading ? (
    <div className="flex min-h-[40vh] items-center justify-center text-xs text-[#7B8CA3]">
      Loading your community profile…
    </div>
  ) : !user ? (
    <div className="mx-auto mt-16 max-w-md rounded-xl border border-[#E5E1D8] bg-white p-6 text-center shadow-sm">
      <h2 className="font-serif text-lg font-bold text-[#0F1B2D]">Sign in to join the community</h2>
      <p className="mt-2 text-xs text-[#5A6E85]">
        Spaces, posts and lounges are only visible to verified members.
      </p>
      <Link
        href="/login"
        className="mt-4 inline-block rounded-lg bg-[#0F1B2D] px-5 py-2 text-xs font-bold text-white hover:bg-[#1C2B42] transition"
      >
        Sign in
      </Link>
    </div>
  ) : null;

  // Main UI Content
  const communityContent = (
    <div className="min-h-screen bg-[#FAF8F4] text-[#0F1B2D]">
      {/* Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2.5 rounded-lg border border-[#0F1B2D] bg-[#0F1B2D] px-4 py-3 text-xs font-medium text-white shadow-xl animate-in fade-in slide-in-from-bottom-2">
          <CheckCircle2 size={16} className="text-[#B8955A]" />
          <span>{toastMessage}</span>
        </div>
      )}

      {/* Standalone Header (rendered when not wrapped in another shell) */}
      {shellMode === 'none' && (
        <CommunityHeader
          activePersona={user ? activePersona : null}
          onOpenCompose={openComposeWithType}
          searchQuery={searchQuery}
          onSearchChange={setSearchQuery}
        />
      )}

      {authGate ? (
        <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">{authGate}</main>
      ) : (
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {/* Role Mission Banner */}
        <div className="mb-6 rounded-xl border border-[#E5E1D8] bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <h1 className="font-serif text-lg font-bold text-[#0F1B2D] sm:text-xl">
                  {roleConfig.banner.title}
                </h1>
                {activePersona.verified ? (
                  <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-800">
                    {activePersona.role} Verified
                  </span>
                ) : activePersona.role ? (
                  <span className="rounded-full bg-[#FAF8F4] border border-[#E5E1D8] px-2.5 py-0.5 text-[10px] font-bold text-[#7B8CA3]">
                    {activePersona.role}
                  </span>
                ) : null}
              </div>
              <p className="text-xs text-[#5A6E85] sm:text-sm">
                {roleConfig.banner.description}
              </p>
            </div>

            <div className="relative flex items-center gap-2 shrink-0">
              {/* Community Notifications Bell */}
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setNotifOpen((o) => !o)}
                  className="relative flex items-center justify-center rounded-lg border border-[#E5E1D8] bg-white p-2 text-[#0F1B2D] hover:bg-[#FAF8F4] transition"
                  title="Community notifications"
                >
                  <Bell size={15} />
                  {unreadCount > 0 && (
                    <span className="absolute -right-1 -top-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#B8955A] px-1 text-[9px] font-bold text-white">
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </button>
                {notifOpen && (
                  <div className="absolute right-0 z-40 mt-2 w-80 rounded-xl border border-[#E5E1D8] bg-white shadow-xl">
                    <div className="flex items-center justify-between border-b border-[#F2EFE9] px-3.5 py-2.5">
                      <span className="text-xs font-bold text-[#0F1B2D]">
                        Community Notifications
                      </span>
                      {unreadCount > 0 && (
                        <button
                          type="button"
                          onClick={handleMarkAllNotificationsRead}
                          className="text-[11px] font-semibold text-[#B8955A] hover:underline"
                        >
                          Mark all read
                        </button>
                      )}
                    </div>
                    <div className="max-h-72 overflow-y-auto divide-y divide-[#F2EFE9]">
                      {notifications.length === 0 ? (
                        <p className="px-4 py-6 text-center text-xs text-[#7B8CA3]">
                          No community notifications yet.
                        </p>
                      ) : (
                        notifications.map((n) => (
                          <button
                            key={n.id}
                            type="button"
                            onClick={() => handleOpenNotification(n)}
                            className={`w-full px-3.5 py-2.5 text-left transition hover:bg-[#FAF8F4] ${
                              n.unread ? 'bg-amber-50/40' : ''
                            }`}
                          >
                            <p className="text-xs font-semibold text-[#0F1B2D]">{n.title}</p>
                            <p className="mt-0.5 line-clamp-2 text-[11px] text-[#5A6E85]">
                              {n.body}
                            </p>
                          </button>
                        ))
                      )}
                    </div>
                  </div>
                )}
              </div>

              {role === 'admin' && (
                <Link
                  href="/admin/policies"
                  className="flex items-center gap-1.5 rounded-lg border border-[#B8955A] bg-[#B8955A]/10 px-3 py-1.5 text-xs font-semibold text-[#8C6D37] hover:bg-[#B8955A]/20 transition"
                >
                  <Sliders size={14} />
                  Content Policies
                </Link>
              )}
              <button
                onClick={() => openComposeWithType('Question')}
                className="flex items-center gap-1.5 rounded-lg bg-[#0F1B2D] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1C2B42] transition shadow-sm"
              >
                Start Conversation
              </button>
            </div>
          </div>
        </div>

        {/* Responsive Grid: 2-column inside ERP shells for a spacious feed, 3-column standalone */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* LEFT COLUMN: Sidebar (3 cols) */}
          <div className="lg:col-span-3">
            <CommunitySidebar
              activePersona={activePersona}
              spaces={spaces}
              spacesLoading={spacesLoading}
              spacesError={spacesError}
              onRetrySpaces={loadSpaces}
              selectedSpaceSlug={selectedSpaceSlug}
              onSelectSpace={setSelectedSpaceSlug}
              postsCount={posts.length}
              onShowToast={showToast}
              roleHelpQuestions={shellMode !== 'none' ? roleHelpQuestions : null}
              onOpenThread={setSelectedThread}
            />
          </div>

          {/* MIDDLE COLUMN: Feed (9 cols inside ERP shells, 6 cols standalone) */}
          <div className={shellMode !== 'none' ? 'lg:col-span-9' : 'lg:col-span-6'}>
            <CommunityFeed
              posts={filteredPosts}
              spaces={spaces}
              activePersona={activePersona}
              selectedSpaceSlug={selectedSpaceSlug}
              onClearSpaceFilter={() => setSelectedSpaceSlug('all')}
              selectedTag={selectedTag}
              onSelectTag={setSelectedTag}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              activeTab={activeTab}
              onTabChange={setActiveTab}
              postTypeFilter={postTypeFilter}
              onPostTypeFilterChange={setPostTypeFilter}
              onOpenComposeWithType={openComposeWithType}
              onOpenThread={setSelectedThread}
              onUpvote={handleUpvote}
              onToggleBookmark={handleToggleBookmark}
              onToggleJoinDiscussion={handleToggleJoinDiscussion}
              onEditPost={setEditingPost}
              onPollVote={handlePollVote}
              onOpenReport={setReportPost}
              onDismissFlag={handleDismissFlag}
              onRemovePost={handleRemovePost}
              onShowToast={showToast}
              flaggedCount={flaggedCount}
              loading={postsLoading}
              error={postsError}
              onRetry={loadFeed}
              hasMore={Boolean(nextCursor)}
              loadingMore={loadingMore}
              onLoadMore={loadMorePosts}
            />
          </div>

          {/* RIGHT COLUMN: only in standalone view */}
          {shellMode === 'none' && (
            <div className="lg:col-span-3">
              <CommunityRightRail
                activePersona={activePersona}
                roleHelpQuestions={roleHelpQuestions}
                spaces={spaces}
                onToggleJoinSpace={handleToggleJoinSpace}
                onOpenThread={setSelectedThread}
              />
            </div>
          )}
        </div>
      </main>
      )}

      {/* Compose Modal */}
      {composeOpen && (
        <ComposeModal
          activePersona={activePersona}
          spaces={spaces}
          initialPostType={composeInitialType}
          onClose={() => setComposeOpen(false)}
          onSubmit={handleCreatePost}
        />
      )}

      {/* Edit Published Post Modal */}
      {editingPost && (
        <ComposeModal
          activePersona={activePersona}
          spaces={spaces}
          initialDraft={{
            id: editingPost.id,
            spaceId: editingPost.spaceId,
            spaceName: editingPost.spaceName,
            type: editingPost.type,
            title: editingPost.title,
            content: editingPost.content,
            tags: editingPost.tags || [],
            isAnonymous: editingPost.isAnonymous,
            isPublished: true,
          }}
          onClose={() => setEditingPost(null)}
          onSubmit={handleSaveEditedPost}
        />
      )}

      {/* Thread Drawer */}
      {selectedThread && (
        <ThreadDrawer
          post={selectedThread}
          activePersona={activePersona}
          onClose={() => setSelectedThread(null)}
          onUpvotePost={handleUpvote}
          onToggleJoinDiscussion={handleToggleJoinDiscussion}
          onEditPost={setEditingPost}
          onOpenReport={setReportPost}
          onShowToast={showToast}
        />
      )}

      {/* Report Modal */}
      {reportPost && (
        <ReportModal
          post={reportPost}
          onClose={() => setReportPost(null)}
          onSubmitReport={(category, description) =>
            handleReportPost(reportPost, category, description)
          }
        />
      )}
    </div>
  );

  // Return wrapped in appropriate Shell based on shellMode
  switch (shellMode) {
    case 'startup':
      return (
        <StartupShell
          active="Community"
          title="Community Discussion"
          description="Open knowledge sharing, peer founder support, and verified role lounges."
        >
          {communityContent}
        </StartupShell>
      );
    case 'mentor':
      return (
        <MentorShell
          active="Community"
          activeNav="Community"
          title="Mentor Community"
          description="Answer startup roadblocks, share architecture playbooks, and host live AMAs."
        >
          {communityContent}
        </MentorShell>
      );
    case 'investor':
      return (
        <InvestorShell
          active="Community"
          title="Investor Community Forum"
          description="Connect with fellow angels, discuss due diligence frameworks, and review startup achievements."
        >
          {communityContent}
        </InvestorShell>
      );
    case 'employer':
      return (
        <EmployerShell
          active="Community"
          activeNav="Community"
        >
          {communityContent}
        </EmployerShell>
      );
    case 'jobseeker':
      return (
        <JobSeekerShell
          active="Community"
          title="Talent & Careers Hub"
          description="Peer interview practice, confidential offer reviews, salary transparency, and developer discussions."
        >
          {communityContent}
        </JobSeekerShell>
      );
    case 'admin':
      return (
        <AdminShell
          active="Community Forum"
          activeNav="Community Forum"
        >
          {communityContent}
        </AdminShell>
      );
    default:
      return communityContent;
  }
}
