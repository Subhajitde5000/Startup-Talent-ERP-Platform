'use client';

/**
 * /admin/analytics — Every figure comes from GET /admin/analytics for the
 * chosen range: account and verification totals, activation and M3 retention,
 * the per-role funnel, insights compared with the previous period (left out
 * below 10 cases) and per-area figures for the section tabs. Platform volume
 * has no source before Step 14 and shows "—". Export builds the CSV in the
 * browser from the loaded response.
 */
import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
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
  ProgressBar,
  StatCard,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import RoleGuard from '@/components/role-guard';
import {
  api,
  type AdminAnalytics,
  type AdminAnalyticsRange,
  type AdminFunnelRow,
  type AdminSectionMetric,
} from '@/lib/api/client';
import type { IconName } from '@/lib/icons';
import { useAdminAuth } from '@/lib/auth-context';
import { NO_BILLING, fmtCount, fmtDate } from '../users/format';
import { AdminAnalyticsSkeletonContent } from './loading';

const ANALYTICS_TABS: Array<{ key: string; label: string }> = [
  { key: 'overview', label: 'Platform Overview' },
  { key: 'startups', label: 'Startups & Rounds' },
  { key: 'mentors', label: 'Mentors & Sessions' },
  { key: 'investors', label: 'Investors & Data Rooms' },
  { key: 'jobs', label: 'Job Applications & Hires' },
  { key: 'marketplace-health', label: 'Marketplace Health' },
];

const RANGE_FILTERS: Array<{ value: AdminAnalyticsRange; label: string }> = [
  { value: '7-days', label: 'Last 7 days' },
  { value: '30-days', label: 'Last 30 days' },
  { value: '90-days', label: 'Last 90 days' },
  { value: 'this-quarter', label: 'This quarter' },
  { value: 'this-year', label: 'This financial year' },
];

const FUNNEL_STAGES: Array<{
  key: 'registered' | 'profile_completed' | 'verified' | 'first_key_action';
  stage: string;
}> = [
  { key: 'registered', stage: '1. Account Registered' },
  { key: 'profile_completed', stage: '2. Profile Completed' },
  { key: 'verified', stage: '3. Identity Verified' },
  { key: 'first_key_action', stage: '4. First Key Action' },
];

const FUNNEL_ROLES: Array<{ key: string; label: string }> = [
  { key: 'startup', label: 'Startups' },
  { key: 'mentor', label: 'Mentors' },
  { key: 'investor', label: 'Investors' },
  { key: 'employer', label: 'Employers' },
  { key: 'jobseeker', label: 'Job Seekers' },
];

const TAB_ICONS: Record<string, IconName> = {
  startups: 'startupProfile',
  mentors: 'mentor',
  investors: 'investors',
  jobs: 'hiring',
  'marketplace-health': 'activity',
};

function pct(v: number | null | undefined): string {
  return v === null || v === undefined
    ? '—'
    : `${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`;
}

function metricValue(m: AdminSectionMetric): string {
  if (m.value === null || m.value === undefined) return '—';
  if (m.unit === 'percent') return pct(m.value);
  if (m.unit === 'hours') {
    return `${Number(m.value).toLocaleString('en-IN', { maximumFractionDigits: 1 })}h`;
  }
  if (m.unit === 'ratio') {
    return Number(m.value).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  }
  return fmtCount(m.value);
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

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

function AnalyticsView({ initialTab = 'overview' }: { initialTab?: string }) {
  const adminAuth = useAdminAuth() as unknown as {
    admin?: { name?: string | null; email?: string | null } | null;
  } | null;
  const admin = adminAuth?.admin ?? null;
  const { toast } = useToast();

  const [activeTab, setActiveTab] = useState(initialTab);
  const [activeRange, setActiveRange] = useState<AdminAnalyticsRange>('30-days');
  const [state, setState] = useState<{
    data: AdminAnalytics | null;
    error: string;
    loading: boolean;
  }>({ data: null, error: '', loading: true });
  const [reload, setReload] = useState(0);
  const [manualSync, setManualSync] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setState((s) => ({ ...s, error: '', loading: true }));
    api.admin.insights
      .analytics(activeRange, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setState({ data, error: '', loading: false });
        }
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; message?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) {
          setState((s) => ({
            ...s,
            error: e?.message || 'Could not load analytics.',
            loading: false,
          }));
        }
      });
    return () => controller.abort();
  }, [activeRange, reload]);

  useEffect(() => {
    if (!manualSync || state.loading) return;
    setManualSync(false);
    if (!state.error) {
      toast({ title: 'Analytics refreshed' });
    }
  }, [manualSync, state.loading, state.error, toast]);

  const handleRefresh = useCallback(() => {
    setManualSync(true);
    setReload((k) => k + 1);
  }, []);

  const data = state.data && state.data.range === activeRange ? state.data : null;
  const refreshing = state.loading && Boolean(state.data);
  const insights = useMemo(() => data?.insights ?? [], [data]);
  const funnelByRole = useMemo<Record<string, AdminFunnelRow>>(
    () => Object.fromEntries((data?.funnel ?? []).map((row) => [row.role, row])),
    [data],
  );
  const rangeLabel =
    RANGE_FILTERS.find((r) => r.value === activeRange)?.label ?? activeRange;

  const handleExport = () => {
    if (!data) return;
    const k = data.kpis;
    downloadCsv(`admin-analytics-${data.range}-${data.generated_at.slice(0, 10)}.csv`, [
      ['section', 'metric', 'value', 'detail'],
      ['range', data.range, data.start, data.end],
      ['kpi', 'registered_accounts', k.registered_accounts, ''],
      ['kpi', 'verified_startups_pct', k.verified_startups_pct ?? '', ''],
      ['kpi', 'verified_mentors_pct', k.verified_mentors_pct ?? '', ''],
      ['kpi', 'active_28d', k.active_28d, ''],
      ['kpi', 'activation_pct', k.activation_pct ?? '', `cohort ${k.activation_cohort}`],
      ['kpi', 'retention_m3_pct', k.retention_m3_pct ?? '', `cohort ${k.retention_m3_cohort}`],
      ...data.funnel.flatMap((row) =>
        FUNNEL_STAGES.map((st) => ['funnel', `${row.role}.${st.key}`, row[st.key], '']),
      ),
      ...data.sections.flatMap((sec) =>
        sec.metrics.map((m) => [
          sec.key,
          m.key,
          m.value ?? '',
          `${m.unit}${m.in_range ? '; in range' : '; now'}`,
        ]),
      ),
      ...data.insights.map((ins) => ['insight', ins.key, ins.type, ins.text]),
    ]);
    toast({ title: 'Analytics exported as CSV' });
  };

  const tabItems = useMemo(
    () =>
      ANALYTICS_TABS.map((tab) => {
        if (tab.key === 'overview') {
          return {
            value: tab.key,
            label: tab.label,
            content: (
              <Card>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
                  <div>
                    <h2 className="fm-section-title" style={{ margin: 0 }}>
                      Automated insights
                    </h2>
                    <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                      Period-over-period shifts compared with the previous {rangeLabel.toLowerCase()}
                    </p>
                  </div>
                  <Badge variant="soft">{fmtCount(insights.length)} insights</Badge>
                </div>

                {insights.length === 0 ? (
                  <EmptyState
                    icon="analytics"
                    title="Not enough data in this period yet"
                    description="Insights compare this range with the one before it and appear once both have at least 10 cases."
                    actionLabel="Switch to 90 days"
                    onAction={() => setActiveRange('90-days')}
                  />
                ) : (
                  <div className="fm-row">
                    {insights.map((ins) => (
                      <Card
                        key={ins.key}
                        variant={ins.type === 'positive' ? 'soft' : 'warn'}
                        style={{
                          flex: '1 1 260px',
                          minWidth: 0,
                          padding: 16,
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: 10,
                        }}
                      >
                        <Icon
                          name={ins.type === 'positive' ? 'done' : 'warning'}
                          size={18}
                          style={{ flexShrink: 0, marginTop: 2 }}
                        />
                        <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>{ins.text}</p>
                      </Card>
                    ))}
                  </div>
                )}
              </Card>
            ),
          };
        }

        const section = data?.sections.find((sec) => sec.key === tab.key) ?? null;
        const iconName: IconName = TAB_ICONS[tab.key] || 'analytics';

        return {
          value: tab.key,
          label: tab.label,
          content: (
            <Card>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
                <h2 className="fm-section-title" style={{ margin: 0 }}>
                  {tab.label}
                </h2>
                <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>{rangeLabel}</span>
              </div>

              {section && section.metrics.length > 0 ? (
                <div className="fm-row">
                  {section.metrics.map((m) => (
                    <StatCard
                      key={m.key}
                      className="fm-stat-flex"
                      label={m.label}
                      value={m.value === null || m.value === undefined ? null : metricValue(m)}
                      icon={iconName}
                      hint={m.in_range ? rangeLabel : 'Now / all time'}
                    />
                  ))}
                </div>
              ) : (
                <EmptyState
                  icon={iconName}
                  title="No figures for this area yet"
                  description="Metrics will appear here once activity is recorded for this area in the selected range."
                  actionLabel="View platform overview"
                  onAction={() => setActiveTab('overview')}
                />
              )}
            </Card>
          ),
        };
      }),
    [data, insights, rangeLabel],
  );

  return (
    <AppShell role="admin" userName={admin?.name || admin?.email || 'Admin'}>
      {!state.data && state.loading ? (
        <AdminAnalyticsSkeletonContent />
      ) : !state.data && !state.loading && state.error ? (
        <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <PageHeader
            breadcrumbs={[{ label: 'Admin', href: '/admin/dashboard' }, { label: 'Analytics' }]}
            title="Platform Analytics & Cohorts"
            subtitle="Aggregate signup conversions, role-wise funnel progression, and marketplace retention."
          />
          <Banner
            action={
              <Button variant="sm" onClick={handleRefresh}>
                Retry
              </Button>
            }
          >
            <strong>Could not load analytics.</strong> {state.error}
          </Banner>
        </div>
      ) : (
        <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <PageHeader
            breadcrumbs={[{ label: 'Admin', href: '/admin/dashboard' }, { label: 'Analytics' }]}
            title="Platform Analytics & Cohorts"
            subtitle="Aggregate signup conversions, role-wise funnel progression, and marketplace retention."
            actions={
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                <Button
                  variant="ghost"
                  loading={state.loading}
                  onClick={handleRefresh}
                >
                  {!state.loading && <Icon name="activity" size={16} />}
                  <span>{state.loading && state.data ? 'Syncing…' : 'Sync'}</span>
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

          {refreshing && <ProgressBar value={65} aria-label="Refreshing analytics" />}

          {state.error && (
            <Banner
              action={
                <Button variant="sm" onClick={handleRefresh}>
                  Retry
                </Button>
              }
            >
              <strong>Could not refresh analytics.</strong> {state.error}
            </Banner>
          )}

          {data && (
            <>
              {/* Row 1: Hero Card (Activation & Retention) + Verification Summary (2:1) */}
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
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                      <span className="fm-eyebrow">Activation & cohort retention</span>
                      <Badge variant="soft">
                        {fmtDate(data.start)} – {fmtDate(data.end)}
                      </Badge>
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 28, alignItems: 'baseline' }}>
                      <div>
                        <div className="fm-display" style={{ fontSize: 48, fontWeight: 800, letterSpacing: '-0.035em' }}>
                          {pct(data.kpis.activation_pct)}
                        </div>
                        <div style={{ fontSize: 13, opacity: 0.85 }}>
                          Activation conversion · {fmtCount(data.kpis.activation_cohort)} new in range
                        </div>
                      </div>
                      <div>
                        <div className="fm-display" style={{ fontSize: 36, fontWeight: 700, letterSpacing: '-0.03em' }}>
                          {pct(data.kpis.retention_m3_pct)}
                        </div>
                        <div style={{ fontSize: 13, opacity: 0.85 }}>
                          M3 retention · {fmtCount(data.kpis.retention_m3_cohort)} signed up 90–180d ago
                        </div>
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <ProgressBar
                      value={data.kpis.activation_pct ?? 0}
                      aria-label="Activation conversion progress"
                    />
                    <span style={{ fontSize: 12, opacity: 0.8 }}>
                      First key action within 7 days of signup across all active roles.
                    </span>
                  </div>
                </Card>

                <Card
                  style={{
                    flex: '1 1 300px',
                    minWidth: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: 14,
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <h2 className="fm-card-title" style={{ margin: 0 }}>
                        Verification coverage
                      </h2>
                      <Badge variant="soft">KYC verified</Badge>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                        <span style={{ fontWeight: 600 }}>Startups</span>
                        <strong>{pct(data.kpis.verified_startups_pct)}</strong>
                      </div>
                      <ProgressBar
                        value={data.kpis.verified_startups_pct ?? 0}
                        aria-label="Verified startups percentage"
                      />
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                        <span style={{ fontWeight: 600 }}>Mentors</span>
                        <strong>{pct(data.kpis.verified_mentors_pct)}</strong>
                      </div>
                      <ProgressBar
                        value={data.kpis.verified_mentors_pct ?? 0}
                        aria-label="Verified mentors percentage"
                      />
                    </div>
                  </div>

                  <div style={{ paddingTop: 10, borderTop: '1px solid var(--fm-track)', fontSize: 13, color: 'var(--fm-muted)' }}>
                    Active monthly accounts (28d):{' '}
                    <strong style={{ color: 'var(--fm-ink)' }}>{fmtCount(data.kpis.active_28d)}</strong>
                  </div>
                </Card>
              </div>

              {/* Row 2: 4 KPI Stat Cards */}
              <div className="fm-row">
                <StatCard
                  className="fm-stat-flex"
                  label="Registered accounts"
                  value={fmtCount(data.kpis.registered_accounts)}
                  icon="team"
                  hint="All roles, staff included"
                />
                <StatCard
                  className="fm-stat-flex"
                  label="Active monthly (28d)"
                  value={fmtCount(data.kpis.active_28d)}
                  icon="candidates"
                  hint="Signed in last 28 days"
                />
                <StatCard
                  className="fm-stat-flex"
                  label="Cohort retention (M3)"
                  value={pct(data.kpis.retention_m3_pct)}
                  icon="revenue"
                  hint={`${fmtCount(data.kpis.retention_m3_cohort)} in 90–180d cohort`}
                />
                <StatCard
                  className="fm-stat-flex"
                  label="Gross platform volume"
                  value={null}
                  icon="billing"
                  actionLabel={NO_BILLING}
                  actionHref="/admin/billing"
                />
              </div>

              {/* Row 3: Date Range Filter */}
              <Card style={{ padding: '14px 20px' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                  <FilterChips
                    ariaLabel="Select analytics date range"
                    value={activeRange}
                    onChange={(val) => setActiveRange(val as AdminAnalyticsRange)}
                    options={RANGE_FILTERS}
                  />
                  <span style={{ fontSize: 12, color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                    {fmtDate(data.start)} – {fmtDate(data.end)}
                  </span>
                </div>
              </Card>

              {/* Row 4: Area Tabs + Insights / Section Metrics */}
              <Tabs
                value={activeTab}
                onValueChange={setActiveTab}
                items={tabItems}
              />

              {/* Row 5: Role-Wise Funnel Progression */}
              <Card>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
                  <div>
                    <h2 className="fm-section-title" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Icon name="revenue" size={18} />
                      <span>Role-wise funnel progression</span>
                    </h2>
                    <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                      Accounts created in {rangeLabel.toLowerCase()}; percentages show conversion from registration.
                    </p>
                  </div>
                </div>

                {/* Per-Role End-to-End Conversion Summary */}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 16 }}>
                  {FUNNEL_ROLES.map((r) => {
                    const row = funnelByRole[r.key];
                    const reg = row?.registered ?? 0;
                    const act = row?.first_key_action ?? 0;
                    const convPct = reg > 0 ? Math.round((act * 100) / reg) : null;
                    return (
                      <div
                        key={r.key}
                        style={{
                          flex: '1 1 145px',
                          minWidth: 0,
                          padding: '10px 12px',
                          borderRadius: 'var(--fm-r-sm)',
                          border: '1px solid var(--fm-border)',
                          background: 'var(--fm-bg)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                        }}
                      >
                        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>{r.label}</span>
                        <Badge variant={convPct !== null && convPct >= 50 ? 'soft' : 'warn'}>
                          {convPct === null ? '—' : `${convPct}%`}
                        </Badge>
                      </div>
                    );
                  })}
                </div>

                {/* Desktop Table (10px row padding, 1px dividers, no zebra stripes) */}
                <div className="hidden md:block" style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--fm-border)' }}>
                        <th style={{ padding: '10px 12px', color: 'var(--fm-muted)', fontWeight: 600, whiteSpace: 'nowrap' }}>
                          Lifecycle Stage
                        </th>
                        {FUNNEL_ROLES.map((r) => (
                          <th
                            key={r.key}
                            style={{ padding: '10px 12px', color: 'var(--fm-muted)', fontWeight: 600, whiteSpace: 'nowrap' }}
                          >
                            {r.label}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {FUNNEL_STAGES.map((stg) => (
                        <tr key={stg.key} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                          <td style={{ padding: '12px', fontWeight: 700, whiteSpace: 'nowrap' }}>
                            {stg.stage}
                          </td>
                          {FUNNEL_ROLES.map((r) => {
                            const row = funnelByRole[r.key];
                            const val = row?.[stg.key] ?? 0;
                            const reg = row?.registered ?? 0;
                            const ratio = reg > 0 ? Math.min(1, Math.max(0, val / reg)) : 0;
                            const stagePct = reg > 0 ? Math.round(ratio * 100) : null;
                            return (
                              <td
                                key={r.key}
                                style={{ padding: '10px 12px', fontWeight: 500, whiteSpace: 'nowrap', minWidth: 120 }}
                              >
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                                  <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
                                    <span style={{ fontWeight: 700 }}>{fmtCount(val)}</span>
                                    <span style={{ fontSize: 11, color: 'var(--fm-muted)' }}>
                                      {stagePct === null ? '—' : `${stagePct}%`}
                                    </span>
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
                                        background: stg.key === 'first_key_action' ? 'var(--fm-gold)' : 'var(--fm-green)',
                                        transform: `scaleX(${ratio})`,
                                        transformOrigin: 'left',
                                      }}
                                    />
                                  </div>
                                </div>
                              </td>
                            );
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Stacked Cards (< 768px) */}
                <div className="md:hidden" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {FUNNEL_STAGES.map((stg) => (
                    <Card key={stg.key} style={{ padding: 14 }}>
                      <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 10 }}>{stg.stage}</div>
                      <div className="fm-list">
                        {FUNNEL_ROLES.map((r) => {
                          const row = funnelByRole[r.key];
                          const val = row?.[stg.key] ?? 0;
                          const reg = row?.registered ?? 0;
                          const ratio = reg > 0 ? Math.min(1, Math.max(0, val / reg)) : 0;
                          const stagePct = reg > 0 ? Math.round(ratio * 100) : null;
                          return (
                            <div key={r.key} className="fm-list__row" style={{ padding: '8px 0', flexDirection: 'column', alignItems: 'stretch', gap: 5 }}>
                              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                                <span style={{ color: 'var(--fm-muted)', fontSize: 13 }}>{r.label}</span>
                                <span style={{ fontSize: 13 }}>
                                  <strong>{fmtCount(val)}</strong>{' '}
                                  <span style={{ fontSize: 11, color: 'var(--fm-muted)' }}>
                                    ({stagePct === null ? '—' : `${stagePct}%`})
                                  </span>
                                </span>
                              </div>
                              <div
                                aria-hidden="true"
                                style={{
                                  height: 5,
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
                                    background: stg.key === 'first_key_action' ? 'var(--fm-gold)' : 'var(--fm-green)',
                                    transform: `scaleX(${ratio})`,
                                    transformOrigin: 'left',
                                  }}
                                />
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </Card>
                  ))}
                </div>
              </Card>
            </>
          )}
        </div>
      )}
    </AppShell>
  );
}

export default function AdminAnalyticsPage() {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <ToastProvider>
        <Suspense
          fallback={
            <AppShell role="admin">
              <AdminAnalyticsSkeletonContent />
            </AppShell>
          }
        >
          <AnalyticsView />
        </Suspense>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
