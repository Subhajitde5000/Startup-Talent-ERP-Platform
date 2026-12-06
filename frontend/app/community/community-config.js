// community-config.js - static page copy and helpers for the community pages.
//
// Steps 10a-10h: every space, post, comment, poll, count and report now comes
// from the API (`api.community.*`, `api.reports.*`). What stays here is page
// copy (banner text per role), the labels that turn API enum values into the
// words the UI already used, and help text for the server's content scan. The
// demo personas, spaces, posts, AMAs, the localStorage store and the
// client-side compliance check were removed; the demo threads, poll and
// flagged post live in the dev-only seed (backend/scripts/seed_dev.py).

/** The five member roles that can use the community (admins moderate, D15). */
export const COMMUNITY_ROLES = ['startup', 'mentor', 'investor', 'employer', 'jobseeker'];

/** How a member role reads next to a name. */
export const ROLE_LABEL = {
  startup: 'Founder',
  mentor: 'Mentor',
  investor: 'Investor',
  employer: 'Employer',
  jobseeker: 'Talent',
};

/** API post types -> the format names the compose modal always showed (D4: Milestone = showcase). */
export const POST_TYPE_LABEL = {
  question: 'Question',
  discussion: 'Discussion',
  showcase: 'Milestone',
  looking_for: 'Looking for',
  resource: 'Resource',
  announcement: 'Announcement',
  poll: 'Poll',
  ama: 'AMA',
};

/** Name shown for an author; anonymous posts and comments carry no author (D3). */
export function authorName(author, isMine = false) {
  if (author) return author.display_name;
  return isMine ? 'Anonymous (you)' : 'Anonymous member';
}

export function authorInitials(author) {
  if (!author) return '?';
  if (author.avatar_initials) return author.avatar_initials;
  return (author.display_name || '?')
    .split(/\s+/)
    .map((part) => part[0])
    .join('')
    .slice(0, 2)
    .toUpperCase();
}

/** "3h ago" from an ISO timestamp (server time; no client clock games). */
export function timeAgo(iso) {
  if (!iso) return '';
  const seconds = Math.max(0, (Date.now() - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return 'Just now';
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** The server's message for a failed write (403 / 409 / 429 / network). */
export function errorMessage(err, fallback = 'Something went wrong. Please try again.') {
  return (err && err.message) || fallback;
}

export const ROLE_COMMUNITY_CONFIG = {
  global: {
    roleKey: 'global',
    label: 'Global Community',
    portalUrl: '/',
    communityUrl: '/community',
    banner: {
      tag: 'Global Ecosystem',
      title: 'Startup Talent ERP Global Community Hub',
      description: 'The unified cross-role exchange uniting Founders, Mentors, Investors, Employers, and Tech Talent across the Indian startup ecosystem.',
    },
  },
  startup: {
    roleKey: 'startup',
    label: 'Startup Founder',
    portalUrl: '/startup/dashboard',
    communityUrl: '/startup/community',
    banner: {
      tag: 'Founder Ecosystem',
      title: 'Founder Peer Exchange & Knowledge Hub',
      description: 'Collaborate with verified founders, get verified solutions from accredited mentors, and share traction milestones without unsolicited sales pitches.',
    },
  },
  mentor: {
    roleKey: 'mentor',
    label: 'Verified Mentor',
    portalUrl: '/mentor/dashboard',
    communityUrl: '/mentor/community',
    banner: {
      tag: 'Advisory Circle',
      title: 'Mentor Advisory & Architectural Forum',
      description: 'Answer technical and venture roadblocks for high-growth startups, highlight your domain expertise, and host interactive live AMAs.',
    },
  },
  investor: {
    roleKey: 'investor',
    label: 'Angel Investor',
    portalUrl: '/investor/dashboard',
    communityUrl: '/investor/community',
    banner: {
      tag: 'Investor Syndicate',
      title: 'Investor Syndicate & Ecosystem Forum',
      description: 'Connect with fellow angels and syndicates, share due-diligence frameworks, answer founder governance questions, and review verified startup milestones.',
    },
  },
  employer: {
    roleKey: 'employer',
    label: 'Verified Employer',
    portalUrl: '/employer/dashboard',
    communityUrl: '/employer/community',
    banner: {
      tag: 'People & Hiring',
      title: 'Employer & Talent Acquisition Guild',
      description: 'Benchmark ESOP pools, tech compensation bands, hiring workflows, and discuss talent market dynamics.',
    },
  },
  jobseeker: {
    roleKey: 'jobseeker',
    label: 'Talent & Candidate',
    portalUrl: '/jobseeker/dashboard',
    communityUrl: '/jobseeker/community',
    banner: {
      tag: 'Talent Lounge',
      title: 'Talent & Career Community',
      description: 'Anonymous offer reviews, interview preparation, portfolio critiques, and engineering discussions without recruiter intrusion.',
    },
  },
  admin: {
    roleKey: 'admin',
    label: 'Platform Admin',
    portalUrl: '/admin/dashboard',
    communityUrl: '/admin/community',
    banner: {
      tag: 'Platform Oversight',
      title: 'Trust & Safety Community Moderation',
      description: 'Full supervisory access across all open spaces and verified role lounges. Review reported posts, enforce anti-solicitation rules, and triage the Flagged Queue.',
    },
  },
};

// -------------------------------------------------------------
// Steps 10f-10h: poll timing, scan guidance, report categories
// -------------------------------------------------------------

/** "Closes in 3d" / "Closed" for a poll header (server `closes_at`, `is_closed`). */
export function pollClosesLabel(poll) {
  if (!poll) return '';
  if (poll.is_closed) return 'Closed';
  const seconds = (new Date(poll.closes_at).getTime() - Date.now()) / 1000;
  if (seconds <= 0) return 'Closing now';
  const minutes = Math.ceil(seconds / 60);
  if (minutes < 60) return `Closes in ${minutes}m`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Closes in ${hours}h`;
  return `Closes in ${Math.floor(hours / 24)}d`;
}

/**
 * What to do about each issue the server scan (`POST /community/scan`) can
 * return. The verdict and the rule name come from the server; this is only
 * the help text shown under it. `policy_rule` is a Trust & Safety rule (15g)
 * whose name the server sends.
 */
export const SCAN_GUIDANCE = {
  aadhaar: 'Remove the Aadhaar number. Identity numbers must never be shared in the community.',
  pan: 'Remove the PAN. Share tax identifiers only through the secure verification flows.',
  mobile: 'Remove the phone number. Keep conversations on-platform or use a Connect request.',
  upi: 'Remove the UPI handle. Payment details in public posts invite phishing and scams.',
  policy_rule: 'This breaks a community rule. Rephrase it or take the conversation to the right channel.',
};

export function scanGuidance(code) {
  return SCAN_GUIDANCE[code] || SCAN_GUIDANCE.policy_rule;
}

/** The report reasons the modal always offered, mapped to the API's categories. */
export const REPORT_CATEGORIES = [
  { value: 'solicitation', label: 'Unsolicited Securities Pitch / Public Fundraising' },
  { value: 'privacy', label: 'Sharing Personal Phone/PAN/Aadhaar/UPI PII' },
  { value: 'scam', label: 'Job/Interview Upfront Fee Solicitation' },
  { value: 'spam', label: 'Commercial Spam / Unaffiliated Affiliate Links' },
  { value: 'harassment', label: 'Harassment or Abusive Conduct' },
];

/** Short names for report categories (moderator queues). */
export const REPORT_CATEGORY_LABEL = {
  spam: 'Spam',
  scam: 'Scam',
  impersonation: 'Impersonation',
  harassment: 'Harassment',
  inappropriate: 'Inappropriate',
  misleading: 'Misleading',
  discrimination: 'Discrimination',
  no_show: 'No-show',
  confidentiality_breach: 'Confidentiality breach',
  privacy: 'Personal data',
  solicitation: 'Solicitation',
  other: 'Other',
};

/** "Solicitation (2), flagged by Mobile number" for a reported item. */
export function reportedSummary(item) {
  const parts = item.categories.map(
    (c) => `${REPORT_CATEGORY_LABEL[c.category] || c.category}${c.count > 1 ? ` (${c.count})` : ''}`,
  );
  if (item.rules.length) parts.push(`Auto-flagged: ${item.rules.join(', ')}`);
  return parts.join(' • ') || 'Policy review';
}
