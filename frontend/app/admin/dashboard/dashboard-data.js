/**
 * Labels and display helpers for /admin/dashboard (Step 15q). Every figure
 * comes from GET /admin/dashboard; this file only names the cards and turns
 * API times into "42h 18m" style text.
 */
import {
  Award,
  Briefcase,
  Building,
  Fingerprint,
  MessageCircle,
  Scale,
  ShieldAlert,
  UserCheck,
} from 'lucide-react';

/** Queue cards in grid order, keyed by the API's `queues[].key`. */
export const QUEUE_CARDS = [
  { key: 'verifications_startup', label: 'Startup KYC Review', icon: Building },
  { key: 'verifications_mentor', label: 'Mentor Accreditation', icon: Award },
  { key: 'verifications_investor', label: 'Investor Accreditation', icon: UserCheck },
  { key: 'verifications_employer', label: 'Employer Business KYC', icon: Briefcase },
  { key: 'verifications_other', label: 'Identity & KYC Checks', icon: Fingerprint },
  { key: 'moderation', label: 'Trust & Safety Reports', icon: ShieldAlert },
  { key: 'support', label: 'Support Desk Tickets', icon: MessageCircle },
  { key: 'data_requests', label: 'Statutory Data Requests', icon: Scale },
];

/** Member roles of `role_distribution`, in display order with bar colours. */
export const ROLE_ROWS = {
  jobseeker: { label: 'Job Seekers & Candidates', color: '#0F1B2D' },
  startup: { label: 'Startup Founders', color: '#B8955A' },
  investor: { label: 'Investors & Syndicates', color: '#2E7D5B' },
  mentor: { label: 'Verified Mentors', color: '#2F5D8A' },
  employer: { label: 'Employers & Enterprise Teams', color: '#7C3AED' },
};

export const SEVERITY_LABEL = {
  critical: 'Sev 1 Critical',
  medium: 'Sev 2 Medium',
  low: 'Sev 3 Notice',
};

/** Notification tab of an alert, shown where the mock had a "source". */
export const CATEGORY_LABEL = {
  approvals: 'Approvals',
  security: 'Security & Access',
  queues: 'Queues & SLAs',
  compliance: 'Compliance & Incidents',
  system: 'System & Maintenance',
};

const ACTOR_ROLE_LABEL = { admin: 'Admin', user: 'User', system: 'System', anonymous: 'Anonymous' };
export const actorRoleLabel = (r) => ACTOR_ROLE_LABEL[r] || r || '—';

/** "42h 18m" / "18m" / "3d 4h" for a length of time in milliseconds. */
export function span(ms) {
  const abs = Math.abs(ms);
  const h = Math.floor(abs / 3_600_000);
  const m = Math.floor((abs % 3_600_000) / 60_000);
  if (h >= 48) return `${Math.floor(h / 24)}d ${h % 24}h`;
  return h ? `${h}h ${m}m` : `${m}m`;
}

/** Time since an ISO timestamp, e.g. "42h 18m". */
export const since = (value, now = Date.now()) =>
  value ? span(now - new Date(value).getTime()) : '—';

/** "48h" / "1.5h" for an SLA window. */
export const hoursText = (h) =>
  h === null || h === undefined ? '—' : `${Number(h).toLocaleString('en-IN', { maximumFractionDigits: 1 })}h`;

/** Countdown to a due time: "5h 42m remaining" or "Overdue by 2h 10m". */
export function dueText(dueAt, now = Date.now()) {
  if (!dueAt) return null;
  const diff = new Date(dueAt).getTime() - now;
  return diff < 0
    ? { text: `Overdue by ${span(diff)}`, overdue: true }
    : { text: `${span(diff)} remaining`, overdue: false };
}

/** Share of the next item's SLA window already used, 0–100. */
export function windowUsedPct(card, now = Date.now()) {
  if (!card.next_due_at || !card.target_hours) return 0;
  const left = new Date(card.next_due_at).getTime() - now;
  const used = 1 - left / (card.target_hours * 3_600_000);
  return Math.round(Math.min(1, Math.max(0, used)) * 100);
}

/** "verification.approved" -> "Verification approved". */
export function actionText(action) {
  if (!action) return '—';
  const s = String(action).replace(/[._]/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Quote a CSV cell when it holds a comma, quote or line break. */
const cell = (v) => {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Build a CSV from rows and hand it to the browser as a download. */
export function downloadCsv(filename, rows) {
  const blob = new Blob([rows.map((r) => r.map(cell).join(',')).join('\n')], { type: 'text/csv' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 0);
}
