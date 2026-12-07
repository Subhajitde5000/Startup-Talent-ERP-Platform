// community-format.js - display helpers for the community API (Steps 10a-10g).
// Pure functions only: no demo data, no storage, no fetch.

/** The compose box's labels <-> the API `post_type` (D4: Milestone is showcase). */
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

/** A member's community role, as shown next to their name. */
export const ROLE_LABEL = {
  startup: 'Founder',
  mentor: 'Mentor',
  investor: 'Investor',
  jobseeker: 'Job Seeker',
  employer: 'Employer',
};

export function roleLabel(role) {
  return ROLE_LABEL[role] || 'Member';
}

export function postTypeLabel(type) {
  return POST_TYPE_LABEL[type] || 'Post';
}

/** Two-letter avatar text; the server's initials first. */
export function initials(person) {
  if (!person) return '?';
  if (person.avatar_initials) return person.avatar_initials;
  const parts = String(person.display_name || '').trim().split(/\s+/).filter(Boolean);
  return (parts.slice(0, 2).map((p) => p[0]).join('') || '?').toUpperCase();
}

/** "Anonymous member" for anonymous content (the API never sends the author). */
export function authorName(item) {
  if (item?.is_anonymous || !item?.author) return 'Anonymous member';
  return item.author.display_name;
}

/** "Just now", "5m ago", "3h ago", "2d ago", then a date. */
export function timeAgo(iso) {
  if (!iso) return '';
  const then = new Date(iso).getTime();
  const seconds = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (seconds < 60) return 'Just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  if (seconds < 7 * 86400) return `${Math.floor(seconds / 86400)}d ago`;
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

/** Tags typed as "GST, #SaaS, export" -> ["GST", "SaaS", "export"]. */
export function parseTags(input) {
  return String(input || '')
    .split(',')
    .map((t) => t.trim().replace(/^#/, ''))
    .filter(Boolean);
}

/** The error's server message, or a fallback. */
export function errorMessage(err, fallback = 'Something went wrong. Please try again.') {
  return (err && err.message) || fallback;
}

/**
 * The report dialog's categories (10g) and the API `category` each one
 * sends. The labels are the dialog's own; the API keeps its shared list.
 */
export const REPORT_CATEGORIES = [
  { value: 'unsolicited_fundraising', label: 'Unsolicited Securities Pitch / Public Fundraising' },
  { value: 'privacy', label: 'Sharing Personal Phone/PAN/Aadhaar/UPI PII' },
  { value: 'scam', label: 'Job/Interview Upfront Fee Solicitation' },
  { value: 'spam', label: 'Commercial Spam / Unaffiliated Affiliate Links' },
  { value: 'harassment', label: 'Harassment or Abusive Conduct' },
];

/** A report's status as the reporter sees it (never the action taken). */
export function reportStatusLabel(status) {
  if (status === 'open') return 'Received';
  if (status === 'resolved') return 'Resolved';
  if (status === 'closed') return 'Closed';
  return 'Under review';
}

/** A report still being handled blocks a second one (409 DUPLICATE_REPORT). */
export function reportIsOpen(status) {
  return status !== 'resolved' && status !== 'closed';
}

/** "closes in 3d", "closes in 5h", "closed". */
export function pollClosesLabel(poll) {
  if (!poll) return '';
  if (poll.is_closed) return 'Closed';
  const ms = new Date(poll.closes_at).getTime() - Date.now();
  if (ms <= 0) return 'Closed';
  const hours = Math.floor(ms / 3600000);
  if (hours >= 48) return `Closes in ${Math.round(hours / 24)}d`;
  if (hours >= 1) return `Closes in ${hours}h`;
  return `Closes in ${Math.max(1, Math.floor(ms / 60000))}m`;
}
