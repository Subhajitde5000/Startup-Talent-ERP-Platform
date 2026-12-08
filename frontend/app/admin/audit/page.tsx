'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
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
import { ReasonDrawer, type ReasonSubmitValues } from '@/components/ui/ReasonDrawer';
import { ALERT_STATUS_LABEL, ALERT_TYPE_LABEL } from '../moderation/format';
import { AdminAuditSkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

type AuditSummary = Awaited<ReturnType<typeof api.admin.audit.summary>>;
type AuditEventPage = Awaited<ReturnType<typeof api.admin.audit.events>>;
type AuditEventRow = AuditEventPage['items'][number];
type AuditEventDetail = Awaited<ReturnType<typeof api.admin.audit.event>>;
type IntegrityChecksPage = Awaited<ReturnType<typeof api.admin.audit.integrityChecks>>;
type AuditExportsPage = Awaited<ReturnType<typeof api.admin.audit.exports>>;
type AuditExportRow = AuditExportsPage['items'][number];
type AuditExportScope = Parameters<typeof api.admin.audit.requestExport>[0]['scope'];
type SecurityAlertsPage = Awaited<ReturnType<typeof api.admin.securityAlerts.list>>;
type SecurityAlertRow = SecurityAlertsPage['items'][number];
type AlertUpdateStatus = Parameters<typeof api.admin.securityAlerts.update>[1]['status'];
type AuditEventsQuery = Parameters<typeof api.admin.audit.events>[0];

const alertStatusLabels = ALERT_STATUS_LABEL as Record<string, string>;
const alertTypeLabels = ALERT_TYPE_LABEL as Record<string, string>;

const AUDIT_TABS = [
  { value: 'explorer', label: 'Explorer' },
  { value: 'sensitive-access', label: 'Sensitive access' },
  { value: 'admin-actions', label: 'Admin actions' },
  { value: 'configuration-and-releases', label: 'Configuration & releases' },
  { value: 'security', label: 'Security' },
  { value: 'alerts', label: 'Alerts' },
  { value: 'integrity-and-coverage', label: 'Integrity & coverage' },
  { value: 'export-requests', label: 'Export requests' },
];

const RANGE_FILTERS = [
  { value: '24-hours', label: 'Last 24 hours' },
  { value: '7-days', label: 'Last 7 days' },
  { value: '30-days', label: 'Last 30 days' },
  { value: '90-days', label: 'Last 90 days' },
  { value: 'custom', label: 'Custom range' },
];

const CATEGORIES = [
  'all',
  'admin_action',
  'sensitive_access',
  'security',
  'configuration',
  'money',
  'moderation',
  'verification',
  'system',
] as const;

const OUTCOMES = ['all', 'success', 'failure', 'partial', 'denied'] as const;

const TAB_CATEGORY: Record<string, NonNullable<AuditEventsQuery>['category']> = {
  'sensitive-access': 'sensitive_access',
  'admin-actions': 'admin_action',
  'configuration-and-releases': 'configuration',
  security: 'security',
};
const EXPLORER_TABS = ['explorer', ...Object.keys(TAB_CATEGORY)];
const RANGE_HOURS: Record<string, number> = {
  '24-hours': 24,
  '7-days': 24 * 7,
  '30-days': 24 * 30,
  '90-days': 24 * 90,
};
const PAGE_SIZE = 50;
const EXPORT_PAGE_SIZE = 20;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const shortId = (id: string | number | null | undefined) =>
  id ? String(id).slice(0, 8).toUpperCase() : '—';
const label = (value: string | null | undefined) =>
  value ? String(value).replace(/_/g, ' ') : '—';
const fmtDateTime = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '—';
const fmtDate = (value: string | null | undefined) =>
  value ? new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium' }) : '—';
const fmtCount = (n: number | null | undefined) =>
  typeof n === 'number' ? n.toLocaleString('en-IN') : '—';

function outcomeVariant(outcome: string): 'soft' | 'warn' | 'neutral' {
  if (outcome === 'success' || outcome === 'ok' || outcome === 'ready') return 'soft';
  if (outcome === 'failure' || outcome === 'denied' || outcome === 'gaps' || outcome === 'failed' || outcome === 'critical' || outcome === 'high') {
    return 'warn';
  }
  return 'neutral';
}

function windowFor(
  range: string,
  customFrom: string,
  customTo: string
): { from: string; to: string } | null {
  if (range !== 'custom') {
    const to = new Date();
    const from = new Date(to.getTime() - (RANGE_HOURS[range] ?? 24) * 3600 * 1000);
    return { from: from.toISOString(), to: to.toISOString() };
  }
  if (!customFrom || !customTo) return null;
  const from = new Date(`${customFrom}T00:00:00`);
  const to = new Date(`${customTo}T00:00:00`);
  to.setDate(to.getDate() + 1);
  return { from: from.toISOString(), to: to.toISOString() };
}

function apiFieldErrors(err: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  const e = err as { details?: unknown; message?: string };
  if (e && Array.isArray(e.details)) {
    for (const d of e.details as Array<{ loc?: unknown[]; msg?: string }>) {
      const loc = (Array.isArray(d.loc) ? d.loc : []).filter((p) => p !== 'body' && p !== 'query');
      const key = loc.join('.');
      if (key && !out[key]) out[key] = d.msg || 'Invalid value.';
    }
  } else if (e?.details && typeof e.details === 'object' && 'field' in e.details) {
    const field = (e.details as { field?: unknown }).field;
    if (typeof field === 'string' && e.message) out[field] = e.message;
  }
  return out;
}

const isScopeKey = (key: string) => key === 'from' || key === 'to' || key.startsWith('scope');

function scopeText(scope: AuditExportScope | null | undefined): string {
  if (!scope) return '—';
  const parts = [`${fmtDate(scope.from)} – ${fmtDate(scope.to)}`];
  if (scope.category) parts.push(label(scope.category));
  if (scope.outcome) parts.push(`outcome ${scope.outcome}`);
  if (scope.q) parts.push(`“${scope.q}”`);
  if (scope.actor_id) parts.push(`actor ${shortId(scope.actor_id)}`);
  if (scope.target_id) parts.push(`target ${shortId(scope.target_id)}`);
  return parts.join(', ');
}

function actorText(entry: Pick<AuditEventRow, 'actor_role' | 'actor_name' | 'actor_id'>): string {
  if (entry.actor_role === 'system') return 'System';
  return entry.actor_name || shortId(entry.actor_id);
}

function integrityValue(check: AuditSummary['latest_integrity_check'] | null | undefined): string {
  if (!check) return '—';
  return ({ ok: 'Pass', gaps: 'Gaps', failed: 'Failed' } as Record<string, string>)[check.status] || check.status;
}

function AdminAuditView() {
  const adminAuth = useAdminAuth() as unknown as {
    hasLevel?: (level: string) => boolean;
    hasPermission?: (perm: string) => boolean;
  } | null;
  const isSuperAdmin = adminAuth?.hasLevel?.('super_admin') ?? false;
  const canManageAlerts = adminAuth?.hasPermission?.('security_alerts.manage') ?? false;
  const { toast } = useToast();

  const [activeTab, setActiveTab] = useState('explorer');
  const [activeRange, setActiveRange] = useState('24-hours');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [outcomeFilter, setOutcomeFilter] = useState('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [actorId, setActorId] = useState('');
  const [targetId, setTargetId] = useState('');
  const [offset, setOffset] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);

  const [summary, setSummary] = useState<AuditSummary | null>(null);
  const [summaryError, setSummaryError] = useState('');
  const [events, setEvents] = useState<AuditEventPage | null>(null);
  const [eventsError, setEventsError] = useState('');
  const [eventsFieldErrors, setEventsFieldErrors] = useState<Record<string, string>>({});

  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [detail, setDetail] = useState<AuditEventDetail | null>(null);
  const [detailError, setDetailError] = useState('');

  const [checks, setChecks] = useState<IntegrityChecksPage | null>(null);
  const [checksError, setChecksError] = useState('');
  const [runningCheck, setRunningCheck] = useState('');

  const [exportsPage, setExportsPage] = useState<AuditExportsPage | null>(null);
  const [exportsError, setExportsError] = useState('');
  const [exportsOffset, setExportsOffset] = useState(0);
  const [exportDrawer, setExportDrawer] = useState(false);
  const [decision, setDecision] = useState<AuditExportRow | null>(null);
  const [downloadingId, setDownloadingId] = useState('');

  const [alerts, setAlerts] = useState<SecurityAlertsPage | null>(null);
  const [alertsError, setAlertsError] = useState('');
  const [alertsOffset, setAlertsOffset] = useState(0);
  const [alertsActiveOnly, setAlertsActiveOnly] = useState(true);
  const [alertAction, setAlertAction] = useState<{
    alert: SecurityAlertRow;
    status: AlertUpdateStatus;
  } | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const actor = params.get('actor');
    const target = params.get('target');
    if (actor && UUID_RE.test(actor)) setActorId(actor);
    if (target && UUID_RE.test(target)) setTargetId(target);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(searchQuery.trim()), 300);
    return () => clearTimeout(t);
  }, [searchQuery]);

  const tabCategory = TAB_CATEGORY[activeTab];
  const effectiveCategory =
    tabCategory ||
    (categoryFilter === 'all' ? undefined : (categoryFilter as NonNullable<AuditEventsQuery>['category']));
  const range = windowFor(activeRange, customFrom, customTo);
  const rangeKey = range ? `${activeRange}:${customFrom}:${customTo}` : '';

  useEffect(() => {
    setOffset(0);
  }, [activeTab, rangeKey, categoryFilter, outcomeFilter, debouncedQuery, actorId, targetId]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    const ctrl = new AbortController();
    setAlertsError('');
    api.admin.securityAlerts
      .list(
        { active_only: alertsActiveOnly || undefined, limit: PAGE_SIZE, offset: alertsOffset },
        ctrl.signal
      )
      .then(setAlerts)
      .catch((err) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setAlertsError(err instanceof ApiError ? err.message : 'Could not load security alerts.');
        }
      });
    return () => ctrl.abort();
  }, [alertsActiveOnly, alertsOffset, reloadKey]);

  const submitAlertAction = async ({ reason }: ReasonSubmitValues) => {
    if (!alertAction) return;
    const { alert, status } = alertAction;
    await api.admin.securityAlerts.update(alert.id, { status, reason });
    toast({
      title: `Alert ${(alertStatusLabels[status] || status).toLowerCase()}`,
      description: alert.summary,
    });
    setAlertAction(null);
    reload();
  };

  useEffect(() => {
    const ctrl = new AbortController();
    setSummaryError('');
    api.admin.audit
      .summary(ctrl.signal)
      .then(setSummary)
      .catch((err) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setSummaryError(err instanceof ApiError ? err.message : 'Could not load the audit summary.');
        }
      });
    return () => ctrl.abort();
  }, [reloadKey]);

  useEffect(() => {
    if (!EXPLORER_TABS.includes(activeTab)) return undefined;
    if (!range) {
      setEvents({ items: [], total: 0, limit: PAGE_SIZE, offset: 0 });
      return undefined;
    }
    const ctrl = new AbortController();
    setEvents(null);
    setEventsError('');
    setEventsFieldErrors({});
    api.admin.audit
      .events(
        {
          from: range.from,
          to: range.to,
          category: effectiveCategory,
          outcome:
            outcomeFilter === 'all'
              ? undefined
              : (outcomeFilter as NonNullable<AuditEventsQuery>['outcome']),
          q: debouncedQuery || undefined,
          actor_id: actorId || undefined,
          target_id: targetId || undefined,
          limit: PAGE_SIZE,
          offset,
        },
        ctrl.signal
      )
      .then(setEvents)
      .catch((err) => {
        if ((err as { name?: string })?.name === 'AbortError') return;
        setEventsFieldErrors(apiFieldErrors(err));
        setEventsError(err instanceof ApiError ? err.message : 'Could not load audit events.');
      });
    return () => ctrl.abort();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, rangeKey, effectiveCategory, outcomeFilter, debouncedQuery, actorId, targetId, offset, reloadKey]);

  useEffect(() => {
    if (activeTab !== 'integrity-and-coverage') return undefined;
    const ctrl = new AbortController();
    setChecksError('');
    api.admin.audit
      .integrityChecks({ limit: 10 }, ctrl.signal)
      .then(setChecks)
      .catch((err) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setChecksError(err instanceof ApiError ? err.message : 'Could not load integrity checks.');
        }
      });
    return () => ctrl.abort();
  }, [activeTab, reloadKey]);

  useEffect(() => {
    if (activeTab !== 'export-requests') return undefined;
    const ctrl = new AbortController();
    setExportsError('');
    api.admin.audit
      .exports({ limit: EXPORT_PAGE_SIZE, offset: exportsOffset }, ctrl.signal)
      .then(setExportsPage)
      .catch((err) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setExportsError(err instanceof ApiError ? err.message : 'Could not load export requests.');
        }
      });
    return () => ctrl.abort();
  }, [activeTab, exportsOffset, reloadKey]);

  useEffect(() => {
    if (!selectedId) return undefined;
    const ctrl = new AbortController();
    setDetail(null);
    setDetailError('');
    api.admin.audit
      .event(selectedId, ctrl.signal)
      .then(setDetail)
      .catch((err) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setDetailError(err instanceof ApiError ? err.message : 'Could not load this event.');
        }
      });
    return () => ctrl.abort();
  }, [selectedId]);

  const handleRefresh = useCallback(() => {
    reload();
    toast({ title: 'Audit log refreshed' });
  }, [reload, toast]);

  const runCheck = async (mode: 'incremental' | 'full') => {
    setRunningCheck(mode);
    try {
      const result = await api.admin.audit.runIntegrityCheck(mode);
      toast({
        title: result.status === 'ok' ? 'Chain verified' : 'Integrity check finished',
        description:
          result.status === 'ok'
            ? `Verified through event #${result.verified_through}.`
            : `${result.status} (${result.gap_count} gaps, ${result.mismatch_count} mismatches)`,
        variant: result.status === 'ok' ? 'default' : 'warn',
      });
      reload();
    } catch (err) {
      toast({
        title: 'Check failed',
        description: err instanceof ApiError ? err.message : 'The integrity check could not run.',
        variant: 'warn',
      });
    } finally {
      setRunningCheck('');
    }
  };

  const download = async (row: AuditExportRow) => {
    setDownloadingId(row.id);
    try {
      const link = await api.admin.audit.downloadExport(row.id);
      window.location.assign(link.url);
    } catch (err) {
      toast({
        title: 'Download failed',
        description: err instanceof ApiError ? err.message : 'Could not start the download.',
        variant: 'warn',
      });
      if ((err as { status?: number })?.status === 410) reload();
    } finally {
      setDownloadingId('');
    }
  };

  const latest = summary?.latest_integrity_check ?? null;
  const scopeForExport = range
    ? {
        from: range.from,
        to: range.to,
        ...(effectiveCategory ? { category: effectiveCategory } : {}),
        ...(outcomeFilter !== 'all'
          ? { outcome: outcomeFilter as NonNullable<AuditEventsQuery>['outcome'] }
          : {}),
        ...(debouncedQuery ? { q: debouncedQuery } : {}),
        ...(actorId ? { actor_id: actorId } : {}),
        ...(targetId ? { target_id: targetId } : {}),
      }
    : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <style>{`
        .fm-aud-desktop { display: block; }
        .fm-aud-mobile { display: none; }
        @media (max-width: 767px) {
          .fm-aud-desktop { display: none; }
          .fm-aud-mobile { display: flex; flex-direction: column; gap: 12px; }
        }
      `}</style>

      <PageHeader
        breadcrumbs={[{ label: 'Governance & Security' }, { label: 'Audit Trail' }]}
        title="Security Audit Trail"
        subtitle="Cryptographically sealed immutable log of sensitive accesses, privileged decisions, and administrative modifications."
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button variant="light" onClick={handleRefresh}>
              <Icon name="activity" size={16} />
              Sync
            </Button>
            <Button variant="primary" onClick={() => setExportDrawer(true)}>
              <Icon name="download" size={16} />
              Export
            </Button>
          </div>
        }
      />

      {summaryError && (
        <Banner
          action={
            <Button variant="sm" onClick={reload}>
              Retry
            </Button>
          }
        >
          <strong>Could not load the audit summary:</strong> {summaryError}
        </Banner>
      )}

      <div className="fm-row">
        <StatCard
          label="Total Logged Events (24h)"
          value={summary ? fmtCount(summary.events_24h) : '—'}
          hint={summary?.chain_head_id ? `Chain head #${summary.chain_head_id}` : 'No events logged yet'}
          icon="activity"
        />
        <StatCard
          label="Privileged Actions"
          value={summary ? fmtCount(summary.privileged_actions_24h) : '—'}
          hint={
            summary
              ? `${fmtCount(summary.denied_24h)} denied ${summary.denied_24h === 1 ? 'request' : 'requests'} in 24h`
              : 'Admin, verification & config changes'
          }
          icon="trust"
        />
        <StatCard
          label="Active Anomalies"
          value={alerts ? fmtCount(alerts.counts.open + alerts.counts.acknowledged) : '—'}
          hint={
            alerts
              ? `${fmtCount(alerts.counts.open)} open · ${fmtCount(alerts.counts.critical_active)} critical`
              : alertsError || 'Security alerts'
          }
          icon="warning"
        />
        <StatCard
          label="Integrity Verification"
          value={summary ? integrityValue(latest) : '—'}
          hint={
            latest
              ? `Through event #${latest.verified_through} · ${fmtDateTime(latest.checked_at)}`
              : summary
                ? 'No integrity check has run yet'
                : 'Loading…'
          }
          icon="done"
        />
      </div>

      <FilterChips
        ariaLabel="Audit views"
        value={activeTab}
        onChange={(key) => {
          setActiveTab(key);
          setSelectedId(null);
        }}
        options={AUDIT_TABS}
      />

      {EXPLORER_TABS.includes(activeTab) && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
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
                  ariaLabel="Date range"
                  value={activeRange}
                  onChange={setActiveRange}
                  options={RANGE_FILTERS}
                />
                <SearchPill
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search action, reason, request ID…"
                  label="Search audit events"
                />
              </div>

              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                  <Icon name="filter" size={15} />
                  <select
                    aria-label="Filter by category"
                    value={tabCategory || categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                    disabled={Boolean(tabCategory)}
                    style={{
                      height: 36,
                      padding: '0 12px',
                      borderRadius: 'var(--fm-r-pill)',
                      border: '1px solid var(--fm-border)',
                      background: 'var(--fm-surface)',
                      fontSize: 13,
                    }}
                  >
                    {CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        Category: {c.replace(/_/g, ' ')}
                      </option>
                    ))}
                  </select>
                </label>

                <select
                  aria-label="Filter by outcome"
                  value={outcomeFilter}
                  onChange={(e) => setOutcomeFilter(e.target.value)}
                  style={{
                    height: 36,
                    padding: '0 12px',
                    borderRadius: 'var(--fm-r-pill)',
                    border: '1px solid var(--fm-border)',
                    background: 'var(--fm-surface)',
                    fontSize: 13,
                  }}
                >
                  {OUTCOMES.map((o) => (
                    <option key={o} value={o}>
                      Outcome: {o}
                    </option>
                  ))}
                </select>

                {eventsFieldErrors.q && (
                  <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>
                    {eventsFieldErrors.q}
                  </span>
                )}
              </div>

              {activeRange === 'custom' && (
                <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                    <span style={{ color: 'var(--fm-muted)' }}>From</span>
                    <input
                      type="date"
                      value={customFrom}
                      onChange={(e) => setCustomFrom(e.target.value)}
                      style={{
                        height: 36,
                        padding: '0 10px',
                        borderRadius: 'var(--fm-r-sm)',
                        border: '1px solid var(--fm-border)',
                        background: 'var(--fm-surface)',
                      }}
                    />
                    {eventsFieldErrors.from && <span style={{ color: '#B42318' }}>{eventsFieldErrors.from}</span>}
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 4, fontSize: 12 }}>
                    <span style={{ color: 'var(--fm-muted)' }}>To (inclusive)</span>
                    <input
                      type="date"
                      value={customTo}
                      onChange={(e) => setCustomTo(e.target.value)}
                      style={{
                        height: 36,
                        padding: '0 10px',
                        borderRadius: 'var(--fm-r-sm)',
                        border: '1px solid var(--fm-border)',
                        background: 'var(--fm-surface)',
                      }}
                    />
                    {eventsFieldErrors.to && <span style={{ color: '#B42318' }}>{eventsFieldErrors.to}</span>}
                  </label>
                  {!range && <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Pick both dates to search.</span>}
                </div>
              )}

              {(actorId || targetId) && (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {actorId && (
                    <Button variant="sm" onClick={() => setActorId('')}>
                      Actor {shortId(actorId)}
                      <Icon name="close" size={13} />
                    </Button>
                  )}
                  {targetId && (
                    <Button variant="sm" onClick={() => setTargetId('')}>
                      Target {shortId(targetId)}
                      <Icon name="close" size={13} />
                    </Button>
                  )}
                </div>
              )}
            </div>
          </Card>

          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <Icon name="activity" size={18} />
              <div style={{ fontSize: 16, fontWeight: 700 }}>Live Event Stream</div>
            </div>

            {eventsError ? (
              <Banner
                action={
                  <Button variant="sm" onClick={reload}>
                    Retry
                  </Button>
                }
              >
                <strong>Could not load audit events:</strong> {eventsError}
              </Banner>
            ) : !events ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <SkeletonRow />
                <SkeletonRow />
                <SkeletonRow />
              </div>
            ) : events.items.length === 0 ? (
              <EmptyState
                icon="activity"
                title="No audit events match"
                description={
                  range
                    ? 'Nothing was logged in this window with these filters. Try a wider range or clear the search.'
                    : 'Pick a start and end date for the custom range.'
                }
              />
            ) : (
              <>
                <div className="fm-aud-desktop" style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--fm-track)', textAlign: 'left', color: 'var(--fm-muted)', fontSize: 12 }}>
                        <th style={{ padding: '10px 8px' }}>Event ID</th>
                        <th style={{ padding: '10px 8px' }}>Timestamp (IST)</th>
                        <th style={{ padding: '10px 8px' }}>Actor</th>
                        <th style={{ padding: '10px 8px' }}>Category</th>
                        <th style={{ padding: '10px 8px' }}>Action</th>
                        <th style={{ padding: '10px 8px' }}>Target</th>
                        <th style={{ padding: '10px 8px' }}>Reason / Context</th>
                        <th style={{ padding: '10px 8px' }}>Outcome</th>
                        <th style={{ padding: '10px 8px' }} />
                      </tr>
                    </thead>
                    <tbody>
                      {events.items.map((entry) => (
                        <tr
                          key={entry.id}
                          onClick={() => setSelectedId(entry.id)}
                          style={{ borderBottom: '1px solid var(--fm-track)', cursor: 'pointer' }}
                        >
                          <td style={{ padding: '10px 8px', fontFamily: 'monospace', fontWeight: 700, whiteSpace: 'nowrap' }}>#{entry.id}</td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>{fmtDateTime(entry.created_at)}</td>
                          <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>
                            <span style={{ fontWeight: 600 }}>{actorText(entry)}</span>
                            <span style={{ fontSize: 11, color: 'var(--fm-muted)', marginLeft: 4 }}>({label(entry.actor_role)})</span>
                          </td>
                          <td style={{ padding: '10px 8px', textTransform: 'capitalize', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                            {label(entry.category)}
                          </td>
                          <td style={{ padding: '10px 8px', fontWeight: 600, whiteSpace: 'nowrap' }}>{entry.action}</td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                            {entry.target_type ? `${entry.target_type}:${entry.target_id ? shortId(entry.target_id) : entry.target_field || '—'}` : '—'}
                          </td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={entry.reason || ''}>
                            {entry.reason || '—'}
                          </td>
                          <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>
                            <Badge variant={outcomeVariant(entry.outcome)}>{entry.outcome}</Badge>
                          </td>
                          <td style={{ padding: '10px 8px', textAlign: 'right' }}>
                            <Icon name="chevronRight" size={14} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="fm-aud-mobile">
                  {events.items.map((entry) => (
                    <div
                      key={entry.id}
                      onClick={() => setSelectedId(entry.id)}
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
                        <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>#{entry.id}</span>
                        <Badge variant={outcomeVariant(entry.outcome)}>{entry.outcome}</Badge>
                      </div>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>{entry.action}</div>
                      <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                        {actorText(entry)} · {fmtDateTime(entry.created_at)}
                      </div>
                    </div>
                  ))}
                </div>

                <Pager offset={events.offset} limit={events.limit} total={events.total} noun="events" onChange={setOffset} />
              </>
            )}
          </Card>
        </div>
      )}

      {activeTab === 'alerts' && (
        <Card>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Icon name="warning" size={18} />
              <div style={{ fontSize: 16, fontWeight: 700 }}>Anomaly Detection Alerts</div>
            </div>
            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
              <input
                type="checkbox"
                checked={alertsActiveOnly}
                onChange={(e) => {
                  setAlertsActiveOnly(e.target.checked);
                  setAlertsOffset(0);
                }}
              />
              Active only
            </label>
          </div>

          {alertsError ? (
            <Banner action={<Button variant="sm" onClick={reload}>Retry</Button>}>
              <strong>Could not load security alerts:</strong> {alertsError}
            </Banner>
          ) : !alerts ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <SkeletonRow />
              <SkeletonRow />
            </div>
          ) : alerts.items.length === 0 ? (
            <EmptyState
              icon="warning"
              title={alertsActiveOnly ? 'No active security alerts' : 'No security alerts yet'}
              description="Alerts are raised automatically, for example when a signed-out refresh token is used again."
            />
          ) : (
            <>
              <div className="fm-aud-desktop" style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--fm-track)', textAlign: 'left', color: 'var(--fm-muted)', fontSize: 12 }}>
                      <th style={{ padding: '10px 8px' }}>Alert</th>
                      <th style={{ padding: '10px 8px' }}>Severity</th>
                      <th style={{ padding: '10px 8px' }}>Account</th>
                      <th style={{ padding: '10px 8px' }}>IP</th>
                      <th style={{ padding: '10px 8px' }}>Seen</th>
                      <th style={{ padding: '10px 8px' }}>Status</th>
                      <th style={{ padding: '10px 8px', textAlign: 'right' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {alerts.items.map((a) => {
                      const active = a.status === 'open' || a.status === 'acknowledged';
                      return (
                        <tr key={a.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                          <td style={{ padding: '10px 8px', maxWidth: 260 }}>
                            <div style={{ fontWeight: 600 }}>{a.summary}</div>
                            <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>
                              {alertTypeLabels[a.alert_type] || a.alert_type}
                              {a.occurrences > 1 ? ` · ${fmtCount(a.occurrences)} times` : ''}
                            </div>
                          </td>
                          <td style={{ padding: '10px 8px' }}>
                            <Badge variant={outcomeVariant(a.severity)}>{a.severity}</Badge>
                          </td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)' }}>
                            {a.user ? a.user.display_name || a.user.email : '—'}
                          </td>
                          <td style={{ padding: '10px 8px', fontFamily: 'monospace', fontSize: 12 }}>{a.ip || '—'}</td>
                          <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>{fmtDateTime(a.last_seen_at)}</td>
                          <td style={{ padding: '10px 8px' }}>
                            <span style={{ fontWeight: 600 }}>{alertStatusLabels[a.status] || a.status}</span>
                          </td>
                          <td style={{ padding: '10px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                            {active && canManageAlerts && (
                              <div style={{ display: 'inline-flex', gap: 6 }}>
                                {a.status === 'open' && (
                                  <Button variant="sm" onClick={() => setAlertAction({ alert: a, status: 'acknowledged' })}>
                                    Acknowledge
                                  </Button>
                                )}
                                <Button variant="sm" onClick={() => setAlertAction({ alert: a, status: 'resolved' })}>
                                  Resolve
                                </Button>
                                <Button variant="sm" onClick={() => setAlertAction({ alert: a, status: 'false_positive' })}>
                                  Dismiss
                                </Button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
              <div className="fm-aud-mobile">
                {alerts.items.map((a) => (
                  <div key={a.id} style={{ padding: 14, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-track)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ fontWeight: 700 }}>{a.summary}</span>
                      <Badge variant={outcomeVariant(a.severity)}>{a.severity}</Badge>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                      {alertStatusLabels[a.status] || a.status} · {fmtDateTime(a.last_seen_at)}
                    </div>
                  </div>
                ))}
              </div>
              <Pager offset={alertsOffset} limit={alerts.limit} total={alerts.total} noun="alerts" onChange={setAlertsOffset} />
            </>
          )}
        </Card>
      )}

      {activeTab === 'export-requests' && (
        <Card>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
            <Icon name="download" size={18} />
            <div style={{ fontSize: 16, fontWeight: 700 }}>Audit Export Approvals</div>
          </div>
          {exportsError ? (
            <Banner action={<Button variant="sm" onClick={reload}>Retry</Button>}>
              <strong>Could not load export requests:</strong> {exportsError}
            </Banner>
          ) : !exportsPage ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <SkeletonRow />
              <SkeletonRow />
            </div>
          ) : exportsPage.items.length === 0 ? (
            <EmptyState
              icon="download"
              title="No export requests yet"
              description="Use Export in the header to request a CSV of the current view. A different super admin must approve it."
              actionLabel="Request export"
              onAction={() => setExportDrawer(true)}
            />
          ) : (
            <>
              <div className="fm-aud-desktop" style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--fm-track)', textAlign: 'left', color: 'var(--fm-muted)', fontSize: 12 }}>
                      <th style={{ padding: '10px 8px' }}>Export ID</th>
                      <th style={{ padding: '10px 8px' }}>Scope</th>
                      <th style={{ padding: '10px 8px' }}>Purpose</th>
                      <th style={{ padding: '10px 8px' }}>Requester</th>
                      <th style={{ padding: '10px 8px' }}>Status</th>
                      <th style={{ padding: '10px 8px' }}>Expiry</th>
                      <th style={{ padding: '10px 8px', textAlign: 'right' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {exportsPage.items.map((req) => (
                      <tr key={req.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                        <td style={{ padding: '10px 8px', fontFamily: 'monospace', fontWeight: 700 }}>{shortId(req.id)}</td>
                        <td style={{ padding: '10px 8px' }}>{scopeText(req.scope as AuditExportScope)}</td>
                        <td style={{ padding: '10px 8px', color: 'var(--fm-muted)' }}>{req.purpose}</td>
                        <td style={{ padding: '10px 8px', color: 'var(--fm-muted)' }}>{req.requester_name || shortId(req.requester_id)}</td>
                        <td style={{ padding: '10px 8px' }}>
                          <Badge variant={outcomeVariant(req.status)}>{req.status}</Badge>
                        </td>
                        <td style={{ padding: '10px 8px', color: 'var(--fm-muted)' }}>{fmtDate(req.expires_at)}</td>
                        <td style={{ padding: '10px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                          {req.can_decide && (
                            <Button variant="sm" onClick={() => setDecision(req)}>
                              Review
                            </Button>
                          )}
                          {req.can_download && (
                            <Button variant="sm" disabled={downloadingId === req.id} onClick={() => void download(req)}>
                              Download
                            </Button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="fm-aud-mobile">
                {exportsPage.items.map((req) => (
                  <div key={req.id} style={{ padding: 14, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-track)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{shortId(req.id)}</span>
                      <Badge variant={outcomeVariant(req.status)}>{req.status}</Badge>
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 600 }}>{req.purpose}</div>
                    <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>{scopeText(req.scope as AuditExportScope)}</div>
                  </div>
                ))}
              </div>
              <Pager offset={exportsPage.offset} limit={exportsPage.limit} total={exportsPage.total} noun="requests" onChange={setExportsOffset} />
            </>
          )}
        </Card>
      )}

      {activeTab === 'integrity-and-coverage' && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="hero">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
              <div>
                <div style={{ fontSize: 12, opacity: 0.75, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  SHA-256 Hash Chain
                </div>
                <div style={{ fontSize: 18, fontWeight: 700, marginTop: 2 }}>Cryptographic Ledger Integrity</div>
              </div>
              <Badge variant={latest?.status === 'ok' ? 'soft' : 'warn'}>
                {latest ? integrityValue(latest) : 'Not checked'}
              </Badge>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ opacity: 0.8 }}>Verified Through</span>
                <span style={{ fontFamily: 'monospace' }}>
                  {latest ? `Event #${latest.verified_through} · ${fmtDateTime(latest.checked_at)}` : '—'}
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ opacity: 0.8 }}>Sequence Gaps &amp; Mismatches</span>
                <span>{latest ? `${latest.gap_count} gaps · ${latest.mismatch_count} mismatches` : '—'}</span>
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, marginTop: 14, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              <Button variant="light" loading={runningCheck === 'incremental'} disabled={Boolean(runningCheck)} onClick={() => void runCheck('incremental')}>
                {runningCheck === 'incremental' ? 'Checking…' : 'Run check'}
              </Button>
              {isSuperAdmin && (
                <Button variant="primary" loading={runningCheck === 'full'} disabled={Boolean(runningCheck)} onClick={() => void runCheck('full')}>
                  {runningCheck === 'full' ? 'Checking…' : 'Full check'}
                </Button>
              )}
            </div>
          </Card>

          <Card>
            <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 12 }}>Recent Integrity Checks</div>
            {checksError ? (
              <Banner action={<Button variant="sm" onClick={reload}>Retry</Button>}>
                <strong>Could not load integrity checks:</strong> {checksError}
              </Banner>
            ) : !checks ? (
              <SkeletonRow />
            ) : checks.items.length === 0 ? (
              <EmptyState icon="done" title="No integrity checks yet" description="Run a check above or schedule the verification script on the server." />
            ) : (
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--fm-track)', textAlign: 'left', color: 'var(--fm-muted)', fontSize: 12 }}>
                      <th style={{ padding: '10px 8px' }}>Check</th>
                      <th style={{ padding: '10px 8px' }}>Mode</th>
                      <th style={{ padding: '10px 8px' }}>Events</th>
                      <th style={{ padding: '10px 8px' }}>Gaps</th>
                      <th style={{ padding: '10px 8px' }}>Mismatches</th>
                      <th style={{ padding: '10px 8px' }}>Status</th>
                      <th style={{ padding: '10px 8px' }}>Checked at</th>
                    </tr>
                  </thead>
                  <tbody>
                    {checks.items.map((c) => (
                      <tr key={c.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                        <td style={{ padding: '10px 8px', fontFamily: 'monospace', fontWeight: 700 }}>#{c.id}</td>
                        <td style={{ padding: '10px 8px', textTransform: 'capitalize' }}>{c.mode}</td>
                        <td style={{ padding: '10px 8px', fontFamily: 'monospace' }}>
                          {c.verified_through >= c.from_id ? `#${c.from_id}–#${c.verified_through}` : 'none new'}
                        </td>
                        <td style={{ padding: '10px 8px', fontFamily: 'monospace' }}>{c.gap_count}</td>
                        <td style={{ padding: '10px 8px', fontFamily: 'monospace' }}>{c.mismatch_count}</td>
                        <td style={{ padding: '10px 8px' }}>
                          <Badge variant={outcomeVariant(c.status)}>{c.status}</Badge>
                        </td>
                        <td style={{ padding: '10px 8px', color: 'var(--fm-muted)' }}>{fmtDateTime(c.checked_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>
        </div>
      )}

      <Drawer
        open={Boolean(selectedId)}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
        title={selectedId ? `Audit Event #${selectedId}` : 'Audit Event'}
      >
        {detailError ? (
          <Banner action={<Button variant="sm" onClick={reload}>Retry</Button>}>
            <strong>Could not load this event:</strong> {detailError}
          </Banner>
        ) : !detail ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <SkeletonRow />
            <SkeletonRow />
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>
            <div style={{ padding: 12, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-border)', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div>
                <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>Timestamp</div>
                <div style={{ fontFamily: 'monospace', fontWeight: 600 }}>{fmtDateTime(detail.created_at)}</div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>Outcome</div>
                <Badge variant={outcomeVariant(detail.outcome)}>{detail.outcome}</Badge>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>Actor</div>
                <div style={{ fontWeight: 600 }}>{actorText(detail)}</div>
              </div>
              <div>
                <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>Action</div>
                <div style={{ fontFamily: 'monospace' }}>{detail.action}</div>
              </div>
            </div>

            {detail.reason && (
              <div style={{ padding: 12, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-border)' }}>
                <div style={{ fontSize: 11, color: 'var(--fm-muted)', marginBottom: 4 }}>Reason</div>
                <div>{detail.reason}</div>
              </div>
            )}

            <div>
              <div style={{ fontSize: 11, color: 'var(--fm-muted)', marginBottom: 4 }}>Before / After</div>
              <pre style={{ padding: 10, borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)', fontSize: 11, overflowX: 'auto', maxHeight: 180 }}>
                {JSON.stringify({ before: detail.before_state, after: detail.after_state }, null, 2)}
              </pre>
            </div>

            <div style={{ padding: 12, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-border)', fontFamily: 'monospace', fontSize: 11, wordBreak: 'break-all' }}>
              <div>prev: {detail.prev_hash}</div>
              <div>row: {detail.row_hash}</div>
            </div>

            <Button variant="light" onClick={() => setSelectedId(null)}>
              Close Drawer
            </Button>
          </div>
        )}
      </Drawer>

      {alertAction && (
        <ReasonDrawer
          open={Boolean(alertAction)}
          title={
            alertAction.status === 'acknowledged'
              ? 'Acknowledge alert'
              : alertAction.status === 'resolved'
                ? 'Resolve alert'
                : 'Dismiss as false positive'
          }
          description={alertAction.alert.summary}
          confirmLabel={alertStatusLabels[alertAction.status] || alertAction.status}
          messageLabel="Audit Reason"
          messageRequired
          onSubmit={submitAlertAction}
          onClose={() => setAlertAction(null)}
        />
      )}

      {exportDrawer && (
        <ExportRequestDrawer
          scope={scopeForExport}
          onClose={() => setExportDrawer(false)}
          onCreated={() => {
            setExportDrawer(false);
            toast({
              title: 'Export requested',
              description: 'A different super admin must approve it.',
            });
            setExportsOffset(0);
            setActiveTab('export-requests');
            reload();
          }}
        />
      )}

      {decision && (
        <ExportDecisionDrawer
          request={decision}
          onClose={() => setDecision(null)}
          onDone={(message) => {
            setDecision(null);
            toast({ title: message });
            reload();
          }}
        />
      )}
    </div>
  );
}

function Pager({
  offset,
  limit,
  total,
  noun,
  onChange,
}: {
  offset: number;
  limit: number;
  total: number;
  noun: string;
  onChange: (next: number) => void;
}) {
  if (total <= limit && offset === 0) {
    return (
      <div style={{ paddingTop: 10, fontSize: 12, color: 'var(--fm-muted)' }}>
        {fmtCount(total)} {noun}
      </div>
    );
  }
  const end = Math.min(offset + limit, total);
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, paddingTop: 12, marginTop: 12, borderTop: '1px solid var(--fm-track)', fontSize: 12 }}>
      <span style={{ color: 'var(--fm-muted)' }}>
        {fmtCount(offset + 1)}–{fmtCount(end)} of {fmtCount(total)} {noun}
      </span>
      <div style={{ display: 'flex', gap: 8 }}>
        <Button variant="sm" disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - limit))}>
          Previous
        </Button>
        <Button variant="sm" disabled={end >= total} onClick={() => onChange(offset + limit)}>
          Next
        </Button>
      </div>
    </div>
  );
}

function ExportRequestDrawer({
  scope,
  onClose,
  onCreated,
}: {
  scope: AuditExportScope | null;
  onClose: () => void;
  onCreated: () => void;
}) {
  const [purpose, setPurpose] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!scope) return;
    setSaving(true);
    setErrors({});
    setFormError('');
    try {
      await api.admin.audit.requestExport({ scope, purpose, format: 'csv' });
      onCreated();
    } catch (err) {
      const fields = apiFieldErrors(err);
      setErrors(fields);
      const scopeError = Object.entries(fields).find(([k]) => isScopeKey(k));
      if (!fields.purpose && !scopeError) {
        setFormError(err instanceof ApiError ? err.message : 'Could not request the export.');
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title="Request Audit Export (CSV)"
    >
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>
        <div style={{ padding: 12, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-border)' }}>
          <div style={{ fontSize: 11, color: 'var(--fm-muted)', marginBottom: 4 }}>Scope (from current view)</div>
          <div>{scope ? scopeText(scope) : 'Pick a complete date range first.'}</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor="export-purpose" style={{ fontWeight: 600 }}>
            Purpose
          </label>
          <textarea
            id="export-purpose"
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            rows={4}
            maxLength={500}
            placeholder="Why is this export needed? (10–500 characters)"
            style={{ padding: 10, borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)', background: 'var(--fm-surface)' }}
          />
          {errors.purpose && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.purpose}</span>}
        </div>
        {formError && <Banner>{formError}</Banner>}
        <div style={{ display: 'flex', gap: 8 }}>
          <Button type="submit" variant="primary" loading={saving} disabled={!scope} style={{ flex: 1 }}>
            {saving ? 'Requesting…' : 'Request export'}
          </Button>
          <Button variant="light" onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Drawer>
  );
}

function ExportDecisionDrawer({
  request,
  onClose,
  onDone,
}: {
  request: AuditExportRow;
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState('');

  const decide = async (kind: 'approve' | 'deny') => {
    setSaving(kind);
    setErrors({});
    setFormError('');
    try {
      if (kind === 'approve') {
        const result = await api.admin.audit.approveExport(request.id, note.trim() || undefined);
        onDone(
          result.status === 'ready'
            ? `Export approved: ${fmtCount(result.row_count)} rows ready`
            : `Export approved (${result.status})`
        );
      } else {
        await api.admin.audit.denyExport(request.id, note);
        onDone('Export request denied');
      }
    } catch (err) {
      const fields = apiFieldErrors(err);
      const message = fields.reason || fields.note;
      if (message) setErrors({ note: message });
      else setFormError(err instanceof ApiError ? err.message : 'Could not record the decision.');
    } finally {
      setSaving('');
    }
  };

  return (
    <Drawer
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={`Review Export ${shortId(request.id)}`}
    >
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>
        <div style={{ padding: 12, borderRadius: 'var(--fm-r-md)', border: '1px solid var(--fm-border)', display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div><strong>Requester:</strong> {request.requester_name || shortId(request.requester_id)}</div>
          <div><strong>Scope:</strong> {scopeText(request.scope as AuditExportScope)}</div>
          <div><strong>Purpose:</strong> {request.purpose}</div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor="export-decision-note" style={{ fontWeight: 600 }}>
            Note (optional to approve, required to deny)
          </label>
          <textarea
            id="export-decision-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            maxLength={500}
            style={{ padding: 10, borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)', background: 'var(--fm-surface)' }}
          />
          {errors.note && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.note}</span>}
        </div>
        {formError && <Banner>{formError}</Banner>}
        <div style={{ display: 'flex', gap: 8 }}>
          <Button variant="primary" loading={saving === 'approve'} disabled={Boolean(saving)} onClick={() => void decide('approve')} style={{ flex: 1 }}>
            Approve &amp; generate CSV
          </Button>
          <Button variant="light" loading={saving === 'deny'} disabled={Boolean(saving)} onClick={() => void decide('deny')}>
            Deny
          </Button>
        </div>
      </div>
    </Drawer>
  );
}

export default function AdminAuditPage() {
  return (
    <AdminRoleGuard adminLevel="manager">
      <ToastProvider>
        <AppShell role="admin">
          <Suspense fallback={<AdminAuditSkeletonContent />}>
            <AdminAuditView />
          </Suspense>
        </AppShell>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
