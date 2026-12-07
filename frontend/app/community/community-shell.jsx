'use client';

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  CheckCircle2,
  AlertCircle,
  Sliders,
  Globe,
} from 'lucide-react';
import CommunityHeader from './components/community-header';
import CommunitySidebar from './components/community-sidebar';
import CommunityFeed from './components/community-feed';
import CommunityRightRail from './components/community-right-rail';
import ComposeModal from './components/compose-modal';
import ThreadDrawer from './components/thread-drawer';
import ReportModal from './components/report-modal';
import { ROLE_COMMUNITY_CONFIG } from './community-data';
import { errorMessage, placeNewPost, roleLabel } from './community-format';
import { useCommunityViewer } from './use-community-viewer';
import { api } from '@/lib/api/client';
import RoleGuard from '@/components/role-guard';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';

import {
  StartupShell,
  MentorShell,
  InvestorShell,
  EmployerShell,
  JobSeekerShell,
  AdminShell,
} from '@/components';

/** Every member role may use the community (admins use the admin console). */
export const COMMUNITY_ROLES = ['startup', 'mentor', 'investor', 'jobseeker', 'employer'];

/** Feed tab -> API `tab` (10e); Saved is the bookmarks list instead. */
const TAB_TO_API = {
  'for-you': 'for_you',
  following: 'following',
  unanswered: 'unanswered',
  top: 'top',
};

/** The compose box label -> API post_type (D4). */
const FILTER_TO_TYPE = {
  Question: 'question',
  Discussion: 'discussion',
  Resource: 'resource',
  Milestone: 'showcase',
  'Looking for': 'looking_for',
  Poll: 'poll',
};

/** How many open questions the right rail shows. */
const RAIL_QUESTIONS = 3;

function replaceById(list, updated) {
  return list.map((p) => (p.id === updated.id ? updated : p));
}

/**
 * The community board: spaces, the post list and the thread drawer for the
 * signed-in member. Rendered inside the role shell, so nothing loads before
 * the guard has let the user in.
 */
function CommunityBoard({ role, shellMode }) {
  const roleConfig = ROLE_COMMUNITY_CONFIG[role] || ROLE_COMMUNITY_CONFIG.startup;
  const { viewer, viewerError, reloadViewer, setActiveRole, bumpViewer } = useCommunityViewer(
    COMMUNITY_ROLES.includes(role) ? role : null
  );

  // Spaces (10a)
  const [spaces, setSpaces] = useState([]);
  const [spacesLoading, setSpacesLoading] = useState(true);
  const [spacesError, setSpacesError] = useState('');
  const [spacesKey, setSpacesKey] = useState(0);

  // Post list (10e feed tabs, 10d bookmarks); pinned posts of a space come first
  const [posts, setPosts] = useState([]);
  const [pinned, setPinned] = useState([]);
  const [nextCursor, setNextCursor] = useState(null);
  const [feedLoading, setFeedLoading] = useState(true);
  const [feedError, setFeedError] = useState('');
  const [loadingMore, setLoadingMore] = useState(false);
  const [feedKey, setFeedKey] = useState(0);

  // Filter States
  const [selectedSpaceSlug, setSelectedSpaceSlug] = useState('all');
  const [activeTab, setActiveTab] = useState('for-you'); // 'for-you' | 'following' | 'unanswered' | 'top' | 'saved'
  const [postTypeFilter, setPostTypeFilter] = useState('all');

  // Modals & Drawers
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeInitialType, setComposeInitialType] = useState('Question');
  const [editingPost, setEditingPost] = useState(null);
  const [selectedThread, setSelectedThread] = useState(null);
  const [reportTarget, setReportTarget] = useState(null);
  const [toast, setToast] = useState(null);

  // Right rail: "Questions to help with" (the Unanswered feed, 10e)
  const [railQuestions, setRailQuestions] = useState([]);
  const [railLoading, setRailLoading] = useState(true);
  const [railError, setRailError] = useState(false);
  const [railKey, setRailKey] = useState(0);

  const showToast = useCallback((msg, tone = 'ok') => {
    setToast({ msg, tone });
    setTimeout(() => setToast(null), 3000);
  }, []);

  useEffect(() => {
    const ctrl = new AbortController();
    setSpacesLoading(true);
    setSpacesError('');
    api.community
      .spaces({ limit: 100 }, ctrl.signal)
      .then((page) => setSpaces(page.items))
      .catch((err) => {
        if (!ctrl.signal.aborted) setSpacesError(errorMessage(err, 'Could not load the spaces.'));
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setSpacesLoading(false);
      });
    return () => ctrl.abort();
  }, [spacesKey]);

  useEffect(() => {
    const ctrl = new AbortController();
    setRailLoading(true);
    setRailError(false);
    api.community
      .posts({ tab: 'unanswered', limit: RAIL_QUESTIONS }, ctrl.signal)
      .then((page) => setRailQuestions(page.items))
      .catch(() => {
        if (!ctrl.signal.aborted) setRailError(true);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setRailLoading(false);
      });
    return () => ctrl.abort();
  }, [railKey]);

  const listQuery = useMemo(() => {
    const query = { tab: TAB_TO_API[activeTab] || 'for_you' };
    if (selectedSpaceSlug !== 'all') query.space = selectedSpaceSlug;
    if (postTypeFilter !== 'all' && FILTER_TO_TYPE[postTypeFilter]) {
      query.post_type = FILTER_TO_TYPE[postTypeFilter];
    }
    return query;
  }, [activeTab, selectedSpaceSlug, postTypeFilter]);

  const fetchPage = useCallback(
    (cursor, signal) =>
      activeTab === 'saved'
        ? api.community.bookmarks({ cursor }, signal)
        : api.community.posts({ ...listQuery, cursor }, signal),
    [activeTab, listQuery]
  );

  useEffect(() => {
    setPosts([]);
    setPinned([]);
    setNextCursor(null);
    setFeedError('');
    const ctrl = new AbortController();
    setFeedLoading(true);
    fetchPage(undefined, ctrl.signal)
      .then((page) => {
        setPosts(page.items);
        setPinned(page.pinned || []);
        setNextCursor(page.next_cursor);
      })
      .catch((err) => {
        if (!ctrl.signal.aborted) setFeedError(errorMessage(err, 'Could not load the posts.'));
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setFeedLoading(false);
      });
    return () => ctrl.abort();
  }, [activeTab, fetchPage, feedKey]);

  const handleLoadMore = async () => {
    if (!nextCursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await fetchPage(nextCursor);
      setPosts((prev) => [...prev, ...page.items.filter((p) => !prev.some((q) => q.id === p.id))]);
      setNextCursor(page.next_cursor);
    } catch (err) {
      showToast(errorMessage(err, 'Could not load more posts.'), 'error');
    } finally {
      setLoadingMore(false);
    }
  };

  /** Keep the list and the open drawer in step with a post the server returned. */
  const handlePostChange = useCallback((updated) => {
    setPosts((prev) => replaceById(prev, updated));
    setPinned((prev) => replaceById(prev, updated));
    // An accepted answer or a lock takes a question off the rail.
    setRailQuestions((prev) =>
      updated.accepted_comment_id || updated.locked_at
        ? prev.filter((p) => p.id !== updated.id)
        : replaceById(prev, updated)
    );
    setSelectedThread((prev) => (prev && prev.id === updated.id ? updated : prev));
  }, []);

  /** Open the drawer at once, then load the full post (lists omit the accepted answer). */
  const handleOpenThread = useCallback(
    (post) => {
      setSelectedThread(post);
      api.community
        .post(post.id)
        .then(handlePostChange)
        .catch(() => {});
    },
    [handlePostChange]
  );

  /** Merge only the fields a reaction changed, so two quick clicks never undo each other. */
  const patchPost = useCallback((id, fields) => {
    setPosts((prev) => prev.map((p) => (p.id === id ? { ...p, ...fields } : p)));
    setPinned((prev) => prev.map((p) => (p.id === id ? { ...p, ...fields } : p)));
    setSelectedThread((prev) => (prev && prev.id === id ? { ...prev, ...fields } : prev));
  }, []);

  const openComposeWithType = (type = 'Question') => {
    setEditingPost(null);
    setComposeInitialType(type);
    setComposeOpen(true);
  };

  // Helpful vote (10d)
  const handleUpvote = async (post) => {
    try {
      const state = await api.community.reactPost(post.id, 'helpful', !post.is_helpful_by_me);
      const fields = { is_helpful_by_me: state.active };
      if (typeof state.helpful_votes === 'number') fields.helpful_votes = state.helpful_votes;
      patchPost(post.id, fields);
      showToast(state.active ? 'Marked as helpful' : 'Helpful vote removed');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  };

  // Bookmark (10d)
  const handleToggleBookmark = async (post) => {
    try {
      const state = await api.community.reactPost(post.id, 'bookmark', !post.is_bookmarked_by_me);
      patchPost(post.id, { is_bookmarked_by_me: state.active });
      if (activeTab === 'saved' && !state.active) {
        setPosts((prev) => prev.filter((p) => p.id !== post.id));
      }
      showToast(state.active ? 'Saved to your bookmarks' : 'Removed from your bookmarks');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  };

  // Poll vote (10f): one vote, final; the server returns the poll with its counts.
  const handlePollVote = async (post, optionId) => {
    try {
      const poll = await api.community.votePoll(post.id, optionId);
      patchPost(post.id, { poll });
      showToast('Your poll vote has been counted');
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  };

  // Report a post or comment (10g); the dialog talks to the API itself.
  const handleReported = () => {
    setReportTarget(null);
    showToast('Report submitted. Trust & Safety will review it.');
  };

  // Create or edit a post (10b). Errors go back to the modal for the fields.
  // The server scans the text first (10g): a flagged post publishes for review.
  const flaggedNote = (post) =>
    post.status === 'flagged' ? ' It is held for a moderator review first.' : '';

  const handleSubmitPost = async (payload) => {
    if (editingPost) {
      const updated = await api.community.updatePost(editingPost.id, payload);
      handlePostChange(updated);
      setComposeOpen(false);
      setEditingPost(null);
      showToast(`Post updated.${flaggedNote(updated)}`);
      return;
    }
    const created = await api.community.createPost(payload);
    const placement = {
      tab: activeTab,
      spaceSlug: selectedSpaceSlug,
      postType: listQuery.post_type,
      joined: Boolean(spaces.find((s) => s.id === created.space.id)?.is_member),
      hasMore: Boolean(nextCursor),
    };
    setPosts((prev) => placeNewPost(prev, created, placement) || prev);
    if (created.post_type === 'question') setRailKey((k) => k + 1);
    setComposeOpen(false);
    showToast(`Post published to #${created.space.name}.${flaggedNote(created)}`);
  };

  const handleEditPost = (post) => {
    setEditingPost(post);
    setComposeOpen(true);
  };

  const handleDeletePost = async (post) => {
    if (typeof window !== 'undefined' && !window.confirm('Delete this post? This cannot be undone.')) {
      return;
    }
    try {
      await api.community.deletePost(post.id);
      setPosts((prev) => prev.filter((p) => p.id !== post.id));
      setPinned((prev) => prev.filter((p) => p.id !== post.id));
      setRailQuestions((prev) => prev.filter((p) => p.id !== post.id));
      setSelectedThread(null);
      showToast('Post deleted');
      bumpViewer();
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  };

  // Join or leave a space (10a)
  const handleToggleJoinSpace = async (space) => {
    try {
      const state = await api.community.setMembership(space.slug, !space.is_member);
      setSpaces((prev) =>
        prev.map((s) =>
          s.id === state.space_id
            ? { ...s, is_member: state.is_member, role_in_space: state.role_in_space, member_count: state.member_count }
            : s
        )
      );
      showToast(state.is_member ? `Joined #${space.name}` : `Left #${space.name}`);
    } catch (err) {
      showToast(errorMessage(err), 'error');
    }
  };

  const postableSpaces = useMemo(() => spaces.filter((s) => s.has_access && s.can_post), [spaces]);

  if (viewerError) {
    return (
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <ErrorBlock title="Could not load the community" message={viewerError} onRetry={reloadViewer} />
      </main>
    );
  }

  // Main UI Content
  return (
    <div className="min-h-screen bg-[#FAF8F4] text-[#0F1B2D]">
      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          className={`fixed bottom-6 right-6 z-50 flex items-center gap-2.5 rounded-lg border px-4 py-3 text-xs font-medium text-white shadow-xl animate-in fade-in slide-in-from-bottom-2 ${
            toast.tone === 'error' ? 'border-[#B42318] bg-[#B42318]' : 'border-[#0F1B2D] bg-[#0F1B2D]'
          }`}
        >
          {toast.tone === 'error' ? (
            <AlertCircle size={16} className="text-white" />
          ) : (
            <CheckCircle2 size={16} className="text-[#B8955A]" />
          )}
          <span>{toast.msg}</span>
        </div>
      )}

      {/* Standalone Header (rendered when not wrapped in another shell) */}
      {shellMode === 'none' && (
        <CommunityHeader
          viewer={viewer}
          onSelectRole={setActiveRole}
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
                  viewer && (
                    <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-[10px] font-bold text-emerald-800">
                      {roleLabel(viewer.activeRole)}
                      {viewer.verified ? ' Verified' : ''}
                    </span>
                  )
                )}
              </div>
              <p className="text-xs text-[#5A6E85] sm:text-sm">
                {roleConfig.banner.description}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {role !== 'global' && (
                <Link
                  href="/community"
                  className="flex items-center gap-1.5 rounded-lg border border-[#E5E1D8] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F1B2D] hover:border-[#0F1B2D] hover:bg-[#FAF8F4] transition shadow-xs"
                  title="Switch to Global Community Hub"
                >
                  <Globe size={14} className="text-[#B8955A]" />
                  <span>Global Hub</span>
                </Link>
              )}
              <button
                onClick={() => openComposeWithType('Question')}
                disabled={!viewer}
                className="flex items-center gap-1.5 rounded-lg bg-[#0F1B2D] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#1C2B42] transition shadow-sm disabled:opacity-40"
              >
                Start Conversation
              </button>
            </div>
          </div>
        </div>

        {/* 3-Column Grid */}
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* LEFT COLUMN: Sidebar (3 cols) */}
          <div className="lg:col-span-3">
            {!viewer || spacesLoading ? (
              <LoadingBlock label="Loading spaces" rows={3} />
            ) : spacesError ? (
              <ErrorBlock
                title="Could not load the spaces"
                message={spacesError}
                onRetry={() => setSpacesKey((k) => k + 1)}
              />
            ) : (
              <CommunitySidebar
                viewer={viewer}
                spaces={spaces}
                selectedSpaceSlug={selectedSpaceSlug}
                onSelectSpace={setSelectedSpaceSlug}
                onShowToast={showToast}
                currentRole={role}
              />
            )}
          </div>

          {/* MIDDLE COLUMN: Feed (6 cols) */}
          <div className="lg:col-span-6">
            <CommunityFeed
              posts={posts}
              pinned={pinned}
              spaces={spaces}
              viewer={viewer}
              selectedSpaceSlug={selectedSpaceSlug}
              onClearSpaceFilter={() => setSelectedSpaceSlug('all')}
              activeTab={activeTab}
              onTabChange={setActiveTab}
              postTypeFilter={postTypeFilter}
              onPostTypeFilterChange={setPostTypeFilter}
              loading={feedLoading}
              error={feedError}
              onRetry={() => setFeedKey((k) => k + 1)}
              hasMore={Boolean(nextCursor)}
              loadingMore={loadingMore}
              onLoadMore={handleLoadMore}
              onOpenComposeWithType={openComposeWithType}
              onOpenThread={handleOpenThread}
              onUpvote={handleUpvote}
              onToggleBookmark={handleToggleBookmark}
              onPollVote={handlePollVote}
              onOpenReport={setReportTarget}
              onToggleJoinSpace={handleToggleJoinSpace}
              onShowToast={showToast}
            />
          </div>

          {/* RIGHT COLUMN: Right Rail (3 cols) */}
          <div className="lg:col-span-3">
            <CommunityRightRail
              spaces={spacesLoading || spacesError ? [] : spaces}
              questions={{
                items: railQuestions,
                loading: railLoading,
                error: railError,
                reload: () => setRailKey((k) => k + 1),
              }}
              onOpenThread={handleOpenThread}
              onToggleJoinSpace={handleToggleJoinSpace}
            />
          </div>
        </div>
      </main>

      {/* Thread Drawer */}
      {selectedThread && viewer && (
        <ThreadDrawer
          post={selectedThread}
          space={spaces.find((s) => s.id === selectedThread.space.id) || null}
          viewer={viewer}
          onClose={() => setSelectedThread(null)}
          onUpvotePost={handleUpvote}
          onPollVote={handlePollVote}
          onOpenReport={setReportTarget}
          onPostChange={handlePostChange}
          onEditPost={handleEditPost}
          onDeletePost={handleDeletePost}
          onShowToast={showToast}
          onViewerChange={bumpViewer}
        />
      )}

      {/* Compose Modal (after the drawer so Edit opens on top of it) */}
      {composeOpen && viewer && (
        <ComposeModal
          viewer={viewer}
          spaces={postableSpaces}
          initialPostType={composeInitialType}
          initialSpaceSlug={selectedSpaceSlug}
          editPost={editingPost}
          onClose={() => {
            setComposeOpen(false);
            setEditingPost(null);
          }}
          onSubmit={handleSubmitPost}
        />
      )}

      {/* Report Modal (last, so it opens over the drawer) */}
      {reportTarget && (
        <ReportModal
          target={reportTarget}
          onClose={() => setReportTarget(null)}
          onReported={handleReported}
        />
      )}
    </div>
  );
}

/** Admin mode: member community routes refuse admin tokens; moderation is 10h. */
function AdminCommunityNotice() {
  const roleConfig = ROLE_COMMUNITY_CONFIG.admin;
  return (
    <div className="min-h-screen bg-[#FAF8F4] text-[#0F1B2D]">
      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6">
        <div className="mb-6 rounded-xl border border-[#E5E1D8] bg-white p-4 shadow-sm sm:p-5">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="space-y-1">
              <h1 className="font-serif text-lg font-bold text-[#0F1B2D] sm:text-xl">
                {roleConfig.banner.title}
              </h1>
              <p className="text-xs text-[#5A6E85] sm:text-sm">{roleConfig.banner.description}</p>
            </div>
            <Link
              href="/admin/policies"
              className="flex items-center gap-1.5 rounded-lg border border-[#B8955A] bg-[#B8955A]/10 px-3 py-1.5 text-xs font-semibold text-[#8C6D37] hover:bg-[#B8955A]/20 transition"
            >
              <Sliders size={14} />
              Content Policies
            </Link>
          </div>
        </div>
        <EmptyBlock
          title="Community moderation is not available yet"
          hint="The flagged queue and the hide, remove and restore actions for admins are coming soon. Members can already post, answer and vote in the community."
        />
      </main>
    </div>
  );
}

export default function CommunityShell({
  role = 'startup',
  shellMode = 'none', // 'none' | 'startup' | 'mentor' | 'investor' | 'employer' | 'jobseeker' | 'admin'
}) {
  const board = <CommunityBoard role={role} shellMode={shellMode} />;

  // Return wrapped in appropriate Shell based on shellMode
  switch (shellMode) {
    case 'startup':
      return (
        <StartupShell
          active="Community"
          title="Community Discussion"
          description="Open knowledge sharing, peer founder support, and verified role lounges."
        >
          {board}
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
          {board}
        </MentorShell>
      );
    case 'investor':
      return (
        <InvestorShell
          active="Community"
          title="Investor Community Forum"
          description="Connect with fellow angels, discuss due diligence frameworks, and review startup achievements."
        >
          {board}
        </InvestorShell>
      );
    case 'employer':
      return (
        <EmployerShell
          active="Community"
          activeNav="Community"
        >
          {board}
        </EmployerShell>
      );
    case 'jobseeker':
      return (
        <JobSeekerShell
          active="Community"
          title="Talent & Careers Hub"
          description="Peer interview practice, confidential offer reviews, salary transparency, and developer discussions."
        >
          {board}
        </JobSeekerShell>
      );
    case 'admin':
      return (
        <RoleGuard adminLevel="analyst">
          <AdminShell
            active="Community Forum"
            activeNav="Community Forum"
          >
            <AdminCommunityNotice />
          </AdminShell>
        </RoleGuard>
      );
    default:
      return <RoleGuard roles={COMMUNITY_ROLES}>{board}</RoleGuard>;
  }
}
