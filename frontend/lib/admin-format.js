/**
 * Display helpers for the admin console session (Step 15a): one place for
 * the operator's monogram, level label and date formatting, shared by the
 * admin header, sidebar and profile pages.
 */
import { ADMIN_LEVEL_LABEL, ADMIN_LEVEL_RANK } from '@/lib/auth-context';

/** The saved monogram, else initials from the display name. */
export function adminInitials(admin) {
  if (!admin) return '';
  if (admin.avatar_initials) return admin.avatar_initials.toUpperCase();
  const parts = (admin.display_name || admin.email || '').trim().split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map((p) => p[0]).join('').toUpperCase();
}

export function adminLevelLabel(level) {
  return ADMIN_LEVEL_LABEL[level] || level || '';
}

/** "Clearance level 4 of 4" from the permission level rank. */
export function adminClearance(level) {
  const rank = ADMIN_LEVEL_RANK[level];
  if (rank === undefined) return '';
  return `Clearance level ${rank + 1} of ${Object.keys(ADMIN_LEVEL_RANK).length}`;
}

export function formatAdminDateTime(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
}

export function formatAdminDate(value) {
  if (!value) return '—';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-IN', { dateStyle: 'medium' });
}

/** Short, copyable form of the admin's UUID for the profile header. */
export function shortAdminId(id) {
  return id ? String(id).split('-')[0].toUpperCase() : '—';
}

/**
 * Rough device + browser names from a User-Agent string, for the sessions
 * table. Best effort only: unknown agents fall back to "Unknown".
 */
export function describeUserAgent(ua) {
  const s = ua || '';
  let device = 'Unknown device';
  if (/iPhone/i.test(s)) device = 'iPhone';
  else if (/iPad/i.test(s)) device = 'iPad';
  else if (/Android/i.test(s)) device = 'Android';
  else if (/Macintosh|Mac OS X/i.test(s)) device = 'Mac';
  else if (/Windows/i.test(s)) device = 'Windows PC';
  else if (/Linux/i.test(s)) device = 'Linux';
  else if (/curl|python|httpx|node/i.test(s)) device = 'Script / CLI';

  let browser = 'Unknown browser';
  const match = (re, name) => {
    const m = s.match(re);
    return m ? `${name} ${m[1].split('.')[0]}` : null;
  };
  browser =
    match(/Edg\/([\d.]+)/, 'Edge') ||
    match(/OPR\/([\d.]+)/, 'Opera') ||
    match(/Firefox\/([\d.]+)/, 'Firefox') ||
    match(/Chrome\/([\d.]+)/, 'Chrome') ||
    (/Safari\//.test(s) ? match(/Version\/([\d.]+)/, 'Safari') : null) ||
    (s ? s.split(/[\s/]/)[0] || browser : browser);
  return { device, browser };
}

/** "Active now", "12m ago", "3h ago", "2d ago". */
export function relativeAdminTime(value) {
  if (!value) return '—';
  const then = new Date(value).getTime();
  if (Number.isNaN(then)) return '—';
  const minutes = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (minutes < 2) return 'Active now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}
