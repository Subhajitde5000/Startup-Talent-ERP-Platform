'use client';

/**
 * /admin/notifications (Step 15q). Items come from GET /admin/notifications:
 * one item per source and state with a count (no personal data), limited to
 * what the caller's level may act on and to the tabs left on in their 15l
 * settings. "Mark All Read" stores the caller's own read time on the server
 * (POST /admin/notifications/read-all); an item turns unread again when its
 * source changes afterwards.
 */
import React, { useState, useEffect, useMemo, useCallback } from 'react';
import Link from 'next/link';
import {
  Bell,
  RefreshCcw,
  AlertTriangle,
  ArrowRight,
  Check,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { ADMIN_NOTIFICATIONS_EVENT, adminNotificationTabs } from '@/lib/admin-notifications';
import { Btn, TabBar, toast } from '@/components/admin-ui';
import { ago } from '../moderation/format';
import { fmtCount, fmtDateTime } from '../users/format';

export default function AdminNotificationsPage({ initialTab = 'all' }) {
  return (
    <RoleGuard adminLevel="analyst">
      <NotificationsView initialTab={initialTab} />
    </RoleGuard>
  );
}

function NotificationsView({ initialTab }) {
  const { hasLevel } = useAdminAuth();
  const [activeTab, setActiveTab] = useState(initialTab);
  const [state, setState] = useState({ data: null, error: '', loading: true });
  const [reload, setReload] = useState(0);
  const [manualSync, setManualSync] = useState(false);
  const [marking, setMarking] = useState(false);
  const [markError, setMarkError] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    setState((s) => ({ ...s, error: '', loading: true }));
    api.admin.insights
      .notifications(undefined, controller.signal)
      .then((data) => setState({ data, error: '', loading: false }))
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setState((s) => ({ ...s, error: err?.message || 'Could not load notifications.', loading: false }));
        }
      });
    return () => controller.abort();
  }, [reload]);

  // The header bell marks all read too: reload when it does.
  useEffect(() => {
    const onUpdate = () => setReload((k) => k + 1);
    window.addEventListener(ADMIN_NOTIFICATIONS_EVENT, onUpdate);
    return () => window.removeEventListener(ADMIN_NOTIFICATIONS_EVENT, onUpdate);
  }, []);

  useEffect(() => {
    if (!manualSync || state.loading) return;
    setManualSync(false);
    if (!state.error) toast('Notifications refreshed');
  }, [manualSync, state.loading, state.error]);

  const handleRefresh = useCallback(() => {
    setManualSync(true);
    setReload((k) => k + 1);
  }, []);

  const handleMarkAllRead = async () => {
    setMarking(true);
    setMarkError('');
    try {
      const data = await api.admin.insights.markAllRead();
      setState({ data, error: '', loading: false });
      window.dispatchEvent(new Event(ADMIN_NOTIFICATIONS_EVENT));
      toast('Marked all notifications as read');
    } catch (err) {
      setMarkError(err?.message || 'Could not mark notifications read.');
    } finally {
      setMarking(false);
    }
  };

  const data = state.data;
  const notificationTabs = adminNotificationTabs(hasLevel, data?.counts);
  const tabKeys = notificationTabs.map((t) => t.key);
  const currentTab = tabKeys.includes(activeTab) ? activeTab : 'all';
  const now = data ? new Date(data.generated_at).getTime() : Date.now();

  const filtered = useMemo(() => {
    const items = data?.items ?? [];
    if (currentTab === 'all') return items;
    return items.filter((n) => n.category === currentTab);
  }, [currentTab, data]);

  return (
    <AdminShell active="Notifications" onRefresh={handleRefresh}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6 border-b border-[#E5E1D8] pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">Notifications & System Broadcasts</h1>
          <p className="text-xs text-[#4A5568] mt-1 max-w-2xl">
            Critical security alerts, dual-authorization requests, queue SLA warnings, and scheduled platform announcements.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link
            href="/notifications?role=admin"
            className="flex items-center gap-1.5 rounded-lg border border-[#B8955A] bg-[#B8955A]/10 px-3 py-1.5 text-xs font-semibold text-[#8C6D37] hover:bg-[#B8955A]/20 transition"
          >
            <Bell size={13} />
            <span>Unified Hub</span>
          </Link>
          <Btn small secondary icon={RefreshCcw} onClick={handleRefresh} disabled={state.loading} title="Sync notifications">
            {state.loading && data ? 'Syncing...' : 'Sync'}
          </Btn>
          <Btn
            small
            onClick={handleMarkAllRead}
            icon={Check}
            disabled={marking || !data || data.unread === 0}
            title={data?.read_at ? `Last marked read ${fmtDateTime(data.read_at)}` : 'Mark all read'}
          >
            {marking ? 'Marking...' : 'Mark All Read'}
          </Btn>
        </div>
      </div>

      {/* Tabs */}
      <TabBar active={currentTab} onChange={setActiveTab} tabs={notificationTabs} />

      {markError && (
        <div className="mb-4 max-w-3xl">
          <ErrorBlock message={markError} onRetry={handleMarkAllRead} title="Could not mark notifications read" />
        </div>
      )}

      {/* Notifications List */}
      <div className="space-y-2.5 max-w-3xl">
        {!data && state.loading && <LoadingBlock label="Loading notifications" rows={3} />}
        {state.error && (
          <ErrorBlock message={state.error} onRetry={handleRefresh} title="Could not load notifications" />
        )}
        {data && filtered.length === 0 && (
          <EmptyBlock
            title="Nothing needs your attention here"
            hint="Items appear when a queue nears its SLA, an alert fires or something waits for your approval. Tabs switched off in your notification settings stay empty."
          />
        )}
        {filtered.map((n) => (
          <div
            key={n.key}
            className={`flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 rounded-xl border p-4 transition shadow-xs ${
              n.unread ? 'bg-white border-[#B8955A]/50' : 'bg-[#FAF8F4] border-[#E5E1D8]'
            }`}
          >
            <div className="flex items-start gap-3">
              <div
                className={`p-2 rounded-lg shrink-0 mt-0.5 ${
                  n.severity === 'critical'
                    ? 'bg-rose-50 text-rose-700'
                    : n.severity === 'medium'
                    ? 'bg-amber-50 text-amber-700'
                    : 'bg-blue-50 text-blue-700'
                }`}
              >
                {n.severity === 'critical' ? (
                  <AlertTriangle size={16} />
                ) : (
                  <Bell size={16} />
                )}
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-xs text-[#0F1B2D]">{n.title}</span>
                  {n.count > 1 && (
                    <span className="rounded-full bg-[#FAF8F4] border border-[#E5E1D8] px-1.5 text-[10px] text-[#4A5568]">
                      {fmtCount(n.count)}
                    </span>
                  )}
                  {n.unread && (
                    <span className="h-2 w-2 rounded-full bg-[#B8955A]" />
                  )}
                </div>
                <p className="text-xs text-[#4A5568] mt-1 leading-relaxed">{n.detail}</p>
                <span className="text-[11px] text-[#A0A7B4] mt-1.5 block" title={fmtDateTime(n.occurred_at)}>
                  {ago(n.occurred_at, now)}
                </span>
              </div>
            </div>
            <Link
              href={n.link}
              className="inline-flex items-center gap-1 text-xs font-semibold text-[#B8955A] hover:underline shrink-0 self-end sm:self-center"
            >
              <span>Take Action</span>
              <ArrowRight size={13} />
            </Link>
          </div>
        ))}
      </div>
    </AdminShell>
  );
}

export { AdminNotificationsPage };
