'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import '@/styles/forma.css';
import { useAuth } from '@/lib/auth-context';
import { api, fileFieldErrors } from '@/lib/api/client';
import type { IconName } from '@/lib/icons';
import {
  REPORT_OPTIONS,
  authorDiscoveryLink,
  buildCommentTree,
  isApiId,
  mapComment,
  mapPoll,
  mapPost,
  mapReportedItem,
  mapSpace,
  postTypeValue,
  viewerFromUser,
} from '@/app/community/community-api';
import { ROLE_COMMUNITY_CONFIG } from '@/app/community/community-data';
import {
  AppShell,
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  Drawer,
  EmptyState,
  FilterChips,
  Icon,
  Modal,
  PageHeader,
  Popover,
  SearchPill,
  Skeleton,
  SkeletonCard,
  SkeletonCircle,
  SkeletonStat,
  StatCard,
  Switch,
  ToastProvider,
  useToast,
  type FormaRole,
} from '@/components/ui/index';

export type CommunityHubRole = Exclude<FormaRole, 'admin'>;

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
  expertLabel?: string | null;
  startupOrgId?: string | null;
  investorOrgId?: string | null;
  mentorHandle?: string | null;
}

interface CommunitySpace {
  id: string;
  slug: string;
  name: string;
  category: string;
  categoryKey: 'lounge' | 'open';
  description: string;
  rules: string[];
  audience: string;
  allowedRoles: string[];
  allowedPostTypes: string[];
  anonymousAllowed: boolean;
  memberCount: number;
  isJoined: boolean;
  myRoleInSpace: string | null;
  isLounge: boolean;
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

interface CommunityComment {
  id: string;
  postId: string;
  parentId: string | null;
  author: AuthorInfo;
  content: string;
  body: string;
  timestamp: string;
  createdAt: string;
  helpfulVotes: number;
  isAccepted: boolean;
  isExpertAnswer: boolean;
  expertBadge: string | null;
  isAnonymous: boolean;
  canEdit: boolean;
  replies: CommunityComment[];
}

interface CommunityPost {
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
  comments: CommunityComment[];
  answers: CommunityComment[];
  pollData: CommunityPoll | null;
  acceptedAnswerId: string | null;
  hasAcceptedAnswer: boolean;
  acceptedAnswer: { preview: string; isExpert?: boolean } | null;
  isPinned: boolean;
  isLocked: boolean;
  canEdit: boolean;
  status: string;
  isFlagged: boolean;
  isRemoved: boolean;
  removedReason?: string | null;
  reportReason?: string;
  reportNotes?: string;
  queueMeta?: {
    reportId: string;
    targetType: string;
    targetId: string;
    postId: string;
    status: string;
  };
}

interface CommunityNotification {
  id: string;
  post_id: string;
  title: string;
  body: string;
  unread: boolean;
}

interface CommunityViewer {
  id: string;
  name: string;
  handle: string | null;
  role: string;
  roleKey: string | null;
  roles: string[];
  organization: string;
  avatar: string;
  verified: boolean;
  emailVerified: boolean;
  helpfulAnswersCount: number | null;
  acceptedAnswersCount: number | null;
}

interface MyStats {
  helpful_votes_received: number;
  accepted_answers: number;
}

interface ComplianceIssue {
  code?: string;
  severity?: string;
  message: string;
}

const ROLE_META: Record<
  CommunityHubRole,
  {
    breadcrumbLabel: string;
    dashboardHref: string;
    verifiedLabel: string;
    keywords: string[];
  }
> = {
  startup: {
    breadcrumbLabel: 'Startup',
    dashboardHref: '/startup/dashboard',
    verifiedLabel: 'Verified Founder',
    keywords: ['gst', 'finance', 'export', 'taxes', 'stripe', 'invoicing', 'banking', 'incorporation'],
  },
  mentor: {
    breadcrumbLabel: 'Mentor',
    dashboardHref: '/mentor/dashboard',
    verifiedLabel: 'Verified Mentor',
    keywords: ['architecture', 'tech', 'nextjs', 'websockets', 'performance', 'distributed', 'scaling', 'engineering'],
  },
  investor: {
    breadcrumbLabel: 'Investor',
    dashboardHref: '/investor/dashboard',
    verifiedLabel: 'Verified Investor',
    keywords: ['safe', 'fundraising', 'valuation', 'equity', 'cap table', 'investor', 'due-diligence'],
  },
  employer: {
    breadcrumbLabel: 'Employer',
    dashboardHref: '/employer/dashboard',
    verifiedLabel: 'Verified Employer',
    keywords: ['hiring', 'salary', 'esop', 'compensation', 'talent', 'offer', 'equity'],
  },
  jobseeker: {
    breadcrumbLabel: 'Job Seeker',
    dashboardHref: '/jobseeker/dashboard',
    verifiedLabel: 'Verified Member',
    keywords: ['interview', 'frontend', 'resume', 'career', 'offer', 'portfolio', 'salary'],
  },
};

const POST_TYPES: Array<{ id: string; label: string; icon: IconName }> = [
  { id: 'Question', label: 'Question', icon: 'help' },
  { id: 'Discussion', label: 'Discussion', icon: 'message' },
  { id: 'Poll', label: 'Poll', icon: 'analytics' },
  { id: 'Milestone', label: 'Milestone', icon: 'readiness' },
  { id: 'Looking for', label: 'Looking for', icon: 'hiring' },
  { id: 'Resource', label: 'Resource', icon: 'manual' },
];

const PLACEHOLDERS: Record<string, { title: string; content: string; tagHint: string }> = {
  Question: {
    title: 'What is your core question or roadblock?',
    content: 'Provide context, what you have already tried, and exact details…',
    tagHint: 'e.g. GST, SaaS, Export, Stripe',
  },
  Discussion: {
    title: 'Topic or idea for discussion…',
    content: 'Share your perspective, trade-offs, benchmarks, or thesis…',
    tagHint: 'e.g. NextJS, Architecture, Scaling',
  },
  Poll: {
    title: 'What question do you want to ask the community?',
    content: 'Briefly explain the options and the decision context…',
    tagHint: 'e.g. Fintech, Tools, Benchmarks',
  },
  Milestone: {
    title: 'What milestone or traction did your team achieve?',
    content: 'Share key metrics, timeline, and 2–3 lessons for peers…',
    tagHint: 'e.g. Milestone, Traction, Growth, Pilots',
  },
  'Looking for': {
    title: 'Who or what are you looking for?',
    content: 'Describe the role, tech stack, equity/compensation, and problem space…',
    tagHint: 'e.g. Hiring, CoFounder, FullStack',
  },
  Resource: {
    title: 'Title of playbook, guide, or framework…',
    content: 'Provide the step-by-step summary, checklist, or guide…',
    tagHint: 'e.g. Playbook, Compliance, DPIIT, Legal',
  },
};

export function CommunityHubSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={150} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={280} height={40} />
          <Skeleton width={320} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={220} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={44} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={172} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      <div className="fm-row" aria-hidden="true">
        <Card variant="lg" style={{ flex: '2 1 520px' }}>
          <Skeleton width={130} height={22} radius="var(--fm-r-pill)" />
          <Skeleton width="70%" height={32} style={{ marginTop: 14 }} />
          <Skeleton width="88%" height={14} style={{ marginTop: 10, marginBottom: 20 }} />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <Skeleton width={104} height={36} radius="var(--fm-r-pill)" />
            <Skeleton width={82} height={36} radius="var(--fm-r-pill)" />
            <Skeleton width={110} height={36} radius="var(--fm-r-pill)" />
            <Skeleton width={116} height={36} radius="var(--fm-r-pill)" />
          </div>
        </Card>

        <Card variant="lg" style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <SkeletonCircle size={44} />
            <div style={{ flex: 1 }}>
              <Skeleton width="65%" height={16} />
              <Skeleton width="45%" height={12} style={{ marginTop: 6 }} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: 12 }}>
            <div style={{ flex: 1 }}><Skeleton width="100%" height={56} radius="var(--fm-r-sm)" /></div>
            <div style={{ flex: 1 }}><Skeleton width="100%" height={56} radius="var(--fm-r-sm)" /></div>
          </div>
          <Skeleton width="100%" height={36} radius="var(--fm-r-pill)" />
        </Card>
      </div>

      <div className="fm-row" aria-hidden="true">
        <div style={{ flex: '1 1 220px' }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 220px' }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 220px' }}><SkeletonStat /></div>
      </div>

      <div className="fm-row" aria-hidden="true">
        <div style={{ flex: '1.8 1 560px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ display: 'flex', gap: 8 }}>
              <Skeleton width={86} height={36} radius="var(--fm-r-pill)" />
              <Skeleton width={140} height={36} radius="var(--fm-r-pill)" />
              <Skeleton width={132} height={36} radius="var(--fm-r-pill)" />
              <Skeleton width={116} height={36} radius="var(--fm-r-pill)" />
            </div>
            <Skeleton width={130} height={36} radius="var(--fm-r-sm)" />
          </div>
          <SkeletonCard lines={4} />
          <SkeletonCard lines={4} />
          <SkeletonCard lines={3} />
        </div>

        <div style={{ flex: '1 1 320px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <SkeletonCard lines={5} />
          <SkeletonCard lines={3} />
        </div>
      </div>
    </div>
  );
}

function PollCard({
  poll,
  onVote,
  disabled = false,
}: {
  poll: CommunityPoll;
  onVote: (optionId: string) => void;
  disabled?: boolean;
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
              disabled={disabled || hasVoted || closed}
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
                cursor: disabled || hasVoted || closed ? 'default' : 'pointer',
                font: '500 13px var(--fm-font-ui)',
                transition: 'border-color var(--fm-dur-fast) var(--fm-ease-out)',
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

function FeedSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>
      <SkeletonCard lines={4} />
      <SkeletonCard lines={4} />
      <SkeletonCard lines={3} />
    </div>
  );
}

function CommunityHubContent({ role }: { role: CommunityHubRole }) {
  const router = useRouter();
  const { toast } = useToast();
  const { user, loading: authLoading } = useAuth();
  const roleConfig = ROLE_COMMUNITY_CONFIG[role] || ROLE_COMMUNITY_CONFIG.startup;
  const meta = ROLE_META[role];

  const notify = useCallback(
    (title: string, variant: 'default' | 'warn' = 'default') => {
      toast({ title, variant });
    },
    [toast]
  );

  const [myStats, setMyStats] = useState<MyStats | null>(null);
  const activePersona = useMemo<CommunityViewer>(() => {
    const base =
      (viewerFromUser(user, role) as CommunityViewer | null) || {
        id: '',
        name: '',
        handle: null,
        role: '',
        roleKey: null,
        roles: [],
        organization: '',
        avatar: 'CM',
        verified: false,
        emailVerified: false,
        helpfulAnswersCount: null,
        acceptedAnswersCount: null,
      };
    if (myStats) {
      return {
        ...base,
        helpfulAnswersCount: myStats.helpful_votes_received,
        acceptedAnswersCount: myStats.accepted_answers,
      };
    }
    return base;
  }, [user, role, myStats]);

  // Notifications
  const [notifications, setNotifications] = useState<CommunityNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifOpen, setNotifOpen] = useState(false);

  const loadNotifications = useCallback(async () => {
    try {
      const res = await api.community.listNotifications({ limit: 15 });
      setNotifications((res.items || []) as CommunityNotification[]);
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
      .then((out: MyStats) => {
        if (!cancelled) setMyStats(out);
      })
      .catch(() => {});
    loadNotifications();
    return () => {
      cancelled = true;
    };
  }, [user, loadNotifications]);

  // Spaces
  const [spaces, setSpaces] = useState<CommunitySpace[]>([]);
  const [spacesLoading, setSpacesLoading] = useState(true);
  const [spacesError, setSpacesError] = useState<string | null>(null);

  const loadSpaces = useCallback(async () => {
    setSpacesLoading(true);
    setSpacesError(null);
    try {
      const out = await api.community.listSpaces();
      setSpaces((out.items || []).map(mapSpace) as CommunitySpace[]);
    } catch (err) {
      setSpacesError((err as Error)?.message || 'Could not load spaces.');
    } finally {
      setSpacesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (user) loadSpaces();
  }, [user, loadSpaces]);

  // Feed state & filters
  const [posts, setPosts] = useState<CommunityPost[]>([]);
  const [pinnedPosts, setPinnedPosts] = useState<CommunityPost[]>([]);
  const [postsLoading, setPostsLoading] = useState(true);
  const [postsError, setPostsError] = useState<string | null>(null);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [reportedItems, setReportedItems] = useState<CommunityPost[]>([]);
  const [reportedLoaded, setReportedLoaded] = useState(false);

  const [selectedSpaceSlug, setSelectedSpaceSlug] = useState<string>('all');
  const [selectedTag, setSelectedTag] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'for-you' | 'joined' | 'unanswered' | 'top' | 'reported'>('for-you');
  const [postTypeFilter, setPostTypeFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(searchQuery.trim()), 350);
    return () => clearTimeout(t);
  }, [searchQuery]);

  const loadFeed = useCallback(async () => {
    setPostsLoading(true);
    setPostsError(null);
    try {
      if (activeTab === 'reported') {
        const out = await api.community.listReportedForModerator({ limit: 50 });
        setReportedItems((out.items || []).map(mapReportedItem) as unknown as CommunityPost[]);
        setReportedLoaded(true);
        setPosts([]);
        setPinnedPosts([]);
        setNextCursor(null);
      } else {
        const out = await api.community.getFeed({
          tab: activeTab as 'for-you' | 'joined' | 'unanswered' | 'top',
          space: selectedSpaceSlug !== 'all' ? selectedSpaceSlug : undefined,
          tag: selectedTag || undefined,
          q: debouncedQuery || undefined,
          limit: 20,
        });
        setPosts((out.items || []).map(mapPost) as CommunityPost[]);
        setPinnedPosts((out.pinned || []).map(mapPost) as CommunityPost[]);
        setNextCursor(out.has_more ? out.next_cursor : null);
      }
    } catch (err) {
      setPostsError((err as Error)?.message || 'Could not load the feed.');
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
        tab: activeTab as 'for-you' | 'joined' | 'unanswered' | 'top',
        space: selectedSpaceSlug !== 'all' ? selectedSpaceSlug : undefined,
        tag: selectedTag || undefined,
        q: debouncedQuery || undefined,
        cursor: nextCursor,
        limit: 20,
      });
      setPosts((prev) => {
        const seen = new Set(prev.map((p) => p.id));
        const incoming = ((out.items || []).map(mapPost) as CommunityPost[]).filter((p) => !seen.has(p.id));
        return [...prev, ...incoming];
      });
      setNextCursor(out.has_more ? out.next_cursor : null);
    } catch (err) {
      notify((err as Error)?.message || 'Could not load more posts.', 'warn');
    } finally {
      setLoadingMore(false);
    }
  }, [nextCursor, loadingMore, activeTab, selectedSpaceSlug, selectedTag, debouncedQuery, notify]);

  // Overlays state
  const [composeOpen, setComposeOpen] = useState(false);
  const [composeInitialType, setComposeInitialType] = useState('Question');
  const [editingPost, setEditingPost] = useState<CommunityPost | null>(null);
  const [selectedThread, setSelectedThread] = useState<CommunityPost | null>(null);
  const [reportPost, setReportPost] = useState<CommunityPost | null>(null);

  const openComposeWithType = (type = 'Question') => {
    setEditingPost(null);
    setComposeInitialType(type);
    setComposeOpen(true);
  };

  // Actions
  const handleUpvote = async (postId: string) => {
    const target = posts.find((p) => p.id === postId) || pinnedPosts.find((p) => p.id === postId) || selectedThread;
    const wasUpvoted = Boolean(target?.userUpvoted);
    try {
      if (wasUpvoted) await api.community.removePostReaction(postId, 'helpful');
      else await api.community.addPostReaction(postId, 'helpful');
    } catch (err) {
      notify((err as Error)?.message || 'Could not record the vote.', 'warn');
      return;
    }

    const apply = (p: CommunityPost): CommunityPost => {
      const nextUpvoted = !p.userUpvoted;
      const nextCount = p.userUpvoted ? Math.max(0, p.helpfulVotes - 1) : p.helpfulVotes + 1;
      return { ...p, helpfulVotes: nextCount, helpfulCount: nextCount, userUpvoted: nextUpvoted };
    };

    setPosts((prev) => prev.map((p) => (p.id === postId ? apply(p) : p)));
    setPinnedPosts((prev) => prev.map((p) => (p.id === postId ? apply(p) : p)));
    setSelectedThread((prev) => (prev && prev.id === postId ? apply(prev) : prev));
    notify('Vote recorded');
  };

  const handleOpenNotification = async (n: CommunityNotification) => {
    if (n.unread) {
      api.community.markNotificationRead(n.id).catch(() => {});
      setNotifications((prev) => prev.map((item) => (item.id === n.id ? { ...item, unread: false } : item)));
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

  const handleToggleJoinDiscussion = async (postId: string) => {
    const target = posts.find((p) => p.id === postId) || pinnedPosts.find((p) => p.id === postId) || selectedThread;
    const wasJoined = Boolean(target?.isJoinedDiscussion);
    try {
      const updated = wasJoined
        ? await api.community.leaveDiscussion(postId)
        : await api.community.joinDiscussion(postId);
      const apply = (p: CommunityPost): CommunityPost =>
        p.id === postId
          ? {
              ...p,
              isJoinedDiscussion: Boolean(updated.is_joined),
              participantCount: updated.participant_count ?? p.participantCount ?? 0,
            }
          : p;
      setPosts((prev) => prev.map(apply));
      setPinnedPosts((prev) => prev.map(apply));
      setSelectedThread((prev) => (prev && prev.id === postId ? apply(prev) : prev));
      if (activeTab === 'joined' && !updated.is_joined) {
        setPosts((prev) => prev.filter((p) => p.id !== postId));
      }
      notify(updated.is_joined ? 'Joined topic discussion' : 'Left topic discussion');
    } catch (err) {
      notify((err as Error)?.message || 'Could not update topic membership.', 'warn');
    }
  };

  const handleToggleBookmark = async (postId: string) => {
    const target = posts.find((p) => p.id === postId) || pinnedPosts.find((p) => p.id === postId);
    const wasBookmarked = Boolean(target?.userBookmarked);
    try {
      if (wasBookmarked) await api.community.removeBookmark(postId);
      else await api.community.addBookmark(postId);
    } catch (err) {
      notify((err as Error)?.message || 'Could not update the bookmark.', 'warn');
      return;
    }
    const apply = (p: CommunityPost): CommunityPost =>
      p.id === postId ? { ...p, userBookmarked: !p.userBookmarked } : p;
    setPosts((prev) => prev.map(apply));
    setPinnedPosts((prev) => prev.map(apply));
    notify('Bookmark updated');
  };

  const handlePollVote = async (postId: string, optionId: string) => {
    try {
      const updatedPoll = await api.community.votePoll(postId, optionId);
      const mapped = mapPoll(updatedPoll) as CommunityPoll;
      const apply = (p: CommunityPost): CommunityPost => (p.id === postId ? { ...p, pollData: mapped } : p);
      setPosts((prev) => prev.map(apply));
      setPinnedPosts((prev) => prev.map(apply));
      setSelectedThread((prev) => (prev && prev.id === postId ? apply(prev) : prev));
      notify('Your poll vote has been counted');
    } catch (err) {
      notify((err as Error)?.message || 'Could not record the poll vote.', 'warn');
    }
  };

  const handleToggleJoinSpace = async (spaceId: string) => {
    const space = spaces.find((s) => s.id === spaceId);
    if (!space) return;
    try {
      const updated = space.isJoined
        ? await api.community.leaveSpace(space.slug)
        : await api.community.joinSpace(space.slug);
      const mapped = mapSpace(updated) as CommunitySpace;
      setSpaces((prev) => prev.map((s) => (s.id === spaceId ? mapped : s)));
      notify(mapped.isJoined ? `Joined #${mapped.name}` : `Left #${mapped.name}`);
    } catch (err) {
      notify((err as Error)?.message || 'Could not update the space membership.', 'warn');
    }
  };

  const handleDismissFlag = async (post: CommunityPost) => {
    const queueMeta = post.queueMeta;
    try {
      if (queueMeta?.targetType === 'comment') {
        await api.community.restoreComment(queueMeta.targetId);
      } else {
        await api.community.restorePost(queueMeta?.targetId || post.id);
      }
      notify('Content restored to published.');
    } catch (err) {
      notify((err as Error)?.message || 'Could not restore the content.', 'warn');
      return;
    }
    if (activeTab === 'reported') loadFeed();
  };

  const handleRemovePost = async (post: CommunityPost, reason = 'Violates community guidelines') => {
    const queueMeta = post.queueMeta;
    try {
      if (queueMeta?.targetType === 'comment') {
        await api.community.removeCommentAsModerator(queueMeta.targetId, reason);
      } else {
        await api.community.removePostAsModerator(queueMeta?.targetId || post.id, reason);
      }
      notify('Content removed from the community feed.');
    } catch (err) {
      notify((err as Error)?.message || 'Could not remove the content.', 'warn');
      return;
    }
    if (activeTab === 'reported') {
      loadFeed();
    } else {
      setPosts((prev) => prev.filter((p) => p.id !== post.id));
      setPinnedPosts((prev) => prev.filter((p) => p.id !== post.id));
    }
  };

  const roleHelpQuestions = useMemo(() => {
    const unanswered = posts.filter((p) => !p.isRemoved && p.isUnanswered && p.type === 'Question');
    const matched = unanswered.filter((p) => {
      const text = `${p.title} ${p.content || p.body} ${(p.tags || []).join(' ')}`.toLowerCase();
      return meta.keywords.some((kw) => text.includes(kw));
    });
    return (matched.length > 0 ? matched : unanswered).slice(0, 3);
  }, [posts, meta.keywords]);

  const filteredPosts = useMemo(() => {
    if (activeTab === 'reported') return reportedItems;
    const matches = (post: CommunityPost) => postTypeFilter === 'all' || post.type === postTypeFilter;
    const pinned = selectedSpaceSlug !== 'all' ? pinnedPosts.filter(matches) : [];
    const pinnedIds = new Set(pinned.map((p) => p.id));
    return [...pinned, ...posts.filter((p) => !pinnedIds.has(p.id) && matches(p))];
  }, [posts, pinnedPosts, reportedItems, selectedSpaceSlug, activeTab, postTypeFilter]);

  const isAdmin = (activePersona.roles || []).includes('admin') || activePersona.roleKey === 'admin';
  const flaggedCount = reportedLoaded ? reportedItems.length : null;
  const openSpaces = useMemo(() => spaces.filter((s) => s.categoryKey === 'open'), [spaces]);
  const roleLounges = useMemo(() => spaces.filter((s) => s.categoryKey === 'lounge'), [spaces]);
  const joinedSpacesCount = useMemo(() => spaces.filter((s) => s.isJoined).length, [spaces]);

  const heldRoles = activePersona.roles?.length ? activePersona.roles : [activePersona.roleKey || role];
  const canAccessSpace = (space: CommunitySpace) => {
    if (heldRoles.includes('admin')) return true;
    if (space.allowedRoles.includes('all')) return true;
    return space.allowedRoles.some((r) => heldRoles.includes(r));
  };

  const tabOptions = useMemo(
    () => [
      { value: 'for-you', label: 'For you' },
      { value: 'joined', label: 'Joined discussions' },
      { value: 'unanswered', label: 'Unanswered Q&A' },
      { value: 'top', label: 'Top this week' },
      ...(isAdmin
        ? [
            {
              value: 'reported',
              label: flaggedCount == null ? 'Flagged queue' : `Flagged queue (${flaggedCount})`,
            },
          ]
        : []),
    ],
    [isAdmin, flaggedCount]
  );

  if (authLoading) {
    return <CommunityHubSkeleton />;
  }

  if (!user) {
    return (
      <Card variant="lg">
        <EmptyState
          icon="community"
          title="Sign in to join the community"
          description="Spaces, peer discussions, and verified role lounges are visible to signed-in members."
          actionLabel="Sign in"
          actionHref="/login"
        />
      </Card>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      {/* 1. Page Header */}
      <PageHeader
        breadcrumbs={[
          { label: meta.breadcrumbLabel, href: meta.dashboardHref },
          { label: 'Community' },
        ]}
        title="Community Discussion"
        subtitle={roleConfig.banner.description}
        actions={
          <>
            <SearchPill
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search posts, topics, #tags…"
              label="Search community posts"
            />
            <Popover
              open={notifOpen}
              onOpenChange={setNotifOpen}
              align="end"
              trigger={
                <Button
                  variant="ghost"
                  iconOnly
                  aria-label={unreadCount > 0 ? `Community notifications (${unreadCount} unread)` : 'Community notifications'}
                  style={{ position: 'relative' }}
                >
                  <Icon name="notifications" size={18} />
                  {unreadCount > 0 && (
                    <span
                      style={{
                        position: 'absolute',
                        top: 4,
                        right: 4,
                        minWidth: 16,
                        height: 16,
                        padding: '0 4px',
                        borderRadius: 'var(--fm-r-pill)',
                        background: 'var(--fm-green)',
                        color: '#fff',
                        fontSize: 10,
                        fontWeight: 700,
                        display: 'grid',
                        placeItems: 'center',
                      }}
                    >
                      {unreadCount > 9 ? '9+' : unreadCount}
                    </span>
                  )}
                </Button>
              }
            >
              <div style={{ width: 320, maxWidth: '85vw' }}>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    paddingBottom: 10,
                    borderBottom: '1px solid var(--fm-track)',
                  }}
                >
                  <strong style={{ fontSize: 13 }}>Community Notifications</strong>
                  {unreadCount > 0 && (
                    <button
                      type="button"
                      onClick={handleMarkAllNotificationsRead}
                      className="fm-link"
                      style={{ background: 'none', border: 0, cursor: 'pointer', fontSize: 12 }}
                    >
                      Mark all read
                    </button>
                  )}
                </div>
                <div style={{ maxHeight: 280, overflowY: 'auto', marginTop: 6 }}>
                  {notifications.length === 0 ? (
                    <p style={{ margin: '16px 0', textAlign: 'center', fontSize: 13, color: 'var(--fm-muted)' }}>
                      No community notifications yet.
                    </p>
                  ) : (
                    notifications.map((n) => (
                      <button
                        key={n.id}
                        type="button"
                        onClick={() => handleOpenNotification(n)}
                        style={{
                          width: '100%',
                          textAlign: 'left',
                          padding: '10px 8px',
                          border: 0,
                          borderBottom: '1px solid var(--fm-track)',
                          background: n.unread ? 'var(--fm-green-soft)' : 'transparent',
                          borderRadius: 'var(--fm-r-sm)',
                          cursor: 'pointer',
                          color: 'var(--fm-ink)',
                        }}
                      >
                        <div style={{ fontSize: 13, fontWeight: 600 }}>{n.title}</div>
                        <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>{n.body}</div>
                      </button>
                    ))
                  )}
                </div>
              </div>
            </Popover>
            <Button variant="dark" onClick={() => openComposeWithType('Question')}>
              <Icon name="add" size={16} />
              Start conversation
            </Button>
          </>
        }
      />

      {/* 2. Hero Row (2:1) */}
      <div className="fm-row">
        <Card variant="hero" style={{ flex: '2 1 520px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 18 }}>
          <div>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 6,
                  padding: '3px 10px',
                  borderRadius: 'var(--fm-r-pill)',
                  background: 'rgba(246, 241, 231, 0.14)',
                  color: 'var(--fm-cream)',
                  fontSize: 12,
                  fontWeight: 600,
                }}
              >
                <Icon name="community" size={14} />
                {roleConfig.banner.tag}
              </span>
              {activePersona.verified && (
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
                  {meta.verifiedLabel}
                </span>
              )}
            </div>
            <h2 className="fm-display" style={{ margin: '14px 0 6px', fontSize: 24, fontWeight: 800, color: 'var(--fm-cream)' }}>
              {roleConfig.banner.title}
            </h2>
            <p style={{ margin: 0, color: 'rgba(246, 241, 231, 0.84)', fontSize: 14, maxWidth: 640 }}>
              {roleConfig.banner.description}
            </p>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            <Button variant="light" onClick={() => openComposeWithType('Question')}>
              <Icon name="help" size={16} />
              Ask question
            </Button>
            <Button
              variant="ghost"
              onClick={() => openComposeWithType('Poll')}
              style={{ background: 'rgba(246,241,231,0.12)', borderColor: 'rgba(246,241,231,0.28)', color: 'var(--fm-cream)' }}
            >
              <Icon name="analytics" size={16} />
              Create poll
            </Button>
            <Button
              variant="ghost"
              onClick={() => openComposeWithType('Milestone')}
              style={{ background: 'rgba(246,241,231,0.12)', borderColor: 'rgba(246,241,231,0.28)', color: 'var(--fm-cream)' }}
            >
              <Icon name="readiness" size={16} />
              Share milestone
            </Button>
            <Button
              variant="ghost"
              onClick={() => openComposeWithType('Discussion')}
              style={{ background: 'rgba(246,241,231,0.12)', borderColor: 'rgba(246,241,231,0.28)', color: 'var(--fm-cream)' }}
            >
              <Icon name="message" size={16} />
              Discussion
            </Button>
          </div>
        </Card>

        <Card variant="lg" style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <Avatar name={activePersona.name || roleConfig.label} size={44} />
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <span style={{ fontWeight: 700, fontSize: 15, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {activePersona.name || roleConfig.label}
                </span>
                {activePersona.verified && <Badge variant="soft">Verified</Badge>}
              </div>
              <div style={{ fontSize: 13, color: 'var(--fm-muted)' }}>{activePersona.role || roleConfig.label}</div>
            </div>
          </div>

          <div style={{ display: 'flex', gap: 10 }}>
            <div style={{ flex: 1, padding: '10px 12px', borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-bg)' }}>
              <div className="fm-display" style={{ fontSize: 22, fontWeight: 700 }}>
                {activePersona.helpfulAnswersCount ?? '—'}
              </div>
              <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Helpful votes</div>
            </div>
            <div style={{ flex: 1, padding: '10px 12px', borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-bg)' }}>
              <div className="fm-display" style={{ fontSize: 22, fontWeight: 700, color: 'var(--fm-green)' }}>
                {activePersona.acceptedAnswersCount ?? '—'}
              </div>
              <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Accepted solutions</div>
            </div>
          </div>

          {activePersona.id && (
            <Link
              href="/community/profile"
              className="fm-btn fm-btn--ghost"
              style={{ width: '100%', justifyContent: 'space-between' }}
            >
              <span>My community profile</span>
              <Icon name="chevronRight" size={16} />
            </Link>
          )}
        </Card>
      </div>

      {/* 3. Stat Row */}
      <div className="fm-row">
        <div style={{ flex: '1 1 220px' }}>
          <StatCard
            icon="message"
            label="Posts in view"
            value={postsLoading ? '—' : filteredPosts.length > 0 ? filteredPosts.length : null}
            actionLabel={filteredPosts.length === 0 ? 'Start a conversation' : undefined}
            onAction={filteredPosts.length === 0 ? () => openComposeWithType('Question') : undefined}
            hint={selectedSpaceSlug === 'all' ? 'Across open feeds and lounges' : `Filtered to #${selectedSpaceSlug}`}
          />
        </div>
        <div style={{ flex: '1 1 220px' }}>
          <StatCard
            icon="community"
            label="Available spaces"
            value={spacesLoading ? '—' : spaces.length > 0 ? spaces.length : null}
            hint={`${openSpaces.length} open · ${roleLounges.length} role lounges`}
          />
        </div>
        <div style={{ flex: '1 1 220px' }}>
          <StatCard
            icon="candidates"
            label="Joined spaces"
            value={spacesLoading ? '—' : joinedSpacesCount > 0 ? joinedSpacesCount : null}
            hint={joinedSpacesCount > 0 ? 'Active in your feed' : 'Join a space on the right'}
          />
        </div>
      </div>

      {/* 4. Main Content Row (1.8:1) */}
      <div className="fm-row" style={{ alignItems: 'flex-start' }}>
        {/* Left: Feed */}
        <section style={{ flex: '1.8 1 560px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <FilterChips
              options={tabOptions}
              value={activeTab}
              onChange={(v) => setActiveTab(v as 'for-you' | 'joined' | 'unanswered' | 'top' | 'reported')}
              ariaLabel="Community feed tabs"
            />

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <span className="fm-sr-only">Filter by post type</span>
              <select
                value={postTypeFilter}
                onChange={(e) => setPostTypeFilter(e.target.value)}
                className="fm-select"
                aria-label="Filter by post type"
                style={{ minHeight: 38, padding: '6px 12px', fontSize: 13 }}
              >
                <option value="all">All types</option>
                <option value="Question">Questions</option>
                <option value="Discussion">Discussions</option>
                <option value="Resource">Resources</option>
                <option value="Milestone">Milestones</option>
                <option value="Looking for">Looking for</option>
                <option value="Poll">Polls</option>
              </select>
            </label>
          </div>

          {(selectedSpaceSlug !== 'all' || selectedTag) && (
            <Card style={{ padding: '12px 16px', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 13 }}>
                {selectedSpaceSlug !== 'all' && (
                  <Badge variant="soft">
                    #{spaces.find((s) => s.slug === selectedSpaceSlug)?.name || selectedSpaceSlug}
                  </Badge>
                )}
                {selectedTag && <Badge variant="neutral">Tag: #{selectedTag}</Badge>}
                <span style={{ color: 'var(--fm-muted)' }}>
                  {filteredPosts.length} {filteredPosts.length === 1 ? 'post' : 'posts'}
                </span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                {selectedTag && (
                  <button
                    type="button"
                    onClick={() => setSelectedTag(null)}
                    className="fm-link"
                    style={{ background: 'none', border: 0, cursor: 'pointer', fontSize: 13 }}
                  >
                    Clear tag
                  </button>
                )}
                {selectedSpaceSlug !== 'all' && (
                  <button
                    type="button"
                    onClick={() => setSelectedSpaceSlug('all')}
                    className="fm-link"
                    style={{ background: 'none', border: 0, cursor: 'pointer', fontSize: 13 }}
                  >
                    Clear space
                  </button>
                )}
              </div>
            </Card>
          )}

          {postsLoading ? (
            <FeedSkeleton />
          ) : postsError ? (
            <Card variant="warn">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Icon name="warning" size={20} />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>Could not load community posts</div>
                    <div style={{ fontSize: 13, marginTop: 2 }}>{postsError}</div>
                  </div>
                </div>
                <Button variant="ghost" onClick={loadFeed}>
                  Retry
                </Button>
              </div>
            </Card>
          ) : filteredPosts.length === 0 ? (
            <Card>
              <EmptyState
                icon="community"
                title={activeTab === 'reported' ? 'Flagged queue is clear' : 'No posts in this view yet'}
                description={
                  activeTab === 'reported'
                    ? 'All reported discussions have been reviewed by moderators.'
                    : 'Start a conversation or ask a question to get peer feedback.'
                }
                actionLabel={activeTab === 'reported' ? undefined : 'Start conversation'}
                onAction={activeTab === 'reported' ? undefined : () => openComposeWithType('Question')}
              />
            </Card>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
              {filteredPosts.map((post) => {
                const isPostAuthor = Boolean(post.author?.id && post.author.id === activePersona.id);
                const authorProfileHref = post.author?.id ? `/community/profile/${post.author.id}` : null;
                const discoveryLink = authorDiscoveryLink(post.author, role);

                return (
                  <Card key={post.queueMeta ? post.queueMeta.reportId : post.id}>
                    {post.isFlagged && (
                      <div style={{ marginBottom: 14 }}>
                        {isAdmin ? (
                          <Banner
                            action={
                              <div style={{ display: 'flex', gap: 8 }}>
                                {(!post.queueMeta || post.queueMeta.status !== 'published') && (
                                  <Button variant="sm" onClick={() => handleDismissFlag(post)}>
                                    <Icon name="done" size={14} />
                                    Restore
                                  </Button>
                                )}
                                {(!post.queueMeta || post.queueMeta.status !== 'removed') && (
                                  <Button variant="sm" onClick={() => handleRemovePost(post)}>
                                    <Icon name="delete" size={14} />
                                    Remove
                                  </Button>
                                )}
                              </div>
                            }
                          >
                            <strong>
                              {post.queueMeta ? `Reported: ${post.reportReason}` : 'Flagged by content scanner'}
                            </strong>
                            {post.reportNotes ? ` — "${post.reportNotes}"` : ''}
                          </Banner>
                        ) : (
                          <Banner>Under Trust &amp; Safety review.</Banner>
                        )}
                      </div>
                    )}

                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                        {authorProfileHref ? (
                          <Link href={authorProfileHref} aria-label={`${post.author.name} profile`}>
                            <Avatar name={post.author?.name || 'Member'} src={post.author?.avatarUrl || undefined} size={38} />
                          </Link>
                        ) : (
                          <Avatar name={post.author?.name || 'Anonymous'} size={38} />
                        )}
                        <div style={{ minWidth: 0 }}>
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                            {authorProfileHref ? (
                              <Link href={authorProfileHref} className="fm-link" style={{ color: 'var(--fm-ink)', fontSize: 14 }}>
                                {post.author?.name}
                              </Link>
                            ) : (
                              <span style={{ fontWeight: 600, fontSize: 14 }}>{post.author?.name}</span>
                            )}
                            {post.author?.verified && <Badge variant="soft">Verified</Badge>}
                            {post.author?.role && <Badge variant="neutral">{post.author.role}</Badge>}
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                            {post.timestamp || post.createdAt} · <strong style={{ color: 'var(--fm-green)' }}>#{post.spaceName}</strong>
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                        {post.type === 'Looking for' && (role === 'jobseeker' || role === 'employer' || role === 'startup') && (
                          <Link
                            href={role === 'jobseeker' ? '/jobseeker/jobs' : role === 'employer' ? '/employer/hiring' : '/startup/hiring'}
                            className="fm-btn fm-btn--sm"
                          >
                            {role === 'jobseeker' ? 'Browse jobs' : 'Hiring hub'}
                            <Icon name="openElsewhere" size={13} />
                          </Link>
                        )}
                        {discoveryLink && (
                          <Link href={discoveryLink.href} className="fm-btn fm-btn--sm">
                            {discoveryLink.label}
                            <Icon name="openElsewhere" size={13} />
                          </Link>
                        )}
                        <Badge variant={post.isPinned ? 'warn' : 'neutral'}>{post.type}</Badge>
                      </div>
                    </div>

                    <div style={{ marginTop: 12 }}>
                      <h3 className="fm-display" style={{ margin: 0, fontSize: 17, fontWeight: 700, lineHeight: 1.35 }}>
                        <button
                          type="button"
                          onClick={() => setSelectedThread(post)}
                          style={{
                            background: 'none',
                            border: 0,
                            padding: 0,
                            textAlign: 'left',
                            font: 'inherit',
                            color: 'inherit',
                            cursor: 'pointer',
                          }}
                        >
                          {post.title}
                        </button>
                      </h3>
                      <p
                        style={{
                          margin: '8px 0 0',
                          color: 'var(--fm-muted)',
                          fontSize: 14,
                          lineHeight: 1.55,
                          display: '-webkit-box',
                          WebkitLineClamp: 3,
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden',
                          whiteSpace: 'pre-line',
                        }}
                      >
                        {post.content || post.body}
                      </p>
                    </div>

                    {post.pollData && (
                      <PollCard
                        poll={post.pollData}
                        onVote={(optionId) => handlePollVote(post.id, optionId)}
                      />
                    )}

                    {post.acceptedAnswer && (
                      <div
                        style={{
                          marginTop: 12,
                          padding: '10px 14px',
                          borderRadius: 'var(--fm-r-sm)',
                          background: 'var(--fm-green-soft)',
                          fontSize: 13,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontWeight: 700, color: 'var(--fm-green-deep)' }}>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                            <Icon name="done" size={14} />
                            Accepted solution
                          </span>
                          {post.acceptedAnswer.isExpert && <span>Verified expert</span>}
                        </div>
                        <p style={{ margin: '4px 0 6px', color: 'var(--fm-ink)' }}>{post.acceptedAnswer.preview}</p>
                        <button
                          type="button"
                          onClick={() => setSelectedThread(post)}
                          className="fm-link"
                          style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', fontSize: 12 }}
                        >
                          View full solution
                        </button>
                      </div>
                    )}

                    {post.tags && post.tags.length > 0 && (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
                        {post.tags.map((tag) => (
                          <button
                            key={tag}
                            type="button"
                            onClick={() => setSelectedTag(tag)}
                            style={{
                              padding: '3px 10px',
                              borderRadius: 'var(--fm-r-pill)',
                              border: '1px solid var(--fm-border)',
                              background: 'var(--fm-bg)',
                              color: 'var(--fm-muted)',
                              fontSize: 12,
                              fontWeight: 500,
                              cursor: 'pointer',
                            }}
                          >
                            #{tag}
                          </button>
                        ))}
                      </div>
                    )}

                    <div
                      style={{
                        marginTop: 14,
                        paddingTop: 12,
                        borderTop: '1px solid var(--fm-track)',
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                      }}
                    >
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                        <Button
                          variant={post.userUpvoted ? 'primary' : 'sm'}
                          onClick={() => handleUpvote(post.id)}
                          aria-pressed={post.userUpvoted}
                          style={{ minHeight: 34, padding: '0 12px', fontSize: 13 }}
                        >
                          <Icon name="revenue" size={14} />
                          Helpful ({post.helpfulVotes ?? 0})
                        </Button>

                        <Button
                          variant="ghost"
                          onClick={() => setSelectedThread(post)}
                          style={{ minHeight: 34, padding: '0 12px', fontSize: 13 }}
                        >
                          <Icon name="message" size={14} />
                          {post.commentsCount} {post.type === 'Discussion' ? 'Replies' : 'Answers'}
                        </Button>

                        {post.type === 'Discussion' && (
                          <Button
                            variant={post.isJoinedDiscussion ? 'primary' : 'sm'}
                            onClick={() => handleToggleJoinDiscussion(post.id)}
                            style={{ minHeight: 34, padding: '0 12px', fontSize: 13 }}
                          >
                            <Icon name="team" size={14} />
                            {post.isJoinedDiscussion ? 'Joined' : 'Join topic'} ({post.participantCount ?? 0})
                          </Button>
                        )}
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                        {isPostAuthor && post.canEdit && (
                          <Button
                            variant="ghost"
                            iconOnly
                            aria-label="Edit post"
                            style={{ minHeight: 34, width: 34 }}
                            onClick={() => {
                              setEditingPost(post);
                              setComposeOpen(true);
                            }}
                          >
                            <Icon name="edit" size={15} />
                          </Button>
                        )}
                        <Button
                          variant="ghost"
                          iconOnly
                          aria-label={post.userBookmarked ? 'Remove bookmark' : 'Bookmark post'}
                          aria-pressed={post.userBookmarked}
                          onClick={() => handleToggleBookmark(post.id)}
                          style={{
                            minHeight: 34,
                            width: 34,
                            ...(post.userBookmarked ? { borderColor: 'var(--fm-green)', color: 'var(--fm-green)' } : {}),
                          }}
                        >
                          <Icon name="shortlist" size={15} />
                        </Button>
                        <Button
                          variant="ghost"
                          iconOnly
                          aria-label="Copy post link"
                          style={{ minHeight: 34, width: 34 }}
                          onClick={() => {
                            if (typeof window !== 'undefined' && navigator.clipboard) {
                              navigator.clipboard.writeText(`${window.location.origin}/community/posts/${post.id}`);
                              notify('Link copied to clipboard');
                            }
                          }}
                        >
                          <Icon name="integrations" size={15} />
                        </Button>
                        <Button
                          variant="ghost"
                          iconOnly
                          aria-label="Report post"
                          style={{ minHeight: 34, width: 34 }}
                          onClick={() => setReportPost(post)}
                        >
                          <Icon name="warning" size={15} />
                        </Button>
                      </div>
                    </div>
                  </Card>
                );
              })}

              {nextCursor && (
                <div style={{ display: 'flex', justifyContent: 'center', paddingTop: 4 }}>
                  <Button variant="ghost" onClick={loadMorePosts} loading={loadingMore}>
                    {loadingMore ? 'Loading more…' : 'Load more posts'}
                  </Button>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Right Column: Spaces, Questions to Help With, Community Code */}
        <aside style={{ flex: '1 1 320px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
              <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Icon name="community" size={18} />
                Topic spaces
              </h2>
              <Badge variant="neutral">Open</Badge>
            </div>

            {spacesLoading ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {[0, 1, 2, 3].map((i) => (
                  <Skeleton key={i} width="100%" height={36} radius="var(--fm-r-sm)" />
                ))}
              </div>
            ) : spacesError ? (
              <Card variant="warn" style={{ padding: 12 }}>
                <div style={{ fontSize: 13 }}>{spacesError}</div>
                <Button variant="sm" onClick={loadSpaces} style={{ marginTop: 8 }}>
                  Retry
                </Button>
              </Card>
            ) : spaces.length === 0 ? (
              <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>No spaces are available yet.</p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                <button
                  type="button"
                  onClick={() => setSelectedSpaceSlug('all')}
                  style={{
                    width: '100%',
                    minHeight: 40,
                    padding: '6px 12px',
                    borderRadius: 'var(--fm-r-sm)',
                    border: '1px solid transparent',
                    background: selectedSpaceSlug === 'all' ? 'var(--fm-green-soft)' : 'transparent',
                    color: selectedSpaceSlug === 'all' ? 'var(--fm-green-deep)' : 'var(--fm-ink)',
                    fontWeight: selectedSpaceSlug === 'all' ? 700 : 500,
                    fontSize: 13,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    cursor: 'pointer',
                  }}
                >
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <Icon name="readiness" size={15} />
                    All open feeds
                  </span>
                  <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>{posts.length}</span>
                </button>

                {openSpaces.map((space) => {
                  const selected = selectedSpaceSlug === space.slug;
                  return (
                    <div key={space.id} style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <button
                        type="button"
                        onClick={() => setSelectedSpaceSlug(space.slug)}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          minHeight: 40,
                          padding: '6px 12px',
                          borderRadius: 'var(--fm-r-sm)',
                          border: 0,
                          background: selected ? 'var(--fm-green-soft)' : 'transparent',
                          color: selected ? 'var(--fm-green-deep)' : 'var(--fm-ink)',
                          fontWeight: selected ? 700 : 500,
                          fontSize: 13,
                          textAlign: 'left',
                          cursor: 'pointer',
                          overflow: 'hidden',
                          textOverflow: 'ellipsis',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        # {space.name}
                      </button>
                      <Button
                        variant={space.isJoined ? 'sm' : 'ghost'}
                        onClick={() => handleToggleJoinSpace(space.id)}
                        style={{ minHeight: 32, padding: '0 10px', fontSize: 12 }}
                      >
                        {space.isJoined ? 'Joined' : 'Join'}
                      </Button>
                    </div>
                  );
                })}

                {roleLounges.length > 0 && (
                  <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--fm-track)' }}>
                    <div style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fm-muted)', marginBottom: 8 }}>
                      Role lounges
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {roleLounges.map((lounge) => {
                        const hasAccess = canAccessSpace(lounge);
                        const selected = selectedSpaceSlug === lounge.slug;
                        return (
                          <button
                            key={lounge.id}
                            type="button"
                            onClick={() => {
                              if (hasAccess) setSelectedSpaceSlug(lounge.slug);
                              else notify(`Locked: ${lounge.audience}. Switch role to enter.`, 'warn');
                            }}
                            style={{
                              width: '100%',
                              minHeight: 40,
                              padding: '6px 12px',
                              borderRadius: 'var(--fm-r-sm)',
                              border: 0,
                              background: selected ? 'var(--fm-green-soft)' : 'transparent',
                              color: hasAccess ? 'var(--fm-ink)' : 'var(--fm-muted)',
                              fontWeight: selected ? 700 : 500,
                              fontSize: 13,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                              cursor: 'pointer',
                            }}
                          >
                            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                              {lounge.name}
                            </span>
                            <Badge variant={hasAccess ? 'soft' : 'neutral'}>
                              {hasAccess ? 'Unlocked' : 'Locked'}
                            </Badge>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            )}
          </Card>

          {roleHelpQuestions.length > 0 && (
            <Card>
              <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Icon name="help" size={18} />
                Questions to help with
              </h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {roleHelpQuestions.map((q) => (
                  <button
                    key={q.id}
                    type="button"
                    onClick={() => setSelectedThread(q)}
                    style={{
                      width: '100%',
                      textAlign: 'left',
                      padding: '10px 12px',
                      borderRadius: 'var(--fm-r-sm)',
                      border: '1px solid var(--fm-border)',
                      background: 'var(--fm-bg)',
                      cursor: 'pointer',
                    }}
                  >
                    <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--fm-ink)', lineHeight: 1.35 }}>
                      {q.title}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 4 }}>#{q.spaceName}</div>
                  </button>
                ))}
              </div>
            </Card>
          )}

          <Card variant="soft">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15, color: 'var(--fm-green-deep)' }}>
              <Icon name="trust" size={18} />
              Community code
            </div>
            <p style={{ margin: '8px 0 10px', fontSize: 13, color: 'var(--fm-green-deep)', lineHeight: 1.5 }}>
              Zero tolerance for unsolicited fundraising pitches, fee fraud, or PII harvesting. Keep conversations constructive and helpful.
            </p>
            <Badge variant="soft">Trust &amp; Safety protected</Badge>
          </Card>
        </aside>
      </div>

      {/* Overlays */}
      <ComposePostModal
        open={composeOpen}
        onOpenChange={(open) => {
          setComposeOpen(open);
          if (!open) setEditingPost(null);
        }}
        spaces={spaces}
        initialPostType={composeInitialType}
        editingPost={editingPost}
        activePersona={activePersona}
        fallbackRole={role}
        onCreated={(created, isDraft) => {
          setComposeOpen(false);
          if (isDraft) {
            notify('Draft saved. Manage it in your profile.');
            return;
          }
          notify(`Post published to #${created.space_name}`);
          router.push(`/community/posts/${created.id}`);
        }}
        onUpdated={(mapped) => {
          setPosts((prev) => prev.map((p) => (p.id === mapped.id ? { ...p, ...mapped } : p)));
          setPinnedPosts((prev) => prev.map((p) => (p.id === mapped.id ? { ...p, ...mapped } : p)));
          setSelectedThread((prev) => (prev && prev.id === mapped.id ? { ...prev, ...mapped } : prev));
          setComposeOpen(false);
          setEditingPost(null);
          notify('Post updated');
        }}
      />

      <ThreadDetailDrawer
        post={selectedThread}
        activePersona={activePersona}
        fallbackRole={role}
        onClose={() => setSelectedThread(null)}
        onUpvotePost={handleUpvote}
        onToggleJoinDiscussion={handleToggleJoinDiscussion}
        onEditPost={(p) => {
          setSelectedThread(null);
          setEditingPost(p);
          setComposeOpen(true);
        }}
        onOpenReport={(p) => setReportPost(p)}
        onNotify={notify}
      />

      <ReportPostModal
        post={reportPost}
        onClose={() => setReportPost(null)}
        onSubmitted={() => {
          setReportPost(null);
          notify('Report submitted. Flagged for Trust & Safety review.');
        }}
      />
    </div>
  );
}

function ComposePostModal({
  open,
  onOpenChange,
  spaces,
  initialPostType,
  editingPost,
  activePersona,
  fallbackRole,
  onCreated,
  onUpdated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  spaces: CommunitySpace[];
  initialPostType: string;
  editingPost: CommunityPost | null;
  activePersona: CommunityViewer;
  fallbackRole: CommunityHubRole;
  onCreated: (created: { id: string; space_name: string }, isDraft: boolean) => void;
  onUpdated: (mapped: CommunityPost) => void;
}) {
  const isEditing = Boolean(editingPost?.id);
  const [selectedSpaceId, setSelectedSpaceId] = useState('');
  const [postType, setPostType] = useState(initialPostType);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [tagsInput, setTagsInput] = useState('');
  const [pollOptions, setPollOptions] = useState(['', '']);
  const [isAnonymous, setIsAnonymous] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submittingDraft, setSubmittingDraft] = useState(false);
  const [serverError, setServerError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [scanIssues, setScanIssues] = useState<ComplianceIssue[]>([]);
  const [scanVerdict, setScanVerdict] = useState('allow');
  const scanAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) return;
    setServerError('');
    setFieldErrors({});
    setScanIssues([]);
    setScanVerdict('allow');
    if (editingPost) {
      setSelectedSpaceId(editingPost.spaceId || spaces[0]?.id || '');
      setPostType(editingPost.type || 'Question');
      setTitle(editingPost.title || '');
      setContent(editingPost.content || '');
      setTagsInput(Array.isArray(editingPost.tags) ? editingPost.tags.join(', ') : '');
      setIsAnonymous(Boolean(editingPost.isAnonymous));
    } else {
      const defaultSpace = spaces[0];
      setSelectedSpaceId(defaultSpace?.id || '');
      const firstAllowed = defaultSpace?.allowedPostTypes;
      setPostType(
        firstAllowed?.length && !firstAllowed.includes(initialPostType)
          ? firstAllowed[0]
          : initialPostType
      );
      setTitle('');
      setContent('');
      setTagsInput('');
      setPollOptions(['', '']);
      setIsAnonymous(false);
    }
  }, [open, editingPost, initialPostType, spaces]);

  const selectedSpace = spaces.find((s) => s.id === selectedSpaceId) || spaces[0] || null;
  const effectiveSpaceId = selectedSpace?.id || '';
  const allowedTypes = selectedSpace?.allowedPostTypes || null;
  const placeholder = PLACEHOLDERS[postType] || PLACEHOLDERS.Question;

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

  const handleSubmit = async (isDraft: boolean) => {
    if (!effectiveSpaceId || !title.trim() || !content.trim() || submitting) return;
    if (!isDraft && hasCriticalIssue) return;

    const tags = tagsInput
      .split(',')
      .map((t) => t.trim().replace(/^#/, ''))
      .filter(Boolean);

    const validPollOptions =
      !isEditing && postType === 'Poll'
        ? pollOptions.map((o) => o.trim()).filter(Boolean)
        : [];
    if (!isEditing && postType === 'Poll' && validPollOptions.length < 2) {
      setServerError('');
      setFieldErrors({ poll: 'A poll needs at least 2 filled-in options.' });
      return;
    }

    setSubmitting(true);
    setSubmittingDraft(isDraft);
    setServerError('');
    setFieldErrors({});
    try {
      if (isEditing && editingPost) {
        const updated = await api.community.updatePost(editingPost.id, {
          title: title.trim(),
          content: content.trim(),
          tags,
        });
        onUpdated(mapPost(updated) as CommunityPost);
      } else {
        const allowedRoles = selectedSpace?.allowedRoles || ['all'];
        const heldRoles = activePersona.roles || [];
        const authorRole = (
          !allowedRoles.includes('all') && !allowedRoles.includes(activePersona.roleKey || '')
            ? heldRoles.find((r) => allowedRoles.includes(r)) || activePersona.roleKey || fallbackRole
            : activePersona.roleKey || fallbackRole
        ) as Parameters<typeof api.community.createPost>[0]['author_role'];

        const created = await api.community.createPost({
          space_id: effectiveSpaceId,
          author_role: authorRole,
          post_type: postTypeValue(postType),
          title: title.trim(),
          content: content.trim(),
          tags,
          is_anonymous: Boolean(isAnonymous),
          is_draft: Boolean(isDraft),
          ...(validPollOptions.length >= 2 ? { poll: { options: validPollOptions } } : {}),
        });
        onCreated(created, isDraft);
      }
    } catch (err) {
      setServerError((err as Error)?.message || 'Could not save the post.');
      setFieldErrors(fileFieldErrors(err) as Record<string, string>);
    } finally {
      setSubmitting(false);
      setSubmittingDraft(false);
    }
  };

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title={isEditing ? 'Edit post' : 'Start a conversation'}
      description={isEditing ? 'Update your published post.' : 'Share a question, poll, milestone, or resource with the community.'}
      footer={
        <>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={submitting}>
            Cancel
          </Button>
          {!isEditing && (
            <Button
              variant="ghost"
              disabled={!title.trim() || !content.trim() || submitting}
              loading={submitting && submittingDraft}
              onClick={() => handleSubmit(true)}
            >
              Save draft
            </Button>
          )}
          <Button
            variant="primary"
            disabled={!effectiveSpaceId || !title.trim() || !content.trim() || hasCriticalIssue || submitting}
            loading={submitting && !submittingDraft}
            onClick={() => handleSubmit(false)}
          >
            {isEditing ? 'Save changes' : 'Publish post'}
          </Button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {serverError && <Banner>{serverError}</Banner>}

        <div>
          <label htmlFor="compose-space" style={{ display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--fm-muted)', marginBottom: 6 }}>
            Space
          </label>
          <select
            id="compose-space"
            value={effectiveSpaceId}
            disabled={isEditing}
            onChange={(e) => {
              const nextId = e.target.value;
              setSelectedSpaceId(nextId);
              const nextSpace = spaces.find((s) => s.id === nextId);
              if (nextSpace?.allowedPostTypes?.length && !nextSpace.allowedPostTypes.includes(postType)) {
                setPostType(nextSpace.allowedPostTypes[0]);
              }
            }}
            className="fm-select"
            style={{ width: '100%' }}
          >
            {spaces.map((s) => (
              <option key={s.id} value={s.id}>
                #{s.name} ({s.category})
              </option>
            ))}
          </select>
        </div>

        {!isEditing && (
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--fm-muted)', marginBottom: 6 }}>
              Post type
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {POST_TYPES.filter((t) => !allowedTypes?.length || allowedTypes.includes(t.id)).map((t) => {
                const active = postType === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setPostType(t.id)}
                    className="fm-chip"
                  >
                    <Icon name={t.icon} size={14} />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

        <div>
          <label htmlFor="compose-title" style={{ display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--fm-muted)', marginBottom: 6 }}>
            Title
          </label>
          <input
            id="compose-title"
            type="text"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={placeholder.title}
            className="fm-input"
          />
          {fieldErrors.title && (
            <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-amber-ink)' }}>{fieldErrors.title}</p>
          )}
        </div>

        <div>
          <label htmlFor="compose-content" style={{ display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--fm-muted)', marginBottom: 6 }}>
            Details
          </label>
          <textarea
            id="compose-content"
            rows={4}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder={placeholder.content}
            className="fm-textarea"
          />
          {fieldErrors.content && (
            <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-amber-ink)' }}>{fieldErrors.content}</p>
          )}
        </div>

        {!isEditing && postType === 'Poll' && (
          <div>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
              <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--fm-muted)' }}>Poll options (2–6)</span>
              {pollOptions.length < 6 && (
                <Button variant="sm" onClick={() => setPollOptions([...pollOptions, ''])}>
                  <Icon name="add" size={14} />
                  Add option
                </Button>
              )}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {pollOptions.map((opt, idx) => (
                <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <input
                    type="text"
                    value={opt}
                    onChange={(e) => {
                      const next = [...pollOptions];
                      next[idx] = e.target.value;
                      setPollOptions(next);
                    }}
                    placeholder={`Option ${idx + 1}`}
                    className="fm-input"
                  />
                  {pollOptions.length > 2 && (
                    <Button
                      variant="ghost"
                      iconOnly
                      aria-label={`Remove option ${idx + 1}`}
                      onClick={() => setPollOptions(pollOptions.filter((_, i) => i !== idx))}
                    >
                      <Icon name="delete" size={15} />
                    </Button>
                  )}
                </div>
              ))}
            </div>
            {fieldErrors.poll && (
              <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-amber-ink)' }}>{fieldErrors.poll}</p>
            )}
          </div>
        )}

        <div>
          <label htmlFor="compose-tags" style={{ display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--fm-muted)', marginBottom: 6 }}>
            Tags (comma-separated)
          </label>
          <input
            id="compose-tags"
            type="text"
            value={tagsInput}
            onChange={(e) => setTagsInput(e.target.value)}
            placeholder={placeholder.tagHint}
            className="fm-input"
          />
        </div>

        {!isEditing && selectedSpace?.anonymousAllowed && (
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 600 }}>Post anonymously</div>
              <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Your name and profile will be hidden in this space.</div>
            </div>
            <Switch checked={isAnonymous} onCheckedChange={setIsAnonymous} label="Anonymous" />
          </div>
        )}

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

function ThreadDetailDrawer({
  post,
  activePersona,
  fallbackRole,
  onClose,
  onUpvotePost,
  onToggleJoinDiscussion,
  onEditPost,
  onOpenReport,
  onNotify,
}: {
  post: CommunityPost | null;
  activePersona: CommunityViewer;
  fallbackRole: CommunityHubRole;
  onClose: () => void;
  onUpvotePost: (postId: string) => void;
  onToggleJoinDiscussion: (postId: string) => void;
  onEditPost: (post: CommunityPost) => void;
  onOpenReport: (post: CommunityPost) => void;
  onNotify: (msg: string, variant?: 'default' | 'warn') => void;
}) {
  const [replyText, setReplyText] = useState('');
  const [replyingTo, setReplyingTo] = useState<{ id: string; name: string } | null>(null);
  const [replyError, setReplyError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [editingCommentId, setEditingCommentId] = useState<string | null>(null);
  const [editCommentBody, setEditCommentBody] = useState('');
  const [editCommentBusy, setEditCommentBusy] = useState(false);

  const apiMode = Boolean(post && isApiId(post.id));
  const [apiComments, setApiComments] = useState<CommunityComment[]>([]);
  const [apiAcceptedId, setApiAcceptedId] = useState<string | null>(null);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentsError, setCommentsError] = useState<string | null>(null);

  const loadComments = useCallback(
    async ({ silent = false }: { silent?: boolean } = {}) => {
      if (!post || !isApiId(post.id)) return;
      if (!silent) {
        setCommentsLoading(true);
        setCommentsError(null);
      }
      try {
        const collected: CommunityComment[] = [];
        let cursor: string | undefined;
        for (let page = 0; page < 10; page += 1) {
          const out = await api.community.listComments(post.id, { limit: 100, cursor });
          collected.push(...((out.items || []).map(mapComment) as CommunityComment[]));
          if (!out.has_more || !out.next_cursor) break;
          cursor = out.next_cursor;
        }
        setApiComments(collected);
      } catch (err) {
        if (!silent) setCommentsError((err as Error)?.message || 'Could not load the answers.');
      } finally {
        if (!silent) setCommentsLoading(false);
      }
    },
    [post]
  );

  useEffect(() => {
    if (!post) return;
    setReplyText('');
    setReplyingTo(null);
    setReplyError('');
    setEditingCommentId(null);
    setEditCommentBody('');
    setApiAcceptedId(post.acceptedAnswerId || null);
    if (isApiId(post.id)) {
      loadComments();
    } else {
      setApiComments([]);
    }
  }, [post, loadComments]);

  useEffect(() => {
    if (!post || !isApiId(post.id) || post.type !== 'Discussion') return undefined;
    const id = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        loadComments({ silent: true });
      }
    }, 12000);
    return () => clearInterval(id);
  }, [post, loadComments]);

  if (!post) {
    return (
      <Drawer open={false} onOpenChange={(open) => !open && onClose()} title="Thread">
        <div />
      </Drawer>
    );
  }

  const isDiscussion = post.type === 'Discussion';
  const isAuthor = apiMode
    ? Boolean(post.author?.id && post.author.id === activePersona.id)
    : post.author?.handle === activePersona.handle;
  const isAdmin = (activePersona.roles || []).includes('admin') || activePersona.roleKey === 'admin';
  const canAccept = (isAuthor || isAdmin) && (!apiMode || post.type === 'Question');
  const comments = apiMode ? apiComments : post.comments || post.answers || [];
  const commentTree = buildCommentTree(comments) as CommunityComment[];
  const acceptedId = apiMode ? apiAcceptedId : post.acceptedAnswerId;
  const locked = Boolean(post.isLocked);

  const handlePostReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyText.trim() || submitting) return;
    setSubmitting(true);
    setReplyError('');
    try {
      const created = await api.community.createComment(post.id, {
        author_role: (activePersona.roleKey || fallbackRole) as Parameters<typeof api.community.createComment>[1]['author_role'],
        body: replyText.trim(),
        ...(replyingTo?.id ? { parent_id: replyingTo.id } : {}),
      });
      setApiComments((prev) => [...prev, mapComment(created) as CommunityComment]);
      setReplyText('');
      setReplyingTo(null);
      onNotify(isDiscussion ? 'Reply posted to discussion' : 'Your answer has been published');
    } catch (err) {
      setReplyError((err as Error)?.message || 'Could not publish the reply.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleAccept = async (commentId: string) => {
    try {
      const updated =
        apiAcceptedId === commentId
          ? await api.community.clearAcceptedAnswer(post.id)
          : await api.community.acceptAnswer(post.id, commentId);
      setApiAcceptedId(updated.accepted_comment_id || null);
      setApiComments((prev) =>
        prev.map((c) => ({ ...c, isAccepted: c.id === updated.accepted_comment_id }))
      );
      onNotify('Accepted solution updated');
    } catch (err) {
      onNotify((err as Error)?.message || 'Could not update the accepted solution.', 'warn');
    }
  };

  const handleSaveCommentEdit = async (commentId: string) => {
    if (!editCommentBody.trim() || editCommentBusy) return;
    setEditCommentBusy(true);
    try {
      const updated = await api.community.updateComment(commentId, { body: editCommentBody.trim() });
      const mapped = mapComment(updated) as CommunityComment;
      setApiComments((prev) => prev.map((c) => (c.id === commentId ? mapped : c)));
      setEditingCommentId(null);
      setEditCommentBody('');
      onNotify('Comment updated');
    } catch (err) {
      onNotify((err as Error)?.message || 'Could not update the comment.', 'warn');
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
      setApiComments((prev) => prev.filter((c) => c.id !== commentId));
      if (apiAcceptedId === commentId) setApiAcceptedId(null);
      onNotify('Comment deleted');
    } catch (err) {
      onNotify((err as Error)?.message || 'Could not delete the comment.', 'warn');
    }
  };

  const renderCommentNode = (comm: CommunityComment, depth = 0): React.ReactNode => {
    const isAccepted = acceptedId === comm.id;
    return (
      <div
        key={comm.id}
        style={{
          marginLeft: depth > 0 ? 20 : 0,
          paddingLeft: depth > 0 ? 12 : 0,
          borderLeft: depth > 0 ? '2px solid var(--fm-border)' : 'none',
          marginTop: 10,
        }}
      >
        <Card
          style={{
            padding: 14,
            borderColor: isAccepted ? 'var(--fm-green)' : 'var(--fm-border)',
            background: isAccepted ? 'var(--fm-green-soft)' : 'var(--fm-surface)',
          }}
        >
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Avatar name={comm.author?.name || 'Member'} size={30} />
              <div>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                  {comm.author?.id ? (
                    <Link href={`/community/profile/${comm.author.id}`} className="fm-link" style={{ color: 'var(--fm-ink)', fontSize: 13 }}>
                      {comm.author.name}
                    </Link>
                  ) : (
                    <span style={{ fontWeight: 600, fontSize: 13 }}>{comm.author?.name}</span>
                  )}
                  {comm.isExpertAnswer && <Badge variant="warn">{comm.expertBadge || 'Expert'}</Badge>}
                </div>
                <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>{comm.timestamp || comm.createdAt}</div>
              </div>
            </div>

            {canAccept && (
              <Button variant={isAccepted ? 'primary' : 'sm'} onClick={() => handleAccept(comm.id)} style={{ minHeight: 32, padding: '0 12px', fontSize: 12 }}>
                <Icon name="done" size={13} />
                {isAccepted ? 'Accepted solution' : 'Mark accepted'}
              </Button>
            )}
            {!canAccept && isAccepted && <Badge variant="soft">Accepted</Badge>}
          </div>

          {editingCommentId === comm.id ? (
            <div style={{ marginTop: 10, display: 'flex', flexDirection: 'column', gap: 8 }}>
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
                  onClick={() => handleSaveCommentEdit(comm.id)}
                  style={{ minHeight: 34, padding: '0 12px', fontSize: 13 }}
                >
                  Save
                </Button>
              </div>
            </div>
          ) : (
            <p style={{ margin: '10px 0 0', fontSize: 13, lineHeight: 1.55, whiteSpace: 'pre-line' }}>
              {comm.content || comm.body}
            </p>
          )}

          {apiMode && editingCommentId !== comm.id && (
            <div style={{ marginTop: 10, display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
              {comm.canEdit && !locked && (
                <button
                  type="button"
                  onClick={() => {
                    setEditingCommentId(comm.id);
                    setEditCommentBody(comm.content || comm.body || '');
                  }}
                  className="fm-link"
                  style={{ background: 'none', border: 0, cursor: 'pointer', fontSize: 12 }}
                >
                  Edit
                </button>
              )}
              {comm.author?.id && comm.author.id === activePersona.id && (
                <button
                  type="button"
                  onClick={() => handleDeleteComment(comm.id)}
                  className="fm-link"
                  style={{ background: 'none', border: 0, cursor: 'pointer', fontSize: 12, color: 'var(--fm-amber-ink)' }}
                >
                  Delete
                </button>
              )}
              {!locked && (
                <button
                  type="button"
                  onClick={() => setReplyingTo({ id: comm.id, name: comm.author?.name || 'Member' })}
                  className="fm-link"
                  style={{ background: 'none', border: 0, cursor: 'pointer', fontSize: 12 }}
                >
                  Reply
                </button>
              )}
            </div>
          )}
        </Card>
        {(comm.replies || []).map((child) => renderCommentNode(child, depth + 1))}
      </div>
    );
  };

  return (
    <Drawer
      open={Boolean(post)}
      onOpenChange={(open) => !open && onClose()}
      title={post.title}
      description={`#${post.spaceName} · ${post.type}${locked ? ' · Locked' : ''}`}
      footer={
        locked ? (
          <div style={{ fontSize: 13, color: 'var(--fm-muted)', width: '100%' }}>
            This thread is locked by moderators.
          </div>
        ) : (
          <form onSubmit={handlePostReply} style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {replyingTo && (
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 12, color: 'var(--fm-muted)' }}>
                <span>Replying to {replyingTo.name}</span>
                <button
                  type="button"
                  onClick={() => setReplyingTo(null)}
                  className="fm-link"
                  style={{ background: 'none', border: 0, cursor: 'pointer', fontSize: 12 }}
                >
                  Cancel reply
                </button>
              </div>
            )}
            {replyError && (
              <div style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>{replyError}</div>
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="text"
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                placeholder={isDiscussion ? 'Add a reply to this discussion…' : 'Write an answer…'}
                className="fm-input"
                aria-label="Reply text"
              />
              <Button type="submit" variant="primary" loading={submitting} disabled={!replyText.trim()}>
                <Icon name="next" size={16} />
                {isDiscussion ? 'Reply' : 'Answer'}
              </Button>
            </div>
          </form>
        )
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <Avatar name={post.author?.name || 'Member'} size={38} />
            <div>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{post.author?.name}</div>
              <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                {post.author?.role} · {post.timestamp || post.createdAt}
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            <Button variant={post.userUpvoted ? 'primary' : 'ghost'} onClick={() => onUpvotePost(post.id)} style={{ minHeight: 34, padding: '0 12px', fontSize: 13 }}>
              <Icon name="revenue" size={14} />
              Helpful ({post.helpfulVotes ?? 0})
            </Button>
            {isDiscussion && (
              <Button variant={post.isJoinedDiscussion ? 'primary' : 'sm'} onClick={() => onToggleJoinDiscussion(post.id)} style={{ minHeight: 34, padding: '0 12px', fontSize: 13 }}>
                {post.isJoinedDiscussion ? 'Joined' : 'Join topic'} ({post.participantCount ?? 0})
              </Button>
            )}
            {isAuthor && post.canEdit && (
              <Button variant="ghost" onClick={() => onEditPost(post)} style={{ minHeight: 34, padding: '0 12px', fontSize: 13 }}>
                <Icon name="edit" size={14} />
                Edit
              </Button>
            )}
            <Button variant="ghost" onClick={() => onOpenReport(post)} style={{ minHeight: 34, padding: '0 12px', fontSize: 13 }}>
              <Icon name="warning" size={14} />
              Report
            </Button>
          </div>
        </div>

        <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, whiteSpace: 'pre-line' }}>
          {post.content || post.body}
        </p>

        <div style={{ borderTop: '1px solid var(--fm-track)', paddingTop: 14 }}>
          <h3 className="fm-display" style={{ margin: '0 0 10px', fontSize: 15, fontWeight: 700 }}>
            {isDiscussion ? 'Replies' : 'Answers'} ({comments.length})
          </h3>
          {commentsLoading ? (
            <SkeletonCard lines={3} />
          ) : commentsError ? (
            <Card variant="warn" style={{ padding: 12 }}>
              <div style={{ fontSize: 13 }}>{commentsError}</div>
              <Button variant="sm" onClick={() => loadComments()} style={{ marginTop: 8 }}>
                Retry
              </Button>
            </Card>
          ) : commentTree.length === 0 ? (
            <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
              No {isDiscussion ? 'replies' : 'answers'} yet. Start the thread below.
            </p>
          ) : (
            commentTree.map((node) => renderCommentNode(node))
          )}
        </div>
      </div>
    </Drawer>
  );
}

function ReportPostModal({
  post,
  onClose,
  onSubmitted,
}: {
  post: CommunityPost | null;
  onClose: () => void;
  onSubmitted: () => void;
}) {
  const [optionId, setOptionId] = useState(REPORT_OPTIONS[0].id);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!post) return;
    setOptionId(REPORT_OPTIONS[0].id);
    setNotes('');
    setServerError('');
    setFieldErrors({});
  }, [post]);

  const handleSubmit = async () => {
    if (!post || submitting) return;
    const description = notes.trim();
    if (description.length < 10) {
      setServerError('');
      setFieldErrors({ description: 'Please give moderators at least 10 characters of detail.' });
      return;
    }
    const option = REPORT_OPTIONS.find((o) => o.id === optionId) || REPORT_OPTIONS[0];
    setSubmitting(true);
    setServerError('');
    setFieldErrors({});
    try {
      await api.userReports.create({
        target_type: 'post',
        target_id: post.id,
        category: option.category as Parameters<typeof api.userReports.create>[0]['category'],
        description,
      });
      onSubmitted();
    } catch (err) {
      setServerError((err as Error)?.message || 'Could not submit the report. Please try again.');
      setFieldErrors(fileFieldErrors(err) as Record<string, string>);
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={Boolean(post)}
      onOpenChange={(open) => !open && onClose()}
      title="Report to Trust & Safety"
      description="Flag content that violates community guidelines."
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button variant="dark" loading={submitting} onClick={handleSubmit}>
            Submit report
          </Button>
        </>
      }
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        {serverError && <Banner>{serverError}</Banner>}

        <div>
          <label htmlFor="report-category" style={{ display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--fm-muted)', marginBottom: 6 }}>
            Violation category
          </label>
          <select
            id="report-category"
            value={optionId}
            onChange={(e) => setOptionId(e.target.value)}
            className="fm-select"
            style={{ width: '100%' }}
          >
            {REPORT_OPTIONS.map((option) => (
              <option key={option.id} value={option.id}>
                {option.label}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label htmlFor="report-notes" style={{ display: 'block', fontSize: 12, fontWeight: 700, color: 'var(--fm-muted)', marginBottom: 6 }}>
            Additional details for moderators
          </label>
          <textarea
            id="report-notes"
            rows={3}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Describe why this post violates community guidelines (at least 10 characters)…"
            className="fm-textarea"
          />
          {fieldErrors.description && (
            <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-amber-ink)' }}>{fieldErrors.description}</p>
          )}
        </div>
      </div>
    </Modal>
  );
}

export function CommunityHub({ role }: { role: CommunityHubRole }) {
  return (
    <AppShell role={role}>
      <ToastProvider>
        <Suspense fallback={<CommunityHubSkeleton />}>
          <CommunityHubContent role={role} />
        </Suspense>
      </ToastProvider>
    </AppShell>
  );
}
