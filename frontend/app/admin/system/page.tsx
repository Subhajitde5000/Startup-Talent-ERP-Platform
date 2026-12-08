'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import RoleGuard from '@/components/role-guard';
import { api, ApiError } from '@/lib/api/client';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  Drawer,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  SkeletonRow,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { fmtCount, fmtDateTime, label } from '../users/format';
import { AdminSystemSkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

type SystemSummary = Awaited<ReturnType<typeof api.admin.system.summary>>;
type ServicesPage = Awaited<ReturnType<typeof api.admin.system.listServices>>;
type ServiceRow = ServicesPage['items'][number];
type AlertsPage = Awaited<ReturnType<typeof api.admin.system.listAlerts>>;
type IncidentsPage = Awaited<ReturnType<typeof api.admin.system.listIncidents>>;

const LIST_LIMIT = 100;

const SYSTEM_TABS = [
  { value: 'overview', label: 'Overview' },
  { value: 'services-and-slos', label: 'Services and SLOs' },
  { value: 'alerts', label: 'Alerts' },
  { value: 'incidents', label: 'Incidents' },
  { value: 'status-page', label: 'Status Page' },
  { value: 'maintenance', label: 'Maintenance & Changes' },
];

const SEVERITY_RANK: Record<string, number> = { critical: 0, high: 1, medium: 2 };
const STATUS_TEXT: Record<string, string> = {
  operational: 'Operational',
  maintenance: 'Maintenance',
  degraded: 'Degraded',
  partial_outage: 'Partial outage',
  major_outage: 'Major outage',
};

const pct = (v: number | string | null | undefined) =>
  v === null || v === undefined
    ? '—'
    : `${Number(v).toLocaleString('en-IN', { maximumFractionDigits: 3 })}%`;
const ms = (v: number | null | undefined) =>
  v === null || v === undefined ? '—' : `${fmtCount(v)}ms`;

function statusVariant(s: string | null | undefined): 'soft' | 'warn' | 'neutral' {
  if (!s) return 'neutral';
  if (s === 'operational' || s === 'resolved' || s === 'ok') return 'soft';
  if (
    s === 'degraded' ||
    s === 'partial_outage' ||
    s === 'major_outage' ||
    s === 'critical' ||
    s === 'high' ||
    s === 'firing' ||
    s === 'open'
  ) {
    return 'warn';
  }
  return 'neutral';
}

function useLoad<T>(load: (signal: AbortSignal) => Promise<T>, reloadKey: number) {
  const [state, setState] = useState<{ data: T | null; error: string }>({ data: null, error: '' });
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal)
      .then((data) => setState({ data, error: '' }))
      .catch((err) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setState({
            data: null,
            error: err instanceof ApiError ? err.message : 'Could not load this data.',
          });
        }
      });
    return () => controller.abort();
  }, [load, reloadKey]);
  return state;
}

const loadSummary = (signal: AbortSignal) => api.admin.system.summary(signal);
const loadServices = (signal: AbortSignal) => api.admin.system.listServices({ limit: LIST_LIMIT }, signal);
const loadAlerts = (signal: AbortSignal) => api.admin.system.listAlerts({ limit: LIST_LIMIT }, signal);
const loadIncidents = (signal: AbortSignal) => api.admin.system.listIncidents({ limit: LIST_LIMIT }, signal);
const loadOpenIncidents = (signal: AbortSignal) =>
  api.admin.system.listIncidents({ open: true, limit: LIST_LIMIT }, signal);

function SystemConsoleView({ initialTab = 'overview' }: { initialTab?: string }) {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState(initialTab);
  const [selectedService, setSelectedService] = useState<ServiceRow | null>(null);
  const [reload, setReload] = useState(0);

  const summary = useLoad<SystemSummary>(loadSummary, reload);
  const services = useLoad<ServicesPage>(loadServices, reload);
  const alerts = useLoad<AlertsPage>(loadAlerts, reload);
  const incidents = useLoad<IncidentsPage>(loadIncidents, reload);
  const openIncidents = useLoad<IncidentsPage>(loadOpenIncidents, reload);

  const handleRefresh = useCallback(() => {
    setReload((k) => k + 1);
    toast({ title: 'System status reloaded' });
  }, [toast]);
  const retry = () => setReload((k) => k + 1);

  const banner = useMemo(() => {
    const items = openIncidents.data?.items ?? [];
    return (
      [...items].sort(
        (a, b) =>
          (SEVERITY_RANK[a.severity] ?? 9) - (SEVERITY_RANK[b.severity] ?? 9) ||
          new Date(b.started_at).getTime() - new Date(a.started_at).getTime()
      )[0] ?? null
    );
  }, [openIncidents.data]);

  if (!summary.data && !summary.error && !services.data && !services.error) {
    return <AdminSystemSkeletonContent />;
  }

  const s = summary.data;
  const bySeverityMap = (s?.open_incidents_by_severity ?? {}) as Record<string, number>;
  const bySeverity = s
    ? ['critical', 'high', 'medium']
        .filter((k) => bySeverityMap[k])
        .map((k) => `${fmtCount(bySeverityMap[k])} ${k}`)
        .join(' · ')
    : '';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <style>{`
        .fm-sys-desktop { display: block; }
        .fm-sys-mobile { display: none; }
        @media (max-width: 767px) {
          .fm-sys-desktop { display: none; }
          .fm-sys-mobile { display: flex; flex-direction: column; gap: 12px; }
        }
      `}</style>

      <PageHeader
        breadcrumbs={[{ label: 'Infrastructure & Operations' }, { label: 'System Health' }]}
        title="System Health & Telemetry"
        subtitle="SLO attainment, API latencies, error rates, incidents, and alerts from the latest recorded health checks."
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button variant="light" onClick={handleRefresh}>
              <Icon name="activity" size={16} />
              Sync
            </Button>
            <Link href="/admin/help" style={{ textDecoration: 'none' }}>
              <Button variant="light">
                Incident Runbooks
                <Icon name="openElsewhere" size={15} />
              </Button>
            </Link>
          </div>
        }
      />

      {summary.error ? (
        <Banner action={<Button variant="sm" onClick={retry}>Retry</Button>}>
          <strong>Could not load the system summary:</strong> {summary.error}
        </Banner>
      ) : (
        <div className="fm-row">
          <StatCard
            label="Overall Status"
            value={s ? (s.overall_status ? STATUS_TEXT[s.overall_status] ?? s.overall_status : '—') : '—'}
            hint={
              s
                ? !s.overall_status
                  ? 'No tier-1 services recorded'
                  : s.tier1_not_operational
                    ? `${fmtCount(s.tier1_not_operational)} tier-1 services not operational`
                    : 'All tier-1 services operational'
                : 'Loading…'
            }
            icon="system"
          />
          <StatCard
            label="Open Incidents"
            value={s ? fmtCount(s.open_incidents) : '—'}
            hint={s ? bySeverity || 'No unresolved incidents' : 'Loading…'}
            icon="warning"
          />
          <StatCard
            label="Firing Alerts"
            value={s ? fmtCount(s.firing_alerts) : '—'}
            hint={s ? `${fmtCount(s.acknowledged_alerts)} acknowledged, not resolved` : 'Loading…'}
            icon="notifications"
          />
          <StatCard label="Uptime (30d)" value="—" hint="Not tracked yet" icon="runway" />
        </div>
      )}

      <FilterChips ariaLabel="System health sections" value={activeTab} onChange={setActiveTab} options={SYSTEM_TABS} />

      {(activeTab === 'overview' || activeTab === 'services-and-slos') && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {banner && (
            <Banner
              action={
                <Button variant="sm" onClick={() => setActiveTab('incidents')}>
                  View incidents
                </Button>
              }
            >
              <strong>
                Active {label(banner.severity)} incident ({banner.reference}): {banner.title}
              </strong>{' '}
              — {banner.impact || banner.affected || `Started ${fmtDateTime(banner.started_at)}.`}
            </Banner>
          )}

          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <Icon name="system" size={18} />
              <div style={{ fontSize: 16, fontWeight: 700 }}>Tier 1 &amp; Tier 2 Microservices Status</div>
            </div>

            <LoadState
              state={services}
              onRetry={retry}
              noun="services"
              emptyHint="Managers register services through the system API; each change is audited."
            >
              {(page) => (
                <>
                  <div className="fm-sys-desktop" style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                      <thead>
                        <tr style={{ borderBottom: '1px solid var(--fm-track)', textAlign: 'left', color: 'var(--fm-muted)', fontSize: 12 }}>
                          <th style={{ padding: '10px 8px' }}>Service</th>
                          <th style={{ padding: '10px 8px' }}>Tier</th>
                          <th style={{ padding: '10px 8px' }}>SLO Attainment</th>
                          <th style={{ padding: '10px 8px' }}>p95 Latency</th>
                          <th style={{ padding: '10px 8px' }}>Error Rate</th>
                          <th style={{ padding: '10px 8px' }}>Owner</th>
                          <th style={{ padding: '10px 8px' }}>Status</th>
                          <th style={{ padding: '10px 8px' }} />
                        </tr>
                      </thead>
                      <tbody>
                        {page.items.map((svc) => (
                          <tr
                            key={svc.id}
                            onClick={() => setSelectedService(svc)}
                            style={{ borderBottom: '1px solid var(--fm-track)', cursor: 'pointer' }}
                          >
                            <td style={{ padding: '10px 8px', fontWeight: 600, whiteSpace: 'nowrap' }}>{svc.name}</td>
                            <td style={{ padding: '10px 8px', fontFamily: 'monospace', color: 'var(--fm-muted)' }}>Tier {svc.tier}</td>
                            <td style={{ padding: '10px 8px', fontWeight: 600 }}>{pct(svc.slo_attainment)}</td>
                            <td style={{ padding: '10px 8px', fontFamily: 'monospace' }}>{ms(svc.p95_ms)}</td>
                            <td style={{ padding: '10px 8px', fontFamily: 'monospace', color: 'var(--fm-muted)' }}>{pct(svc.error_rate_pct)}</td>
                            <td style={{ padding: '10px 8px', textTransform: 'capitalize', color: 'var(--fm-muted)' }}>{label(svc.owner)}</td>
                            <td style={{ padding: '10px 8px' }}>
                              <Badge variant={statusVariant(svc.status)}>{STATUS_TEXT[svc.status] ?? label(svc.status)}</Badge>
                            </td>
                            <td style={{ padding: '10px 8px', textAlign: 'right' }}>
                              <Icon name="chevronRight" size={14} />
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div className="fm-sys-mobile">
                    {page.items.map((svc) => (
                      <div
                        key={svc.id}
                        onClick={() => setSelectedService(svc)}
                        style={{
                          padding: 14,
                          borderRadius: 'var(--fm-r-md)',
                          border: '1px solid var(--fm-track)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 6,
                          cursor: 'pointer',
                        }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                          <span style={{ fontWeight: 700 }}>{svc.name}</span>
                          <Badge variant={statusVariant(svc.status)}>{STATUS_TEXT[svc.status] ?? label(svc.status)}</Badge>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                          Tier {svc.tier} · SLO {pct(svc.slo_attainment)} · p95 {ms(svc.p95_ms)}
                        </div>
                      </div>
                    ))}
                  </div>
                  <ListFooter total={page.total} shown={page.items.length} />
                </>
              )}
            </LoadState>
          </Card>
        </div>
      )}

      {activeTab === 'alerts' && (
        <Card>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <Icon name="warning" size={18} />
            <div style={{ fontSize: 16, fontWeight: 700 }}>Firing Telemetry Alerts</div>
          </div>

          <LoadState
            state={alerts}
            onRetry={retry}
            noun="alerts"
            emptyHint="Support staff raise alerts through the system API; each change is audited."
          >
            {(page) => (
              <>
                <div className="fm-sys-desktop" style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--fm-track)', textAlign: 'left', color: 'var(--fm-muted)', fontSize: 12 }}>
                        <th style={{ padding: '10px 8px' }}>Alert ID</th>
                        <th style={{ padding: '10px 8px' }}>Service</th>
                        <th style={{ padding: '10px 8px' }}>Trigger Rule</th>
                        <th style={{ padding: '10px 8px' }}>Severity</th>
                        <th style={{ padding: '10px 8px' }}>Triggered</th>
                        <th style={{ padding: '10px 8px' }}>State</th>
                      </tr>
                    </thead>
                    <tbody>
                      {page.items.map((a) => (
                        <tr key={a.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                          <td style={{ padding: '10px 8px', fontFamily: 'monospace', fontWeight: 700 }} title={a.id}>
                            {a.id.slice(0, 8)}
                          </td>
                          <td style={{ padding: '10px 8px', fontWeight: 600 }}>{a.service.name}</td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)' }}>
                            {a.rule}
                            {a.incident && <span style={{ marginLeft: 6, fontFamily: 'monospace' }}>({a.incident.reference})</span>}
                          </td>
                          <td style={{ padding: '10px 8px' }}>
                            <Badge variant={statusVariant(a.severity)}>{a.severity}</Badge>
                          </td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>{fmtDateTime(a.started_at)}</td>
                          <td style={{ padding: '10px 8px' }}>
                            <Badge variant={statusVariant(a.state)}>{a.state}</Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="fm-sys-mobile">
                  {page.items.map((a) => (
                    <div key={a.id} style={{ padding: 14, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-track)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <span style={{ fontWeight: 700 }}>{a.service.name}</span>
                        <Badge variant={statusVariant(a.severity)}>{a.severity}</Badge>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>{a.rule}</div>
                    </div>
                  ))}
                </div>
                <ListFooter total={page.total} shown={page.items.length} />
              </>
            )}
          </LoadState>
        </Card>
      )}

      {activeTab === 'incidents' && (
        <Card>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <Icon name="activity" size={18} />
            <div style={{ fontSize: 16, fontWeight: 700 }}>Recent Incident Timeline</div>
          </div>

          <LoadState
            state={incidents}
            onRetry={retry}
            noun="incidents"
            emptyHint="Support staff open incidents through the system API; each change is audited."
          >
            {(page) => (
              <>
                <div className="fm-sys-desktop" style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--fm-track)', textAlign: 'left', color: 'var(--fm-muted)', fontSize: 12 }}>
                        <th style={{ padding: '10px 8px' }}>Incident ID</th>
                        <th style={{ padding: '10px 8px' }}>Title</th>
                        <th style={{ padding: '10px 8px' }}>Severity</th>
                        <th style={{ padding: '10px 8px' }}>State</th>
                        <th style={{ padding: '10px 8px' }}>Started</th>
                        <th style={{ padding: '10px 8px' }}>Impact Scope</th>
                      </tr>
                    </thead>
                    <tbody>
                      {page.items.map((inc) => (
                        <tr key={inc.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                          <td style={{ padding: '10px 8px', fontFamily: 'monospace', fontWeight: 700 }}>{inc.reference}</td>
                          <td style={{ padding: '10px 8px', fontWeight: 600 }}>{inc.title}</td>
                          <td style={{ padding: '10px 8px' }}>
                            <Badge variant={statusVariant(inc.severity)}>{inc.severity}</Badge>
                          </td>
                          <td style={{ padding: '10px 8px' }}>
                            <Badge variant={statusVariant(inc.state)}>{inc.state}</Badge>
                          </td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>{fmtDateTime(inc.started_at)}</td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)' }}>{inc.impact || inc.affected || '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="fm-sys-mobile">
                  {page.items.map((inc) => (
                    <div key={inc.id} style={{ padding: 14, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-track)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{inc.reference}</span>
                        <Badge variant={statusVariant(inc.severity)}>{inc.severity}</Badge>
                      </div>
                      <div style={{ fontWeight: 700 }}>{inc.title}</div>
                      <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>{inc.impact || inc.affected || '—'}</div>
                    </div>
                  ))}
                </div>
                <ListFooter total={page.total} shown={page.items.length} />
              </>
            )}
          </LoadState>
        </Card>
      )}

      {activeTab === 'status-page' && (
        <Card>
          <EmptyState
            icon="system"
            title="No public status page yet"
            description="There is no public status page to publish to, so nothing is shown to users from here."
            actionLabel="View services and SLOs"
            onAction={() => setActiveTab('services-and-slos')}
          />
        </Card>
      )}

      {activeTab === 'maintenance' && (
        <Card>
          <EmptyState
            icon="config"
            title="Maintenance windows and changes are not tracked yet"
            description="There is no record of maintenance windows or change requests yet."
            actionLabel="View incident timeline"
            onAction={() => setActiveTab('incidents')}
          />
        </Card>
      )}

      <Drawer
        open={Boolean(selectedService)}
        onOpenChange={(open) => {
          if (!open) setSelectedService(null);
        }}
        title={selectedService ? `Service: ${selectedService.name}` : 'Service'}
      >
        {selectedService && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 13 }}>
            <Card variant="hero">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <div>
                  <div style={{ fontSize: 11, opacity: 0.78, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                    Tier {selectedService.tier} Service
                  </div>
                  <div style={{ fontSize: 18, fontWeight: 700, marginTop: 2 }}>{selectedService.name}</div>
                </div>
                <Badge variant={statusVariant(selectedService.status)}>
                  {STATUS_TEXT[selectedService.status] ?? label(selectedService.status)}
                </Badge>
              </div>
            </Card>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: '1fr 1fr',
                gap: 12,
                padding: 14,
                borderRadius: 'var(--fm-r-md)',
                border: '1px solid var(--fm-border)',
              }}
            >
              <div>
                <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>SLO Attainment</div>
                <div style={{ fontSize: 15, fontWeight: 700 }}>{pct(selectedService.slo_attainment)}</div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>p95 Latency</div>
                <div style={{ fontSize: 15, fontWeight: 700, fontFamily: 'monospace' }}>{ms(selectedService.p95_ms)}</div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>Error Rate</div>
                <div style={{ fontFamily: 'monospace' }}>{pct(selectedService.error_rate_pct)}</div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>Owner Team</div>
                <div style={{ textTransform: 'capitalize' }}>{label(selectedService.owner)}</div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>Last Health Check</div>
                <div>{fmtDateTime(selectedService.checked_at)}</div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>Open Alerts</div>
                <div style={{ fontFamily: 'monospace' }}>{fmtCount(selectedService.open_alerts)}</div>
              </div>
            </div>

            <Button variant="light" onClick={() => setSelectedService(null)}>
              Close
            </Button>
          </div>
        )}
      </Drawer>
    </div>
  );
}

function LoadState<T extends { items: unknown[] }>({
  state,
  onRetry,
  noun,
  emptyHint,
  children,
}: {
  state: { data: T | null; error: string };
  onRetry: () => void;
  noun: string;
  emptyHint?: string;
  children: (data: T) => React.ReactNode;
}) {
  if (state.error) {
    return (
      <Banner action={<Button variant="sm" onClick={onRetry}>Retry</Button>}>
        <strong>Could not load the {noun}:</strong> {state.error}
      </Banner>
    );
  }
  if (!state.data) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <SkeletonRow />
        <SkeletonRow />
        <SkeletonRow />
      </div>
    );
  }
  if (state.data.items.length === 0) {
    return (
      <EmptyState
        icon="system"
        title={`No ${noun} recorded yet`}
        description={emptyHint || `No ${noun} have been recorded yet.`}
      />
    );
  }
  return <>{children(state.data)}</>;
}

function ListFooter({ total, shown }: { total: number; shown: number }) {
  if (total <= shown) return null;
  return (
    <div style={{ paddingTop: 10, marginTop: 10, borderTop: '1px solid var(--fm-track)', fontSize: 12, color: 'var(--fm-muted)' }}>
      Showing the first {fmtCount(shown)} of {fmtCount(total)}.
    </div>
  );
}

export default function AdminSystemPage() {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <ToastProvider>
        <AppShell role="admin">
          <Suspense fallback={<AdminSystemSkeletonContent />}>
            <SystemConsoleView />
          </Suspense>
        </AppShell>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
