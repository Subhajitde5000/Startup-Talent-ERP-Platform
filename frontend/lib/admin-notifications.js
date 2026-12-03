/**
 * Admin notification tabs (Step 15q), shared by /admin/notifications and
 * the admin header bell. Items and counts come from GET /admin/notifications;
 * this file only names the tabs and the lowest level that can receive each
 * one (mirrors "Who sees what" in backend/ADMIN_INSIGHTS.md), so a level
 * never sees a tab that is always empty for it.
 */

export const ADMIN_NOTIFICATION_TABS = [
  { key: 'all', label: 'All Notifications', level: 'analyst' },
  { key: 'approvals', label: 'Approvals Needed', level: 'manager' },
  { key: 'security', label: 'Security & Access', level: 'support' },
  { key: 'queues', label: 'Queues & SLAs', level: 'support' },
  { key: 'compliance', label: 'Compliance & Incidents', level: 'analyst' },
  { key: 'system', label: 'System & Maintenance', level: 'analyst' },
];

/** Fired on window after "Mark all read" so the bell and the page agree. */
export const ADMIN_NOTIFICATIONS_EVENT = 'forma:admin-notifications-updated';

/** Tabs for the signed-in level, with counts from the API's `counts`. */
export function adminNotificationTabs(hasLevel, counts) {
  return ADMIN_NOTIFICATION_TABS.filter((t) => hasLevel(t.level)).map((t) => ({
    key: t.key,
    label: t.label,
    count: counts ? counts[t.key] ?? 0 : undefined,
  }));
}
