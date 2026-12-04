/**
 * Step 15j: display helpers for the compliance registers on
 * /admin/compliance and /admin/compliance/[id]. Values come from
 * /admin/compliance/* and /admin/consents (Step 15i).
 */

/** `?kind=` on /admin/compliance/[id] and how each kind is labelled. */
export const RECORD_KIND = {
  processing: { label: 'Processing record', prefix: 'ROPA', tab: 'processing-records' },
  vendor: { label: 'Vendor', prefix: 'VND', tab: 'vendors-and-transfers' },
  dpia: { label: 'DPIA', prefix: 'DPIA', tab: 'risk-and-dpias' },
};

export const recordRef = (kind, id) =>
  id ? `${RECORD_KIND[kind]?.prefix || 'REC'}-${String(id).slice(0, 8).toUpperCase()}` : '—';

export const LEGAL_BASIS_LABEL = {
  consent: 'Consent',
  contract: 'Contract',
  legal_obligation: 'Legal obligation',
  legitimate_interest: 'Legitimate interest',
  vital_interest: 'Vital interest',
  public_task: 'Public task',
};

export const DPIA_STATUS_LABEL = {
  draft: 'Draft',
  in_review: 'In review',
  approved: 'Approved',
  approved_with_conditions: 'Approved with conditions',
  rejected: 'Rejected',
};

export const dpiaStatusLabel = (s) => DPIA_STATUS_LABEL[s] || (s ? String(s).replace(/_/g, ' ') : '—');

/**
 * StatChip prints its key as the label, so pass the real status (hyphenated).
 * Keys StatChip knows (active, approved, rejected…) get their colour; the
 * rest render neutral.
 */
const chipKey = (s) => (s ? String(s).replace(/_/g, '-') : 'unknown');
export const processingChip = chipKey;
export const vendorChip = chipKey;
export const consentChip = chipKey;
export const dpiaChip = chipKey;

export const riskClass = (r) =>
  r === 'critical'
    ? 'bg-rose-100 text-rose-800'
    : r === 'high'
      ? 'bg-amber-100 text-amber-800'
      : r === 'medium'
        ? 'bg-yellow-50 text-yellow-800'
        : 'bg-slate-100 text-slate-700';

const fmtDay = (value) =>
  value ? new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium' }) : '';

/** Terms cell: the server's computed `terms_state` plus the expiry date. */
export function termsText(v) {
  const until = fmtDay(v.terms_expires_on);
  switch (v.terms_state) {
    case 'current':
      return until ? `Current (until ${until})` : 'Current';
    case 'expiring':
      return `Expiring ${until}`;
    case 'expired':
      return `Expired ${until}`;
    default:
      return 'No terms on record';
  }
}

// ---------------------------------------------------------------- Step 15k

/** Chip key for any status value (StatChip prints the key as its label). */
export const statusChip = chipKey;

function hoursText(ms) {
  const hours = Math.max(0, Math.round(Math.abs(ms) / 3_600_000));
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

/**
 * Regulator clock cell, from the server's `clock_state` and the due time it
 * computed (aware_at + 72h). `urgent` marks the states shown in red.
 */
export function clockText(incident, now = Date.now()) {
  const due = incident.notification_clock_due ? new Date(incident.notification_clock_due).getTime() : null;
  switch (incident.clock_state) {
    case 'running':
    case 'due_soon':
      return { text: due ? `Regulator notice due in ${hoursText(due - now)}` : 'Regulator notice due', urgent: incident.clock_state === 'due_soon' };
    case 'overdue':
      return { text: due ? `Regulator notice overdue by ${hoursText(now - due)}` : 'Regulator notice overdue', urgent: true };
    case 'notified':
      return { text: `Regulator notified ${fmtDay(incident.regulator_notified_at)}`, urgent: false };
    case 'closed':
      return { text: 'Closed', urgent: false };
    default:
      return { text: 'No notice required', urgent: false };
  }
}

/** Training chip: retired, renewal overdue, below the 90% target, or compliant. */
export function trainingChip(t) {
  if (t.status === 'retired') return 'retired';
  if (t.renewal_overdue) return 'renewal-overdue';
  if (t.completion_pct === null || t.completion_pct === undefined) return 'unknown';
  return Number(t.completion_pct) < 90 ? 'below-target' : 'compliant';
}

/** Calendar chip: the computed `overdue` wins over the stored status. */
export const calendarChip = (item) => (item.overdue ? 'overdue' : chipKey(item.status));

export const fmtPct = (value) =>
  value === null || value === undefined ? '—' : `${Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 })}%`;
