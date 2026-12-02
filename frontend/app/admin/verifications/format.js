/**
 * Display helpers shared by the Step 15d pages (/admin/verifications,
 * /admin/verifications/[type]/[id], /admin/verifications/expiring) and the
 * verification tab of /employer/trust. Labels only: every value shown comes
 * from the API.
 */
export const TYPE_LABEL = {
  identity: 'Identity',
  company: 'Company / Entity',
  founder: 'Founder',
  investor: 'Accredited Investor',
  kyc: 'Full KYC',
  mentor: 'Mentor Credentials',
  dpiit: 'DPIIT Recognition',
};

// The API's queue tabs (derived server-side from type and organization type).
export const CATEGORY_LABEL = {
  startup: 'Startup',
  mentor: 'Mentor',
  investor: 'Investor',
  employer: 'Employer',
};

// Fixed per-type check templates (backend CHECK_TEMPLATES).
export const CHECK_LABEL = {
  id_document: 'Government ID Document',
  name_match: 'Name Matches the Account',
  sanctions_screen: 'Global Sanctions & AML Watchlist',
  address_proof: 'Proof of Address',
  pan_check: 'PAN Status Check',
  founder_role_proof: 'Proof of Founder Role',
  credentials_proof: 'Professional Credentials',
  professional_reference: 'Professional Reference',
  accreditation_proof: 'Accredited Investor Proof',
  source_of_funds: 'Source of Funds',
  registry_record: 'Corporate Registry Record (MCA / RoC)',
  tax_registration: 'Tax Registration (PAN / GSTIN)',
  authorised_signatory: 'Authorised Signatory',
  domain_email: 'Company Domain & Business Email',
  dpiit_certificate: 'DPIIT Recognition Certificate',
};

export const RISK_LABEL = { low: 'Low Risk', medium: 'Medium Risk', high: 'High Risk', critical: 'Critical Risk' };

export const typeLabel = (t) => TYPE_LABEL[t] || (t ? String(t).replace(/_/g, ' ') : '—');
export const checkLabel = (c) => CHECK_LABEL[c] || (c ? String(c).replace(/_/g, ' ') : '—');
export const roleTypeLabel = (item) =>
  item?.category ? CATEGORY_LABEL[item.category] : item?.subject_kind === 'organization' ? 'Organization' : 'User';

/** "VER-1A2B3C4D": the first 8 characters of the request UUID. */
export const caseId = (id) => (id ? `VER-${String(id).slice(0, 8).toUpperCase()}` : '—');

/** StatChip status for a check result. */
export const resultChip = (result) =>
  ({ passed: 'verified', failed: 'failed', pending: 'pending', skipped: 'unknown' })[result] || 'unknown';

/** StatChip status for a request status. */
export const statusChip = (status) =>
  ({ pending: 'pending', verified: 'verified', rejected: 'failed', expired: 'expired', revoked: 'blocked' })[status] ||
  'unknown';

export function checksSummary(item) {
  if (!item || !item.checks_total) return '—';
  const parts = [`${item.checks_passed}/${item.checks_total} passed`];
  if (item.checks_failed) parts.push(`${item.checks_failed} failed`);
  if (item.checks_pending) parts.push(`${item.checks_pending} open`);
  return parts.join(' • ');
}

function hoursText(ms) {
  const h = Math.floor(Math.abs(ms) / 3_600_000);
  const m = Math.floor((Math.abs(ms) % 3_600_000) / 60_000);
  if (h >= 48) return `${Math.floor(h / 24)}d ${h % 24}h`;
  return h ? `${h}h ${m}m` : `${m}m`;
}

/** SLA clock from `sla_due_at` (only meaningful while pending). */
export function slaText(item, now = Date.now()) {
  if (!item || item.status !== 'pending' || !item.sla_due_at) return { text: '—', breached: false };
  const diff = new Date(item.sla_due_at).getTime() - now;
  if (item.sla_breached || diff < 0) return { text: `Breached (overdue by ${hoursText(diff)})`, breached: true };
  return { text: `${hoursText(diff)} remaining`, breached: false };
}

/** "in 10 days" / "today" from `expires_at`. */
export function expiresIn(value, now = Date.now()) {
  if (!value) return '—';
  const days = Math.ceil((new Date(value).getTime() - now) / 86_400_000);
  if (days <= 0) return 'Today';
  return days === 1 ? '1 day' : `${days} days`;
}

export function fmtBytes(n) {
  if (typeof n !== 'number') return null;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
