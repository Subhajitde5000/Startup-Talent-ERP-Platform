'use client';

/**
 * /admin/system (Step 15m, read-only): service status, incidents and alerts
 * from /admin/system/* (analyst and above). Service figures (SLO, p95, error
 * rate) are the latest health check staff recorded; there is no live probe,
 * uptime history, public status page or maintenance calendar yet, so those
 * parts say so instead of showing made-up numbers.
 */
import React, { useState, useEffect, useCallback, useMemo } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  Server,
  RefreshCcw,
  ExternalLink,
  ChevronRight,
  Globe,
  Wrench,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { fmtCount, fmtDateTime, label } from '../users/format';
import { ActionToast } from '../users/reason-dialog';
import {
  Card,
  Btn,
  StatChip,
  TabBar,
  ResponsiveTable,
  DetailDrawer,
  MetricCard,
  toast,
} from '@/components/admin-ui';

const LIST_LIMIT = 100;

const systemTabs = [
  { key: 'overview', label: 'Overview' },
  { key: 'services-and-slos', label: 'Services and SLOs' },
  { key: 'alerts', label: 'Alerts' },
  { key: 'incidents', label: 'Incidents' },
  { key: 'status-page', label: 'Status Page' },
  { key: 'maintenance', label: 'Maintenance & Changes' },
];

const SEVERITY_RANK = { critical: 0, high: 1, medium: 2 };
const STATUS_TEXT = {
  operational: 'Operational',
  maintenance: 'Maintenance',
  degraded: 'Degraded',
  partial_outage: 'Partial outage',
  major_outage: 'Major outage',
};

const chip = (s) => (s ? String(s).replace(/_/g, '-') : 'unknown');
const pct = (v) => (v === null || v === undefined ? '—' : `${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 3 })}%`);
const ms = (v) => (v === null || v === undefined ? '—' : `${fmtCount(v)}ms`);

export default function AdminSystemPage({ initialTab = 'overview' }) {
  return (
    <RoleGuard adminLevel="analyst">
      <SystemConsole initialTab={initialTab} />
    </RoleGuard>
  );
}

function useLoad(load, reloadKey) {
  const [state, setState] = useState({ data: null, error: '' });
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal)
      .then((data) => setState({ data, error: '' }))
      .catch((err) => {
        if (err?.name !== 'AbortError') setState({ data: null, error: err?.message || 'Could not load this data.' });
      });
    return () => controller.abort();
  }, [load, reloadKey]);
  return state;
}

const loadSummary = (signal) => api.admin.system.summary(signal);
const loadServices = (signal) => api.admin.system.listServices({ limit: LIST_LIMIT }, signal);
const loadAlerts = (signal) => api.admin.system.listAlerts({ limit: LIST_LIMIT }, signal);
const loadIncidents = (signal) => api.admin.system.listIncidents({ limit: LIST_LIMIT }, signal);
const loadOpenIncidents = (signal) => api.admin.system.listIncidents({ open: true, limit: LIST_LIMIT }, signal);

function SystemConsole({ initialTab }) {
  const [activeTab, setActiveTab] = useState(initialTab);
  const [selectedService, setSelectedService] = useState(null);
  const [reload, setReload] = useState(0);

  const summary = useLoad(loadSummary, reload);
  const services = useLoad(loadServices, reload);
  const alerts = useLoad(loadAlerts, reload);
  const incidents = useLoad(loadIncidents, reload);
  const openIncidents = useLoad(loadOpenIncidents, reload);

  const handleRefresh = useCallback(() => {
    setReload((k) => k + 1);
    toast('System status reloaded');
  }, []);
  const retry = () => setReload((k) => k + 1);

  // Banner: the most severe unresolved incident (newest first on a tie).
  const banner = useMemo(() => {
    const items = openIncidents.data?.items || [];
    return [...items].sort(
      (a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || new Date(b.started_at) - new Date(a.started_at),
    )[0] || null;
  }, [openIncidents.data]);

  const s = summary.data;
  const bySeverity = s
    ? ['critical', 'high', 'medium']
        .filter((k) => s.open_incidents_by_severity?.[k])
        .map((k) => `${fmtCount(s.open_incidents_by_severity[k])} ${k}`)
        .join(' · ')
    : '';
  const summaryStrip = [
    {
      label: 'Overall Status',
      value: s ? (s.overall_status ? STATUS_TEXT[s.overall_status] : '—') : '…',
      status: s?.overall_status ? chip(s.overall_status) : null,
      sub: s
        ? !s.overall_status
          ? 'No tier-1 services recorded'
          : s.tier1_not_operational
            ? `${fmtCount(s.tier1_not_operational)} tier-1 services not operational`
            : 'All tier-1 services operational'
        : 'Loading',
    },
    {
      label: 'Open Incidents',
      value: s ? fmtCount(s.open_incidents) : '…',
      status: s && s.open_incidents ? 'medium' : 'resolved',
      sub: s ? bySeverity || 'No unresolved incidents' : 'Loading',
    },
    {
      label: 'Firing Alerts',
      value: s ? fmtCount(s.firing_alerts) : '…',
      status: 'firing',
      sub: s ? `${fmtCount(s.acknowledged_alerts)} acknowledged, not resolved` : 'Loading',
    },
    { label: 'Uptime (30d)', value: '—', status: null, sub: 'Not tracked yet' },
  ];

  return (
    <AdminShell active="System Health" onRefresh={handleRefresh}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6 border-b border-[#E5E1D8] pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">System Health & Telemetry</h1>
          <p className="text-xs text-[#4A5568] mt-1 max-w-2xl">
            SLO attainment, API latencies, error rates, incidents and alerts from the latest recorded health checks.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Btn small secondary icon={RefreshCcw} onClick={handleRefresh} title="Reload system status">
            Sync
          </Btn>
          <Link
            href="/admin/help"
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E1D8] bg-white px-3 py-1.5 text-xs font-medium text-[#0F1B2D] hover:bg-[#FAF8F4]"
          >
            Incident Runbooks <ExternalLink size={12} />
          </Link>
        </div>
      </div>

      {/* KPI Overview */}
      {summary.error ? (
        <div className="mb-6">
          <ErrorBlock title="Could not load the system summary" message={summary.error} onRetry={retry} />
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-6">
          {summaryStrip.map((m) => (
            <MetricCard key={m.label} label={m.label} value={m.value} sub={m.sub} status={m.status} />
          ))}
        </div>
      )}

      {/* Tabs */}
      <TabBar active={activeTab} onChange={setActiveTab} tabs={systemTabs} />

      {/* Overview & Services */}
      {(activeTab === 'overview' || activeTab === 'services-and-slos') && (
        <div className="space-y-6">
          {/* Active Incident Banner: the most severe unresolved incident */}
          {banner && (
            <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-xs">
              <div className="flex items-center justify-between mb-1 gap-2">
                <span className="font-bold text-amber-900 flex items-center gap-1.5">
                  <AlertTriangle size={15} /> Active {label(banner.severity)} incident: {banner.reference} · {banner.title}
                </span>
                <StatChip status={banner.state} />
              </div>
              <p className="text-amber-800">
                {banner.impact || banner.affected || `Started ${fmtDateTime(banner.started_at)}.`}
              </p>
            </div>
          )}

          {/* Core Services Table */}
          <Card title="Tier 1 & Tier 2 Microservices Status" titleIcon={Server} padded={false}>
            <LoadState state={services} onRetry={retry} noun="services" emptyHint="Managers register services through the system API; each change is audited.">
              {(page) => (
                <ResponsiveTable>
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                        {['Service', 'Tier', 'SLO Attainment', 'p95 Latency', 'Error Rate', 'Owner', 'Status', ''].map((h) => (
                          <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {page.items.map((svc) => (
                        <tr
                          key={svc.id}
                          onClick={() => setSelectedService(svc)}
                          className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] cursor-pointer transition"
                        >
                          <td className="p-3 font-semibold text-[#0F1B2D] whitespace-nowrap">{svc.name}</td>
                          <td className="p-3 whitespace-nowrap font-mono text-[#4A5568]">Tier {svc.tier}</td>
                          <td className="p-3 font-medium text-[#0F1B2D] whitespace-nowrap">{pct(svc.slo_attainment)}</td>
                          <td className="p-3 font-mono text-[#0F1B2D] whitespace-nowrap">{ms(svc.p95_ms)}</td>
                          <td className="p-3 font-mono text-[#4A5568] whitespace-nowrap">{pct(svc.error_rate_pct)}</td>
                          <td className="p-3 capitalize text-[#4A5568] whitespace-nowrap">{label(svc.owner)}</td>
                          <td className="p-3 whitespace-nowrap">
                            <StatChip status={chip(svc.status)} />
                          </td>
                          <td className="p-3 text-right">
                            <ChevronRight size={14} className="text-[#A0A7B4]" />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <ListFooter page={page} />
                </ResponsiveTable>
              )}
            </LoadState>
          </Card>
        </div>
      )}

      {/* Alerts Tab */}
      {activeTab === 'alerts' && (
        <Card title="Firing Telemetry Alerts" titleIcon={AlertTriangle}>
          <LoadState state={alerts} onRetry={retry} noun="alerts" emptyHint="Support staff raise alerts through the system API; each change is audited.">
            {(page) => (
              <ResponsiveTable>
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                      {['Alert ID', 'Service', 'Trigger Rule', 'Severity', 'Triggered', 'State'].map((h) => (
                        <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {page.items.map((a) => (
                      <tr key={a.id} className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4]">
                        <td className="p-3 font-mono font-medium text-[#0F1B2D]" title={a.id}>{a.id.slice(0, 8)}</td>
                        <td className="p-3 font-medium text-[#0F1B2D]">{a.service.name}</td>
                        <td className="p-3 text-[#4A5568]">
                          {a.rule}
                          {a.incident && <span className="ml-1 font-mono text-[11px] text-[#718096]">({a.incident.reference})</span>}
                        </td>
                        <td className="p-3"><StatChip status={a.severity} /></td>
                        <td className="p-3 text-[#4A5568]">{fmtDateTime(a.started_at)}</td>
                        <td className="p-3"><StatChip status={a.state} /></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <ListFooter page={page} />
              </ResponsiveTable>
            )}
          </LoadState>
        </Card>
      )}

      {/* Incidents Tab */}
      {activeTab === 'incidents' && (
        <Card title="Recent Incident Timeline" titleIcon={Activity}>
          <LoadState state={incidents} onRetry={retry} noun="incidents" emptyHint="Support staff open incidents through the system API; each change is audited.">
            {(page) => (
              <ResponsiveTable>
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                      {['Incident ID', 'Title', 'Severity', 'State', 'Started', 'Impact Scope'].map((h) => (
                        <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {page.items.map((inc) => (
                      <tr key={inc.id} className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4]">
                        <td className="p-3 font-mono font-medium text-[#0F1B2D]">{inc.reference}</td>
                        <td className="p-3 font-medium text-[#0F1B2D]">{inc.title}</td>
                        <td className="p-3"><StatChip status={inc.severity} /></td>
                        <td className="p-3"><StatChip status={inc.state} /></td>
                        <td className="p-3 text-[#4A5568]">{fmtDateTime(inc.started_at)}</td>
                        <td className="p-3 text-[#4A5568]">{inc.impact || inc.affected || '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <ListFooter page={page} />
              </ResponsiveTable>
            )}
          </LoadState>
        </Card>
      )}

      {/* Status page and maintenance: no backend yet */}
      {activeTab === 'status-page' && (
        <Card title="Public Status Page" titleIcon={Globe} padded>
          <EmptyBlock
            title="No public status page yet"
            hint="There is no public status page to publish to, so nothing is shown to users from here."
          />
        </Card>
      )}
      {activeTab === 'maintenance' && (
        <Card title="Maintenance & Changes" titleIcon={Wrench} padded>
          <EmptyBlock
            title="Maintenance windows and changes are not tracked yet"
            hint="There is no record of maintenance windows or change requests yet."
          />
        </Card>
      )}

      {/* Service Drawer */}
      {selectedService && (
        <DetailDrawer
          open
          onClose={() => setSelectedService(null)}
          title={`Service: ${selectedService.name}`}
        >
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-2 gap-3 rounded-xl bg-[#FAF8F4] border border-[#E5E1D8] p-3">
              <div>
                <span className="text-[#A0A7B4] block text-[11px]">SLO Attainment</span>
                <span className="text-sm font-bold text-[#0F1B2D]">{pct(selectedService.slo_attainment)}</span>
              </div>
              <div>
                <span className="text-[#A0A7B4] block text-[11px]">p95 Latency</span>
                <span className="text-sm font-semibold text-[#0F1B2D] font-mono">{ms(selectedService.p95_ms)}</span>
              </div>
              <div>
                <span className="text-[#A0A7B4] block text-[11px]">Error Rate</span>
                <span className="font-mono text-[#0F1B2D]">{pct(selectedService.error_rate_pct)}</span>
              </div>
              <div>
                <span className="text-[#A0A7B4] block text-[11px]">Owner Team</span>
                <span className="capitalize text-[#0F1B2D]">{label(selectedService.owner)}</span>
              </div>
              <div>
                <span className="text-[#A0A7B4] block text-[11px]">Last Health Check</span>
                <span className="text-[#0F1B2D]">{fmtDateTime(selectedService.checked_at)}</span>
              </div>
              <div>
                <span className="text-[#A0A7B4] block text-[11px]">Open Alerts</span>
                <span className="font-mono text-[#0F1B2D]">{fmtCount(selectedService.open_alerts)}</span>
              </div>
            </div>
            <div className="flex gap-2 pt-2">
              <Btn onClick={() => setSelectedService(null)} className="flex-1">
                Close
              </Btn>
            </div>
          </div>
        </DetailDrawer>
      )}
      <ActionToast />
    </AdminShell>
  );
}

function LoadState({ state, onRetry, noun, emptyHint, children }) {
  if (state.error) return <ErrorBlock title={`Could not load the ${noun}`} message={state.error} onRetry={onRetry} />;
  if (!state.data) return <LoadingBlock label={`Loading ${noun}`} />;
  if (state.data.items.length === 0) return <EmptyBlock title={`No ${noun} recorded yet`} hint={emptyHint} />;
  return children(state.data);
}

function ListFooter({ page }) {
  if (page.total <= page.items.length) return null;
  return (
    <p className="border-t border-[#E5E1D8] p-3 text-[11px] text-[#718096]">
      Showing the first {fmtCount(page.items.length)} of {fmtCount(page.total)}.
    </p>
  );
}

export { AdminSystemPage };
