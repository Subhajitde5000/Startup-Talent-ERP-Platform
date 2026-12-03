'use client';

/**
 * /admin/analytics (Step 15q). Every figure comes from GET /admin/analytics
 * for the chosen range: account and verification totals, activation and
 * M3 retention, the per-role funnel, insights compared with the previous
 * period (left out below 10 cases) and per-area figures for the section
 * tabs. Platform volume has no source before Step 14 and shows "—".
 * Export builds the CSV in the browser from the loaded response.
 */
import React, { useState, useEffect, useCallback } from 'react';
import {
  TrendingUp,
  Download,
  RefreshCcw,
  CheckCircle2,
  AlertTriangle,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import {
  Card,
  Btn,
  TabBar,
  RangeFilter,
  ResponsiveTable,
  MetricCard,
  toast,
} from '@/components/admin-ui';
import { NO_BILLING, fmtCount, fmtDate } from '../users/format';
import { downloadCsv } from '../dashboard/dashboard-data';
import { analyticsTabs, rangeFilters, funnelStages, funnelRoles } from './analytics-data';

const pct = (v) =>
  v === null || v === undefined ? '—' : `${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 1 })}%`;

function metricValue(m) {
  if (m.value === null || m.value === undefined) return '—';
  if (m.unit === 'percent') return pct(m.value);
  if (m.unit === 'hours') return `${Number(m.value).toLocaleString('en-IN', { maximumFractionDigits: 1 })}h`;
  if (m.unit === 'ratio') return Number(m.value).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return fmtCount(m.value);
}

function kpiCards(k) {
  return [
    { label: 'Registered Accounts', value: fmtCount(k.registered_accounts), sub: 'All roles, staff included', status: 'live' },
    {
      label: 'Verified Ratio',
      value: `Startups ${pct(k.verified_startups_pct)} · Mentors ${pct(k.verified_mentors_pct)}`,
      sub: 'KYC verified',
      status: 'live',
    },
    { label: 'Active Monthly Accounts', value: fmtCount(k.active_28d), sub: 'Signed in last 28d', status: 'live' },
    {
      label: 'Activation Conversion',
      value: pct(k.activation_pct),
      sub: `First key action within 7d · ${fmtCount(k.activation_cohort)} new in range`,
      status: 'standard',
    },
    { label: 'Gross Platform Volume', value: '—', sub: `${NO_BILLING} (Step 14)`, status: null },
    {
      label: 'Cohort Retention (M3)',
      value: pct(k.retention_m3_pct),
      sub: `Active last 28d · ${fmtCount(k.retention_m3_cohort)} signed up 90–180d ago`,
      status: 'standard',
    },
  ];
}

export default function AdminAnalyticsPage({ initialTab = 'overview' }) {
  return (
    <RoleGuard adminLevel="analyst">
      <AnalyticsView initialTab={initialTab} />
    </RoleGuard>
  );
}

function AnalyticsView({ initialTab }) {
  const [activeTab, setActiveTab] = useState(initialTab);
  const [activeRange, setActiveRange] = useState('30-days');
  const [state, setState] = useState({ data: null, error: '', loading: true });
  const [reload, setReload] = useState(0);
  const [manualSync, setManualSync] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setState((s) => ({ ...s, error: '', loading: true }));
    api.admin.insights
      .analytics(activeRange, controller.signal)
      .then((data) => setState({ data, error: '', loading: false }))
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setState((s) => ({ ...s, error: err?.message || 'Could not load analytics.', loading: false }));
        }
      });
    return () => controller.abort();
  }, [activeRange, reload]);

  useEffect(() => {
    if (!manualSync || state.loading) return;
    setManualSync(false);
    if (!state.error) toast('Analytics refreshed');
  }, [manualSync, state.loading, state.error]);

  const handleRefresh = useCallback(() => {
    setManualSync(true);
    setReload((k) => k + 1);
  }, []);

  // Keep showing the previous range's figures only while the new one loads.
  const data = state.data && state.data.range === activeRange ? state.data : null;
  const insights = data?.insights ?? [];
  const section = data?.sections.find((sec) => sec.key === activeTab) ?? null;
  const funnelByRole = Object.fromEntries((data?.funnel ?? []).map((row) => [row.role, row]));
  const rangeLabel = rangeFilters.find((r) => r.key === activeRange)?.label ?? activeRange;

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
        funnelStages.map((st) => ['funnel', `${row.role}.${st.key}`, row[st.key], ''])
      ),
      ...data.sections.flatMap((sec) =>
        sec.metrics.map((m) => [sec.key, m.key, m.value ?? '', `${m.unit}${m.in_range ? '; in range' : '; now'}`])
      ),
      ...data.insights.map((ins) => ['insight', ins.key, ins.type, ins.text]),
    ]);
    toast('Analytics exported as CSV');
  };

  return (
    <AdminShell active="Analytics" onRefresh={handleRefresh}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6 border-b border-[#E5E1D8] pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">Platform Analytics & Cohorts</h1>
          <p className="text-xs text-[#4A5568] mt-1 max-w-2xl">
            Aggregate signup conversions, role-wise funnel progression, GMV trends, and marketplace retention.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Btn small secondary icon={RefreshCcw} onClick={handleRefresh} disabled={state.loading} title="Sync analytics">
            {state.loading && data ? 'Syncing...' : 'Sync'}
          </Btn>
          <Btn
            small
            secondary
            icon={Download}
            onClick={handleExport}
            disabled={!data}
            title="Export metrics"
          >
            Export
          </Btn>
        </div>
      </div>

      {state.error && (
        <div className="mb-4">
          <ErrorBlock message={state.error} onRetry={handleRefresh} title="Could not load analytics" />
        </div>
      )}

      {/* KPI Overview */}
      {data ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 mb-6">
          {kpiCards(data.kpis).map((kpi) => (
            <MetricCard key={kpi.label} label={kpi.label} value={kpi.value} sub={kpi.sub} status={kpi.status} />
          ))}
        </div>
      ) : (
        !state.error && (
          <div className="mb-6">
            <LoadingBlock label="Loading analytics" rows={1} />
          </div>
        )
      )}

      {/* Tabs */}
      <TabBar active={activeTab} onChange={setActiveTab} tabs={analyticsTabs} />

      {/* Date Range Filter */}
      <div className="flex items-center justify-between border-b border-[#E5E1D8] pb-3 mb-6">
        <RangeFilter active={activeRange} onChange={setActiveRange} filters={rangeFilters} />
        {data && (
          <span className="hidden sm:block text-[11px] text-[#4A5568] whitespace-nowrap">
            {fmtDate(data.start)} – {fmtDate(data.end)}
          </span>
        )}
      </div>

      {data && activeTab !== 'overview' && (
        <div className="mb-6 space-y-2.5">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-[#4A5568]">
            {analyticsTabs.find((t) => t.key === activeTab)?.label}
          </h2>
          {section && section.metrics.length ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
              {section.metrics.map((m) => (
                <MetricCard
                  key={m.key}
                  label={m.label}
                  value={metricValue(m)}
                  sub={m.in_range ? rangeLabel : 'Now / all time'}
                  status={null}
                />
              ))}
            </div>
          ) : (
            <EmptyBlock title="No figures for this area yet" />
          )}
        </div>
      )}

      {/* Automated Editorial Insights */}
      {data && activeTab === 'overview' && (
      <div className="mb-6 space-y-2.5">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-[#4A5568]">
          Automated Insights ({insights.length})
        </h2>
        {insights.length === 0 ? (
          <EmptyBlock
            title="Not enough data in this period yet"
            hint="Insights compare this range with the one before it and appear once both have at least 10 cases."
          />
        ) : (
        <div className="grid gap-2.5 sm:grid-cols-3">
          {insights.map((ins) => (
            <div
              key={ins.key}
              className="flex items-start gap-2.5 rounded-xl border border-[#E5E1D8] bg-white p-3.5 text-xs shadow-xs"
            >
              {ins.type === 'positive' ? (
                <CheckCircle2 size={16} className="text-emerald-600 shrink-0 mt-0.5" />
              ) : (
                <AlertTriangle size={16} className="text-amber-600 shrink-0 mt-0.5" />
              )}
              <p className="text-[#0F1B2D] leading-relaxed">{ins.text}</p>
            </div>
          ))}
        </div>
        )}
      </div>
      )}

      {/* Funnel Progress Matrix */}
      {data && (
      <Card title="Role-Wise Funnel Progression" titleIcon={TrendingUp} padded={false}>
        <ResponsiveTable>
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                {['Lifecycle Stage', ...funnelRoles.map((r) => r.label)].map((h) => (
                  <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {funnelStages.map((stg) => (
                <tr key={stg.key} className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4]">
                  <td className="p-3 font-semibold text-[#0F1B2D] whitespace-nowrap">{stg.stage}</td>
                  {funnelRoles.map((r) => (
                    <td
                      key={r.key}
                      className={`p-3 font-mono text-[#0F1B2D] whitespace-nowrap ${r.key === 'jobseeker' ? 'font-medium' : ''}`}
                    >
                      {fmtCount(funnelByRole[r.key]?.[stg.key] ?? 0)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </ResponsiveTable>
        <p className="px-3 pb-3 text-[11px] text-[#4A5568]">
          Accounts created in {rangeLabel.toLowerCase()}; first key action counts at any time since.
        </p>
      </Card>
      )}
    </AdminShell>
  );
}

export { AdminAnalyticsPage };
