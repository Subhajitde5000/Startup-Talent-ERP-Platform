'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  Sliders,
  Globe,
} from 'lucide-react';
import CommunityHeader from './components/community-header';
import CommunitySidebar from './components/community-sidebar';
import CommunityFeed, { FEED_TABS } from './components/community-feed';
import CommunityRightRail from './components/community-right-rail';
import ComposeModal from './components/compose-modal';
import ThreadDrawer from './components/thread-drawer';
import ReportModal from './components/report-modal';
import { ROLE_COMMUNITY_CONFIG, errorMessage } from './community-config';
import {
  MODERATION_TOAST,
  moderatePost,
  moderateReportedItem,
  reportedItemActions,
} from './community-actions';
import { useCommunityViewer } from './use-community-viewer';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';

import {
  StartupShell,
  MentorShell,
  InvestorShell,
  EmployerShell,
  JobSeekerShell,
  AdminShell,
} from '@/components';

// The old demo store kept posts, spaces and RSVPs here; drop them once.
const LEGACY_STORAGE_KEYS = [
  'erp_community_posts_v3',
  'erp_community_spaces_v3',
  'erp_community_amas_rsvps_v3',
];

const EMPTY_LIST = { items: [], next: null, status: 'idle', error: '' };
const EMPTY_FEED = { items: [], pinned: [], next: null, status: 'idle', error: '' };
const EMPTY_QUEUE = { items: [], total: 0, status: 'idle', error: '', spaceFiltered: false };
const PAGE = 20;
const ADMIN_REASON = 'Reason (kept in the audit log)';
const ADMIN_HIDE_REASON = 'Reason (shown to the author and kept in the audit log)';

export default function CommunityShell({
  role = 'startup',
  shellMode = 'none', // 'none' | 'startup' | 'mentor' | 'investor' | 'employer' | 'jobseeker' | 'admin'
}) {
  const roleConfig = ROLE_COMMUNITY_CONFIG[role] || ROLE_COMMUNITY_CONFIG.startup;
  const isAdminView = shellMode === 'admin';
  const { viewer, heldRoles, postAs, setPostAs } = useCommunityViewer(role, { isAdminView });
  // Admin capabilities (15a): the provider only exists under /admin.
  const adminAuth = useAdminAuth();
  const adminCaps = {
    canModerate: Boolean(isAdminView && adminAuth?.hasPermission('community.moderate')),
    canTriage: Boolean(isAdminView && adminAuth?.hasPermission('moderation.triage')),
    canEnforce: Boolean(isAdminView && adminAuth?.hasPermission('moderation.enforce')),
  };

  // Spaces (10a). Admins read the admin list (archived included, no join state).
  const [spaces, setSpaces] = useState([]);
  const [spacesStatus, setSpacesStatus] = useState('loading');
  const [spacesError, setSpacesError] = useState('');
  const [spacesAttempt, setSpacesAttempt] = useState(0);

  // My stats (sidebar card). Members only.
  const [stats, setStats] = useState({ status: 'loading', data: null });

  // Filter + list state: the ranked feed (10e), My posts / Saved (10b / 10d),
  // a moderated space's Reported tab (10h) and the admin Flagged Queue (10h).
  const [selectedSpaceSlug, setSelectedSpaceSlug] = useState('all');
  const [selectedSpace, setSelectedSpace] = useState({ status: 'idle', data: null, error: '' });
  const [activeTab, setActiveTab] = useState('for-you'); // FEED_TABS ids | 'reported'
  const [postTypeFilter, setPostTypeFilter] = useState('all');
  const [selectedTag, setSelectedTag] = useState(null);
  const [lists, setLists] = useState({ mine: EMPTY_LIST, saved: EMPTY_LIST });
  const [feed, setFeed] = useState(EMPTY_FEED);
  const [feedAttempt, setFeedAttempt] = useState(0);
  const [reported, setReported] = useState(EMPTY_LIST);
  const [adminQueue, setAdminQueue] = useState(EMPTY_QUEUE);
  const [adminPostState, setAdminPostState] = useState({});
  const [reportTarget, setReportTarget] = useState(null);

  // Modals & drawers
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeInitialType, setComposeInitialType] = useState('question');
  const [selectedThread, setSelectedThread] = useState(null);
  const [toastMessage, setToastMessage] = useState('');
  const toastTimer = useRef(null);
  const busy = useRef(new Set());

  const showToast = useCallback((msg) => {
    setToastMessage(msg);
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMessage(''), 3000);
  }, []);

  useEffect(() => {
    try {
      LEGACY_STORAGE_KEYS.forEach((key) => window.localStorage.removeItem(key));
    } catch {
      // Storage can be unavailable (private mode); nothing to clean then.
    }
    return () => clearTimeout(toastTimer.current);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setSpacesStatus('loading');
    const request = isAdminView
      ? api.admin.community.spaces({ limit: 100 }, controller.signal).then((page) =>
          page.items.map((s) => ({ ...s, has_access: true, is_member: false, can_post: false })),
        )
      : api.community.spaces({ limit: 100 }, controller.signal).then((page) => page.items);
    request
      .then((items) => {
        setSpaces(items);
        setSpacesStatus('ready');
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setSpacesError(errorMessage(err, 'Could not load the spaces.'));
        setSpacesStatus('error');
      });
    return () => controller.abort();
  }, [isAdminView, spacesAttempt]);

  useEffect(() => {
    if (isAdminView) return undefined;
    const controller = new AbortController();
    api.community
      .myStats(controller.signal)
      .then((data) => setStats({ status: 'ready', data }))
      .catch(() => {
        // The card shows a dash rather than a made-up number.
        if (!controller.signal.aborted) setStats({ status: 'error', data: null });
      });
    return () => controller.abort();
  }, [isAdminView]);

  // The selected space's rules, staff and membership for the banner.
  useEffect(() => {
    if (selectedSpaceSlug === 'all' || isAdminView) {
      setSelectedSpace({ status: 'idle', data: null, error: '' });
      return undefined;
    }
    const controller = new AbortController();
    setSelectedSpace({ status: 'loading', data: null, error: '' });
    api.community
      .space(selectedSpaceSlug, controller.signal)
      .then((data) => setSelectedSpace({ status: 'ready', data, error: '' }))
      .catch((err) => {
        if (!controller.signal.aborted) {
          setSelectedSpace({ status: 'error', data: null, error: errorMessage(err, 'Could not load this space.') });
        }
      });
    return () => controller.abort();
  }, [selectedSpaceSlug, isAdminView]);

  // The ranked feed (10e) for the active tab and filters.
  const feedTab = FEED_TABS.find((t) => t.id === activeTab && t.api);
  const feedQuery = useCallback(
    (cursor = null) => ({
      tab: feedTab ? feedTab.api : 'for_you',
      limit: PAGE,
      ...(selectedSpaceSlug !== 'all' ? { space: selectedSpaceSlug } : {}),
      ...(selectedTag ? { tag: selectedTag } : {}),
      ...(postTypeFilter !== 'all' ? { post_type: postTypeFilter } : {}),
      ...(cursor ? { cursor } : {}),
    }),
    [feedTab, selectedSpaceSlug, selectedTag, postTypeFilter],
  );

  useEffect(() => {
    if (isAdminView || !feedTab) return undefined;
    const controller = new AbortController();
    setFeed({ ...EMPTY_FEED, status: 'loading' });
    api.community
      .feed(feedQuery(), controller.signal)
      .then((page) =>
        setFeed({ items: page.items, pinned: page.pinned || [], next: page.next_cursor, status: 'ready', error: '' }),
      )
      .catch((err) => {
        if (!controller.signal.aborted) {
          setFeed({ ...EMPTY_FEED, status: 'error', error: errorMessage(err, 'Could not load the feed.') });
        }
      });
    return () => controller.abort();
  }, [isAdminView, feedTab, feedQuery, feedAttempt]);

  const loadMoreFeed = () => {
    if (!feed.next || feed.status === 'more') return;
    const query = feedQuery(feed.next);
    setFeed((prev) => ({ ...prev, status: 'more', error: '' }));
    api.community
      .feed(query)
      .then((page) =>
        setFeed((prev) => {
          const seen = new Set([...prev.items, ...prev.pinned].map((p) => p.id));
          return {
            ...prev,
            items: [...prev.items, ...page.items.filter((p) => !seen.has(p.id))],
            next: page.next_cursor,
            status: 'ready',
            error: '',
          };
        }),
      )
      .catch((err) => setFeed((prev) => ({ ...prev, status: 'ready', error: errorMessage(err) })));
  };

  // A space moderator's Reported tab (10h): only in a space you host or moderate.
  const canSeeReported =
    !isAdminView &&
    selectedSpace.status === 'ready' &&
    ['host', 'moderator'].includes(selectedSpace.data?.role_in_space);

  const loadReported = useCallback(
    (cursor = null) => {
      if (selectedSpaceSlug === 'all') return;
      setReported((prev) => ({ ...(cursor ? prev : EMPTY_LIST), status: cursor ? 'more' : 'loading', error: '' }));
      api.community
        .reported({ space: selectedSpaceSlug, limit: PAGE, ...(cursor ? { cursor } : {}) })
        .then((page) =>
          setReported((prev) => ({
            items: cursor ? [...prev.items, ...page.items] : page.items,
            next: page.next_cursor,
            status: 'ready',
            error: '',
          })),
        )
        .catch((err) =>
          setReported((prev) => ({
            ...prev,
            status: cursor ? 'ready' : 'error',
            error: errorMessage(err, 'Could not load the reported items.'),
          })),
        );
    },
    [selectedSpaceSlug],
  );

  useEffect(() => {
    if (activeTab !== 'reported' || isAdminView) return;
    if (canSeeReported) {
      loadReported();
    } else if (selectedSpace.status !== 'loading') {
      setActiveTab('for-you');
    }
  }, [activeTab, canSeeReported, isAdminView, loadReported, selectedSpace.status]);

  // The admin Flagged Queue (10h, support+), offset pages with a total.
  const adminQueueQuery = useCallback(
    (offset = 0) => ({
      limit: PAGE,
      offset,
      ...(selectedSpaceSlug !== 'all' ? { space: selectedSpaceSlug } : {}),
      ...(postTypeFilter === 'post' || postTypeFilter === 'comment' ? { target_type: postTypeFilter } : {}),
    }),
    [selectedSpaceSlug, postTypeFilter],
  );
  const canModerateQueue = adminCaps.canModerate;
  const [queueAttempt, setQueueAttempt] = useState(0);

  useEffect(() => {
    if (!isAdminView || !canModerateQueue) return undefined;
    const controller = new AbortController();
    setAdminQueue((prev) => ({ ...prev, status: 'loading', error: '' }));
    api.admin.community
      .reported(adminQueueQuery(0), controller.signal)
      .then((page) =>
        setAdminQueue({
          items: page.items,
          total: page.total,
          status: 'ready',
          error: '',
          spaceFiltered: selectedSpaceSlug !== 'all',
        }),
      )
      .catch((err) => {
        if (!controller.signal.aborted) {
          setAdminQueue({ ...EMPTY_QUEUE, status: 'error', error: errorMessage(err, 'Could not load the flagged queue.') });
        }
      });
    return () => controller.abort();
  }, [isAdminView, canModerateQueue, adminQueueQuery, selectedSpaceSlug, queueAttempt]);

  const loadMoreAdminQueue = () => {
    if (adminQueue.status === 'more') return;
    setAdminQueue((prev) => ({ ...prev, status: 'more', error: '' }));
    api.admin.community
      .reported(adminQueueQuery(adminQueue.items.length))
      .then((page) =>
        setAdminQueue((prev) => ({ ...prev, items: [...prev.items, ...page.items], total: page.total, status: 'ready' })),
      )
      .catch((err) => setAdminQueue((prev) => ({ ...prev, status: 'ready', error: errorMessage(err) })));
  };

  // My posts / Saved: first page on first visit (or after a change made them stale).
  const loadList = useCallback((tab, cursor = null) => {
    const fetchPage = tab === 'mine' ? api.community.myPosts : api.community.bookmarks;
    setLists((prev) => ({ ...prev, [tab]: { ...prev[tab], status: cursor ? 'more' : 'loading', error: '' } }));
    fetchPage({ cursor, limit: 20 })
      .then((page) =>
        setLists((prev) => ({
          ...prev,
          [tab]: {
            items: cursor ? [...prev[tab].items, ...page.items] : page.items,
            next: page.next_cursor,
            status: 'ready',
            error: '',
          },
        })),
      )
      .catch((err) =>
        setLists((prev) => ({
          ...prev,
          [tab]: { ...prev[tab], status: cursor ? 'ready' : 'error', error: errorMessage(err, 'Could not load posts.') },
        })),
      );
  }, []);

  useEffect(() => {
    if (isAdminView || (activeTab !== 'mine' && activeTab !== 'saved')) return;
    if (lists[activeTab].status === 'idle') loadList(activeTab);
  }, [activeTab, isAdminView, lists, loadList]);

  /** Apply a server response to every copy of a post on screen. */
  const patchPost = useCallback((postId, patch) => {
    const apply = (p) => (p.id === postId ? { ...p, ...patch } : p);
    setLists((prev) => ({
      mine: { ...prev.mine, items: prev.mine.items.map(apply) },
      saved: { ...prev.saved, items: prev.saved.items.map(apply) },
    }));
    setFeed((prev) => ({ ...prev, items: prev.items.map(apply), pinned: prev.pinned.map(apply) }));
    setSelectedThread((prev) => (prev && prev.id === postId ? { ...prev, ...patch } : prev));
  }, []);

  const runOnce = async (key, fn) => {
    if (busy.current.has(key)) return;
    busy.current.add(key);
    try {
      await fn();
    } finally {
      busy.current.delete(key);
    }
  };

  const openComposeWithType = (type = 'question') => {
    setComposeInitialType(type);
    setComposeOpen(true);
  };

  // Helpful vote on a post (10d). The server owns the count.
  const handleUpvote = (post) =>
    runOnce(`helpful:${post.id}`, async () => {
      try {
        const state = await api.community.reactPost(post.id, 'helpful', !post.is_helpful_by_me);
        patchPost(post.id, { is_helpful_by_me: state.active, helpful_votes: state.helpful_votes ?? post.helpful_votes });
        showToast(state.active ? 'Marked as helpful' : 'Helpful vote removed');
      } catch (err) {
        showToast(errorMessage(err));
      }
    });

  // Bookmark (10d): private, so it works on locked posts and without a verified email.
  const handleToggleBookmark = (post) =>
    runOnce(`bookmark:${post.id}`, async () => {
      try {
        const state = await api.community.reactPost(post.id, 'bookmark', !post.is_bookmarked_by_me);
        patchPost(post.id, { is_bookmarked_by_me: state.active });
        if (activeTab !== 'saved') setLists((prev) => ({ ...prev, saved: EMPTY_LIST }));
        showToast(state.active ? 'Saved' : 'Removed from saved');
      } catch (err) {
        showToast(errorMessage(err));
      }
    });

  // Poll vote / close (10f). Errors stay in the poll widget.
  const handlePollVote = async (post, optionId) => {
    const poll = await api.community.votePoll(post.id, optionId);
    patchPost(post.id, { poll });
    showToast('Vote recorded');
  };
  const handleClosePoll = async (post) => {
    const poll = await api.community.closePoll(post.id);
    patchPost(post.id, { poll });
    showToast('Poll closed');
  };

  // Space moderator menu (10h). Errors stay in the menu.
  const handleModerate = async (post, key, reason) => {
    const updated = await moderatePost(post, key, reason);
    patchPost(post.id, updated);
    // Pinned posts sit above the list on a space's first page.
    if (key === 'pin' || key === 'unpin') setFeedAttempt((n) => n + 1);
    showToast(MODERATION_TOAST[key]);
  };

  // The Reported tab: open the post (comments open their post), hide / restore.
  const handleOpenReported = (item) =>
    runOnce(`open:${item.post_id}`, async () => {
      try {
        setSelectedThread(await api.community.post(item.post_id));
      } catch (err) {
        showToast(errorMessage(err));
      }
    });
  const handleReportedAction = async (item, key, reason) => {
    const updated = await moderateReportedItem(item, key, reason);
    setReported((prev) => ({
      ...prev,
      items: prev.items.map((i) =>
        i.target_type === item.target_type && i.target_id === item.target_id ? { ...i, status: updated.status } : i,
      ),
    }));
    if (item.target_type === 'post') patchPost(item.target_id, updated);
    showToast(key === 'hide' ? 'Hidden from the space' : 'Restored');
  };

  // Admin Flagged Queue (10h): moderation menu and case decisions (15e).
  const adminMenuActions = (item) => {
    if (!adminCaps.canModerate || item.status === 'removed') return [];
    if (item.status === 'hidden') return [{ key: 'unhide', label: 'Restore', reasonLabel: ADMIN_REASON }];
    const out = [];
    if (item.target_type === 'post') {
      const state = adminPostState[item.target_id] || {};
      out.push(
        state.pinned_at
          ? { key: 'unpin', label: 'Unpin', reasonLabel: ADMIN_REASON }
          : { key: 'pin', label: 'Pin to space', reasonLabel: ADMIN_REASON },
        state.locked_at
          ? { key: 'unlock', label: 'Unlock thread', reasonLabel: ADMIN_REASON }
          : { key: 'lock', label: 'Lock thread', reasonLabel: ADMIN_REASON },
      );
    }
    out.push({ key: 'hide', label: item.target_type === 'post' ? 'Hide post' : 'Hide comment', reasonLabel: ADMIN_HIDE_REASON });
    return out;
  };
  const handleAdminAction = async (item, key, reason) => {
    const body = { action: key, reason };
    const state =
      item.target_type === 'post'
        ? await api.admin.community.moderatePost(item.target_id, body)
        : await api.admin.community.moderateComment(item.target_id, body);
    setAdminQueue((prev) => ({
      ...prev,
      items: prev.items.map((i) =>
        i.target_type === item.target_type && i.target_id === item.target_id ? { ...i, status: state.status } : i,
      ),
    }));
    if (item.target_type === 'post') {
      setAdminPostState((prev) => ({
        ...prev,
        [item.target_id]: { pinned_at: state.pinned_at, locked_at: state.locked_at },
      }));
    }
    showToast(state.changed ? MODERATION_TOAST[key] : 'No change: it was already in that state');
  };
  const handleAdminDismiss = async (item, reason) => {
    // Closes every open case on the item; a failure leaves the rest for the queue page.
    try {
      for (const caseId of item.case_ids) {
        await api.admin.moderation.resolveCase(caseId, { action: 'dismissed', reason });
      }
      showToast('Dismissed: the cases are closed');
    } finally {
      setQueueAttempt((n) => n + 1);
    }
  };
  const handleAdminRemove = async (item, reason) => {
    await api.admin.moderation.resolveCase(item.case_ids[0], { action: 'removed', reason });
    showToast('Removed. Any other open cases stay in the moderation queue.');
    setQueueAttempt((n) => n + 1);
  };

  const handleReported = () => {
    setReportTarget(null);
    showToast('Report submitted. Flagged for Trust & Safety review.');
  };

  // Create post (10b). Errors go back to the modal so they land on their fields.
  const handleCreatePost = async (body) => {
    const created = await api.community.createPost(body);
    setComposeOpen(false);
    setLists((prev) => ({
      ...prev,
      mine: prev.mine.status === 'ready' ? { ...prev.mine, items: [created, ...prev.mine.items] } : EMPTY_LIST,
    }));
    setActiveTab('mine');
    showToast(
      created.status === 'flagged'
        ? `Posted to #${created.space.name}: it is under Trust & Safety review`
        : `Post published to #${created.space.name}`,
    );
  };

  const handleSelectTag = (tag) => {
    setSelectedTag(tag);
    if (tag && activeTab === 'reported') setActiveTab('for-you');
  };

  // Join / leave (10a).
  const handleToggleJoinSpace = (space) =>
    runOnce(`join:${space.slug}`, async () => {
      try {
        const m = space.is_member
          ? await api.community.leave(space.slug)
          : await api.community.join(space.slug);
        const patch = { is_member: m.is_member, role_in_space: m.role_in_space, member_count: m.member_count };
        setSpaces((prev) => prev.map((s) => (s.id === m.space_id ? { ...s, ...patch } : s)));
        setSelectedSpace((prev) =>
          prev.data && prev.data.id === m.space_id ? { ...prev, data: { ...prev.data, ...patch } } : prev,
        );
        showToast(m.is_member ? `Joined #${space.name}` : `Left #${space.name}`);
      } catch (err) {
        showToast(errorMessage(err));
      }
    });

  const handleThreadChange = (updated) => patchPost(updated.id, updated);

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
          viewer={viewer}
          heldRoles={heldRoles}
          postAs={postAs}
          onSelectPostAs={setPostAs}
          onOpenCompose={openComposeWithType}
        />
      )}

      {/* Main 3-Column Container */}
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        {/* Role Mission Banner */}
        <div className="mb-6 rounded-xl border border-[#E5E1D8] bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <div className="flex items-center gap-2">
                <h1 className="font-serif text-lg font-bold text-[#0F1B2D] sm:text-xl">
                  {roleConfig.banner.title}
                </h1>
                {role === 'global' ? (
                  <span className="flex items-center gap-1 rounded-full bg-[#B8955A]/15 border border-[#B8955A]/30 px-2.5 py-0.5 text-[10px] font-bold text-[#8C6D37]">
                    <Globe size={11} className="text-[#B8955A]" />
                    Global Hub
                  </span>
                ) : (
                  viewer.verified && (
                    <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-800">
                      {viewer.roleLabel} Verified
                    </span>
                  )
                )}
              </div>
              <p className="text-xs text-[#5A6E85] sm:text-sm">
                {roleConfig.banner.description}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {role !== 'global' && !isAdminView && (
                <Link
                  href="/community"
                  className="flex items-center gap-1.5 rounded-lg border border-[#E5E1D8] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F1B2D] hover:border-[#0F1B2D] hover:bg-[#FAF8F4] transition shadow-xs"
                  title="Switch to Global Community Hub"
                >
                  <Globe size={14} className="text-[#B8955A]" />
                  <span>Global Hub</span>
                </Link>
              )}

              {isAdminView && (
                <Link
                  href="/admin/policies"
                  className="flex items-center gap-1.5 rounded-lg border border-[#B8955A] bg-[#B8955A]/10 px-3 py-1.5 text-xs font-semibold text-[#8C6D37] hover:bg-[#B8955A]/20 transition"
                >
                  <Sliders size={14} />
                  Content Policies
                </Link>
              )}
              {!isAdminView && (
                <button
                  onClick={() => openComposeWithType('question')}
                  className="flex items-center gap-1.5 rounded-lg bg-[#0F1B2D] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1C2B42] transition shadow-sm"
                >
                  Start Conversation
                </button>
              )}
            </div>
          </div>
        </div>

        {/* 3-Column Grid */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* LEFT COLUMN: Sidebar (3 cols) */}
          <div className="lg:col-span-3">
            <CommunitySidebar
              viewer={viewer}
              isAdminView={isAdminView}
              stats={stats}
              spaces={spaces}
              spacesStatus={spacesStatus}
              spacesError={spacesError}
              onRetrySpaces={() => setSpacesAttempt((n) => n + 1)}
              selectedSpaceSlug={selectedSpaceSlug}
              onSelectSpace={setSelectedSpaceSlug}
              onShowToast={showToast}
              currentRole={role}
            />
          </div>

          {/* MIDDLE COLUMN: Feed (6 cols) */}
          <div className="lg:col-span-6">
            <CommunityFeed
              viewer={viewer}
              isAdminView={isAdminView}
              lists={lists}
              onLoadMore={(tab) => loadList(tab, lists[tab].next)}
              onRetry={(tab) => loadList(tab)}
              feed={feed}
              onLoadMoreFeed={loadMoreFeed}
              onRetryFeed={() => setFeedAttempt((n) => n + 1)}
              reported={reported}
              canSeeReported={canSeeReported}
              onLoadMoreReported={() => loadReported(reported.next)}
              onRetryReported={() => loadReported()}
              onOpenReported={handleOpenReported}
              reportedMenuActions={reportedItemActions}
              onReportedAction={handleReportedAction}
              adminQueue={adminQueue}
              adminCaps={adminCaps}
              onLoadMoreAdmin={loadMoreAdminQueue}
              onRetryAdmin={() => setQueueAttempt((n) => n + 1)}
              adminMenuActions={adminMenuActions}
              onAdminAction={handleAdminAction}
              onAdminDismiss={handleAdminDismiss}
              onAdminRemove={handleAdminRemove}
              postTypeFilter={postTypeFilter}
              onPostTypeFilterChange={setPostTypeFilter}
              selectedTag={selectedTag}
              onClearTag={() => setSelectedTag(null)}
              spaces={spaces}
              selectedSpaceSlug={selectedSpaceSlug}
              selectedSpace={selectedSpace}
              onClearSpaceFilter={() => setSelectedSpaceSlug('all')}
              onToggleJoinSpace={handleToggleJoinSpace}
              activeTab={activeTab}
              onTabChange={setActiveTab}
              onOpenComposeWithType={openComposeWithType}
              onOpenThread={setSelectedThread}
              onUpvote={handleUpvote}
              onToggleBookmark={handleToggleBookmark}
              onPollVote={handlePollVote}
              onClosePoll={handleClosePoll}
              onOpenReport={setReportTarget}
              onModerate={handleModerate}
              onShowToast={showToast}
            />
          </div>

          {/* RIGHT COLUMN: Right Rail (3 cols) */}
          <div className="lg:col-span-3">
            <CommunityRightRail
              isAdminView={isAdminView}
              spaces={spaces}
              spacesStatus={spacesStatus}
              onToggleJoinSpace={handleToggleJoinSpace}
              selectedSpaceSlug={selectedSpaceSlug}
              selectedTag={selectedTag}
              onSelectTag={handleSelectTag}
              onOpenThread={setSelectedThread}
              adminQueue={adminQueue}
              adminCaps={adminCaps}
            />
          </div>
        </div>
      </main>

      {/* Compose Modal */}
      {composeOpen && !isAdminView && (
        <ComposeModal
          viewer={viewer}
          postAs={postAs}
          spaces={spaces}
          defaultSpaceSlug={selectedSpaceSlug}
          initialPostType={composeInitialType}
          onClose={() => setComposeOpen(false)}
          onSubmit={handleCreatePost}
        />
      )}

      {/* Thread Drawer */}
      {selectedThread && (
        <ThreadDrawer
          post={selectedThread}
          viewer={viewer}
          postAs={postAs}
          onClose={() => setSelectedThread(null)}
          onPostChange={handleThreadChange}
          onOpenReport={setReportTarget}
          onShowToast={showToast}
        />
      )}

      {/* Report Modal (10g) */}
      {reportTarget && !isAdminView && (
        <ReportModal post={reportTarget} onClose={() => setReportTarget(null)} onReported={handleReported} />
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
