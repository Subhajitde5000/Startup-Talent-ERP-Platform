// community-api.js — maps Step 10a-10h API payloads (lib/api/client) to the
// UI shapes the community components render, and derives the viewer's
// posting identity from the real authenticated user. No fetch calls here
// beyond re-exporting the shared client group; the AMA demo data stays in
// community-data.js until Step 10i is wired.

export const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** True when the id is a real backend id (demo ids look like "post_gst_billing"). */
export function isApiId(id) {
  return typeof id === 'string' && UUID_RE.test(id);
}

// Backend post_type <-> UI label (plan decision: Milestone -> showcase).
const TYPE_LABELS = {
  question: 'Question',
  discussion: 'Discussion',
  showcase: 'Milestone',
  looking_for: 'Looking for',
  resource: 'Resource',
  poll: 'Poll',
  ama: 'AMA',
  announcement: 'Announcement',
};
const TYPE_VALUES = Object.fromEntries(
  Object.entries(TYPE_LABELS).map(([value, label]) => [label, value])
);

export function postTypeLabel(value) {
  return TYPE_LABELS[value] || value;
}

export function postTypeValue(label) {
  return TYPE_VALUES[label] || label;
}

const STAGE_LABELS = {
  idea: 'Idea',
  prototype: 'Prototype',
  early_revenue: 'Early Revenue',
  growth: 'Growth',
  mature: 'Mature',
};

const ROLE_LABELS = {
  startup: 'Startup Founder',
  mentor: 'Mentor',
  investor: 'Investor',
  jobseeker: 'Job Seeker',
  employer: 'Employer',
  admin: 'Platform Admin',
};

export function roleLabel(roleKey) {
  return ROLE_LABELS[roleKey] || roleKey || '';
}

export function timeAgo(iso) {
  if (!iso) return '';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const seconds = Math.max(0, Math.floor((Date.now() - then) / 1000));
  if (seconds < 60) return 'Just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days} day${days === 1 ? '' : 's'} ago`;
  return new Date(iso).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function initialsOf(name) {
  return (name || '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase() || 'CM';
}

/** The anonymous author placeholder — never carries any real author data. */
const ANONYMOUS_AUTHOR = Object.freeze({
  id: null,
  name: 'Anonymous',
  handle: null,
  role: 'Anonymous',
  roleKey: null,
  avatar: 'AN',
  verified: false,
  organization: '',
  expertLabel: null,
  startupOrgId: null,
  investorOrgId: null,
  mentorHandle: null,
});

/** API AuthorRead (+ author_role) -> UI author card shape. */
export function mapAuthor(author, authorRole, expertLabel = null) {
  if (!author) return { ...ANONYMOUS_AUTHOR };
  return {
    id: author.id,
    name: author.display_name,
    handle: author.handle || null,
    role: roleLabel(authorRole),
    roleKey: authorRole || null,
    avatar: author.avatar_initials || initialsOf(author.display_name),
    avatarUrl: author.avatar_url || null,
    verified: Boolean(author.verified),
    organization: author.headline || '',
    expertLabel: expertLabel || null,
    startupOrgId: author.startup_org_id || null,
    investorOrgId: author.investor_org_id || null,
    mentorHandle: author.mentor_handle || null,
  };
}

/**
 * Role-aware ERP discovery CTA for a post author:
 * - Startup sees "Find Mentor" (/startup/mentors/find/[mentorId]) on mentor posts
 *   and "Find Investor" (/startup/investors/[investorId]) on investor posts.
 * - Mentor sees "Find Startup" (/mentor/discover/[startupId]) on startup posts.
 * - Investor sees "Find Startup" (/investor/startups/[startupId]) on startup posts.
 */
export function authorDiscoveryLink(author, viewerRole) {
  if (!author || !author.roleKey || !viewerRole) return null;
  if (viewerRole === 'startup') {
    if (author.roleKey === 'mentor') {
      return {
        href: author.mentorHandle
          ? `/startup/mentors/find/${encodeURIComponent(author.mentorHandle)}`
          : '/startup/mentors/find',
        label: 'Find Mentor',
      };
    }
    if (author.roleKey === 'investor') {
      return {
        href: author.investorOrgId
          ? `/startup/investors/${author.investorOrgId}`
          : '/startup/investors/discover',
        label: 'Find Investor',
      };
    }
  }
  if (viewerRole === 'mentor' && author.roleKey === 'startup') {
    return {
      href: author.startupOrgId
        ? `/mentor/discover/${author.startupOrgId}`
        : '/mentor/discover',
      label: 'Find Startup',
    };
  }
  if (viewerRole === 'investor' && author.roleKey === 'startup') {
    return {
      href: author.startupOrgId
        ? `/investor/startups/${author.startupOrgId}`
        : '/investor/discover',
      label: 'Find Startup',
    };
  }
  return null;
}

/** API SpaceRead -> UI space shape used by sidebar/compose/right rail. */
export function mapSpace(s) {
  const allowedRoles = Array.isArray(s.allowed_roles) ? s.allowed_roles : [];
  return {
    id: s.id,
    slug: s.slug,
    name: s.name,
    category: s.is_lounge ? 'Role Lounges' : 'Open Spaces',
    categoryKey: s.is_lounge ? 'lounge' : 'open',
    description: s.description || '',
    rules: Array.isArray(s.rules) ? s.rules : [],
    audience: s.audience || '',
    allowedRoles: allowedRoles.length > 0 ? allowedRoles : ['all'],
    allowedPostTypes: (s.allowed_post_types || []).map(postTypeLabel),
    anonymousAllowed: Boolean(s.anonymous_allowed),
    memberCount: s.member_count ?? 0,
    isJoined: Boolean(s.is_joined),
    myRoleInSpace: s.my_role_in_space || null,
    isLounge: Boolean(s.is_lounge),
  };
}

/** API CommentRead -> UI comment shape. */
export function mapComment(c) {
  const author = mapAuthor(c.author, c.author_role, c.expert_label);
  const myReactions = Array.isArray(c.my_reactions) ? c.my_reactions : [];
  const upvoted = myReactions.includes('helpful');
  return {
    id: c.id,
    postId: c.post_id,
    parentId: c.parent_id || null,
    author,
    content: c.body,
    body: c.body,
    timestamp: timeAgo(c.created_at),
    createdAt: c.created_at,
    helpfulVotes: c.helpful_votes ?? 0,
    helpfulCount: c.helpful_votes ?? 0,
    userUpvoted: upvoted,
    isUpvotedByMe: upvoted,
    isAccepted: Boolean(c.is_accepted),
    isExpertAnswer: Boolean(c.is_expert),
    expertBadge: c.expert_label || null,
    isAnonymous: Boolean(c.is_anonymous),
    canEdit: Boolean(c.can_edit),
    replies: [],
  };
}

/**
 * API PollRead -> UI poll shape (10f). Option counts stay null until the
 * results are visible to the caller (voted / closed / author / moderator);
 * the widget must never invent numbers for hidden results.
 */
export function mapPoll(poll) {
  if (!poll) return null;
  return {
    postId: poll.post_id,
    closesAt: poll.closes_at || null,
    isClosed: Boolean(poll.is_closed),
    resultsVisible: Boolean(poll.results_visible),
    totalVotes: poll.total_votes ?? null,
    userVotedOptionId: poll.my_option_id || null,
    options: (poll.options || [])
      .slice()
      .sort((a, b) => a.display_order - b.display_order)
      .map((o) => ({ id: o.id, text: o.label, votes: o.vote_count ?? null })),
  };
}

/** API PostRead -> UI post shape (comments attach separately). */
export function mapPost(p) {
  const myReactions = Array.isArray(p.my_reactions) ? p.my_reactions : [];
  const upvoted = myReactions.includes('helpful');
  const bookmarked = Boolean(p.is_bookmarked);
  return {
    id: p.id,
    spaceId: p.space_id,
    spaceSlug: p.space_slug,
    spaceName: p.space_name,
    type: postTypeLabel(p.post_type),
    title: p.title,
    content: p.content,
    body: p.content,
    tags: Array.isArray(p.tags) ? p.tags : [],
    stageBadge: p.stage_badge ? STAGE_LABELS[p.stage_badge] || p.stage_badge : null,
    author: mapAuthor(p.author, p.author_role),
    isAnonymous: Boolean(p.is_anonymous),
    timestamp: timeAgo(p.created_at),
    createdAt: p.created_at,
    helpfulVotes: p.helpful_votes ?? 0,
    helpfulCount: p.helpful_votes ?? 0,
    userUpvoted: upvoted,
    isHelpfulByMe: upvoted,
    userBookmarked: bookmarked,
    isSavedByMe: bookmarked,
    myReactions,
    commentsCount: p.comment_count ?? 0,
    participantCount: p.participant_count ?? 0,
    isJoinedDiscussion: Boolean(p.is_joined),
    isUnanswered: p.post_type === 'question' && (p.comment_count ?? 0) === 0,
    comments: [],
    answers: [],
    pollData: mapPoll(p.poll),
    acceptedAnswerId: p.accepted_comment_id || null,
    hasAcceptedAnswer: Boolean(p.accepted_comment_id),
    acceptedAnswer: null, // filled by the page once comments load
    isPinned: Boolean(p.is_pinned),
    isLocked: Boolean(p.is_locked),
    canEdit: Boolean(p.can_edit),
    status: p.status,
    isFlagged: p.status === 'flagged',
    // Hidden/removed posts reach only moderators (queue) and the author
    // (plan D5); everyone else gets a 404 before this point.
    isRemoved: p.status === 'hidden' || p.status === 'removed',
    removedReason: p.removed_reason || null,
    isApiPost: true,
  };
}

/**
 * API ReportedItemRead (10h moderation queue) -> a card-renderable shape.
 * The reporter stays private by design; `queueMeta` carries what the
 * moderation actions need (report id, target type/id, live status).
 */
export function mapReportedItem(item) {
  const t = item.target;
  return {
    // The parent post id, so opening the thread always works.
    id: t.post_id,
    spaceId: t.space_id,
    spaceSlug: t.space_slug,
    spaceName: `#${t.space_slug}`,
    type: t.target_type === 'comment' ? 'Answer' : 'Post',
    title: t.title || 'Reported answer',
    content: t.excerpt,
    body: t.excerpt,
    tags: [],
    author: mapAuthor(t.author, t.author_role),
    isAnonymous: Boolean(t.is_anonymous),
    timestamp: timeAgo(t.created_at),
    createdAt: t.created_at,
    helpfulVotes: 0,
    helpfulCount: 0,
    commentsCount: 0,
    comments: [],
    answers: [],
    pollData: null,
    isFlagged: true,
    isRemoved: t.status === 'hidden' || t.status === 'removed',
    reportReason: item.category,
    reportNotes: item.description,
    reportedAt: timeAgo(item.created_at),
    isApiPost: true,
    queueMeta: {
      reportId: item.report_id,
      targetType: t.target_type,
      targetId: t.target_id,
      postId: t.post_id,
      status: t.status,
    },
  };
}

/**
 * Report modal options (10g) -> backend ReportCategory values. The labels
 * keep the original Trust & Safety wording; two labels share the backend
 * `scam` category on purpose.
 */
export const REPORT_OPTIONS = [
  {
    id: 'UNSOLICITED_FUNDRAISING',
    category: 'scam',
    label: 'Unsolicited Securities Pitch / Public Fundraising',
  },
  {
    id: 'PII_HARVESTING',
    category: 'privacy',
    label: 'Sharing Personal Phone/PAN/Aadhaar/UPI PII',
  },
  {
    id: 'UPFRONT_FEE_SCAM',
    category: 'scam',
    label: 'Job/Interview Upfront Fee Solicitation',
  },
  {
    id: 'SPAM_COMMERCIAL',
    category: 'spam',
    label: 'Commercial Spam / Unaffiliated Affiliate Links',
  },
  {
    id: 'HARASSMENT_ABUSE',
    category: 'harassment',
    label: 'Harassment or Abusive Conduct',
  },
];

/**
 * The viewer's community identity, derived from the real authenticated
 * user (never from the demo personas). `routeRole` is the role page the
 * user is on ("startup", "mentor", ..., or "global").
 */
export function viewerFromUser(user, routeRole) {
  if (!user) return null;
  const roles = Array.isArray(user.roles) ? user.roles : [];
  const roleKey =
    routeRole && routeRole !== 'global' && roles.includes(routeRole)
      ? routeRole
      : user.primary_role || roles[0] || null;
  return {
    id: user.id,
    name: user.display_name,
    handle: user.handle || null,
    role: roleLabel(roleKey),
    roleKey,
    roles,
    organization: user.headline || '',
    avatar: user.avatar_initials || initialsOf(user.display_name),
    verified: user.verification === 'verified',
    emailVerified: Boolean(user.email_verified_at),
    // Contribution stats come from GET /community/me/stats; the shell
    // merges them in once loaded. Null renders as "—", never a fake number.
    helpfulAnswersCount: null,
    acceptedAnswersCount: null,
  };
}

/** Build a nested comment tree from flat API comments using parentId. */
export function buildCommentTree(flatComments) {
  const byId = new Map();
  const roots = [];
  for (const item of flatComments) {
    byId.set(item.id, { ...item, replies: [] });
  }
  for (const node of byId.values()) {
    if (node.parentId && byId.has(node.parentId)) {
      byId.get(node.parentId).replies.push(node);
    } else {
      roots.push(node);
    }
  }
  return roots;
}
