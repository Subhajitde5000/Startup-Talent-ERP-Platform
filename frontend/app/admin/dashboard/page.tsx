'use client';

/**
 * /admin/dashboard — Everything comes from GET /admin/dashboard:
 * totals, queue cards, the caller's next tasks (support and above), the
 * alert strip (critical and medium notifications), the member role split,
 * 15m service health and the audit feed (platform-wide for managers and
 * above, own actions otherwise). Processed volume has no source before
 * Step 14 and shows "—". Alerts clear when their records are handled in
 * their queue, so the strip links there instead of dismissing locally.
 */
import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  Drawer,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  ProgressBar,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import RoleGuard from '@/components/role-guard';
import {
  api,
  type AdminDashboard,
  type AdminNotification,
  type AdminQueueCard,
} from '@/lib/api/client';
import type { IconName } from '@/lib/icons';
import { useAdminAuth } from '@/lib/auth-context';
import { ago } from '../moderation/format';
import { NO_BILLING, fmtCount, fmtDateTime, label, shortId } from '../users/format';
import { AdminDashboardSkeletonContent } from './loading';

interface QueueMeta {
  key: string;
  label: string;
  icon: IconName;
}

const QUEUE_CARDS: QueueMeta[] = [
  { key: 'verifications_startup', label: 'Startup KYC Review', icon: 'startupProfile' },
  { key: 'verifications_mentor', label: 'Mentor Accreditation', icon: 'hires' },
  { key: 'verifications_investor', label: 'Investor Accreditation', icon: 'candidates' },
  { key: 'verifications_employer', label: 'Employer Business KYC', icon: 'hiring' },
  { key: 'verifications_other', label: 'Identity & KYC Checks', icon: 'trust' },
  { key: 'moderation', label: 'Trust & Safety Reports', icon: 'moderation' },
  { key: 'support', label: 'Support Desk Tickets', icon: 'message' },
  { key: 'data_requests', label: 'Statutory Data Requests', icon: 'policies' },
];

const ROLE_LABELS: Record<string, string> = {
  jobseeker: 'Job Seekers & Candidates',
  startup: 'Startup Founders',
  investor: 'Investors & Syndicates',
  mentor: 'Verified Mentors',
  employer: 'Employers & Enterprise Teams',
};

const SEVERITY_LABEL: Record<string, string> = {
  critical: 'Sev 1 Critical',
  medium: 'Sev 2 Medium',
  low: 'Sev 3 Notice',
};

const CATEGORY_LABEL: Record<string, string> = {
  approvals: 'Approvals',
  security: 'Security & Access',
  queues: 'Queues & SLAs',
  compliance: 'Compliance & Incidents',
  system: 'System & Maintenance',
};

const ACTOR_ROLE_LABEL: Record<string, string> = {
  admin: 'Admin',
  user: 'User',
  system: 'System',
  anonymous: 'Anonymous',
};

function actorRoleLabel(r: string | null | undefined): string {
  if (!r) return '—';
  return ACTOR_ROLE_LABEL[r] || r;
}

function span(ms: number): string {
  const abs = Math.abs(ms);
  const h = Math.floor(abs / 3_600_000);
  const m = Math.floor((abs % 3_600_000) / 60_000);
  if (h >= 48) return `${Math.floor(h / 24)}d ${h % 24}h`;
  return h ? `${h}h ${m}m` : `${m}m`;
}

function since(value: string | null | undefined, now = Date.now()): string {
  return value ? span(now - new Date(value).getTime()) : '—';
}

function hoursText(h: number | null | undefined): string {
  return h === null || h === undefined
    ? '—'
    : `${Number(h).toLocaleString('en-IN', { maximumFractionDigits: 1 })}h`;
}

function dueText(dueAt: string | null | undefined, now = Date.now()) {
  if (!dueAt) return null;
  const diff = new Date(dueAt).getTime() - now;
  return diff < 0
    ? { text: `Overdue by ${span(diff)}`, overdue: true }
    : { text: `${span(diff)} remaining`, overdue: false };
}

function windowUsedPct(card: AdminQueueCard, now = Date.now()): number {
  if (!card.next_due_at || !card.target_hours) return 0;
  const left = new Date(card.next_due_at).getTime() - now;
  const used = 1 - left / (card.target_hours * 3_600_000);
  return Math.round(Math.min(1, Math.max(0, used)) * 100);
}

function actionText(action: string | null | undefined): string {
  if (!action) return '—';
  const s = String(action).replace(/[._]/g, ' ');
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? '' : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function downloadCsv(filename: string, rows: unknown[][]): void {
  const blob = new Blob([rows.map((r) => r.map(csvCell).join(',')).join('\n')], {
    type: 'text/csv',
  });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 0);
}

function pct(v: number | string | null | undefined): string {
  if (v === null || v === undefined || v === '') return '—';
  const num = typeof v === 'number' ? v : Number(v);
  if (Number.isNaN(num)) return String(v);
  return `${num.toLocaleString('en-IN', { maximumFractionDigits: 2 })}%`;
}

function istTime(value: string | null | undefined): string {
  return value
    ? new Date(value).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })
    : '--:--:--';
}

function queueSub(q: AdminQueueCard, now: number): string {
  if (!q.count) return 'Queue clear';
  const parts: string[] = [];
  if (q.breached) parts.push(`${fmtCount(q.breached)} past SLA`);
  else if (q.at_risk) parts.push(`${fmtCount(q.at_risk)} near SLA`);
  if (q.oldest_waiting_since) {
    parts.push(
      `Oldest: ${since(q.oldest_waiting_since, now)}${
        q.target_hours ? ` (Target: ${hoursText(q.target_hours)})` : ''
      }`,
    );
  }
  return parts.join(' · ') || `${fmtCount(q.count)} open`;
}

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

function DashboardView() {
  const adminAuth = useAdminAuth() as unknown as {
    admin?: { name?: string | null; email?: string | null } | null;
    hasLevel?: (level: string) => boolean;
  } | null;
  const admin = adminAuth?.admin ?? null;
  const canOpenAudit = adminAuth?.hasLevel ? adminAuth.hasLevel('manager') : false;
  const { toast } = useToast();

  const [state, setState] = useState<{
    data: AdminDashboard | null;
    error: string;
    loading: boolean;
  }>({ data: null, error: '', loading: true });
  const [reload, setReload] = useState(0);
  const [manualSync, setManualSync] = useState(false);
  const [alertFilter, setAlertFilter] = useState('all');
  const [auditFilter, setAuditFilter] = useState('all');
  const [selectedAlert, setSelectedAlert] = useState<AdminNotification | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [nextIndex, setNextIndex] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState((s) => ({ ...s, error: '', loading: true }));
    api.admin.insights
      .dashboard(controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setState({ data, error: '', loading: false });
          setNextIndex(0);
        }
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; message?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) {
          setState((s) => ({
            ...s,
            error: e?.message || 'Could not load the dashboard.',
            loading: false,
          }));
        }
      });
    return () => controller.abort();
  }, [reload]);

  useEffect(() => {
    if (!manualSync || state.loading) return;
    setManualSync(false);
    if (!state.error) {
      toast({ title: 'Dashboard refreshed' });
    }
  }, [manualSync, state.loading, state.error, toast]);

  const handleRefresh = useCallback(() => {
    setManualSync(true);
    setReload((k) => k + 1);
  }, []);

  const data = state.data;
  const refreshing = state.loading && Boolean(data);
  const now = data ? new Date(data.generated_at).getTime() : Date.now();
  const lastUpdated = istTime(data?.generated_at);
  const alerts = useMemo(() => data?.alerts ?? [], [data]);

  const queues = useMemo(() => {
    const byKey = Object.fromEntries((data?.queues ?? []).map((q) => [q.key, q]));
    return QUEUE_CARDS.filter((c) => byKey[c.key]).map((c) => ({ ...c, ...byKey[c.key] }));
  }, [data]);

  const nextUpList = data?.next_up ?? [];
  const nextUpTask = nextUpList[nextIndex] ?? null;
  const nextDue = nextUpTask ? dueText(nextUpTask.due_at, now) : null;
  const roleTotal = (data?.role_distribution ?? []).reduce((n, r) => n + r.count, 0);
  const openServiceAlerts = (data?.services ?? []).reduce((n, s) => n + (s.open_alerts || 0), 0);
  const activity = data?.activity;

  const criticalCount = useMemo(
    () => alerts.filter((a) => a.severity === 'critical').length,
    [alerts],
  );
  const mediumCount = useMemo(
    () => alerts.filter((a) => a.severity === 'medium').length,
    [alerts],
  );

  const filteredAlerts = useMemo(
    () =>
      alerts.filter((a) => {
        if (alertFilter === 'critical') return a.severity === 'critical';
        if (alertFilter === 'medium') return a.severity === 'medium';
        return true;
      }),
    [alerts, alertFilter],
  );

  const activityItems = useMemo(() => activity?.items ?? [], [activity]);
  const auditAdminCount = useMemo(
    () => activityItems.filter((a) => a.actor_role !== 'system').length,
    [activityItems],
  );
  const auditSystemCount = useMemo(
    () => activityItems.filter((a) => a.actor_role === 'system').length,
    [activityItems],
  );
  const auditIssueCount = useMemo(
    () => activityItems.filter((a) => a.outcome !== 'success').length,
    [activityItems],
  );
  const filteredActivity = useMemo(
    () =>
      activityItems.filter((a) => {
        if (auditFilter === 'admin') return a.actor_role !== 'system';
        if (auditFilter === 'system') return a.actor_role === 'system';
        if (auditFilter === 'issues') return a.outcome !== 'success';
        return true;
      }),
    [activityItems, auditFilter],
  );

  const maxQueueCount = useMemo(
    () => Math.max(1, ...queues.map((q) => q.count || 0)),
    [queues],
  );

  const handleOpenAlertDrawer = (alertItem: AdminNotification) => {
    setSelectedAlert(alertItem);
    setDrawerOpen(true);
  };

  const handleExport = () => {
    if (!data) return;
    const k = data.kpis;
    downloadCsv(`admin-dashboard-${data.generated_at.slice(0, 10)}.csv`, [
      ['section', 'item', 'value', 'detail'],
      ['kpi', 'platform_users', k.platform_users, ''],
      ['kpi', 'new_users_7d', k.new_users_7d, ''],
      ['kpi', 'open_jobs', k.open_jobs, ''],
      ['kpi', 'verified_employers_hiring', k.verified_employers_hiring, ''],
      ['kpi', 'open_tasks', k.open_tasks, ''],
      ['kpi', 'open_tasks_near_sla', k.open_tasks_near_sla, ''],
      ...data.queues.map((q) => [
        'queue',
        q.key,
        q.count,
        `breached ${q.breached}; at risk ${q.at_risk}`,
      ]),
      ...data.role_distribution.map((r) => ['role', r.role, r.count, `${r.pct}%`]),
      ...data.services.map((s) => [
        'service',
        s.name,
        s.status,
        `SLO ${s.slo_attainment ?? '—'}; p95 ${s.p95_ms ?? '—'}ms`,
      ]),
      ['generated_at', '', data.generated_at, ''],
    ]);
    toast({ title: 'Dashboard snapshot exported as CSV' });
  };

  return (
    <AppShell role="admin" userName={admin?.name || admin?.email || 'Admin'}>
      {!data && state.loading ? (
        <AdminDashboardSkeletonContent />
      ) : !data && !state.loading && state.error ? (
        <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <PageHeader
            breadcrumbs={[{ label: 'Admin' }, { label: 'Dashboard' }]}
            title="Operations Center"
            subtitle="Real-time control pane across Startups, Mentors, Investors, Job Seekers, and Employers."
          />
          <Banner
            action={
              <Button variant="sm" onClick={handleRefresh}>
                Retry
              </Button>
            }
          >
            <strong>Could not load the dashboard.</strong> {state.error}
          </Banner>
        </div>
      ) : (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[{ label: 'Admin' }, { label: 'Dashboard' }]}
          title="Operations Center"
          subtitle={`Live cluster ingress active · ap-south-1 (Mumbai) · Telemetry ${lastUpdated} IST`}
          actions={
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <Button
                variant="ghost"
                loading={refreshing}
                onClick={handleRefresh}
              >
                {!refreshing && <Icon name="activity" size={16} />}
                <span>{refreshing ? 'Syncing…' : 'Sync now'}</span>
              </Button>
              <Button
                variant="dark"
                onClick={handleExport}
                disabled={!data}
              >
                <Icon name="download" size={16} />
                <span>Export CSV</span>
              </Button>
            </div>
          }
        />

        {refreshing && (
          <ProgressBar value={65} aria-label="Refreshing dashboard" />
        )}

        {data && state.error && (
          <Banner
            action={
              <Button variant="sm" onClick={handleRefresh}>
                Retry
              </Button>
            }
          >
            <strong>Could not refresh the dashboard.</strong> {state.error}
          </Banner>
        )}

        {data && (
          <>
            {/* Row 1: Hero Card (Next Task Up) + Cluster Health Summary (2:1) */}
            <div className="fm-row">
              <Card
                variant="hero"
                style={{
                  flex: '2 1 420px',
                  minWidth: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: 16,
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <span className="fm-eyebrow" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <Icon name="readiness" size={14} />
                      Next task up for you
                    </span>
                    {nextDue && (
                      <Badge variant={nextDue.overdue ? 'warn' : 'soft'}>
                        {nextDue.text}
                      </Badge>
                    )}
                    {nextUpTask && (
                      <span style={{ fontSize: 12, opacity: 0.78 }}>
                        #{shortId(nextUpTask.id)}
                      </span>
                    )}
                  </div>

                  {nextUpTask ? (
                    <>
                      <h2
                        className="fm-display"
                        style={{ margin: 0, fontSize: 28, fontWeight: 800, letterSpacing: '-0.025em' }}
                      >
                        {nextUpTask.title}
                      </h2>
                      <p style={{ margin: 0, opacity: 0.88, fontSize: 14 }}>
                        <strong>{nextUpTask.subject || '—'}</strong>
                        {nextUpTask.priority && ` · Priority: ${label(nextUpTask.priority)}`}
                        {nextUpTask.assigned_to_me && ' · Assigned to you'}
                      </p>
                      <div
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          gap: 12,
                          fontSize: 13,
                          opacity: 0.85,
                          paddingTop: 2,
                        }}
                      >
                        <span>In queue: <strong>{since(nextUpTask.waiting_since, now)}</strong></span>
                        <span>·</span>
                        <span>Target SLA: <strong>{hoursText(nextUpTask.target_hours)}</strong></span>
                        <span>·</span>
                        <span>Queue: <strong>{nextUpTask.queue}</strong></span>
                      </div>
                    </>
                  ) : (
                    <>
                      <h2
                        className="fm-display"
                        style={{ margin: 0, fontSize: 28, fontWeight: 800, letterSpacing: '-0.025em' }}
                      >
                        Nothing waiting for you
                      </h2>
                      <p style={{ margin: 0, opacity: 0.88, fontSize: 14 }}>
                        {nextUpList.length
                          ? 'You have skipped every open task in this view. Reset skipped items or sync to refresh.'
                          : 'No open task is assigned to you or waiting unassigned in your queues.'}
                      </p>
                    </>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                  {nextUpTask ? (
                    <>
                      <Link
                        href={nextUpTask.link}
                        className="fm-btn fm-btn--light"
                        style={{ color: 'var(--fm-green-deep)' }}
                      >
                        <span>Start review</span>
                        <Icon name="moderation" size={16} />
                      </Link>
                      <Button
                        variant="ghost"
                        onClick={() => setNextIndex((i) => i + 1)}
                        style={{
                          background: 'rgba(246, 241, 231, 0.12)',
                          borderColor: 'rgba(246, 241, 231, 0.28)',
                          color: 'var(--fm-cream)',
                        }}
                      >
                        Skip for now
                      </Button>
                    </>
                  ) : (
                    <>
                      <Link
                        href="/admin/verifications"
                        className="fm-btn fm-btn--light"
                        style={{ color: 'var(--fm-green-deep)' }}
                      >
                        <Icon name="trust" size={16} />
                        <span>Open verification queues</span>
                      </Link>
                      {nextUpList.length > 0 && (
                        <Button
                          variant="ghost"
                          onClick={() => setNextIndex(0)}
                          style={{
                            background: 'rgba(246, 241, 231, 0.12)',
                            borderColor: 'rgba(246, 241, 231, 0.28)',
                            color: 'var(--fm-cream)',
                          }}
                        >
                          Review skipped ({nextUpList.length})
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </Card>

              <Card
                style={{
                  flex: '1 1 300px',
                  minWidth: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12 }}>
                    <h2 className="fm-card-title" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Icon name="trust" size={18} />
                      <span>Infrastructure telemetry</span>
                    </h2>
                    <Badge variant={openServiceAlerts > 0 ? 'warn' : 'soft'}>
                      {openServiceAlerts === 0
                        ? 'All healthy'
                        : `${fmtCount(openServiceAlerts)} alert${openServiceAlerts === 1 ? '' : 's'}`}
                    </Badge>
                  </div>

                  {data.services.length === 0 ? (
                    <EmptyState
                      icon="system"
                      title="No services registered"
                      description="Services appear here once configured on the System Health page."
                      actionLabel="Open system health"
                      actionHref="/admin/system"
                    />
                  ) : (
                    <div className="fm-list">
                      {data.services.map((svc) => {
                        const sloNum = svc.slo_attainment === null ? 0 : Math.min(100, Math.max(0, Number(svc.slo_attainment) || 0));
                        const isHealthy = svc.status === 'operational';
                        return (
                          <div key={svc.id} className="fm-list__row" style={{ padding: '10px 0', flexDirection: 'column', alignItems: 'stretch', gap: 6 }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                              <div className="fm-list__left">
                                <span style={{ fontWeight: 600 }}>{svc.name}</span>
                                <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                                  {pct(svc.slo_attainment)} SLO · p95:{' '}
                                  {svc.p95_ms === null ? '—' : `${fmtCount(svc.p95_ms)}ms`}
                                </span>
                              </div>
                              <Badge variant={isHealthy ? 'soft' : 'warn'}>
                                {label(svc.status)}
                              </Badge>
                            </div>
                            <div
                              aria-hidden="true"
                              style={{
                                height: 6,
                                borderRadius: 'var(--fm-r-pill)',
                                background: 'var(--fm-track)',
                                overflow: 'hidden',
                              }}
                            >
                              <div
                                style={{
                                  height: '100%',
                                  width: '100%',
                                  borderRadius: 'var(--fm-r-pill)',
                                  background: isHealthy ? 'var(--fm-green)' : 'var(--fm-amber-ink)',
                                  transform: `scaleX(${sloNum / 100})`,
                                  transformOrigin: 'left',
                                }}
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingTop: 8, borderTop: '1px solid var(--fm-track)', fontSize: 13 }}>
                  <span style={{ color: 'var(--fm-muted)' }}>
                    {data.services_total > data.services.length
                      ? `Showing ${data.services.length} of ${fmtCount(data.services_total)} services`
                      : `${fmtCount(data.services.length)} monitored services`}
                  </span>
                  <Link href="/admin/system" className="fm-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <span>System health</span>
                    <Icon name="openElsewhere" size={14} />
                  </Link>
                </div>
              </Card>
            </div>

            {/* Row 2: 4 KPI Stat Cards */}
            <div className="fm-row">
              <StatCard
                className="fm-stat-flex"
                label="Total platform users"
                value={fmtCount(data.kpis.platform_users)}
                icon="team"
                hint={`+${fmtCount(data.kpis.new_users_7d)} this week across 5 roles`}
              />
              <StatCard
                className="fm-stat-flex"
                label="Active job openings"
                value={fmtCount(data.kpis.open_jobs)}
                icon="hiring"
                hint={`From ${fmtCount(data.kpis.verified_employers_hiring)} verified employers`}
              />
              <StatCard
                className="fm-stat-flex"
                label="24h processed volume"
                value={null}
                icon="billing"
                actionLabel={NO_BILLING}
                actionHref="/admin/billing"
              />
              <StatCard
                className="fm-stat-flex"
                label="Open action tasks"
                value={fmtCount(data.kpis.open_tasks)}
                icon="runway"
                hint={`${fmtCount(data.kpis.open_tasks_near_sla)} near SLA`}
              />
            </div>

            {/* Row 2B: Queue Load & SLA Risk Graph */}
            {queues.length > 0 && (
              <Card>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
                  <div>
                    <h2 className="fm-section-title" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Icon name="analytics" size={18} />
                      <span>Queue load &amp; SLA distribution</span>
                    </h2>
                    <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                      Open volume across queues segmented by SLA status
                    </p>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: 12, color: 'var(--fm-muted)', flexWrap: 'wrap' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 3, background: 'var(--fm-green)' }} />
                      On track
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 3, background: 'var(--fm-gold)' }} />
                      Near SLA
                    </span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <span aria-hidden="true" style={{ width: 10, height: 10, borderRadius: 3, background: 'var(--fm-amber-ink)' }} />
                      Past SLA
                    </span>
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {queues.map((q) => {
                    const total = q.count || 0;
                    const breached = Math.min(total, q.breached || 0);
                    const atRisk = Math.min(Math.max(0, total - breached), q.at_risk || 0);
                    const onTrack = Math.max(0, total - breached - atRisk);
                    const scaleTotal = total / maxQueueCount;
                    return (
                      <div key={q.key} style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                        <Link
                          href={q.link}
                          style={{ flex: '0 0 185px', fontSize: 13, fontWeight: 600, color: 'var(--fm-ink)' }}
                        >
                          {q.label}
                        </Link>
                        <div
                          aria-label={`${q.label}: ${fmtCount(total)} open (${fmtCount(breached)} past SLA, ${fmtCount(atRisk)} near SLA)`}
                          style={{
                            flex: '1 1 200px',
                            height: 12,
                            borderRadius: 'var(--fm-r-pill)',
                            background: 'var(--fm-track)',
                            overflow: 'hidden',
                            display: 'flex',
                          }}
                        >
                          {total > 0 && (
                            <div
                              style={{
                                display: 'flex',
                                width: '100%',
                                height: '100%',
                                transform: `scaleX(${scaleTotal})`,
                                transformOrigin: 'left',
                              }}
                            >
                              {onTrack > 0 && (
                                <div style={{ flex: onTrack, background: 'var(--fm-green)' }} />
                              )}
                              {atRisk > 0 && (
                                <div style={{ flex: atRisk, background: 'var(--fm-gold)' }} />
                              )}
                              {breached > 0 && (
                                <div style={{ flex: breached, background: 'var(--fm-amber-ink)' }} />
                              )}
                            </div>
                          )}
                        </div>
                        <span style={{ flex: '0 0 56px', textAlign: 'right', fontSize: 13, fontWeight: 700 }}>
                          {fmtCount(total)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </Card>
            )}

            {/* Row 3: Operational Action Queues */}
            <Card>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
                <div>
                  <h2 className="fm-section-title" style={{ margin: 0 }}>
                    Operational action queues
                  </h2>
                  <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                    Active queues organized by entity role and SLA thresholds
                  </p>
                </div>
                <Link href="/admin/verifications" className="fm-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <span>View all queues</span>
                  <Icon name="chevronRight" size={14} />
                </Link>
              </div>

              {queues.length === 0 ? (
                <EmptyState
                  icon="tasks"
                  title="No active queues"
                  description="Verification, moderation, support, and data request queues will appear here."
                  actionLabel="Open verifications"
                  actionHref="/admin/verifications"
                />
              ) : (
                <div className="fm-row">
                  {queues.map((q) => {
                    const isAtRisk = q.breached > 0 || q.at_risk > 0;
                    const usedPct = windowUsedPct(q, now);
                    return (
                      <Link
                        key={q.key}
                        href={q.link}
                        className="fm-card"
                        style={{
                          flex: '1 1 240px',
                          minWidth: 0,
                          padding: 16,
                          display: 'flex',
                          flexDirection: 'column',
                          justifyContent: 'space-between',
                          gap: 12,
                        }}
                      >
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                            <span className="fm-stat__icon" aria-hidden="true">
                              <Icon name={q.icon} size={18} />
                            </span>
                            <Badge variant={isAtRisk ? 'warn' : 'soft'}>
                              {isAtRisk ? 'SLA risk' : 'On track'}
                            </Badge>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
                            <span className="fm-display" style={{ fontSize: 28, fontWeight: 700 }}>
                              {fmtCount(q.count)}
                            </span>
                            {(q.assigned_to_me ?? 0) > 0 && (
                              <Badge variant="soft">{fmtCount(q.assigned_to_me)} yours</Badge>
                            )}
                          </div>

                          <div>
                            <div style={{ fontWeight: 700, fontSize: 14 }}>{q.label}</div>
                            <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                              {queueSub(q, now)}
                            </div>
                          </div>

                          <ProgressBar value={usedPct} aria-label={`${q.label} SLA window used`} />
                        </div>

                        <div
                          style={{
                            paddingTop: 10,
                            borderTop: '1px solid var(--fm-track)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            fontSize: 13,
                            fontWeight: 600,
                            color: 'var(--fm-green)',
                          }}
                        >
                          <span>Open queue</span>
                          <Icon name="chevronRight" size={14} />
                        </div>
                      </Link>
                    );
                  })}
                </div>
              )}
            </Card>

            {/* Row 4: Priority Attention Alerts (1.5) + Role Demographics (1) */}
            <div className="fm-row">
              <Card style={{ flex: '1.5 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <h2 className="fm-section-title" style={{ margin: 0 }}>
                        Requires priority attention
                      </h2>
                      <Badge variant={alerts.length > 0 ? 'warn' : 'soft'}>
                        {fmtCount(alerts.length)}
                      </Badge>
                    </div>
                    <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                      Automated alarms, SLA near-breaches, and flagged platform incidents
                    </p>
                  </div>

                  <FilterChips
                    ariaLabel="Filter alerts by severity"
                    value={alertFilter}
                    onChange={setAlertFilter}
                    options={[
                      { value: 'all', label: 'All', count: alerts.length },
                      { value: 'critical', label: 'Sev 1 Critical', count: criticalCount },
                      { value: 'medium', label: 'Sev 2 Medium', count: mediumCount },
                    ]}
                  />
                </div>

                {filteredAlerts.length === 0 ? (
                  <EmptyState
                    icon="done"
                    title={alerts.length ? 'All clear in this alert tier' : 'All clear'}
                    description="No active incidents require immediate intervention. Alerts clear automatically once handled in their queue."
                    actionLabel={alerts.length ? 'Show all alerts' : 'Open notifications'}
                    onAction={alerts.length ? () => setAlertFilter('all') : undefined}
                    actionHref={alerts.length ? undefined : '/admin/notifications'}
                  />
                ) : (
                  <div className="fm-list">
                    {filteredAlerts.map((item) => {
                      const isSev1 = item.severity === 'critical';
                      return (
                        <div key={item.key} className="fm-list__row" style={{ alignItems: 'flex-start', padding: '12px 0' }}>
                          <div className="fm-list__left" style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 4 }}>
                              <Badge variant={isSev1 ? 'warn' : 'soft'}>
                                {SEVERITY_LABEL[item.severity] || item.severity}
                              </Badge>
                              <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                                {CATEGORY_LABEL[item.category] || item.category} · {ago(item.occurred_at, now)}
                              </span>
                            </div>

                            <button
                              type="button"
                              onClick={() => handleOpenAlertDrawer(item)}
                              style={{
                                background: 'none',
                                border: 0,
                                padding: 0,
                                textAlign: 'left',
                                fontWeight: 700,
                                fontSize: 14,
                                color: 'var(--fm-ink)',
                                cursor: 'pointer',
                              }}
                            >
                              {item.title}
                            </button>

                            <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                              {item.detail}
                            </p>

                            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 8, fontSize: 13 }}>
                              <Link href={item.link} className="fm-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                                <span>Investigate in console</span>
                                <Icon name="next" size={13} />
                              </Link>
                              <button
                                type="button"
                                onClick={() => handleOpenAlertDrawer(item)}
                                style={{
                                  background: 'none',
                                  border: 0,
                                  padding: 0,
                                  fontSize: 13,
                                  color: 'var(--fm-muted)',
                                  cursor: 'pointer',
                                  fontWeight: 500,
                                }}
                              >
                                Inspect details
                              </button>
                            </div>
                          </div>

                          <Link
                            href={item.link}
                            className="fm-btn fm-btn--ghost fm-btn--icon"
                            aria-label={`Open queue for ${item.title}`}
                            title="Clears once handled in its queue"
                          >
                            <Icon name="openElsewhere" size={16} />
                          </Link>
                        </div>
                      );
                    })}
                  </div>
                )}
              </Card>

              <Card style={{ flex: '1 1 320px', minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div>
                    <h2 className="fm-section-title" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Icon name="team" size={18} />
                      <span>Multi-role demographics</span>
                    </h2>
                    <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                      {fmtCount(roleTotal)} role holdings across {fmtCount(data.kpis.platform_users)} platform accounts
                    </p>
                  </div>

                  {roleTotal === 0 ? (
                    <EmptyState
                      icon="users"
                      title="No member accounts yet"
                      description="Role shares appear here once people sign up across the five member roles."
                      actionLabel="Open user directory"
                      actionHref="/admin/users"
                    />
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      {data.role_distribution.map((rd) => (
                        <div key={rd.role} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13 }}>
                            <span style={{ fontWeight: 600 }}>
                              {ROLE_LABELS[rd.role] || label(rd.role)}
                            </span>
                            <span style={{ color: 'var(--fm-muted)' }}>
                              <strong style={{ color: 'var(--fm-ink)' }}>{fmtCount(rd.count)}</strong> ({rd.pct}%)
                            </span>
                          </div>
                          <ProgressBar value={rd.pct} aria-label={`${ROLE_LABELS[rd.role] || rd.role} share`} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, paddingTop: 10, borderTop: '1px solid var(--fm-track)', fontSize: 13 }}>
                  <Link href="/admin/users" className="fm-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <span>Directory & accounts</span>
                    <Icon name="chevronRight" size={14} />
                  </Link>
                  <Link href="/admin/analytics" className="fm-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <span>Cohort analytics</span>
                    <Icon name="openElsewhere" size={13} />
                  </Link>
                </div>
              </Card>
            </div>

            {/* Row 5: Real-Time Administrative Audit Stream */}
            <Card>
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
                <div>
                  <h2 className="fm-section-title" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <Icon name="runway" size={18} />
                    <span>
                      {activity?.scope === 'platform'
                        ? 'Real-time platform audit stream'
                        : 'Your recent admin actions'}
                    </span>
                  </h2>
                  <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                    Chronological trail of operator and system actions
                  </p>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  {activityItems.length > 0 && (
                    <FilterChips
                      ariaLabel="Filter audit stream"
                      value={auditFilter}
                      onChange={setAuditFilter}
                      options={[
                        { value: 'all', label: 'All', count: activityItems.length },
                        { value: 'admin', label: 'Admin', count: auditAdminCount },
                        { value: 'system', label: 'System', count: auditSystemCount },
                        { value: 'issues', label: 'Issues', count: auditIssueCount },
                      ]}
                    />
                  )}
                  {canOpenAudit && (
                    <Link href="/admin/audit" className="fm-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13 }}>
                      <span>Immutable audit log</span>
                      <Icon name="next" size={14} />
                    </Link>
                  )}
                </div>
              </div>

              {!activity || activityItems.length === 0 ? (
                <EmptyState
                  icon="activity"
                  title="No actions recorded yet"
                  description={
                    activity?.scope === 'platform'
                      ? 'Audited administrative actions appear here as they happen.'
                      : 'Actions you take in the admin console appear here.'
                  }
                  actionLabel={canOpenAudit ? 'Open audit log' : 'View queues'}
                  actionHref={canOpenAudit ? '/admin/audit' : '/admin/verifications'}
                />
              ) : filteredActivity.length === 0 ? (
                <EmptyState
                  icon="filter"
                  title="No matching audit events"
                  description="No events in the current stream match this filter."
                  actionLabel="Show all events"
                  onAction={() => setAuditFilter('all')}
                />
              ) : (
                <div className="fm-list">
                  {filteredActivity.map((act) => {
                    const actorLabel = act.actor_name || actorRoleLabel(act.actor_role);
                    const isSuccess = act.outcome === 'success';
                    return (
                      <div key={act.id} className="fm-list__row" style={{ padding: '12px 0', alignItems: 'flex-start', gap: 12 }}>
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, minWidth: 0, flex: 1 }}>
                          <div style={{ position: 'relative', flexShrink: 0, marginTop: 2 }}>
                            <Avatar name={actorLabel} size={34} />
                            <span
                              aria-hidden="true"
                              style={{
                                position: 'absolute',
                                right: -1,
                                bottom: -1,
                                width: 10,
                                height: 10,
                                borderRadius: '50%',
                                background: isSuccess ? 'var(--fm-green)' : 'var(--fm-amber-ink)',
                                border: '2px solid var(--fm-surface)',
                              }}
                            />
                          </div>

                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                              <span style={{ fontWeight: 700, fontSize: 14 }}>{actorLabel}</span>
                              <Badge variant="soft">{actorRoleLabel(act.actor_role)}</Badge>
                              {!isSuccess && (
                                <Badge variant="warn">{label(act.outcome)}</Badge>
                              )}
                              <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>#{act.id}</span>
                            </div>

                            <div style={{ fontSize: 13, marginTop: 4, display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                              <span>{actionText(act.action)}</span>
                              {act.target_type && (
                                <span
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    padding: '2px 8px',
                                    borderRadius: 'var(--fm-r-pill)',
                                    background: 'var(--fm-track)',
                                    fontSize: 12,
                                    fontWeight: 600,
                                  }}
                                >
                                  {label(act.target_type)} {act.target_id ? shortId(act.target_id) : ''}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexShrink: 0 }}>
                          <span
                            style={{ fontSize: 12, color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}
                            title={fmtDateTime(act.created_at)}
                          >
                            {ago(act.created_at, now)}
                          </span>
                          {canOpenAudit && (
                            <Link
                              href={act.target_id ? `/admin/audit?target=${act.target_id}` : '/admin/audit'}
                              className="fm-btn fm-btn--ghost fm-btn--icon"
                              aria-label={`View audit record ${act.id}`}
                              title="View audit record"
                            >
                              <Icon name="openElsewhere" size={15} />
                            </Link>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          </>
        )}

        {/* Alert Detail Inspection Drawer */}
        <Drawer
          open={drawerOpen}
          onOpenChange={setDrawerOpen}
          title={
            selectedAlert
              ? `${SEVERITY_LABEL[selectedAlert.severity] || 'Alert'} inspection`
              : 'Alert details'
          }
          description="Clears automatically once matching records are resolved in their queue."
          footer={
            selectedAlert ? (
              <>
                <Button variant="ghost" onClick={() => setDrawerOpen(false)}>
                  Close
                </Button>
                <Link href={selectedAlert.link} className="fm-btn fm-btn--dark">
                  <span>Open queue & resolve</span>
                  <Icon name="next" size={16} />
                </Link>
              </>
            ) : undefined
          }
        >
          {selectedAlert && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <Card variant="soft">
                <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginBottom: 4 }}>
                  Alert: {selectedAlert.key}
                </div>
                <div style={{ fontWeight: 700, fontSize: 15, marginBottom: 6 }}>
                  {selectedAlert.title}
                </div>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                  {selectedAlert.detail}
                </p>
              </Card>

              <div className="fm-list">
                <div className="fm-list__row" style={{ padding: '10px 0' }}>
                  <span style={{ color: 'var(--fm-muted)' }}>Originating area</span>
                  <strong>{CATEGORY_LABEL[selectedAlert.category] || selectedAlert.category}</strong>
                </div>
                <div className="fm-list__row" style={{ padding: '10px 0' }}>
                  <span style={{ color: 'var(--fm-muted)' }}>Matching records</span>
                  <strong>{fmtCount(selectedAlert.count)}</strong>
                </div>
                <div className="fm-list__row" style={{ padding: '10px 0' }}>
                  <span style={{ color: 'var(--fm-muted)' }}>Logged timestamp</span>
                  <strong>{fmtDateTime(selectedAlert.occurred_at)}</strong>
                </div>
                <div className="fm-list__row" style={{ padding: '10px 0' }}>
                  <span style={{ color: 'var(--fm-muted)' }}>Target module</span>
                  <Link href={selectedAlert.link} className="fm-link">
                    Open target module
                  </Link>
                </div>
              </div>
            </div>
          )}
        </Drawer>
      </div>
      )}
    </AppShell>
  );
}

export default function AdminDashboardPage() {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <ToastProvider>
        <Suspense
          fallback={
            <AppShell role="admin">
              <AdminDashboardSkeletonContent />
            </AppShell>
          }
        >
          <DashboardView />
        </Suspense>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
