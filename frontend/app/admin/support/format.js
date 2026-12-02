/**
 * Step 15h: display helpers shared by /admin/support and
 * /admin/support/[ticketId]. Every value they format comes from
 * /admin/support/tickets; nothing here invents data.
 */

export const STATUS_LABEL = {
  new: 'New',
  open: 'Open',
  pending: 'Waiting for requester',
  on_hold: 'On hold',
  escalated: 'Escalated',
  resolved: 'Resolved',
  closed: 'Closed',
};

/** Statuses an agent may move a ticket to (the server rejects the rest with 409). */
export const STATUS_CHOICES = ['open', 'pending', 'on_hold', 'escalated', 'resolved', 'closed'];

export const PRIORITIES = ['urgent', 'high', 'normal', 'low'];

export const SLA_LABEL = {
  on_track: 'On track',
  at_risk: 'At risk',
  breached: 'Breached',
  met: 'Met',
  paused: 'Paused',
};

export const CHANNEL_LABEL = { in_app: 'In app', email: 'Email', phone: 'Phone', chat: 'Chat', social: 'Social' };

export const statusLabel = (s) => STATUS_LABEL[s] || (s ? String(s).replace(/_/g, ' ') : '—');
export const slaLabel = (s) => (s ? SLA_LABEL[s] || String(s).replace(/_/g, ' ') : '—');
export const channelLabel = (c) => CHANNEL_LABEL[c] || (c ? String(c).replace(/_/g, ' ') : '—');
export const roleText = (r) => (r === 'jobseeker' ? 'job seeker' : r || 'user');

/** Pill tones (./pill.jsx) for a ticket's status and priority. */
export const statusTone = (s) =>
  s === 'escalated' ? 'critical' : s === 'resolved' || s === 'closed' ? 'ok' : s === 'new' || s === 'open' ? 'info' : 'warn';
export const priorityTone = (p) => (p === 'urgent' ? 'critical' : p === 'high' ? 'warn' : 'muted');

export const slaClass = (s) =>
  s === 'breached' ? 'text-rose-700' : s === 'at_risk' ? 'text-amber-700' : s ? 'text-emerald-700' : 'text-[#A0A7B4]';

/** "18m" / "2.5h" / "—" for the 30-day average first response. */
export function fmtHours(hours) {
  if (typeof hours !== 'number') return '—';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  return `${hours < 10 ? hours.toFixed(1) : Math.round(hours)}h`;
}

/** Time left (or overdue) until the first-response target. */
export function slaDue(sla, now = Date.now()) {
  if (!sla?.target_at || sla.state === 'met' || sla.state === 'paused') return '';
  const mins = Math.round((new Date(sla.target_at).getTime() - now) / 60000);
  const abs = Math.abs(mins);
  const text = abs < 60 ? `${abs}m` : abs < 2880 ? `${Math.round(abs / 60)}h` : `${Math.round(abs / 1440)}d`;
  return mins >= 0 ? `${text} left` : `${text} over`;
}

/** Canned reply texts for the detail page. They only fill the reply box. */
export const MACROS = [
  {
    key: 'more-info',
    label: 'Request more info',
    body: 'Thanks for reaching out. Could you share a few more details (the steps you took, what you expected and what happened) so we can look into this?',
  },
  {
    key: 'resolved',
    label: 'Confirm resolution',
    body: 'We have made the change on our side. Please check again and reply here if anything still looks wrong.',
  },
];
