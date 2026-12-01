/**
 * Display helpers shared by the Step 15c pages (/admin/users,
 * /admin/users/[userId], /admin/organizations/[orgId]).
 */
export const NO_BILLING = 'Available with billing';

export const shortId = (id) => (id ? String(id).slice(0, 8).toUpperCase() : '—');
export const fmtCount = (n) => (typeof n === 'number' ? n.toLocaleString('en-IN') : '—');
export const fmtDateTime = (value) =>
  value
    ? new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
    : '—';
export const fmtDate = (value) =>
  value ? new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium' }) : '—';
export const roleLabel = (r) => (r === 'jobseeker' ? 'job seeker' : r);
export const label = (value) => (value ? String(value).replace(/_/g, ' ') : '—');
