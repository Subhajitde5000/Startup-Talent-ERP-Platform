/**
 * Step 15i: display helpers shared by /admin/data-requests and
 * /admin/data-requests/[id]. Every value comes from /admin/data-requests.
 */

export const requestRef = (id) => (id ? `DSR-${String(id).slice(0, 8).toUpperCase()}` : '—');

export const TYPE_LABEL = {
  access: 'Right of access',
  erasure: 'Right to erasure',
  rectification: 'Right to correction',
  portability: 'Data portability',
  restriction: 'Restriction of processing',
  objection: 'Objection to processing',
  law_enforcement: 'Law enforcement notice',
  regulatory_inquiry: 'Regulatory inquiry',
  legal_process: 'Legal process / subpoena',
};

export const STATUS_LABEL = {
  received: 'Received',
  verifying: 'Verifying',
  in_progress: 'In progress',
  fulfilled: 'Fulfilled',
  rejected: 'Rejected',
  expired: 'Expired',
};

/** Statuses support staff can move an open request to (closing is separate). */
export const WORK_STATUSES = ['received', 'verifying', 'in_progress'];
export const CLOSED_STATUSES = ['fulfilled', 'rejected', 'expired'];

export const typeLabel = (t) => TYPE_LABEL[t] || (t ? String(t).replace(/_/g, ' ') : '—');
export const statusLabel = (s) => STATUS_LABEL[s] || (s ? String(s).replace(/_/g, ' ') : '—');
export const isClosed = (s) => CLOSED_STATUSES.includes(s);

export const statusClass = (s) =>
  s === 'fulfilled'
    ? 'bg-emerald-100 text-emerald-800'
    : s === 'rejected' || s === 'expired'
      ? 'bg-slate-100 text-slate-700'
      : s === 'verifying'
        ? 'bg-purple-100 text-purple-800'
        : 'bg-amber-100 text-amber-800';

/** Who the request is from: the authority, or the data principal. */
export function requesterText(r) {
  if (r.kind === 'authority') return r.authority || 'Authority (name missing)';
  const name = r.data_subject?.display_name || r.data_subject_label;
  return name ? `Data principal request (${name})` : 'Data principal request';
}

export function subjectText(r) {
  if (r.data_subject) {
    const who = r.data_subject.deleted ? 'Deleted account' : r.data_subject.display_name;
    return r.data_subject.email ? `${who} · ${r.data_subject.email}` : who;
  }
  return r.data_subject_label || 'Not linked to an account';
}

/** "3 days left" / "2 days overdue" / the closing outcome. */
export function clockText(r) {
  if (isClosed(r.status)) return statusLabel(r.status);
  if (typeof r.days_left !== 'number') return '—';
  if (r.overdue || r.days_left < 0) {
    const n = Math.abs(r.days_left);
    return n === 0 ? 'Overdue' : `${n} day${n === 1 ? '' : 's'} overdue`;
  }
  return r.days_left === 0 ? 'Due today' : `${r.days_left} day${r.days_left === 1 ? '' : 's'} remaining`;
}
