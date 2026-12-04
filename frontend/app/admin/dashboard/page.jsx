'use client';

/**
 * /admin/dashboard (Step 15q). Everything comes from GET /admin/dashboard:
 * totals, queue cards, the caller's next tasks (support and above), the
 * alert strip (critical and medium notifications), the member role split,
 * 15m service health and the audit feed (platform-wide for managers and
 * above, own actions otherwise). Processed volume has no source before
 * Step 14 and shows "—". Alerts clear when their records are handled in
 * their queue, so the strip links there instead of dismissing locally.
 */
import React, { useState, useCallback, useEffect, useMemo } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowRight,
  RefreshCcw,
  Clock,
  ShieldCheck,
  ExternalLink,
  ChevronRight,
  Users,
  Briefcase,
  Banknote,
  CheckCircle2,
  Download,
  Sparkles,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { Card, Btn, StatChip, DetailDrawer, toast } from '@/components/admin-ui';
import { ago } from '../moderation/format';
import { NO_BILLING, fmtCount, fmtDateTime, label, shortId } from '../users/format';
import {
  CATEGORY_LABEL,
  QUEUE_CARDS,
  ROLE_ROWS,
  SEVERITY_LABEL,
  actionText,
  actorRoleLabel,
  downloadCsv,
  dueText,
  hoursText,
  since,
  windowUsedPct,
} from './dashboard-data';

const chip = (s) => (s ? String(s).replace(/_/g, '-') : 'unknown');
const pct = (v) =>
  v === null || v === undefined ? '—' : `${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 2 })}%`;
const istTime = (value) =>
  value
    ? new Date(value).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })
    : '--:--:--';

function kpiCards(k) {
  return [
    {
      key: 'platform_users',
      label: 'Total Platform Users',
      value: fmtCount(k.platform_users),
      change: `+${fmtCount(k.new_users_7d)} this week`,
      trend: 'up',
      sub: 'Accounts across the 5 member roles',
      icon: Users,
    },
    {
      key: 'open_jobs',
      label: 'Active Job Openings',
      value: fmtCount(k.open_jobs),
      change: null,
      sub: `From ${fmtCount(k.verified_employers_hiring)} verified employers`,
      icon: Briefcase,
    },
    {
      key: 'platform_volume',
      label: '24h Processed Volume',
      value: '—',
      change: null,
      sub: `${NO_BILLING} (Step 14)`,
      icon: Banknote,
    },
    {
      key: 'open_tasks',
      label: 'Open Action Tasks',
      value: fmtCount(k.open_tasks),
      change: `${fmtCount(k.open_tasks_near_sla)} near SLA`,
      trend: k.open_tasks_near_sla > 0 ? 'warning' : 'up',
      sub: 'Requires operator action',
      icon: Clock,
    },
  ];
}

function queueSub(q, now) {
  if (!q.count) return 'Queue clear';
  const parts = [];
  if (q.breached) parts.push(`${fmtCount(q.breached)} past SLA`);
  else if (q.at_risk) parts.push(`${fmtCount(q.at_risk)} near SLA`);
  if (q.oldest_waiting_since) {
    parts.push(
      `Oldest: ${since(q.oldest_waiting_since, now)}${q.target_hours ? ` (Target: ${hoursText(q.target_hours)})` : ''}`
    );
  }
  return parts.join(' · ') || `${fmtCount(q.count)} open`;
}

export default function AdminDashboardPage() {
  return (
    <RoleGuard adminLevel="analyst">
      <DashboardView />
    </RoleGuard>
  );
}

function DashboardView() {
  const { hasLevel } = useAdminAuth();
  const canOpenAudit = hasLevel('manager');
  const [state, setState] = useState({ data: null, error: '', loading: true });
  const [reload, setReload] = useState(0);
  const [manualSync, setManualSync] = useState(false);
  const [alertFilter, setAlertFilter] = useState('all'); // 'all' | 'critical' | 'medium'
  const [selectedAlert, setSelectedAlert] = useState(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [nextIndex, setNextIndex] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setState((s) => ({ ...s, error: '', loading: true }));
    api.admin.insights
      .dashboard(controller.signal)
      .then((data) => {
        setState({ data, error: '', loading: false });
        setNextIndex(0);
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setState((s) => ({ ...s, error: err?.message || 'Could not load the dashboard.', loading: false }));
        }
      });
    return () => controller.abort();
  }, [reload]);

  // Toast only once a manual sync has actually finished.
  useEffect(() => {
    if (!manualSync || state.loading) return;
    setManualSync(false);
    if (!state.error) toast('Dashboard refreshed');
  }, [manualSync, state.loading, state.error]);

  const handleRefresh = useCallback(() => {
    setManualSync(true);
    setReload((k) => k + 1);
  }, []);

  const data = state.data;
  const refreshing = state.loading && Boolean(data);
  const now = data ? new Date(data.generated_at).getTime() : Date.now();
  const lastUpdated = istTime(data?.generated_at);
  const alerts = data?.alerts ?? [];
  const queues = useMemo(() => {
    const byKey = Object.fromEntries((data?.queues ?? []).map((q) => [q.key, q]));
    return QUEUE_CARDS.filter((c) => byKey[c.key]).map((c) => ({ ...c, ...byKey[c.key] }));
  }, [data]);
  const nextUpTask = data?.next_up?.[nextIndex] ?? null;
  const nextDue = nextUpTask ? dueText(nextUpTask.due_at, now) : null;
  const roleTotal = (data?.role_distribution ?? []).reduce((n, r) => n + r.count, 0);
  const openServiceAlerts = (data?.services ?? []).reduce((n, s) => n + (s.open_alerts || 0), 0);
  const activity = data?.activity;

  const handleOpenAlertDrawer = (alertItem) => {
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
      ...data.queues.map((q) => ['queue', q.key, q.count, `breached ${q.breached}; at risk ${q.at_risk}`]),
      ...data.role_distribution.map((r) => ['role', r.role, r.count, `${r.pct}%`]),
      ...data.services.map((s) => ['service', s.name, s.status, `SLO ${s.slo_attainment ?? '—'}; p95 ${s.p95_ms ?? '—'}ms`]),
      ['generated_at', '', data.generated_at, ''],
    ]);
    toast('Dashboard snapshot exported as CSV');
  };

  const filteredAlerts = alerts.filter((a) => {
    if (alertFilter === 'critical') return a.severity === 'critical';
    if (alertFilter === 'medium') return a.severity === 'medium';
    return true;
  });

  return (
    <AdminShell active="Dashboard" onRefresh={handleRefresh}>
      {/* ------------------------------------------------------------------ */}
      {/* Header & Live Operational Status                                   */}
      {/* ------------------------------------------------------------------ */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6 border-b border-[#E5E1D8] pb-5">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-[#E7F3EC] border border-[#2E7D5B]/30 px-2.5 py-0.5 text-xs font-semibold text-[#286749]">
              <span className="h-1.5 w-1.5 rounded-full bg-[#2E7D5B] animate-pulse" />
              Live Cluster Ingress Active
            </span>
            <span className="text-xs text-[#4A5568]">· Region: ap-south-1 (Mumbai)</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">
            Administrator Operations Center
          </h1>
          <p className="text-xs text-[#4A5568] mt-1">
            Real-time control pane across Startups, Mentors, Investors, Job Seekers, and Employers.
          </p>
        </div>

        <div className="flex items-center gap-2.5 text-xs">
          <div className="hidden sm:flex flex-col text-right">
            <span className="text-[11px] text-[#4A5568]">Live Telemetry</span>
            <span className="font-mono font-semibold text-[#0F1B2D]">{lastUpdated} IST</span>
          </div>
          <Btn
            small
            secondary
            icon={RefreshCcw}
            onClick={handleRefresh}
            disabled={refreshing}
            title="Synchronize platform state"
          >
            {refreshing ? 'Syncing...' : 'Sync Now'}
          </Btn>
          <Btn
            small
            secondary
            icon={Download}
            onClick={handleExport}
            disabled={!data}
            title="Export CSV Snapshot"
          >
            Export
          </Btn>
        </div>
      </div>

      {!data && state.loading && <LoadingBlock label="Loading dashboard" rows={4} />}
      {!data && !state.loading && state.error && (
        <ErrorBlock message={state.error} onRetry={handleRefresh} title="Could not load the dashboard" />
      )}
      {data && state.error && (
        <div className="mb-4">
          <ErrorBlock message={state.error} onRetry={handleRefresh} title="Could not refresh the dashboard" />
        </div>
      )}

      {data && (
      <>
      {/* ------------------------------------------------------------------ */}
      {/* Executive KPI Ribbon                                               */}
      {/* ------------------------------------------------------------------ */}
      <section className="mb-6">
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {kpiCards(data.kpis).map((kpi) => {
            const Icon = kpi.icon;
            return (
              <div
                key={kpi.key}
                className="rounded-xl border border-[#E5E1D8] bg-white p-4 shadow-xs hover:border-[#B8955A] transition"
              >
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-medium text-[#4A5568]">{kpi.label}</span>
                  <div className="p-2 rounded-lg bg-[#FAF8F4] text-[#0F1B2D]">
                    <Icon size={16} />
                  </div>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-serif font-bold text-[#0F1B2D] tracking-tight">
                    {kpi.value}
                  </span>
                  {kpi.change && (
                    <span
                      className={`text-xs font-semibold px-1.5 py-0.5 rounded ${
                        kpi.trend === 'warning'
                          ? 'bg-[#FDF3E0] text-[#9A6210]'
                          : 'bg-[#E7F3EC] text-[#286749]'
                      }`}
                    >
                      {kpi.change}
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-[#4A5568] mt-2">{kpi.sub}</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* "Next Up For You" Spotlight Queue Item                              */}
      {/* ------------------------------------------------------------------ */}
      {Array.isArray(data.next_up) && (
        <section className="mb-6">
          <div className="rounded-xl border border-[#B8955A]/50 bg-[#FAF8F4] p-4 sm:p-5 shadow-xs relative overflow-hidden">
            <div className="absolute top-0 right-0 transform translate-x-4 -translate-y-4 w-28 h-28 bg-[#F3EBDD] rounded-full opacity-50 pointer-events-none" />

            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 relative z-10">
              <div className="space-y-1.5 max-w-2xl">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-[#0F1B2D] px-2.5 py-0.5 text-[11px] font-semibold text-white">
                    <Sparkles size={11} className="text-[#B8955A]" />
                    Next Task Up For You
                  </span>
                  {nextDue && (
                    <span
                      className={`rounded-full border px-2 py-0.5 text-[11px] font-medium ${
                        nextDue.overdue
                          ? 'bg-[#FBE9E7] border-[#B42318]/30 text-[#B42318]'
                          : 'bg-[#FDF3E0] border-[#9A6210]/30 text-[#9A6210]'
                      }`}
                    >
                      {nextDue.text}
                    </span>
                  )}
                  {nextUpTask && (
                    <span className="text-xs font-mono text-[#4A5568]">#{shortId(nextUpTask.id)}</span>
                  )}
                </div>

                {nextUpTask ? (
                  <>
                    <h2 className="text-base font-semibold text-[#0F1B2D]">{nextUpTask.title}</h2>
                    <p className="text-xs text-[#4A5568] leading-relaxed">
                      <span className="font-medium text-[#0F1B2D]">{nextUpTask.subject || '—'}</span>
                      {nextUpTask.priority && <> · Priority: {label(nextUpTask.priority)}</>}
                      {nextUpTask.assigned_to_me && <> · Assigned to you</>}
                    </p>
                    <div className="flex items-center gap-3 text-[11px] text-[#4A5568] pt-0.5">
                      <span>In Queue: <b className="text-[#0F1B2D]">{since(nextUpTask.waiting_since, now)}</b></span>
                      <span>·</span>
                      <span>Target SLA: <b className="text-[#0F1B2D]">{hoursText(nextUpTask.target_hours)}</b></span>
                      <span>·</span>
                      <span>Queue: <b className="text-[#0F1B2D]">{nextUpTask.queue}</b></span>
                    </div>
                  </>
                ) : (
                  <>
                    <h2 className="text-base font-semibold text-[#0F1B2D]">Nothing waiting for you</h2>
                    <p className="text-xs text-[#4A5568] leading-relaxed">
                      {data.next_up.length
                        ? 'You have skipped every open task in this view. Sync to start again.'
                        : 'No open task is assigned to you or waiting unassigned in your queues.'}
                    </p>
                  </>
                )}
              </div>

              {nextUpTask && (
              <div className="flex items-center gap-2.5 shrink-0">
                <Link
                  href={nextUpTask.link}
                  className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F1B2D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1C2B42] transition shadow-xs"
                >
                  <span>Start Review</span>
                  <ArrowRight size={14} />
                </Link>
                <Btn
                  small
                  secondary
                  onClick={() => setNextIndex((i) => i + 1)}
                  title="Skip to next queue item"
                >
                  Skip for Now
                </Btn>
              </div>
              )}
            </div>
          </div>
        </section>
      )}

      {/* ------------------------------------------------------------------ */}
      {/* Operations Queues Across All 5 Roles                               */}
      {/* ------------------------------------------------------------------ */}
      <section className="mb-6">
        <div className="flex items-center justify-between mb-3">
          <div>
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#0F1B2D]">
              Operational Action Queues
            </h2>
            <p className="text-[11px] text-[#4A5568]">
              Active queues organized by entity role and compliance thresholds
            </p>
          </div>
          <Link
            href="/admin/verifications"
            className="text-xs text-[#B8955A] hover:underline font-medium inline-flex items-center gap-1"
          >
            <span>View All Queues</span>
            <ChevronRight size={13} />
          </Link>
        </div>

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {queues.map((q) => {
            const Icon = q.icon;
            const isAtRisk = q.breached > 0 || q.at_risk > 0;
            return (
              <Link
                key={q.key}
                href={q.link}
                className="flex flex-col justify-between rounded-xl border border-[#E5E1D8] bg-white p-4 shadow-xs hover:border-[#B8955A] hover:shadow-sm transition group"
              >
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <div className="p-2 rounded-lg bg-[#FAF8F4] text-[#0F1B2D] group-hover:bg-[#F3EBDD] transition">
                      <Icon size={17} />
                    </div>
                    <StatChip status={isAtRisk ? 'critical' : 'live'} />
                  </div>

                  <div className="flex items-baseline justify-between">
                    <span className="text-2xl font-serif font-bold text-[#0F1B2D] tabular-nums">
                      {q.count}
                    </span>
                    {q.assigned_to_me > 0 && (
                      <span className="text-[11px] font-medium text-[#B8955A] bg-[#F3EBDD] px-2 py-0.5 rounded-full">
                        {fmtCount(q.assigned_to_me)} yours
                      </span>
                    )}
                  </div>

                  <div className="text-xs font-semibold text-[#0F1B2D] mt-1">{q.label}</div>
                  <p className="text-[11px] text-[#4A5568] mt-0.5">{queueSub(q, now)}</p>

                  {/* Progress SLA Bar */}
                  <div className="mt-3 w-full bg-[#FAF8F4] border border-[#E5E1D8] h-1.5 rounded-full overflow-hidden">
                    <div
                      className={`h-full rounded-full ${isAtRisk ? 'bg-[#B42318]' : 'bg-[#2E7D5B]'}`}
                      style={{ width: `${windowUsedPct(q, now)}%` }}
                    />
                  </div>
                </div>

                <div className="mt-3 pt-2.5 border-t border-[#E5E1D8] flex items-center justify-between text-xs text-[#B8955A] font-medium">
                  <span>Open Queue</span>
                  <ChevronRight size={14} className="group-hover:translate-x-0.5 transition-transform" />
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* Priority Attention Strip with Filters                              */}
      {/* ------------------------------------------------------------------ */}
      <section className="mb-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-3">
          <div>
            <h2 className="text-xs font-bold uppercase tracking-wider text-[#0F1B2D] flex items-center gap-2">
              <span>Requires Priority Attention</span>
              <span className="rounded-full bg-[#FBE9E7] text-[#B42318] px-2 py-0.2 text-[11px]">
                {alerts.length}
              </span>
            </h2>
            <p className="text-[11px] text-[#4A5568]">
              Automated alarms, SLA near-breaches, and flagged platform incidents
            </p>
          </div>

          <div className="flex items-center gap-1.5 bg-[#FAF8F4] border border-[#E5E1D8] p-1 rounded-lg">
            <button
              type="button"
              onClick={() => setAlertFilter('all')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition ${
                alertFilter === 'all'
                  ? 'bg-white text-[#0F1B2D] shadow-xs'
                  : 'text-[#4A5568] hover:text-[#0F1B2D]'
              }`}
            >
              All Alerts
            </button>
            <button
              type="button"
              onClick={() => setAlertFilter('critical')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition ${
                alertFilter === 'critical'
                  ? 'bg-white text-[#B42318] shadow-xs font-semibold'
                  : 'text-[#4A5568] hover:text-[#0F1B2D]'
              }`}
            >
              Sev 1 Critical
            </button>
            <button
              type="button"
              onClick={() => setAlertFilter('medium')}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition ${
                alertFilter === 'medium'
                  ? 'bg-white text-[#9A6210] shadow-xs font-semibold'
                  : 'text-[#4A5568] hover:text-[#0F1B2D]'
              }`}
            >
              Sev 2 Medium
            </button>
          </div>
        </div>

        {filteredAlerts.length === 0 ? (
          <div className="rounded-xl border border-[#E5E1D8] bg-white p-6 text-center">
            <CheckCircle2 size={24} className="text-[#2E7D5B] mx-auto mb-2" />
            <h3 className="text-xs font-semibold text-[#0F1B2D]">
              {alerts.length ? 'All clear in this alert tier' : 'All clear'}
            </h3>
            <p className="text-[11px] text-[#4A5568]">No active incidents requiring immediate intervention.</p>
          </div>
        ) : (
          <div className="grid gap-2.5 sm:grid-cols-2">
            {filteredAlerts.map((item) => {
              const isSev1 = item.severity === 'critical';
              return (
                <div
                  key={item.key}
                  className={`flex items-start justify-between gap-3 rounded-xl border p-3.5 shadow-xs transition ${
                    isSev1
                      ? 'border-[#B42318]/40 bg-white hover:border-[#B42318]'
                      : 'border-[#E5E1D8] bg-white hover:border-[#B8955A]'
                  }`}
                >
                  <div className="flex items-start gap-3">
                    <div
                      className={`p-2 rounded-lg shrink-0 mt-0.5 ${
                        isSev1 ? 'bg-[#FBE9E7] text-[#B42318]' : 'bg-[#FDF3E0] text-[#9A6210]'
                      }`}
                    >
                      <AlertTriangle size={15} />
                    </div>
                    <div>
                      <div className="flex items-center gap-2 mb-1">
                        <span
                          className={`text-[10px] font-semibold uppercase px-1.5 py-0.5 rounded ${
                            isSev1 ? 'bg-[#FBE9E7] text-[#B42318]' : 'bg-[#FDF3E0] text-[#9A6210]'
                          }`}
                        >
                          {SEVERITY_LABEL[item.severity] || item.severity}
                        </span>
                        <span className="text-[11px] text-[#A0A7B4]">
                          {CATEGORY_LABEL[item.category] || item.category} · {ago(item.occurred_at, now)}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleOpenAlertDrawer(item)}
                        className="font-semibold text-xs text-[#0F1B2D] hover:text-[#B8955A] text-left leading-snug block"
                      >
                        {item.title}
                      </button>
                      <p className="text-xs text-[#4A5568] mt-1 leading-relaxed line-clamp-2">
                        {item.detail}
                      </p>
                      <div className="mt-2.5 flex items-center gap-2">
                        <Link
                          href={item.link}
                          className="text-xs font-medium text-[#B8955A] hover:underline inline-flex items-center gap-1"
                        >
                          <span>Investigate in console</span>
                          <ArrowRight size={12} />
                        </Link>
                        <span className="text-[#A0A7B4]">·</span>
                        <button
                          type="button"
                          onClick={() => handleOpenAlertDrawer(item)}
                          className="text-xs text-[#4A5568] hover:text-[#0F1B2D]"
                        >
                          Inspect details
                        </button>
                      </div>
                    </div>
                  </div>

                  <Link
                    href={item.link}
                    className="rounded-lg p-1 text-[#A0A7B4] hover:bg-[#FAF8F4] hover:text-[#0F1B2D] shrink-0"
                    aria-label="Open queue"
                    title="Clears once handled in its queue"
                  >
                    <ExternalLink size={14} />
                  </Link>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* ------------------------------------------------------------------ */}
      {/* 2-Column Grid: Role Demographics & Platform Health                 */}
      {/* ------------------------------------------------------------------ */}
      <div className="grid gap-6 lg:grid-cols-2 mb-6">
        {/* Platform Demographic Breakdown */}
        <Card title="Multi-Role Platform Demographics" titleIcon={Users}>
          <div className="space-y-4">
            <p className="text-xs text-[#4A5568] leading-relaxed">
              {fmtCount(roleTotal)} role holdings of {fmtCount(data.kpis.platform_users)} platform accounts
              across the 5 primary roles (an account with two roles counts in both):
            </p>

            {roleTotal === 0 ? (
              <EmptyBlock title="No member accounts yet" hint="Role shares appear once people sign up." />
            ) : (
            <div className="space-y-3">
              {data.role_distribution.map((rd) => (
                <div key={rd.role} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-[#0F1B2D]">{ROLE_ROWS[rd.role]?.label || label(rd.role)}</span>
                    <span className="text-[#4A5568]">
                      <b>{fmtCount(rd.count)}</b> ({rd.pct}%)
                    </span>
                  </div>
                  <div className="w-full bg-[#FAF8F4] border border-[#E5E1D8] h-2 rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-500"
                      style={{ width: `${rd.pct}%`, backgroundColor: ROLE_ROWS[rd.role]?.color || '#4A5568' }}
                    />
                  </div>
                </div>
              ))}
            </div>
            )}

            <div className="pt-3 border-t border-[#E5E1D8] flex items-center justify-between text-xs">
              <Link
                href="/admin/users"
                className="text-[#B8955A] font-medium hover:underline inline-flex items-center gap-1"
              >
                <span>Directory & Account Management</span>
                <ChevronRight size={13} />
              </Link>
              <Link
                href="/admin/analytics"
                className="text-[#4A5568] hover:text-[#0F1B2D] inline-flex items-center gap-1"
              >
                <span>Cohort Analytics</span>
                <ExternalLink size={12} />
              </Link>
            </div>
          </div>
        </Card>

        {/* Infrastructure & Cloud Services Health */}
        <Card title="Infrastructure & Cluster Telemetry" titleIcon={ShieldCheck}>
          {data.services.length === 0 ? (
            <EmptyBlock title="No services registered" hint="Services are added on the System Status page." />
          ) : (
          <div className="space-y-2.5">
            {data.services.map((svc) => (
              <div
                key={svc.id}
                className="flex items-center justify-between rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] p-3 text-xs"
              >
                <div>
                  <div className="font-semibold text-[#0F1B2D]">{svc.name}</div>
                  <div className="text-[11px] text-[#4A5568] mt-0.5">
                    {pct(svc.slo_attainment)} SLO · p95: {svc.p95_ms === null ? '—' : `${fmtCount(svc.p95_ms)}ms`}
                  </div>
                </div>
                <StatChip status={chip(svc.status)} />
              </div>
            ))}
          </div>
          )}

          <div className="mt-4 pt-3 border-t border-[#E5E1D8] flex items-center justify-between text-xs">
            <span className="text-[#4A5568]">
              {openServiceAlerts === 0
                ? 'No open alerts on these services'
                : `${fmtCount(openServiceAlerts)} open alert${openServiceAlerts === 1 ? '' : 's'} on these services`}
              {data.services_total > data.services.length &&
                ` · ${data.services.length} of ${fmtCount(data.services_total)} shown`}
            </span>
            <Link
              href="/admin/system"
              className="font-medium text-[#B8955A] hover:underline inline-flex items-center gap-1"
            >
              <span>Full System Metrics</span>
              <ExternalLink size={12} />
            </Link>
          </div>
        </Card>
      </div>

      {/* ------------------------------------------------------------------ */}
      {/* Real-time Administrative Audit Stream                              */}
      {/* ------------------------------------------------------------------ */}
      <section className="mb-6">
        <Card
          title={activity.scope === 'platform' ? 'Real-Time Platform Audit Stream' : 'Your Recent Admin Actions'}
          titleIcon={Clock}
        >
          {activity.items.length === 0 ? (
            <EmptyBlock
              title="No actions recorded yet"
              hint={activity.scope === 'platform' ? 'Audited actions appear here as they happen.' : 'Actions you take in the console appear here.'}
            />
          ) : (
          <div className="divide-y divide-[#E5E1D8]">
            {activity.items.map((act) => (
              <div
                key={act.id}
                className="py-3 first:pt-0 last:pb-0 flex items-start justify-between gap-3 text-xs hover:bg-[#FAF8F4]/50 px-1 rounded transition"
              >
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-[11px] text-[#A0A7B4]">#{act.id}</span>
                    <span className="font-semibold text-[#0F1B2D]">{act.actor_name || actorRoleLabel(act.actor_role)}</span>
                    <span className="text-[10px] font-medium bg-[#FAF8F4] border border-[#E5E1D8] px-2 py-0.5 rounded text-[#4A5568]">
                      {actorRoleLabel(act.actor_role)}
                    </span>
                    {act.outcome !== 'success' && <StatChip status={act.outcome} />}
                  </div>
                  <p className="text-[#0F1B2D]">
                    {actionText(act.action)}
                    {act.target_type && (
                      <> — <b className="text-[#0F1B2D]">{label(act.target_type)} {act.target_id ? shortId(act.target_id) : ''}</b></>
                    )}
                  </p>
                  <span className="text-[11px] text-[#A0A7B4] block" title={fmtDateTime(act.created_at)}>
                    {ago(act.created_at, now)}
                  </span>
                </div>

                {canOpenAudit && (
                  <Link
                    href={act.target_id ? `/admin/audit?target=${act.target_id}` : '/admin/audit'}
                    className="shrink-0 p-1.5 rounded-lg text-[#A0A7B4] hover:text-[#0F1B2D] hover:bg-[#FAF8F4] transition"
                    title="View audit record"
                  >
                    <ExternalLink size={14} />
                  </Link>
                )}
              </div>
            ))}
          </div>
          )}

          {canOpenAudit && (
          <div className="mt-4 pt-3 border-t border-[#E5E1D8] text-right">
            <Link
              href="/admin/audit"
              className="text-xs font-medium text-[#B8955A] hover:underline inline-flex items-center gap-1"
            >
              <span>Browse Immutable Security Audit Log</span>
              <ArrowRight size={13} />
            </Link>
          </div>
          )}
        </Card>
      </section>
      </>
      )}

      {/* ------------------------------------------------------------------ */}
      {/* Alert Detail Inspection Drawer                                     */}
      {/* ------------------------------------------------------------------ */}
      <DetailDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        title={selectedAlert ? `${SEVERITY_LABEL[selectedAlert.severity] || 'Alert'} Inspection` : 'Alert Details'}
      >
        {selectedAlert && (
          <div className="space-y-4">
            <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-4 space-y-2">
              <span className="font-mono text-xs text-[#A0A7B4]">Alert: {selectedAlert.key}</span>
              <h3 className="text-sm font-semibold text-[#0F1B2D]">{selectedAlert.title}</h3>
              <p className="text-xs text-[#4A5568] leading-relaxed">{selectedAlert.detail}</p>
            </div>

            <div className="space-y-2 text-xs">
              <div className="flex justify-between py-2 border-b border-[#E5E1D8]">
                <span className="text-[#4A5568]">Originating Area</span>
                <span className="font-medium text-[#0F1B2D]">
                  {CATEGORY_LABEL[selectedAlert.category] || selectedAlert.category}
                </span>
              </div>
              <div className="flex justify-between py-2 border-b border-[#E5E1D8]">
                <span className="text-[#4A5568]">Matching Records</span>
                <span className="font-medium text-[#0F1B2D]">{fmtCount(selectedAlert.count)}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-[#E5E1D8]">
                <span className="text-[#4A5568]">Logged Timestamp</span>
                <span className="font-medium text-[#0F1B2D]">{fmtDateTime(selectedAlert.occurred_at)}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-[#E5E1D8]">
                <span className="text-[#4A5568]">Target Resolution Action</span>
                <Link href={selectedAlert.link} className="text-[#B8955A] font-medium hover:underline">
                  Open Target Module →
                </Link>
              </div>
            </div>

            <p className="text-[11px] text-[#4A5568] leading-relaxed">
              This alert clears by itself once its records are handled in the queue.
            </p>

            <div className="pt-4 flex gap-2">
              <Link
                href={selectedAlert.link}
                className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F1B2D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#1C2B42] transition"
              >
                Open Queue & Resolve
              </Link>
              <Btn
                secondary
                onClick={() => setDrawerOpen(false)}
              >
                Close
              </Btn>
            </div>
          </div>
        )}
      </DetailDrawer>
    </AdminShell>
  );
}

export { AdminDashboardPage };
