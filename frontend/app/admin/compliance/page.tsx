'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import RoleGuard from '@/components/role-guard';
import { useAdminAuth } from '@/lib/auth-context';
import { api, ApiError } from '@/lib/api/client';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  Drawer,
  DropdownMenu,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  SearchPill,
  SkeletonRow,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { fmtCount, fmtDate, fmtDateTime, label } from '../users/format';
import { AdminComplianceSkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

type ComplianceOverview = Awaited<ReturnType<typeof api.admin.compliance.overview>>;
type ProcessingPage = Awaited<ReturnType<typeof api.admin.compliance.listProcessing>>;
type VendorPage = Awaited<ReturnType<typeof api.admin.compliance.listVendors>>;
type DpiaPage = Awaited<ReturnType<typeof api.admin.compliance.listDpias>>;
type ConsentPage = Awaited<ReturnType<typeof api.admin.consents.list>>;
type IncidentPage = Awaited<ReturnType<typeof api.admin.compliance.listIncidents>>;
type HoldPage = Awaited<ReturnType<typeof api.admin.compliance.listHolds>>;
type TrainingPage = Awaited<ReturnType<typeof api.admin.compliance.listTrainings>>;
type CalendarPage = Awaited<ReturnType<typeof api.admin.compliance.listCalendar>>;
type LegalHoldRead = Awaited<ReturnType<typeof api.admin.compliance.placeHold>>;
type LegalHoldBody = Parameters<typeof api.admin.compliance.placeHold>[0];

type RegisterPageUnion =
  | ProcessingPage
  | VendorPage
  | DpiaPage
  | ConsentPage
  | IncidentPage
  | HoldPage
  | TrainingPage
  | CalendarPage;

const REGISTER_LIMIT = 100;

const PRIMARY_TABS = [
  { key: 'overview', label: 'Overview' },
  { key: 'processing-records', label: 'Processing records' },
  { key: 'retention-and-deletion', label: 'Retention & deletion' },
  { key: 'incidents-and-breaches', label: 'Incidents & breaches' },
  { key: 'legal-holds', label: 'Legal holds' },
  { key: 'vendors-and-transfers', label: 'Vendors & transfers' },
];

const MORE_TABS = [
  { key: 'consent-and-notices', label: 'Consent & notices' },
  { key: 'risk-and-dpias', label: 'Risk & DPIAs' },
  { key: 'policies-and-training', label: 'Policies & training' },
  { key: 'reports-and-exports', label: 'Reports & exports' },
  { key: 'calendar', label: 'Calendar' },
];

const TAB_KEYS = new Set([...PRIMARY_TABS, ...MORE_TABS].map((t) => t.key));

const RECORD_KIND: Record<string, { label: string; prefix: string; tab: string }> = {
  processing: { label: 'Processing record', prefix: 'ROPA', tab: 'processing-records' },
  vendor: { label: 'Vendor', prefix: 'VND', tab: 'vendors-and-transfers' },
  dpia: { label: 'DPIA', prefix: 'DPIA', tab: 'risk-and-dpias' },
};

const LEGAL_BASIS_LABEL: Record<string, string> = {
  consent: 'Consent',
  contract: 'Contract',
  legal_obligation: 'Legal obligation',
  legitimate_interest: 'Legitimate interest',
  vital_interest: 'Vital interest',
  public_task: 'Public task',
};

const DPIA_STATUS_LABEL: Record<string, string> = {
  draft: 'Draft',
  in_review: 'In review',
  approved: 'Approved',
  approved_with_conditions: 'Approved with conditions',
  rejected: 'Rejected',
};

const recordRef = (kind: string, id: string) =>
  id ? `${RECORD_KIND[kind]?.prefix || 'REC'}-${String(id).slice(0, 8).toUpperCase()}` : '—';

const dpiaStatusLabel = (s: string | null | undefined) =>
  (s && DPIA_STATUS_LABEL[s]) || (s ? String(s).replace(/_/g, ' ') : '—');

const fmtDay = (value: string | null | undefined) =>
  value
    ? new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium' })
    : '';

function termsText(v: { terms_state?: string | null; terms_expires_on?: string | null }): string {
  const until = fmtDay(v.terms_expires_on);
  switch (v.terms_state) {
    case 'current':
      return until ? `Current (until ${until})` : 'Current';
    case 'expiring':
      return `Expiring ${until}`;
    case 'expired':
      return `Expired ${until}`;
    default:
      return 'No terms on record';
  }
}

function hoursText(ms: number): string {
  const hours = Math.max(0, Math.round(Math.abs(ms) / 3_600_000));
  return hours < 48 ? `${hours}h` : `${Math.round(hours / 24)}d`;
}

function clockText(
  incident: {
    notification_clock_due?: string | null;
    clock_state?: string | null;
    regulator_notified_at?: string | null;
  },
  now = Date.now()
): { text: string; urgent: boolean } {
  const due = incident.notification_clock_due
    ? new Date(incident.notification_clock_due).getTime()
    : null;
  switch (incident.clock_state) {
    case 'running':
    case 'due_soon':
      return {
        text: due ? `Regulator notice due in ${hoursText(due - now)}` : 'Regulator notice due',
        urgent: incident.clock_state === 'due_soon',
      };
    case 'overdue':
      return {
        text: due ? `Regulator notice overdue by ${hoursText(now - due)}` : 'Regulator notice overdue',
        urgent: true,
      };
    case 'notified':
      return { text: `Regulator notified ${fmtDay(incident.regulator_notified_at)}`, urgent: false };
    case 'closed':
      return { text: 'Closed', urgent: false };
    default:
      return { text: 'No notice required', urgent: false };
  }
}

function trainingStatusLabel(t: {
  status?: string | null;
  renewal_overdue?: boolean;
  completion_pct?: number | string | null;
}): string {
  if (t.status === 'retired') return 'Retired';
  if (t.renewal_overdue) return 'Renewal overdue';
  if (t.completion_pct === null || t.completion_pct === undefined) return 'Unknown';
  return Number(t.completion_pct) < 90 ? 'Below target' : 'Compliant';
}

function trainingBadgeVariant(t: {
  status?: string | null;
  renewal_overdue?: boolean;
  completion_pct?: number | string | null;
}): 'warn' | 'soft' | 'neutral' {
  if (t.status === 'retired') return 'neutral';
  if (t.renewal_overdue || (t.completion_pct != null && Number(t.completion_pct) < 90)) return 'warn';
  return 'soft';
}

function statusBadgeVariant(s: string | null | undefined): 'warn' | 'soft' | 'neutral' {
  if (!s) return 'neutral';
  if (
    s.includes('overdue') ||
    s.includes('expired') ||
    s === 'critical' ||
    s === 'high' ||
    s === 'rejected' ||
    s === 'open'
  ) {
    return 'warn';
  }
  if (s === 'active' || s === 'approved' || s === 'compliant' || s === 'current') return 'soft';
  return 'neutral';
}

function fmtPct(value: number | string | null | undefined): string {
  return value === null || value === undefined
    ? '—'
    : `${Number(value).toLocaleString('en-IN', { maximumFractionDigits: 2 })}%`;
}

function apiFieldErrors(err: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  const e = err as {
    details?: Array<{ loc?: unknown[]; msg?: string }> | { field?: string };
    message?: string;
  };
  if (Array.isArray(e?.details)) {
    for (const d of e.details) {
      const key = d.loc?.[d.loc.length - 1];
      if (typeof key === 'string' && d.msg) out[key] = d.msg;
    }
  } else if (e?.details && typeof e.details === 'object' && 'field' in e.details && e.details.field) {
    out[e.details.field] = e.message || 'Invalid value';
  }
  return out;
}

const REGISTER_LOADERS: Record<
  string,
  (q: string | undefined, signal: AbortSignal) => Promise<RegisterPageUnion>
> = {
  'processing-records': (q, signal) => api.admin.compliance.listProcessing({ q, limit: REGISTER_LIMIT }, signal),
  'vendors-and-transfers': (q, signal) => api.admin.compliance.listVendors({ q, limit: REGISTER_LIMIT }, signal),
  'risk-and-dpias': (q, signal) => api.admin.compliance.listDpias({ q, limit: REGISTER_LIMIT }, signal),
  'consent-and-notices': (_q, signal) => api.admin.consents.list({ limit: REGISTER_LIMIT }, signal),
  'incidents-and-breaches': (q, signal) => api.admin.compliance.listIncidents({ q, limit: REGISTER_LIMIT }, signal),
  'legal-holds': (q, signal) => api.admin.compliance.listHolds({ q, status: 'active', limit: REGISTER_LIMIT }, signal),
  'policies-and-training': (q, signal) => api.admin.compliance.listTrainings({ q, limit: REGISTER_LIMIT }, signal),
  calendar: (q, signal) => api.admin.compliance.listCalendar({ q, status: 'upcoming', limit: REGISTER_LIMIT }, signal),
};

function RecordLink({ kind, id }: { kind: 'processing' | 'vendor' | 'dpia'; id: string }) {
  return (
    <Link
      href={`/admin/compliance/${id}?kind=${kind}`}
      style={{ fontFamily: 'monospace', fontWeight: 700, color: 'var(--fm-green)', textDecoration: 'none' }}
      title={`Open ${RECORD_KIND[kind].label.toLowerCase()} ${id}`}
    >
      {recordRef(kind, id)}
    </Link>
  );
}

function RegisterFooter({ total, shown }: { total: number; shown: number }) {
  if (total <= shown) return null;
  return (
    <div style={{ paddingTop: 12, marginTop: 12, borderTop: '1px solid var(--fm-track)', fontSize: 12, color: 'var(--fm-muted)' }}>
      Showing the first {fmtCount(shown)} of {fmtCount(total)}. Narrow the list with search.
    </div>
  );
}

function ComplianceConsoleView() {
  const searchParams = useSearchParams();
  const urlTab = searchParams?.get('tab') ?? '';
  const initialTab = TAB_KEYS.has(urlTab) ? urlTab : 'overview';

  const adminAuth = useAdminAuth() as unknown as {
    hasLevel?: (level: string) => boolean;
  } | null;
  const canManage = adminAuth?.hasLevel?.('manager') ?? false;
  const { toast } = useToast();

  const [lastUpdated, setLastUpdated] = useState('--:--:--');
  const [activeTab, setActiveTab] = useState(initialTab);
  const [searchQuery, setSearchQuery] = useState('');
  const [registerQuery, setRegisterQuery] = useState('');
  const [holdFormOpen, setHoldFormOpen] = useState(false);

  const [overview, setOverview] = useState<{ data: ComplianceOverview | null; error: string }>({
    data: null,
    error: '',
  });
  const [overviewReload, setOverviewReload] = useState(0);

  const [register, setRegister] = useState<{
    tab: string | null;
    page: RegisterPageUnion | null;
    error: string;
  }>({ tab: null, page: null, error: '' });
  const [registerReload, setRegisterReload] = useState(0);

  useEffect(() => {
    setLastUpdated(
      new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })
    );
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    api.admin.compliance
      .overview(controller.signal)
      .then((data) => setOverview({ data, error: '' }))
      .catch((err) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setOverview({
            data: null,
            error: err instanceof ApiError ? err.message : 'Could not load the compliance overview.',
          });
        }
      });
    return () => controller.abort();
  }, [overviewReload]);

  useEffect(() => {
    const t = setTimeout(() => setRegisterQuery(searchQuery.trim()), 300);
    return () => clearTimeout(t);
  }, [searchQuery]);

  useEffect(() => {
    const load = REGISTER_LOADERS[activeTab];
    if (!load) return undefined;
    const controller = new AbortController();
    setRegister((r) => ({ tab: activeTab, page: r.tab === activeTab ? r.page : null, error: '' }));
    load(registerQuery || undefined, controller.signal)
      .then((page) => {
        setRegister({ tab: activeTab, page, error: '' });
        setLastUpdated(
          new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })
        );
      })
      .catch((err) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setRegister({
            tab: activeTab,
            page: null,
            error: err instanceof ApiError ? err.message : 'Could not load this register.',
          });
        }
      });
    return () => controller.abort();
  }, [activeTab, registerQuery, registerReload]);

  const retryRegister = useCallback(() => setRegisterReload((k) => k + 1), []);

  const handleRefresh = useCallback(() => {
    setRegisterReload((k) => k + 1);
    setOverviewReload((k) => k + 1);
    setLastUpdated(
      new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false })
    );
    toast({ title: 'Compliance data refreshed' });
  }, [toast]);

  const handleHoldPlaced = (hold: LegalHoldRead) => {
    setHoldFormOpen(false);
    toast({ title: 'Legal hold placed', description: `Legal hold ${hold.reference} recorded.` });
    setRegisterReload((k) => k + 1);
    setOverviewReload((k) => k + 1);
  };

  const activeMoreTab = useMemo(
    () => MORE_TABS.find((m) => m.key === activeTab),
    [activeTab]
  );

  const o = overview.data;
  const due = o ? o.calendar.due_next_30_days + o.registers.vendor_terms_expiring : 0;
  const overdue = o
    ? o.calendar.overdue +
      o.trainings.renewal_overdue +
      o.registers.dpia_review_overdue +
      o.registers.vendor_terms_expired
    : 0;
  const clocks = o ? o.incidents.clock_overdue + o.incidents.clock_due_soon : 0;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <style>{`
        .fm-cmp-desktop { display: block; }
        .fm-cmp-mobile { display: none; }
        @media (max-width: 767px) {
          .fm-cmp-desktop { display: none; }
          .fm-cmp-mobile { display: flex; flex-direction: column; gap: 12px; }
        }
      `}</style>

      <PageHeader
        breadcrumbs={[{ label: 'Governance & Compliance' }]}
        title="Compliance and Reporting"
        subtitle="Data-protection posture, processing records, legal holds, incidents, third-party vendors, and DPDP statutory governance."
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link href="/admin/data-requests" style={{ textDecoration: 'none' }}>
              <Button variant="light">
                Data Requests
                <Icon name="openElsewhere" size={15} />
              </Button>
            </Link>
            <Button variant="primary" onClick={handleRefresh}>
              <Icon name="activity" size={16} />
              Refresh
            </Button>
          </div>
        }
      />

      <Card>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <SearchPill
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search activities, incidents, vendors…"
            label="Search compliance activities, incidents, vendors"
          />
          <div style={{ fontSize: 13, color: 'var(--fm-muted)' }}>
            Updated: <strong style={{ fontFamily: 'monospace', color: 'var(--fm-ink)' }}>{lastUpdated}</strong>
          </div>
        </div>
      </Card>

      {overview.error ? (
        <Banner
          action={
            <Button variant="sm" onClick={() => setOverviewReload((k) => k + 1)}>
              Retry
            </Button>
          }
        >
          <strong>Could not load the compliance overview:</strong> {overview.error}
        </Banner>
      ) : (
        <div className="fm-row">
          <StatCard
            label="Obligations Due (30d)"
            value={o ? fmtCount(due) : '—'}
            hint={
              o
                ? `${fmtCount(o.calendar.due_next_30_days)} calendar · ${fmtCount(o.registers.vendor_terms_expiring)} vendor terms expiring`
                : 'Loading…'
            }
            icon="calendar"
          />
          <StatCard
            label="Overdue Items"
            value={o ? fmtCount(overdue) : '—'}
            hint={
              o
                ? `${fmtCount(o.calendar.overdue)} calendar · ${fmtCount(o.trainings.renewal_overdue)} trainings · ${fmtCount(o.registers.dpia_review_overdue)} DPIAs`
                : 'Loading…'
            }
            icon="warning"
          />
          <StatCard
            label="Open Incidents"
            value={o ? fmtCount(o.incidents.open) : '—'}
            hint={
              o
                ? clocks
                  ? `${fmtCount(o.incidents.clock_overdue)} overdue · ${fmtCount(o.incidents.clock_due_soon)} due within 24h`
                  : 'No regulator clock overdue or due within 24h'
                : 'Loading…'
            }
            icon="moderation"
          />
          <StatCard
            label="Active Legal Holds"
            value={o ? fmtCount(o.legal_holds_active) : '—'}
            hint="Recorded holds (deletion not blocked automatically)"
            icon="policies"
          />
        </div>
      )}

      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
        }}
      >
        <FilterChips
          ariaLabel="Compliance registers"
          value={activeTab}
          onChange={setActiveTab}
          options={PRIMARY_TABS.map((t) => ({ value: t.key, label: t.label }))}
        />

        <DropdownMenu
          trigger={
            <Button variant={activeMoreTab ? 'primary' : 'light'}>
              <span>{activeMoreTab ? `More: ${activeMoreTab.label}` : 'More registers'}</span>
              <Icon name="expand" size={16} />
            </Button>
          }
          items={MORE_TABS.map((m) => ({
            id: m.key,
            label: m.label,
            onSelect: () => setActiveTab(m.key),
          }))}
        />
      </div>

      {activeTab === 'overview' && (
        <Card>
          <EmptyState
            icon="policies"
            title="Posture areas are not tracked yet"
            description="There is no record of compliance areas, owners, or reviews yet. The counts above come from live incident, legal hold, training, calendar, and register data."
            actionLabel="View processing records"
            onAction={() => setActiveTab('processing-records')}
          />
        </Card>
      )}

      {activeTab === 'retention-and-deletion' && (
        <Card>
          <EmptyState
            icon="runway"
            title="Retention jobs are not tracked yet"
            description="No automated retention or deletion job exists yet, so there are no runs, backups, or sampling results to show."
            actionLabel="Open Data Requests"
            actionHref="/admin/data-requests"
          />
        </Card>
      )}

      {activeTab === 'reports-and-exports' && (
        <Card>
          <EmptyState
            icon="documents"
            title="No reports or exports yet"
            description="There is no report generator yet, so no evidence packages can be produced or downloaded from here. Audit log exports live on Audit Logs."
            actionLabel="Open Audit Logs"
            actionHref="/admin/audit"
          />
        </Card>
      )}

      {activeTab === 'processing-records' && (
        <RegisterSection
          register={register}
          tab="processing-records"
          noun="processing records"
          searching={Boolean(registerQuery)}
          onRetry={retryRegister}
          title="Records of Processing Activities (RoPA)"
          subtitle="Inventory of personal data processing activities with legal basis, retention periods, and jurisdictions."
        >
          {(raw) => {
            const page = raw as ProcessingPage;
            return (
              <>
                <div className="fm-cmp-desktop" style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--fm-track)', textAlign: 'left', color: 'var(--fm-muted)', fontSize: 12 }}>
                        <th style={{ padding: '10px 8px' }}>ID</th>
                        <th style={{ padding: '10px 8px' }}>Activity</th>
                        <th style={{ padding: '10px 8px' }}>Purpose</th>
                        <th style={{ padding: '10px 8px' }}>Legal basis</th>
                        <th style={{ padding: '10px 8px' }}>Data subjects</th>
                        <th style={{ padding: '10px 8px' }}>Retention</th>
                        <th style={{ padding: '10px 8px' }}>Region</th>
                        <th style={{ padding: '10px 8px' }}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {page.items.map((r) => (
                        <tr key={r.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                          <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>
                            <RecordLink kind="processing" id={r.id} />
                          </td>
                          <td style={{ padding: '10px 8px', fontWeight: 600 }}>{r.activity}</td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', maxWidth: 240 }}>{r.purpose || '—'}</td>
                          <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>{LEGAL_BASIS_LABEL[r.legal_basis] || r.legal_basis}</td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)' }}>{r.subject_types || '—'}</td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>{r.retention || '—'}</td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>{r.region || '—'}</td>
                          <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>
                            <Badge variant={statusBadgeVariant(r.status)}>{label(r.status)}</Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="fm-cmp-mobile">
                  {page.items.map((r) => (
                    <div key={r.id} style={{ padding: 14, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-track)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <RecordLink kind="processing" id={r.id} />
                        <Badge variant={statusBadgeVariant(r.status)}>{label(r.status)}</Badge>
                      </div>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>{r.activity}</div>
                      <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                        {LEGAL_BASIS_LABEL[r.legal_basis] || r.legal_basis} · {r.region || 'Global'} · Retention: {r.retention || '—'}
                      </div>
                    </div>
                  ))}
                </div>
                <RegisterFooter total={page.total} shown={page.items.length} />
              </>
            );
          }}
        </RegisterSection>
      )}

      {activeTab === 'incidents-and-breaches' && (
        <RegisterSection
          register={register}
          tab="incidents-and-breaches"
          noun="incidents"
          searching={Boolean(registerQuery)}
          onRetry={retryRegister}
          title="Incidents & Breaches Log"
          subtitle="Incident management log with statutory 72-hour breach notification clocks."
          emptyHint="Support staff and above report incidents through the compliance API; each change is audited."
        >
          {(raw) => {
            const page = raw as IncidentPage;
            return (
              <>
                <div className="fm-cmp-desktop" style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--fm-track)', textAlign: 'left', color: 'var(--fm-muted)', fontSize: 12 }}>
                        <th style={{ padding: '10px 8px' }}>ID</th>
                        <th style={{ padding: '10px 8px' }}>Type</th>
                        <th style={{ padding: '10px 8px' }}>Severity</th>
                        <th style={{ padding: '10px 8px' }}>Aware at</th>
                        <th style={{ padding: '10px 8px' }}>Status</th>
                        <th style={{ padding: '10px 8px' }}>Subjects (est.)</th>
                        <th style={{ padding: '10px 8px' }}>Clock</th>
                      </tr>
                    </thead>
                    <tbody>
                      {page.items.map((i) => {
                        const clock = clockText(i);
                        return (
                          <tr key={i.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                            <td style={{ padding: '10px 8px', fontFamily: 'monospace', fontWeight: 700, whiteSpace: 'nowrap' }}>{i.reference}</td>
                            <td style={{ padding: '10px 8px', fontWeight: 600 }}>{label(i.incident_type)}</td>
                            <td style={{ padding: '10px 8px' }}>
                              <Badge variant={statusBadgeVariant(i.severity)}>{label(i.severity)}</Badge>
                            </td>
                            <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>{fmtDateTime(i.aware_at)}</td>
                            <td style={{ padding: '10px 8px' }}>
                              <Badge variant={statusBadgeVariant(i.status)}>{label(i.status)}</Badge>
                            </td>
                            <td style={{ padding: '10px 8px', color: 'var(--fm-muted)' }}>{fmtCount(i.subject_count)}</td>
                            <td style={{ padding: '10px 8px', fontWeight: 600, color: clock.urgent ? '#B42318' : 'var(--fm-muted)' }}>{clock.text}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="fm-cmp-mobile">
                  {page.items.map((i) => {
                    const clock = clockText(i);
                    return (
                      <div key={i.id} style={{ padding: 14, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-track)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                          <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{i.reference}</span>
                          <Badge variant={statusBadgeVariant(i.severity)}>{label(i.severity)}</Badge>
                        </div>
                        <div style={{ fontWeight: 700, fontSize: 14 }}>{label(i.incident_type)}</div>
                        <div style={{ fontSize: 12, color: clock.urgent ? '#B42318' : 'var(--fm-muted)' }}>
                          {clock.text} · {fmtCount(i.subject_count)} subjects
                        </div>
                      </div>
                    );
                  })}
                </div>
                <RegisterFooter total={page.total} shown={page.items.length} />
              </>
            );
          }}
        </RegisterSection>
      )}

      {activeTab === 'legal-holds' && (
        <RegisterSection
          register={register}
          tab="legal-holds"
          noun="active legal holds"
          searching={Boolean(registerQuery)}
          onRetry={retryRegister}
          title="Active Legal Holds"
          subtitle="Preservation holds on accounts, organizations, tickets, cases, and data requests."
          emptyHint="Managers place holds with the button below; each change is audited."
          headerAction={
            canManage ? (
              <Button variant="primary" onClick={() => setHoldFormOpen(true)}>
                <Icon name="add" size={16} />
                Place new legal hold
              </Button>
            ) : undefined
          }
        >
          {(raw) => {
            const page = raw as HoldPage;
            return (
              <>
                <div className="fm-cmp-desktop" style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--fm-track)', textAlign: 'left', color: 'var(--fm-muted)', fontSize: 12 }}>
                        <th style={{ padding: '10px 8px' }}>Hold ID</th>
                        <th style={{ padding: '10px 8px' }}>Scope</th>
                        <th style={{ padding: '10px 8px' }}>Reason</th>
                        <th style={{ padding: '10px 8px' }}>Requested by</th>
                        <th style={{ padding: '10px 8px' }}>Placed by</th>
                        <th style={{ padding: '10px 8px' }}>Date</th>
                        <th style={{ padding: '10px 8px' }}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {page.items.map((h) => (
                        <tr key={h.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                          <td style={{ padding: '10px 8px', fontFamily: 'monospace', fontWeight: 700, whiteSpace: 'nowrap' }}>{h.reference}</td>
                          <td style={{ padding: '10px 8px', fontWeight: 600 }}>{h.scope}</td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', maxWidth: 260 }}>{h.hold_reason}</td>
                          <td style={{ padding: '10px 8px', textTransform: 'capitalize' }}>{label(h.requested_by)}</td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)' }}>{h.placed_by?.display_name || '—'}</td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>{fmtDate(h.placed_at)}</td>
                          <td style={{ padding: '10px 8px' }}>
                            <Badge variant={statusBadgeVariant(h.status)}>{label(h.status)}</Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="fm-cmp-mobile">
                  {page.items.map((h) => (
                    <div key={h.id} style={{ padding: 14, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-track)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{h.reference}</span>
                        <Badge variant={statusBadgeVariant(h.status)}>{label(h.status)}</Badge>
                      </div>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>{h.scope}</div>
                      <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>{h.hold_reason}</div>
                    </div>
                  ))}
                </div>
                <RegisterFooter total={page.total} shown={page.items.length} />
              </>
            );
          }}
        </RegisterSection>
      )}

      {activeTab === 'vendors-and-transfers' && (
        <RegisterSection
          register={register}
          tab="vendors-and-transfers"
          noun="vendors"
          searching={Boolean(registerQuery)}
          onRetry={retryRegister}
          title="Third-Party Vendors & Data Transfers"
          subtitle="Sub-processor inventory, cross-border transfer agreements, and risk tiers."
        >
          {(raw) => {
            const page = raw as VendorPage;
            return (
              <>
                <div className="fm-cmp-desktop" style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--fm-track)', textAlign: 'left', color: 'var(--fm-muted)', fontSize: 12 }}>
                        <th style={{ padding: '10px 8px' }}>ID</th>
                        <th style={{ padding: '10px 8px' }}>Vendor</th>
                        <th style={{ padding: '10px 8px' }}>Service</th>
                        <th style={{ padding: '10px 8px' }}>Region</th>
                        <th style={{ padding: '10px 8px' }}>Terms</th>
                        <th style={{ padding: '10px 8px' }}>Risk Tier</th>
                        <th style={{ padding: '10px 8px' }}>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {page.items.map((v) => (
                        <tr key={v.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                          <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>
                            <RecordLink kind="vendor" id={v.id} />
                          </td>
                          <td style={{ padding: '10px 8px', fontWeight: 600 }}>{v.vendor}</td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)' }}>{v.service || '—'}</td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)' }}>{v.region || '—'}</td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)' }}>{termsText(v)}</td>
                          <td style={{ padding: '10px 8px' }}>
                            <Badge variant={statusBadgeVariant(v.risk_tier)}>{label(v.risk_tier)}</Badge>
                          </td>
                          <td style={{ padding: '10px 8px' }}>
                            <Badge variant={statusBadgeVariant(v.status)}>{label(v.status)}</Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="fm-cmp-mobile">
                  {page.items.map((v) => (
                    <div key={v.id} style={{ padding: 14, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-track)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <RecordLink kind="vendor" id={v.id} />
                        <Badge variant={statusBadgeVariant(v.risk_tier)}>{label(v.risk_tier)}</Badge>
                      </div>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>{v.vendor}</div>
                      <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>{termsText(v)}</div>
                    </div>
                  ))}
                </div>
                <RegisterFooter total={page.total} shown={page.items.length} />
              </>
            );
          }}
        </RegisterSection>
      )}

      {activeTab === 'consent-and-notices' && (
        <RegisterSection
          register={register}
          tab="consent-and-notices"
          noun="consent notices"
          searching={false}
          onRetry={retryRegister}
          title="Consent Records & Statutory Notices"
          subtitle="Audited consent artifacts, multilingual notice acceptance telemetry, and withdrawal logs under DPDP rules."
        >
          {(raw) => {
            const page = raw as ConsentPage;
            return (
              <>
                <div className="fm-cmp-desktop" style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--fm-track)', textAlign: 'left', color: 'var(--fm-muted)', fontSize: 12 }}>
                        <th style={{ padding: '10px 8px' }}>Notice Key</th>
                        <th style={{ padding: '10px 8px' }}>Policy / Consent Title</th>
                        <th style={{ padding: '10px 8px' }}>Version</th>
                        <th style={{ padding: '10px 8px' }}>Language</th>
                        <th style={{ padding: '10px 8px' }}>Opt-in Rate</th>
                        <th style={{ padding: '10px 8px' }}>Status</th>
                        <th style={{ padding: '10px 8px' }}>Last Audit Date</th>
                      </tr>
                    </thead>
                    <tbody>
                      {page.items.map((c) => (
                        <tr key={c.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                          <td style={{ padding: '10px 8px', fontFamily: 'monospace', fontWeight: 700 }}>{c.key}</td>
                          <td style={{ padding: '10px 8px', fontWeight: 600 }}>{c.title}</td>
                          <td style={{ padding: '10px 8px', fontFamily: 'monospace', color: 'var(--fm-muted)' }}>{c.version}</td>
                          <td style={{ padding: '10px 8px', textTransform: 'uppercase', color: 'var(--fm-muted)' }}>{c.language}</td>
                          <td style={{ padding: '10px 8px', fontWeight: 700, color: 'var(--fm-green)' }}>{c.stats.opt_in_rate ?? '—'}</td>
                          <td style={{ padding: '10px 8px' }}>
                            <Badge variant={statusBadgeVariant(c.status)}>{label(c.status)}</Badge>
                          </td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)' }}>{fmtDate(c.last_audited_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="fm-cmp-mobile">
                  {page.items.map((c) => (
                    <div key={c.id} style={{ padding: 14, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-track)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{c.key}</span>
                        <Badge variant={statusBadgeVariant(c.status)}>{label(c.status)}</Badge>
                      </div>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>{c.title}</div>
                      <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                        v{c.version} · {c.language.toUpperCase()} · Opt-in: {c.stats.opt_in_rate ?? '—'}
                      </div>
                    </div>
                  ))}
                </div>
                <RegisterFooter total={page.total} shown={page.items.length} />
              </>
            );
          }}
        </RegisterSection>
      )}

      {activeTab === 'risk-and-dpias' && (
        <RegisterSection
          register={register}
          tab="risk-and-dpias"
          noun="DPIAs"
          searching={Boolean(registerQuery)}
          onRetry={retryRegister}
          title="Data Protection Impact Assessments (DPIA)"
          subtitle="Formal assessments evaluating privacy risks for high-impact platform algorithms and automated profiling."
        >
          {(raw) => {
            const page = raw as DpiaPage;
            return (
              <>
                <div className="fm-cmp-desktop" style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--fm-track)', textAlign: 'left', color: 'var(--fm-muted)', fontSize: 12 }}>
                        <th style={{ padding: '10px 8px' }}>DPIA ID</th>
                        <th style={{ padding: '10px 8px' }}>System / Feature Evaluated</th>
                        <th style={{ padding: '10px 8px' }}>Inherent Risk</th>
                        <th style={{ padding: '10px 8px' }}>Residual Risk</th>
                        <th style={{ padding: '10px 8px' }}>Reviewing Officer</th>
                        <th style={{ padding: '10px 8px' }}>Status</th>
                        <th style={{ padding: '10px 8px' }}>Next Review</th>
                      </tr>
                    </thead>
                    <tbody>
                      {page.items.map((d) => (
                        <tr key={d.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                          <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>
                            <RecordLink kind="dpia" id={d.id} />
                          </td>
                          <td style={{ padding: '10px 8px', fontWeight: 600 }}>{d.system_name}</td>
                          <td style={{ padding: '10px 8px' }}>
                            <Badge variant={statusBadgeVariant(d.risk_level)}>{label(d.risk_level)}</Badge>
                          </td>
                          <td style={{ padding: '10px 8px' }}>
                            {d.residual_risk ? (
                              <Badge variant={statusBadgeVariant(d.residual_risk)}>{label(d.residual_risk)}</Badge>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)' }}>{d.reviewer?.display_name || 'Not assigned'}</td>
                          <td style={{ padding: '10px 8px' }}>
                            <Badge variant={statusBadgeVariant(d.status)}>{dpiaStatusLabel(d.status)}</Badge>
                          </td>
                          <td style={{ padding: '10px 8px', color: d.review_overdue ? '#B42318' : 'var(--fm-muted)', fontWeight: d.review_overdue ? 600 : 400 }}>
                            {fmtDate(d.next_review_on)}
                            {d.review_overdue ? ' (overdue)' : ''}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="fm-cmp-mobile">
                  {page.items.map((d) => (
                    <div key={d.id} style={{ padding: 14, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-track)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <RecordLink kind="dpia" id={d.id} />
                        <Badge variant={statusBadgeVariant(d.status)}>{dpiaStatusLabel(d.status)}</Badge>
                      </div>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>{d.system_name}</div>
                      <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                        Next review: {fmtDate(d.next_review_on)}
                        {d.review_overdue ? ' (overdue)' : ''}
                      </div>
                    </div>
                  ))}
                </div>
                <RegisterFooter total={page.total} shown={page.items.length} />
              </>
            );
          }}
        </RegisterSection>
      )}

      {activeTab === 'policies-and-training' && (
        <RegisterSection
          register={register}
          tab="policies-and-training"
          noun="trainings"
          searching={Boolean(registerQuery)}
          onRetry={retryRegister}
          title="Corporate Compliance Policies & Employee Training"
          subtitle="Mandatory staff trainings with their reported completion (target 90%) and renewal date."
        >
          {(raw) => {
            const page = raw as TrainingPage;
            return (
              <>
                <div className="fm-cmp-desktop" style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--fm-track)', textAlign: 'left', color: 'var(--fm-muted)', fontSize: 12 }}>
                        <th style={{ padding: '10px 8px' }}>Policy ID</th>
                        <th style={{ padding: '10px 8px' }}>Statutory Policy Title</th>
                        <th style={{ padding: '10px 8px' }}>Staff Scope</th>
                        <th style={{ padding: '10px 8px' }}>Completion Rate</th>
                        <th style={{ padding: '10px 8px' }}>Status</th>
                        <th style={{ padding: '10px 8px' }}>Renews On</th>
                      </tr>
                    </thead>
                    <tbody>
                      {page.items.map((t) => (
                        <tr key={t.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                          <td style={{ padding: '10px 8px', fontFamily: 'monospace', fontWeight: 700 }}>{`POL-${t.id.slice(0, 8).toUpperCase()}`}</td>
                          <td style={{ padding: '10px 8px', fontWeight: 600 }}>{t.title}</td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)' }}>{t.scope || '—'}</td>
                          <td style={{ padding: '10px 8px', fontWeight: 700 }}>{fmtPct(t.completion_pct)}</td>
                          <td style={{ padding: '10px 8px' }}>
                            <Badge variant={trainingBadgeVariant(t)}>{trainingStatusLabel(t)}</Badge>
                          </td>
                          <td style={{ padding: '10px 8px', color: t.renewal_overdue ? '#B42318' : 'var(--fm-muted)' }}>
                            {t.renew_on ? fmtDate(t.renew_on) : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="fm-cmp-mobile">
                  {page.items.map((t) => (
                    <div key={t.id} style={{ padding: 14, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-track)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{`POL-${t.id.slice(0, 8).toUpperCase()}`}</span>
                        <Badge variant={trainingBadgeVariant(t)}>{trainingStatusLabel(t)}</Badge>
                      </div>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>{t.title}</div>
                      <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                        Completion: {fmtPct(t.completion_pct)} · Renews {t.renew_on ? fmtDate(t.renew_on) : '—'}
                      </div>
                    </div>
                  ))}
                </div>
                <RegisterFooter total={page.total} shown={page.items.length} />
              </>
            );
          }}
        </RegisterSection>
      )}

      {activeTab === 'calendar' && (
        <RegisterSection
          register={register}
          tab="calendar"
          noun="upcoming milestones"
          searching={Boolean(registerQuery)}
          onRetry={retryRegister}
          title="Compliance Milestones & Statutory Deadlines"
          subtitle="Track upcoming filings, audits, reviews, and control milestones from one place."
        >
          {(raw) => {
            const page = raw as CalendarPage;
            const next = page.items.find((i) => !i.overdue) ?? null;
            const owned = page.items.filter((i) => i.owner).length;
            const coverage = page.items.length ? Math.round((owned / page.items.length) * 100) : 0;

            return (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div className="fm-row">
                  <StatCard
                    label="Next Deadline"
                    value={next ? fmtDate(next.due_date) : '—'}
                    hint={next?.title || 'No upcoming deadline'}
                    icon="calendar"
                  />
                  <StatCard
                    label="Priority Review"
                    value={`${fmtCount(page.counts.overdue)} ${page.counts.overdue === 1 ? 'item' : 'items'}`}
                    hint="Past their due date and still open"
                    icon="warning"
                  />
                  <StatCard
                    label="Owner Coverage"
                    value={`${coverage}%`}
                    hint="Milestones shown have an assigned owner"
                    icon="done"
                  />
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {page.items.map((item) => (
                    <div
                      key={item.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 12,
                        flexWrap: 'wrap',
                        padding: '12px 14px',
                        borderRadius: 'var(--fm-r-md)',
                        border: '1px solid var(--fm-track)',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          <span style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: 12 }}>
                            {fmtDate(item.due_date)}
                          </span>
                          <span style={{ fontWeight: 700, fontSize: 14 }}>{item.title}</span>
                          <Badge variant="neutral">{label(item.item_type)}</Badge>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 4 }}>
                          Responsible owner: {item.owner?.display_name || 'Unassigned'}
                        </div>
                      </div>
                      <Badge variant={item.overdue ? 'warn' : statusBadgeVariant(item.status)}>
                        {item.overdue ? 'Overdue' : label(item.status)}
                      </Badge>
                    </div>
                  ))}
                </div>
                <RegisterFooter total={page.total} shown={page.items.length} />
              </div>
            );
          }}
        </RegisterSection>
      )}

      <div style={{ fontSize: 12, color: 'var(--fm-muted)', paddingTop: 8, borderTop: '1px solid var(--fm-track)' }}>
        Evidence, not assertions — every compliance statement links directly to underlying immutable audit logs. The server enforces role-based access; compliance evidence records are non-repudiable.
      </div>

      {holdFormOpen && (
        <PlaceHoldDrawer onClose={() => setHoldFormOpen(false)} onPlaced={handleHoldPlaced} />
      )}
    </div>
  );
}

function RegisterSection({
  register,
  tab,
  noun,
  searching,
  onRetry,
  title,
  subtitle,
  emptyHint,
  headerAction,
  children,
}: {
  register: { tab: string | null; page: RegisterPageUnion | null; error: string };
  tab: string;
  noun: string;
  searching: boolean;
  onRetry: () => void;
  title: string;
  subtitle: string;
  emptyHint?: string;
  headerAction?: React.ReactNode;
  children: (page: RegisterPageUnion) => React.ReactNode;
}) {
  return (
    <Card>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'flex-start',
          gap: 12,
          flexWrap: 'wrap',
          marginBottom: 14,
        }}
      >
        <div>
          <div style={{ fontSize: 16, fontWeight: 700 }}>{title}</div>
          <div style={{ fontSize: 13, color: 'var(--fm-muted)' }}>{subtitle}</div>
        </div>
        {headerAction}
      </div>

      {register.tab === tab && register.error ? (
        <Banner
          action={
            <Button variant="sm" onClick={onRetry}>
              Retry
            </Button>
          }
        >
          <strong>Could not load the {noun}:</strong> {register.error}
        </Banner>
      ) : register.tab !== tab || !register.page ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>
      ) : register.page.items.length === 0 ? (
        <EmptyState
          icon="policies"
          title={searching ? `No ${noun} match this search` : `No ${noun} recorded yet`}
          description={
            searching
              ? 'Search matches names and descriptions in this register.'
              : emptyHint || 'Managers add entries through the compliance API; each change is audited.'
          }
        />
      ) : (
        children(register.page)
      )}
    </Card>
  );
}

const TARGET_TYPES = [
  { value: 'user', label: 'User account' },
  { value: 'organization', label: 'Organization' },
  { value: 'support_ticket', label: 'Support ticket' },
  { value: 'moderation_case', label: 'Moderation case' },
  { value: 'data_request', label: 'Data request' },
  { value: 'other', label: 'Other (no linked record)' },
];

const REQUESTERS = [
  { value: 'legal', label: 'Legal' },
  { value: 'compliance', label: 'Compliance' },
  { value: 'regulator', label: 'Regulator' },
  { value: 'law_enforcement', label: 'Law enforcement' },
  { value: 'court', label: 'Court' },
];

const HOLD_FIELDS = ['scope', 'target_type', 'target_id', 'hold_reason', 'requested_by', 'reason'];

function PlaceHoldDrawer({
  onClose,
  onPlaced,
}: {
  onClose: () => void;
  onPlaced: (hold: LegalHoldRead) => void;
}) {
  const [form, setForm] = useState({
    scope: '',
    target_type: 'user',
    target_id: '',
    hold_reason: '',
    requested_by: 'legal',
    reason: '',
  });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const setField =
    (key: keyof typeof form) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setForm((f) => ({ ...f, [key]: e.target.value }));

  const linked = form.target_type !== 'other';

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrors({});
    setFormError('');
    try {
      const hold = await api.admin.compliance.placeHold({
        scope: form.scope,
        target_type: form.target_type as LegalHoldBody['target_type'],
        target_id: linked ? form.target_id.trim() || null : null,
        hold_reason: form.hold_reason,
        requested_by: form.requested_by as LegalHoldBody['requested_by'],
        reason: form.reason,
      });
      onPlaced(hold);
    } catch (err) {
      const fields = apiFieldErrors(err);
      setErrors(fields);
      if (!HOLD_FIELDS.some((k) => fields[k])) {
        setFormError(err instanceof ApiError ? err.message : 'The hold could not be placed.');
      }
      setSaving(false);
    }
  };

  return (
    <Drawer
      open
      onOpenChange={(open) => {
        if (!open && !saving) onClose();
      }}
      title="Place a legal hold"
      description="The hold is recorded and audited. Automatic deletion does not exist yet, so it does not block anything."
    >
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor="hold-scope" style={{ fontWeight: 600 }}>
            Scope (what is held)
          </label>
          <input
            id="hold-scope"
            value={form.scope}
            onChange={setField('scope')}
            maxLength={200}
            aria-invalid={Boolean(errors.scope)}
            style={{
              height: 40,
              padding: '0 12px',
              borderRadius: 'var(--fm-r-sm)',
              border: '1px solid var(--fm-border)',
              background: 'var(--fm-surface)',
            }}
          />
          {errors.scope && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.scope}</span>}
        </div>

        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          <div style={{ flex: '1 1 160px', display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="hold-target-type" style={{ fontWeight: 600 }}>
              Linked record
            </label>
            <select
              id="hold-target-type"
              value={form.target_type}
              onChange={setField('target_type')}
              style={{
                height: 40,
                padding: '0 12px',
                borderRadius: 'var(--fm-r-sm)',
                border: '1px solid var(--fm-border)',
                background: 'var(--fm-surface)',
              }}
            >
              {TARGET_TYPES.map((t) => (
                <option key={t.value} value={t.value}>
                  {t.label}
                </option>
              ))}
            </select>
            {errors.target_type && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.target_type}</span>}
          </div>

          <div style={{ flex: '1 1 160px', display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="hold-requested-by" style={{ fontWeight: 600 }}>
              Requested by
            </label>
            <select
              id="hold-requested-by"
              value={form.requested_by}
              onChange={setField('requested_by')}
              style={{
                height: 40,
                padding: '0 12px',
                borderRadius: 'var(--fm-r-sm)',
                border: '1px solid var(--fm-border)',
                background: 'var(--fm-surface)',
              }}
            >
              {REQUESTERS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
            {errors.requested_by && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.requested_by}</span>}
          </div>
        </div>

        {linked && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="hold-target-id" style={{ fontWeight: 600 }}>
              Record ID
            </label>
            <input
              id="hold-target-id"
              value={form.target_id}
              onChange={setField('target_id')}
              placeholder="The record's ID (UUID)"
              autoComplete="off"
              aria-invalid={Boolean(errors.target_id)}
              style={{
                height: 40,
                padding: '0 12px',
                borderRadius: 'var(--fm-r-sm)',
                border: '1px solid var(--fm-border)',
                background: 'var(--fm-surface)',
                fontFamily: 'monospace',
              }}
            />
            {errors.target_id && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.target_id}</span>}
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor="hold-reason-text" style={{ fontWeight: 600 }}>
            Why the data must be preserved
          </label>
          <textarea
            id="hold-reason-text"
            value={form.hold_reason}
            onChange={setField('hold_reason')}
            rows={3}
            maxLength={1000}
            aria-invalid={Boolean(errors.hold_reason)}
            style={{
              padding: 10,
              borderRadius: 'var(--fm-r-sm)',
              border: '1px solid var(--fm-border)',
              background: 'var(--fm-surface)',
              resize: 'vertical',
            }}
          />
          {errors.hold_reason && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.hold_reason}</span>}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor="hold-audit-reason" style={{ fontWeight: 600 }}>
            Reason (recorded in the audit log)
          </label>
          <textarea
            id="hold-audit-reason"
            value={form.reason}
            onChange={setField('reason')}
            rows={2}
            maxLength={500}
            placeholder="3–500 characters"
            aria-invalid={Boolean(errors.reason)}
            style={{
              padding: 10,
              borderRadius: 'var(--fm-r-sm)',
              border: '1px solid var(--fm-border)',
              background: 'var(--fm-surface)',
              resize: 'vertical',
            }}
          />
          {errors.reason && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.reason}</span>}
        </div>

        {formError && (
          <Banner>
            <strong>Error:</strong> {formError}
          </Banner>
        )}

        <div style={{ display: 'flex', gap: 8, paddingTop: 8, borderTop: '1px solid var(--fm-track)' }}>
          <Button type="submit" variant="primary" loading={saving} style={{ flex: 1 }}>
            {saving ? 'Saving…' : 'Place hold'}
          </Button>
          <Button variant="light" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
        </div>
      </form>
    </Drawer>
  );
}

export default function AdminCompliancePage() {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <ToastProvider>
        <AppShell role="admin">
          <Suspense fallback={<AdminComplianceSkeletonContent />}>
            <ComplianceConsoleView />
          </Suspense>
        </AppShell>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
