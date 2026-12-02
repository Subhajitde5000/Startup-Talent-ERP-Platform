/**
 * Display helpers shared by the Step 15e pages (/admin/moderation,
 * /admin/moderation/[caseId], /admin/reports). Labels only: every value shown
 * comes from the API.
 */

export const CATEGORY_LABEL = {
  scam: 'Scam / Fraud',
  impersonation: 'Impersonation',
  harassment: 'Harassment',
  discrimination: 'Discrimination',
  privacy: 'Privacy Violation',
  spam: 'Spam',
  inappropriate: 'Inappropriate Content',
  misleading: 'Misleading Information',
  no_show: 'No-show',
  confidentiality_breach: 'Confidentiality Breach',
  other: 'Other',
};
export const CATEGORIES = Object.keys(CATEGORY_LABEL);

export const SOURCE_LABEL = {
  user_report: 'user-report',
  staff: 'staff-initiated',
  automated_flag: 'automated-flag',
  provider_alert: 'provider-alert',
};

export const TARGET_LABEL = {
  user: 'User',
  organization: 'Organization',
  job: 'Job',
  review: 'Review',
};

export const STATUS_LABEL = {
  open: 'Open',
  triaged: 'Triaged',
  in_review: 'In Review',
  awaiting_info: 'Awaiting Info',
  escalated: 'Escalated',
  resolved: 'Resolved',
  closed: 'Closed',
};

export const ACTION_LABEL = {
  dismissed: 'Dismissed',
  warned: 'Warning recorded',
  removed: 'Removed',
  suspended: 'Suspended',
};

export const ACTIVE_STATUSES = ['open', 'triaged', 'in_review', 'awaiting_info', 'escalated'];
export const PRIORITIES = ['low', 'normal', 'high', 'urgent', 'critical'];
export const TRIAGE_STATUSES = ['triaged', 'in_review', 'awaiting_info'];

export const categoryLabel = (c) => CATEGORY_LABEL[c] || (c ? String(c).replace(/_/g, ' ') : '—');
export const targetLabel = (t) => TARGET_LABEL[t] || (t ? String(t).replace(/_/g, ' ') : '—');
export const statusLabel = (s) => STATUS_LABEL[s] || (s ? String(s).replace(/_/g, ' ') : '—');

/** "MOD-1A2B3C4D" / "REP-1A2B3C4D": the first 8 characters of the UUID. */
export const caseRef = (id) => (id ? `MOD-${String(id).slice(0, 8).toUpperCase()}` : '—');
export const reportRef = (id) => (id ? `REP-${String(id).slice(0, 8).toUpperCase()}` : '—');

/**
 * What the "Policy Violated" column shows until Step 15g brings trust
 * policies: the categories of the case's reports, or "Staff case".
 */
export function policyText(item) {
  if (item?.categories?.length) return item.categories.map(categoryLabel).join(' · ');
  return item?.case_type === 'staff' ? 'Staff case' : '—';
}

/** "Job: Earn ₹5000 daily · FastTrack Hire" from the subject reference. */
export function subjectText(subject) {
  if (!subject) return '—';
  return `${targetLabel(subject.type)}: ${subject.label || subject.id}`;
}

function span(ms) {
  const h = Math.floor(Math.abs(ms) / 3_600_000);
  const m = Math.floor((Math.abs(ms) % 3_600_000) / 60_000);
  if (h >= 48) return `${Math.floor(h / 24)}d ${h % 24}h`;
  return h ? `${h}h ${m}m` : `${m}m`;
}

/** SLA clock from `sla_due_at` / `sla_state` (active cases only). */
export function slaText(item, now = Date.now()) {
  if (!item || !ACTIVE_STATUSES.includes(item.status) || !item.sla_due_at) {
    return { text: '—', breached: false, atRisk: false };
  }
  const diff = new Date(item.sla_due_at).getTime() - now;
  if (item.sla_state === 'breached' || diff < 0) {
    return { text: `Breached (overdue by ${span(diff)})`, breached: true, atRisk: false };
  }
  return { text: `${span(diff)} remaining`, breached: false, atRisk: item.sla_state === 'at_risk' };
}

/** "10m ago" / "3h ago" / "2d ago". */
export function ago(value, now = Date.now()) {
  if (!value) return '—';
  const ms = Math.max(0, now - new Date(value).getTime());
  if (ms < 60_000) return 'just now';
  if (ms < 3_600_000) return `${Math.floor(ms / 60_000)}m ago`;
  if (ms < 86_400_000) return `${Math.floor(ms / 3_600_000)}h ago`;
  return `${Math.floor(ms / 86_400_000)}d ago`;
}

/**
 * Reports console outcome: still open, actioned (case decided as warned,
 * removed or suspended) or dismissed (on its own, or the case was dismissed).
 */
export function reportOutcome(report) {
  if (!report) return 'open';
  if (report.status === 'open') return report.case_status && report.case_status !== 'open' ? 'under_review' : 'open';
  if (report.status === 'closed') return 'dismissed';
  return report.case_resolution_action && report.case_resolution_action !== 'dismissed' ? 'actioned' : 'dismissed';
}

/**
 * The enforcement actions that apply to a subject (backend D5): removing is
 * for jobs and reviews, suspending for users and organizations.
 */
export function actionsFor(subjectType) {
  const out = [];
  if (subjectType === 'job') out.push({ value: 'removed', label: 'Remove Listing (job is closed)', manager: true });
  if (subjectType === 'review') out.push({ value: 'removed', label: 'Remove Review (hidden from the profile)', manager: true });
  if (subjectType === 'user') out.push({ value: 'suspended', label: 'Suspend Account (signs the user out)', manager: true });
  if (subjectType === 'organization') out.push({ value: 'suspended', label: 'Suspend Organization', manager: true });
  out.push({ value: 'warned', label: 'Issue Warning (recorded, no notice is sent yet)', manager: false });
  out.push({ value: 'dismissed', label: 'Dismiss Report (no violation)', manager: false });
  return out;
}

/* ------------------------------------------------------------------------
 * Step 15f / 15g: appeals, disputes, fraud detections, security alerts.
 * Labels only; every value comes from the API.
 * --------------------------------------------------------------------- */

export const appealRef = (id) => (id ? `APL-${String(id).slice(0, 8).toUpperCase()}` : '—');
export const disputeRef = (id) => (id ? `DSP-${String(id).slice(0, 8).toUpperCase()}` : '—');
export const fraudRef = (id) => (id ? `FRD-${String(id).slice(0, 8).toUpperCase()}` : '—');
export const alertRef = (id) => (id ? `ALR-${String(id).slice(0, 8).toUpperCase()}` : '—');
export const policyRef = (id) => (id ? `POL-${String(id).slice(0, 8).toUpperCase()}` : '—');
export const ruleRef = (id) => (id ? `RUL-${String(id).slice(0, 8).toUpperCase()}` : '—');

/** Appeal state shown in the console: submitted / in review / overturned / upheld. */
export function appealState(appeal) {
  if (!appeal) return 'submitted';
  if (appeal.status === 'resolved') return appeal.outcome === 'overturned' ? 'overturned' : 'upheld';
  return appeal.status === 'in_review' ? 'in_review' : 'submitted';
}
export const APPEAL_STATE_LABEL = {
  submitted: 'Submitted',
  in_review: 'In Review',
  overturned: 'Overturned (Reinstated)',
  upheld: 'Upheld (Rejected)',
};

export const DISPUTE_STATUS_LABEL = {
  open: 'Open',
  in_review: 'In Mediation',
  awaiting_info: 'Awaiting Info',
  resolved: 'Resolved',
};
export const DISPUTE_OUTCOME_LABEL = {
  claimant_favoured: 'Claimant favoured',
  respondent_favoured: 'Respondent favoured',
  split: 'Split decision',
  withdrawn: 'Withdrawn',
};
export const DISPUTE_CONTEXT_LABEL = {
  offer: 'Job offer',
  hire: 'Hire',
  mentorship: 'Mentorship',
  deliverable: 'Mentorship deliverable',
};

/** "NexusAI Corp" for a dispute party; deleted parties have no name. */
export const partyName = (party) => (party ? party.name || 'Deleted party' : '—');

/** "₹85,000" / "$1,200.50"; amounts arrive as decimal strings. */
export function fmtMoney(amount, currency = 'INR') {
  if (amount === null || amount === undefined || amount === '') return '—';
  const n = Number(amount);
  if (!Number.isFinite(n)) return String(amount);
  try {
    return n.toLocaleString('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 });
  } catch {
    return `${currency} ${n.toLocaleString('en-IN')}`;
  }
}

export const THREAT_LABEL = {
  synthetic_identity: 'Synthetic Identity Ring',
  account_takeover: 'Account Takeover',
  credential_stuffing: 'Credential Stuffing',
  forged_document: 'Forged Document',
  payment_fraud: 'Payment Fraud',
  fake_funding: 'Fake Funding Claim',
  scam_job: 'Scam Job Listing',
  referral_abuse: 'Referral Abuse',
  location_spoofing: 'Location Spoofing',
  other: 'Other',
};
export const threatLabel = (t) => THREAT_LABEL[t] || (t ? String(t).replace(/_/g, ' ') : '—');

/** policy_action values (automated actions and policy enforcement). */
export const POLICY_ACTION_LABEL = {
  allow: 'Allow',
  flag: 'Flag for review',
  hide: 'Hide',
  remove: 'Remove',
  restrict: 'Restrict',
  suspend: 'Suspend',
  escalate: 'Escalate',
};
export const policyActionLabel = (a) => POLICY_ACTION_LABEL[a] || (a ? String(a).replace(/_/g, ' ') : '—');

/** Fraud detection state: open / in review / confirmed / false positive. */
export function detectionState(d) {
  if (!d) return 'open';
  if (d.status === 'resolved') return d.outcome === 'confirmed' ? 'confirmed' : 'false_positive';
  return d.status;
}
export const DETECTION_STATE_LABEL = {
  open: 'Open',
  in_review: 'In Review',
  confirmed: 'Confirmed',
  false_positive: 'False positive',
};

export const ALERT_TYPE_LABEL = {
  refresh_token_reuse: 'Refresh token reused',
  admin_refresh_token_reuse: 'Admin refresh token reused',
  brute_force: 'Brute-force sign-in',
  impossible_travel: 'Impossible travel',
  other: 'Other',
};
export const ALERT_STATUS_LABEL = {
  open: 'Open',
  acknowledged: 'Acknowledged',
  resolved: 'Resolved',
  false_positive: 'False positive',
};
