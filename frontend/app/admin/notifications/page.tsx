'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import RoleGuard from '@/components/role-guard';
import { useAdminAuth } from '@/lib/auth-context';
import { ADMIN_NOTIFICATIONS_EVENT, adminNotificationTabs } from '@/lib/admin-notifications';
import { api, ApiError } from '@/lib/api/client';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  SkeletonRow,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { ago } from '../moderation/format';
import { fmtCount, fmtDateTime } from '../users/format';
import { AdminNotificationsSkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

type NotificationsPayload = Awaited<ReturnType<typeof api.admin.insights.notifications>>;

function NotificationsView({ initialTab = 'all' }: { initialTab?: string }) {
  const adminAuth = useAdminAuth() as unknown as {
    hasLevel?: (level: string) => boolean;
  } | null;
  const hasLevel = useCallback(
    (level: string) => adminAuth?.hasLevel?.(level) ?? false,
    [adminAuth]
  );
  const { toast } = useToast();

  const [activeTab, setActiveTab] = useState(initialTab);
  const [state, setState] = useState<{
    data: NotificationsPayload | null;
    error: string;
    loading: boolean;
  }>({ data: null, error: '', loading: true });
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
        if ((err as { name?: string })?.name !== 'AbortError') {
          setState((s) => ({
            ...s,
            error: err instanceof ApiError ? err.message : 'Could not load notifications.',
            loading: false,
          }));
        }
      });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    const onUpdate = () => setReload((k) => k + 1);
    window.addEventListener(ADMIN_NOTIFICATIONS_EVENT, onUpdate);
    return () => window.removeEventListener(ADMIN_NOTIFICATIONS_EVENT, onUpdate);
  }, []);

  useEffect(() => {
    if (!manualSync || state.loading) return;
    setManualSync(false);
    if (!state.error) toast({ title: 'Notifications refreshed' });
  }, [manualSync, state.loading, state.error, toast]);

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
      toast({ title: 'Marked all notifications as read' });
    } catch (err) {
      setMarkError(err instanceof ApiError ? err.message : 'Could not mark notifications read.');
    } finally {
      setMarking(false);
    }
  };

  const data = state.data;
  const rawTabs = adminNotificationTabs(hasLevel, data?.counts) as Array<{
    key: string;
    label: string;
    count?: number;
  }>;
  const tabKeys = rawTabs.map((t) => t.key);
  const currentTab = tabKeys.includes(activeTab) ? activeTab : 'all';
  const now = data ? new Date(data.generated_at).getTime() : Date.now();

  const filtered = useMemo(() => {
    const items = data?.items ?? [];
    if (currentTab === 'all') return items;
    return items.filter((n) => n.category === currentTab);
  }, [currentTab, data]);

  if (!data && state.loading) {
    return <AdminNotificationsSkeletonContent />;
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[{ label: 'Operations' }, { label: 'Notifications' }]}
        title="Notifications & System Broadcasts"
        subtitle="Critical security alerts, dual-authorization requests, queue SLA warnings, and scheduled platform announcements."
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link href="/notifications?role=admin" style={{ textDecoration: 'none' }}>
              <Button variant="light">
                <Icon name="notifications" size={16} />
                Unified Hub
              </Button>
            </Link>
            <Button variant="light" onClick={handleRefresh} disabled={state.loading}>
              <Icon name="activity" size={16} />
              {state.loading && data ? 'Syncing…' : 'Sync'}
            </Button>
            <Button
              variant="primary"
              onClick={handleMarkAllRead}
              loading={marking}
              disabled={!data || data.unread === 0}
              title={data?.read_at ? `Last marked read ${fmtDateTime(data.read_at)}` : 'Mark all read'}
            >
              <Icon name="done" size={16} />
              {marking ? 'Marking…' : 'Mark All Read'}
            </Button>
          </div>
        }
      />

      <FilterChips
        ariaLabel="Notification categories"
        value={currentTab}
        onChange={setActiveTab}
        options={rawTabs.map((t) => ({ value: t.key, label: t.label, count: t.count }))}
      />

      {markError && (
        <Banner action={<Button variant="sm" onClick={handleMarkAllRead}>Retry</Button>}>
          <strong>Could not mark notifications read:</strong> {markError}
        </Banner>
      )}

      {state.error ? (
        <Banner action={<Button variant="sm" onClick={handleRefresh}>Retry</Button>}>
          <strong>Could not load notifications:</strong> {state.error}
        </Banner>
      ) : !data ? (
        <Card>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </Card>
      ) : filtered.length === 0 ? (
        <Card>
          <EmptyState
            icon="notifications"
            title="Nothing needs your attention here"
            description="Items appear when a queue nears its SLA, an alert fires, or something waits for your approval. Tabs switched off in your notification settings stay empty."
            actionLabel={currentTab !== 'all' ? 'View all notifications' : 'Sync now'}
            onAction={currentTab !== 'all' ? () => setActiveTab('all') : handleRefresh}
          />
        </Card>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 920 }}>
          {filtered.map((n) => (
            <Card key={n.key} variant={n.unread ? 'soft' : 'default'}>
              <div
                style={{
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 14,
                  flexWrap: 'wrap',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flex: '1 1 320px', minWidth: 0 }}>
                  <div
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 'var(--fm-r-sm)',
                      background: n.severity === 'critical' ? 'var(--fm-amber-bg)' : 'var(--fm-surface)',
                      color: n.severity === 'critical' ? 'var(--fm-amber-ink)' : 'var(--fm-green)',
                      border: '1px solid var(--fm-border)',
                      display: 'grid',
                      placeItems: 'center',
                      flexShrink: 0,
                    }}
                  >
                    <Icon name={n.severity === 'critical' ? 'warning' : 'notifications'} size={18} />
                  </div>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span style={{ fontWeight: 700, fontSize: 14 }}>{n.title}</span>
                      {n.count > 1 && <Badge variant="neutral">{fmtCount(n.count)}</Badge>}
                      {n.unread && <Badge variant="warn">Unread</Badge>}
                    </div>
                    <p style={{ margin: '4px 0 6px', fontSize: 13, color: 'var(--fm-ink)', lineHeight: 1.5 }}>
                      {n.detail}
                    </p>
                    <span style={{ fontSize: 12, color: 'var(--fm-muted)' }} title={fmtDateTime(n.occurred_at)}>
                      {ago(n.occurred_at, now)}
                    </span>
                  </div>
                </div>

                <Link href={n.link} style={{ textDecoration: 'none', flexShrink: 0 }}>
                  <Button variant="sm">
                    Take Action
                    <Icon name="next" size={14} />
                  </Button>
                </Link>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

export default function AdminNotificationsPage() {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <ToastProvider>
        <AppShell role="admin">
          <Suspense fallback={<AdminNotificationsSkeletonContent />}>
            <NotificationsView />
          </Suspense>
        </AppShell>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
