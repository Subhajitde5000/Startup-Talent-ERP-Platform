'use client';

import React, { useState, useEffect, useCallback } from 'react';
import {
  Activity,
  Download,
  RefreshCcw,
  AlertTriangle,
  Lock,
  ChevronRight,
  ShieldCheck,
  CheckCircle2,
  X,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import {
  Card,
  Btn,
  StatChip,
  TabBar,
  RangeFilter,
  ResponsiveTable,
  DetailDrawer,
  MetricCard,
  EmptyState,
  onToast,
  toast,
} from '@/components/admin-ui';
import { EmptyBlock, ErrorBlock, FieldError, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import ReasonDialog from '../users/reason-dialog';
import { ALERT_STATUS_LABEL, ALERT_TYPE_LABEL } from '../moderation/format';
import { auditTabs, rangeFilters } from './audit-data';

// Mirror the backend enums (AuditCategory / AuditOutcome in the OpenAPI schema).
const categories = ['all', 'admin_action', 'sensitive_access', 'security', 'configuration', 'money', 'moderation', 'verification', 'system'];
const outcomes = ['all', 'success', 'failure', 'partial', 'denied'];

// The category tabs are the explorer pre-filtered to one category.
const TAB_CATEGORY = {
  'sensitive-access': 'sensitive_access',
  'admin-actions': 'admin_action',
  'configuration-and-releases': 'configuration',
  security: 'security',
};
const EXPLORER_TABS = ['explorer', ...Object.keys(TAB_CATEGORY)];
const RANGE_HOURS = { '24-hours': 24, '7-days': 24 * 7, '30-days': 24 * 30, '90-days': 24 * 90 };
const PAGE_SIZE = 50;
const EXPORT_PAGE_SIZE = 20;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const shortId = (id) => (id ? String(id).slice(0, 8).toUpperCase() : '—');
const label = (value) => (value ? String(value).replace(/_/g, ' ') : '—');
const fmtDateTime = (value) =>
  value ? new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' }) : '—';
const fmtDate = (value) =>
  value ? new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium' }) : '—';
const fmtCount = (n) => (typeof n === 'number' ? n.toLocaleString('en-IN') : '—');

/** {from, to} ISO strings for the chosen range, or null when incomplete. */
function windowFor(range, customFrom, customTo) {
  if (range !== 'custom') {
    const to = new Date();
    const from = new Date(to.getTime() - RANGE_HOURS[range] * 3600 * 1000);
    return { from: from.toISOString(), to: to.toISOString() };
  }
  if (!customFrom || !customTo) return null;
  const from = new Date(`${customFrom}T00:00:00`);
  const to = new Date(`${customTo}T00:00:00`);
  to.setDate(to.getDate() + 1); // the end date is inclusive in the UI, exclusive in the API
  return { from: from.toISOString(), to: to.toISOString() };
}

/** 422s: Pydantic `loc` after "body"/"query" joined with dots, or `details.field`. */
function apiFieldErrors(err) {
  const out = {};
  if (err && Array.isArray(err.details)) {
    for (const d of err.details) {
      const loc = (Array.isArray(d.loc) ? d.loc : []).filter((p) => p !== 'body' && p !== 'query');
      const key = loc.join('.');
      if (key && !out[key]) out[key] = d.msg || 'Invalid value.';
    }
  } else if (err?.details && typeof err.details.field === 'string') {
    out[err.details.field] = err.message;
  }
  return out;
}

// Export scope errors arrive as `scope.*` (Pydantic) or `from`/`to`/`scope` (service).
const isScopeKey = (key) => key === 'from' || key === 'to' || key.startsWith('scope');

function scopeText(scope) {
  if (!scope) return '—';
  const parts = [`${fmtDate(scope.from)} – ${fmtDate(scope.to)}`];
  if (scope.category) parts.push(label(scope.category));
  if (scope.outcome) parts.push(`outcome ${scope.outcome}`);
  if (scope.q) parts.push(`“${scope.q}”`);
  if (scope.actor_id) parts.push(`actor ${shortId(scope.actor_id)}`);
  if (scope.target_id) parts.push(`target ${shortId(scope.target_id)}`);
  return parts.join(', ');
}

function actorText(entry) {
  if (entry.actor_role === 'system') return 'System';
  return entry.actor_name || shortId(entry.actor_id);
}

function integrityValue(check) {
  if (!check) return '—';
  return { ok: 'Pass', gaps: 'Gaps', failed: 'Failed' }[check.status] || check.status;
}

export default function AdminAuditPage({ initialTab = 'explorer' }) {
  // Full log, summary, checks and exports are manager-level endpoints (D2);
  // analysts and support staff see their own events on /admin/profile.
  return (
    <RoleGuard adminLevel="manager">
      <AdminAuditView initialTab={initialTab} />
    </RoleGuard>
  );
}

function AdminAuditView({ initialTab }) {
  const { hasLevel, hasPermission } = useAdminAuth();
  const isSuperAdmin = hasLevel('super_admin');
  const canManageAlerts = hasPermission('security_alerts.manage');

  const [activeTab, setActiveTab] = useState(initialTab);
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

  const [summary, setSummary] = useState(null);
  const [summaryError, setSummaryError] = useState('');
  const [events, setEvents] = useState(null);
  const [eventsError, setEventsError] = useState('');
  const [eventsFieldErrors, setEventsFieldErrors] = useState({});

  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailError, setDetailError] = useState('');

  const [checks, setChecks] = useState(null);
  const [checksError, setChecksError] = useState('');
  const [runningCheck, setRunningCheck] = useState('');

  const [exportsPage, setExportsPage] = useState(null);
  const [exportsError, setExportsError] = useState('');
  const [exportsOffset, setExportsOffset] = useState(0);
  const [exportDrawer, setExportDrawer] = useState(false);
  const [decision, setDecision] = useState(null);
  const [downloadingId, setDownloadingId] = useState('');
  const [toastMessage, setToastMessage] = useState('');

  // Step 15g: security alerts (the Alerts tab and the Active Anomalies card).
  const [alerts, setAlerts] = useState(null);
  const [alertsError, setAlertsError] = useState('');
  const [alertsOffset, setAlertsOffset] = useState(0);
  const [alertsActiveOnly, setAlertsActiveOnly] = useState(true);
  const [alertAction, setAlertAction] = useState(null); // { alert, status }

  // admin-ui's toast() only notifies listeners; show them here (same style
  // as /admin/profile) so every action gets visible feedback.
  useEffect(() => {
    let timer;
    const off = onToast((msg) => {
      setToastMessage(msg);
      clearTimeout(timer);
      timer = setTimeout(() => setToastMessage(''), 4000);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, []);

  // `?actor=<uuid>` / `?target=<uuid>` deep links (e.g. from a user page).
  // Anything that is not an id is ignored: the API filters by id only.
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
  const effectiveCategory = tabCategory || (categoryFilter === 'all' ? undefined : categoryFilter);
  const range = windowFor(activeRange, customFrom, customTo);
  const rangeKey = range ? `${activeRange}:${customFrom}:${customTo}` : '';

  // Any filter change goes back to the first page.
  useEffect(() => {
    setOffset(0);
  }, [activeTab, rangeKey, categoryFilter, outcomeFilter, debouncedQuery, actorId, targetId]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  // Security alerts: counts are global, so one call feeds the card and the tab.
  useEffect(() => {
    const ctrl = new AbortController();
    setAlertsError('');
    api.admin.securityAlerts
      .list({ active_only: alertsActiveOnly || undefined, limit: PAGE_SIZE, offset: alertsOffset }, ctrl.signal)
      .then(setAlerts)
      .catch((err) => {
        if (err?.name !== 'AbortError') setAlertsError(err?.message || 'Could not load security alerts.');
      });
    return () => ctrl.abort();
  }, [alertsActiveOnly, alertsOffset, reloadKey]);

  const submitAlertAction = async ({ reason }) => {
    const { alert, status } = alertAction;
    await api.admin.securityAlerts.update(alert.id, { status, reason });
    toast(`Alert ${ALERT_STATUS_LABEL[status].toLowerCase()}: ${alert.summary}`);
    setAlertAction(null);
    reload();
  };

  // KPIs
  useEffect(() => {
    const ctrl = new AbortController();
    setSummaryError('');
    api.admin.audit
      .summary(ctrl.signal)
      .then(setSummary)
      .catch((err) => {
        if (err?.name !== 'AbortError') setSummaryError(err?.message || 'Could not load the audit summary.');
      });
    return () => ctrl.abort();
  }, [reloadKey]);

  // Explorer (and the category tabs)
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
          outcome: outcomeFilter === 'all' ? undefined : outcomeFilter,
          q: debouncedQuery || undefined,
          actor_id: actorId || undefined,
          target_id: targetId || undefined,
          limit: PAGE_SIZE,
          offset,
        },
        ctrl.signal,
      )
      .then(setEvents)
      .catch((err) => {
        if (err?.name === 'AbortError') return;
        setEventsFieldErrors(apiFieldErrors(err));
        setEventsError(err?.message || 'Could not load audit events.');
      });
    return () => ctrl.abort();
    // `range` is derived from rangeKey; re-run only when the key changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, rangeKey, effectiveCategory, outcomeFilter, debouncedQuery, actorId, targetId, offset, reloadKey]);

  // Integrity history
  useEffect(() => {
    if (activeTab !== 'integrity-and-coverage') return undefined;
    const ctrl = new AbortController();
    setChecksError('');
    api.admin.audit
      .integrityChecks({ limit: 10 }, ctrl.signal)
      .then(setChecks)
      .catch((err) => {
        if (err?.name !== 'AbortError') setChecksError(err?.message || 'Could not load integrity checks.');
      });
    return () => ctrl.abort();
  }, [activeTab, reloadKey]);

  // Export requests
  useEffect(() => {
    if (activeTab !== 'export-requests') return undefined;
    const ctrl = new AbortController();
    setExportsError('');
    api.admin.audit
      .exports({ limit: EXPORT_PAGE_SIZE, offset: exportsOffset }, ctrl.signal)
      .then(setExportsPage)
      .catch((err) => {
        if (err?.name !== 'AbortError') setExportsError(err?.message || 'Could not load export requests.');
      });
    return () => ctrl.abort();
  }, [activeTab, exportsOffset, reloadKey]);

  // Event detail drawer
  useEffect(() => {
    if (!selectedId) return undefined;
    const ctrl = new AbortController();
    setDetail(null);
    setDetailError('');
    api.admin.audit
      .event(selectedId, ctrl.signal)
      .then(setDetail)
      .catch((err) => {
        if (err?.name !== 'AbortError') setDetailError(err?.message || 'Could not load this event.');
      });
    return () => ctrl.abort();
  }, [selectedId]);

  const handleRefresh = useCallback(() => {
    reload();
    toast('Audit log refreshed');
  }, [reload]);

  const runCheck = async (mode) => {
    setRunningCheck(mode);
    try {
      const result = await api.admin.audit.runIntegrityCheck(mode);
      toast(
        result.status === 'ok'
          ? `Chain verified through event #${result.verified_through}`
          : `Integrity check finished: ${result.status} (${result.gap_count} gaps, ${result.mismatch_count} mismatches)`,
      );
      reload();
    } catch (err) {
      toast(err?.message || 'The integrity check could not run.');
    } finally {
      setRunningCheck('');
    }
  };

  const download = async (row) => {
    setDownloadingId(row.id);
    try {
      const link = await api.admin.audit.downloadExport(row.id);
      // Attachment disposition: the browser saves the file and stays here.
      window.location.assign(link.url);
    } catch (err) {
      toast(err?.message || 'Could not start the download.');
      if (err?.status === 410) reload();
    } finally {
      setDownloadingId('');
    }
  };

  const latest = summary?.latest_integrity_check || null;
  const integrityChip = latest ? latest.status : null;
  const scopeForExport = range
    ? {
        from: range.from,
        to: range.to,
        ...(effectiveCategory ? { category: effectiveCategory } : {}),
        ...(outcomeFilter !== 'all' ? { outcome: outcomeFilter } : {}),
        ...(debouncedQuery ? { q: debouncedQuery } : {}),
        ...(actorId ? { actor_id: actorId } : {}),
        ...(targetId ? { target_id: targetId } : {}),
      }
    : null;

  return (
    <AdminShell active="Audit Trail" onRefresh={handleRefresh}>
      {toastMessage && (
        <div role="status" className="fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-lg bg-[#0F1B2D] px-4 py-3 text-xs font-semibold text-white shadow-xl">
          <CheckCircle2 size={16} className="text-[#B8955A]" />
          <span>{toastMessage}</span>
        </div>
      )}
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6 border-b border-[#E5E1D8] pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">Security Audit Trail</h1>
          <p className="text-xs text-[#4A5568] mt-1 max-w-2xl">
            Cryptographically sealed immutable log of sensitive accesses, privileged decisions, and administrative modifications.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Btn small secondary icon={RefreshCcw} onClick={handleRefresh} title="Sync log">
            Sync
          </Btn>
          <Btn
            small
            secondary
            icon={Download}
            onClick={() => setExportDrawer(true)}
            title="Request a CSV export of the current view"
          >
            Export
          </Btn>
        </div>
      </div>

      {/* KPI Overview */}
      {summaryError && (
        <div className="mb-4">
          <ErrorBlock title="Could not load the audit summary" message={summaryError} onRetry={reload} />
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-6">
        <MetricCard
          label="Total Logged Events (24h)"
          value={summary ? fmtCount(summary.events_24h) : '…'}
          sub={summary?.chain_head_id ? `Chain head #${summary.chain_head_id}` : 'No events logged yet'}
          status={summary ? 'live' : null}
        />
        <MetricCard
          label="Privileged Actions"
          value={summary ? fmtCount(summary.privileged_actions_24h) : '…'}
          sub={summary ? `${fmtCount(summary.denied_24h)} denied ${summary.denied_24h === 1 ? 'request' : 'requests'} in 24h` : 'Admin, verification & config changes'}
          status={summary ? 'live' : null}
        />
        {/* Step 15g: open + acknowledged security alerts. */}
        <MetricCard
          label="Active Anomalies"
          value={alerts ? fmtCount(alerts.counts.open + alerts.counts.acknowledged) : alertsError ? '—' : '…'}
          sub={
            alerts
              ? `${fmtCount(alerts.counts.open)} open · ${fmtCount(alerts.counts.critical_active)} critical`
              : alertsError
                ? 'Could not load security alerts'
                : 'Security alerts'
          }
          status={alerts ? (alerts.counts.critical_active ? 'critical' : 'live') : null}
        />
        <MetricCard
          label="Integrity Verification"
          value={summary ? integrityValue(latest) : '…'}
          sub={
            latest
              ? `Through event #${latest.verified_through} · ${fmtDateTime(latest.checked_at)}`
              : summary
                ? 'No integrity check has run yet'
                : ''
          }
          status={integrityChip}
        />
      </div>

      {/* Tabs */}
      <TabBar
        active={activeTab}
        onChange={(key) => {
          setActiveTab(key);
          setSelectedId(null);
        }}
        tabs={auditTabs}
      />

      {/* Explorer + category tabs */}
      {EXPLORER_TABS.includes(activeTab) && (
        <div className="space-y-4">
          {/* Filters Bar */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#E5E1D8] pb-3">
            <RangeFilter active={activeRange} onChange={setActiveRange} filters={rangeFilters} />
            <div className="flex flex-wrap items-center gap-2">
              <div>
                <label htmlFor="audit-cat-select" className="sr-only">Filter by category</label>
                <select
                  id="audit-cat-select"
                  value={tabCategory || categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  disabled={Boolean(tabCategory)}
                  className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-2.5 text-xs text-[#0F1B2D] outline-none disabled:opacity-60"
                >
                  {categories.map((c) => (
                    <option key={c} value={c}>
                      Category: {c.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="audit-outcome-select" className="sr-only">Filter by outcome</label>
                <select
                  id="audit-outcome-select"
                  value={outcomeFilter}
                  onChange={(e) => setOutcomeFilter(e.target.value)}
                  className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-2.5 text-xs text-[#0F1B2D] outline-none"
                >
                  {outcomes.map((o) => (
                    <option key={o} value={o}>
                      Outcome: {o}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="audit-search-input" className="sr-only">Search audit events</label>
                <input
                  id="audit-search-input"
                  type="text"
                  value={searchQuery}
                  maxLength={100}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search action, reason, request ID…"
                  aria-invalid={Boolean(eventsFieldErrors.q)}
                  className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-3 text-xs w-48 sm:w-56 outline-none"
                />
                <FieldError>{eventsFieldErrors.q}</FieldError>
              </div>
            </div>
          </div>

          {activeRange === 'custom' && (
            <div className="flex flex-wrap items-end gap-3 text-xs">
              <div>
                <label htmlFor="audit-from" className="block text-[11px] text-[#4A5568] mb-1">From</label>
                <input
                  id="audit-from"
                  type="date"
                  value={customFrom}
                  onChange={(e) => setCustomFrom(e.target.value)}
                  aria-invalid={Boolean(eventsFieldErrors.from)}
                  className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-2.5 text-xs text-[#0F1B2D] outline-none"
                />
                <FieldError>{eventsFieldErrors.from}</FieldError>
              </div>
              <div>
                <label htmlFor="audit-to" className="block text-[11px] text-[#4A5568] mb-1">To (inclusive)</label>
                <input
                  id="audit-to"
                  type="date"
                  value={customTo}
                  onChange={(e) => setCustomTo(e.target.value)}
                  aria-invalid={Boolean(eventsFieldErrors.to)}
                  className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-2.5 text-xs text-[#0F1B2D] outline-none"
                />
                <FieldError>{eventsFieldErrors.to}</FieldError>
              </div>
              {!range && <p className="text-[#A0A7B4] pb-2">Pick both dates to search.</p>}
            </div>
          )}

          {(actorId || targetId) && (
            <div className="flex flex-wrap gap-2 text-xs">
              {actorId && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#E5E1D8] bg-[#FAF8F4] px-2.5 py-1 font-mono text-[#0F1B2D]">
                  Actor {shortId(actorId)}
                  <button type="button" onClick={() => setActorId('')} aria-label="Clear actor filter">
                    <X size={12} />
                  </button>
                </span>
              )}
              {targetId && (
                <span className="inline-flex items-center gap-1 rounded-full border border-[#E5E1D8] bg-[#FAF8F4] px-2.5 py-1 font-mono text-[#0F1B2D]">
                  Target {shortId(targetId)}
                  <button type="button" onClick={() => setTargetId('')} aria-label="Clear target filter">
                    <X size={12} />
                  </button>
                </span>
              )}
            </div>
          )}

          {/* Table */}
          <Card title="Live Event Stream" titleIcon={Activity} padded={false}>
            {eventsError ? (
              <div className="p-4">
                <ErrorBlock title="Could not load audit events" message={eventsError} onRetry={reload} />
              </div>
            ) : !events ? (
              <div className="p-4">
                <LoadingBlock label="Loading audit events…" rows={3} />
              </div>
            ) : events.items.length === 0 ? (
              <div className="p-4">
                <EmptyBlock
                  title="No audit events match"
                  hint={
                    range
                      ? 'Nothing was logged in this window with these filters. Try a wider range or clear the search.'
                      : 'Pick a start and end date for the custom range.'
                  }
                />
              </div>
            ) : (
              <>
                <ResponsiveTable>
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                        {['Event ID', 'Timestamp (IST)', 'Actor', 'Category', 'Action', 'Target', 'Reason / Context', 'Outcome', ''].map((h) => (
                          <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {events.items.map((entry) => (
                        <tr
                          key={entry.id}
                          onClick={() => setSelectedId(entry.id)}
                          className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] cursor-pointer transition"
                        >
                          <td className="p-3 font-mono font-medium text-[#0F1B2D] whitespace-nowrap">#{entry.id}</td>
                          <td className="p-3 text-[#4A5568] whitespace-nowrap">{fmtDateTime(entry.created_at)}</td>
                          <td className="p-3 whitespace-nowrap">
                            <span className="text-[#0F1B2D]">{actorText(entry)}</span>
                            <span className="text-[11px] text-[#A0A7B4] ml-1">({label(entry.actor_role)})</span>
                          </td>
                          <td className="p-3 whitespace-nowrap">
                            <span className="capitalize text-[#4A5568]">{label(entry.category)}</span>
                          </td>
                          <td className="p-3 font-medium text-[#0F1B2D] whitespace-nowrap">{entry.action}</td>
                          <td className="p-3 text-[#4A5568] whitespace-nowrap">
                            {entry.target_type ? `${entry.target_type}:${entry.target_id ? shortId(entry.target_id) : entry.target_field || '—'}` : '—'}
                          </td>
                          <td className="p-3 text-[#4A5568] whitespace-nowrap max-w-[240px] truncate" title={entry.reason || ''}>
                            {entry.reason || '—'}
                          </td>
                          <td className="p-3 whitespace-nowrap">
                            <StatChip status={entry.outcome} />
                          </td>
                          <td className="p-3 text-right">
                            <ChevronRight size={14} className="text-[#A0A7B4]" />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </ResponsiveTable>
                <Pager
                  offset={events.offset}
                  limit={events.limit}
                  total={events.total}
                  noun="events"
                  onChange={setOffset}
                />
              </>
            )}
          </Card>
        </div>
      )}

      {/* Alerts Tab (Step 15g): security alerts raised by the platform, e.g. a reused refresh token. */}
      {activeTab === 'alerts' && (
        <Card
          title="Anomaly Detection Alerts"
          titleIcon={AlertTriangle}
          action={
            <label className="inline-flex items-center gap-1.5 text-xs text-[#4A5568]">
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
          }
        >
          {alertsError ? (
            <ErrorBlock title="Could not load security alerts" message={alertsError} onRetry={reload} />
          ) : !alerts ? (
            <LoadingBlock label="Loading security alerts…" rows={2} />
          ) : alerts.items.length === 0 ? (
            <EmptyState
              icon={AlertTriangle}
              title={alertsActiveOnly ? 'No active security alerts' : 'No security alerts yet'}
              subtitle="Alerts are raised automatically, for example when a signed-out refresh token is used again."
            />
          ) : (
            <>
              <ResponsiveTable>
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                      {['Alert', 'Severity', 'Account', 'IP', 'Seen', 'Status', ''].map((h) => (
                        <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {alerts.items.map((a) => {
                      const active = a.status === 'open' || a.status === 'acknowledged';
                      return (
                        <tr key={a.id} className="border-b border-[#E5E1D8]/60 last:border-0 align-top">
                          <td className="p-3 max-w-xs">
                            <p className="font-semibold text-[#0F1B2D]">{a.summary}</p>
                            <p className="text-[11px] text-[#718096]">
                              {ALERT_TYPE_LABEL[a.alert_type] || a.alert_type}
                              {a.occurrences > 1 ? ` · ${fmtCount(a.occurrences)} times` : ''}
                            </p>
                            {a.detail && <p className="text-[11px] text-[#4A5568] mt-0.5">{a.detail}</p>}
                          </td>
                          <td className="p-3 whitespace-nowrap"><StatChip status={a.severity} /></td>
                          <td className="p-3 text-[#4A5568] max-w-[12rem] truncate" title={a.user?.email || undefined}>
                            {a.user ? a.user.display_name || a.user.email : '—'}
                          </td>
                          <td className="p-3 font-mono text-[11px] text-[#4A5568] whitespace-nowrap">{a.ip || '—'}</td>
                          <td className="p-3 text-[#718096] whitespace-nowrap" title={`First ${fmtDateTime(a.created_at)}`}>
                            {fmtDateTime(a.last_seen_at)}
                          </td>
                          <td className="p-3 whitespace-nowrap">
                            <span className="font-medium text-[#0F1B2D]">{ALERT_STATUS_LABEL[a.status] || a.status}</span>
                            {a.resolved_by && (
                              <span className="block text-[11px] text-[#718096]">by {a.resolved_by.display_name}</span>
                            )}
                          </td>
                          <td className="p-3 whitespace-nowrap">
                            {active && canManageAlerts && (
                              <div className="flex gap-1.5">
                                {a.status === 'open' && (
                                  <Btn small secondary onClick={() => setAlertAction({ alert: a, status: 'acknowledged' })}>
                                    Acknowledge
                                  </Btn>
                                )}
                                <Btn small onClick={() => setAlertAction({ alert: a, status: 'resolved' })}>Resolve</Btn>
                                <Btn small secondary onClick={() => setAlertAction({ alert: a, status: 'false_positive' })}>
                                  Dismiss
                                </Btn>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </ResponsiveTable>
              <Pager
                offset={alertsOffset}
                limit={alerts.limit}
                total={alerts.total}
                noun="alerts"
                onChange={setAlertsOffset}
              />
            </>
          )}
        </Card>
      )}

      {alertAction && (
        <ReasonDialog
          title={
            alertAction.status === 'acknowledged'
              ? 'Acknowledge alert'
              : alertAction.status === 'resolved'
                ? 'Resolve alert'
                : 'Dismiss as false positive'
          }
          description={`${alertAction.alert.summary}. ${
            alertAction.status === 'acknowledged'
              ? 'The alert stays active while you look into it.'
              : 'The alert is closed; the reason is kept with it and in the audit log.'
          }`}
          confirmLabel={ALERT_STATUS_LABEL[alertAction.status]}
          onSubmit={submitAlertAction}
          onClose={() => setAlertAction(null)}
        />
      )}

      {/* Export Requests Tab */}
      {activeTab === 'export-requests' && (
        <Card title="Audit Export Approvals" titleIcon={Download}>
          {exportsError ? (
            <ErrorBlock title="Could not load export requests" message={exportsError} onRetry={reload} />
          ) : !exportsPage ? (
            <LoadingBlock label="Loading export requests…" rows={2} />
          ) : exportsPage.items.length === 0 ? (
            <EmptyBlock
              title="No export requests yet"
              hint="Use Export in the header to request a CSV of the current view. A different super admin must approve it."
            />
          ) : (
            <>
              <ResponsiveTable>
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                      {['Export ID', 'Scope', 'Purpose', 'Requester', 'Format', 'Status', 'Expiry', ''].map((h) => (
                        <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {exportsPage.items.map((req) => (
                      <tr key={req.id} className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4]">
                        <td className="p-3 font-mono font-medium text-[#0F1B2D]">{shortId(req.id)}</td>
                        <td className="p-3 text-[#0F1B2D]">{scopeText(req.scope)}</td>
                        <td className="p-3 text-[#4A5568]">
                          {req.purpose}
                          {req.decision_note && (
                            <span className="block text-[11px] text-[#A0A7B4] mt-0.5">
                              {req.status === 'denied' ? 'Denied' : 'Note'}: {req.decision_note}
                            </span>
                          )}
                        </td>
                        <td className="p-3 text-[#4A5568]">{req.requester_name || shortId(req.requester_id)}</td>
                        <td className="p-3 font-mono text-[#4A5568] uppercase">{req.format}</td>
                        <td className="p-3"><StatChip status={req.status} /></td>
                        <td className="p-3 text-[#4A5568]">{fmtDate(req.expires_at)}</td>
                        <td className="p-3 text-right whitespace-nowrap">
                          {req.can_decide && (
                            <Btn small secondary onClick={() => setDecision(req)}>
                              Review
                            </Btn>
                          )}
                          {req.can_download && (
                            <Btn
                              small
                              icon={Download}
                              disabled={downloadingId === req.id}
                              onClick={() => download(req)}
                            >
                              Download
                            </Btn>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ResponsiveTable>
              <Pager
                offset={exportsPage.offset}
                limit={exportsPage.limit}
                total={exportsPage.total}
                noun="requests"
                onChange={setExportsOffset}
              />
            </>
          )}
        </Card>
      )}

      {/* Integrity (coverage tracking is not built: that table is hidden) */}
      {activeTab === 'integrity-and-coverage' && (
        <div className="space-y-4">
          <Card title="Cryptographic Ledger Integrity" titleIcon={Lock}>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between border-b border-[#E5E1D8] pb-2">
                <span className="text-[#4A5568]">Verified Through</span>
                <span className="font-mono text-[#0F1B2D]">
                  {latest ? `Event #${latest.verified_through} · checked ${fmtDateTime(latest.checked_at)}` : '—'}
                </span>
              </div>
              <div className="flex justify-between border-b border-[#E5E1D8] pb-2">
                <span className="text-[#4A5568]">Hash Integrity Status</span>
                {!latest ? (
                  <span className="text-[#A0A7B4]">Not checked yet</span>
                ) : latest.status === 'ok' ? (
                  <span className="font-semibold text-emerald-700">SHA-256 Validated</span>
                ) : latest.status === 'gaps' ? (
                  <span className="font-semibold text-amber-700">Missing events detected</span>
                ) : (
                  <span className="font-semibold text-rose-700">Hash mismatch detected</span>
                )}
              </div>
              <div className="flex justify-between pb-1">
                <span className="text-[#4A5568]">Sequence Gaps</span>
                <span className={`font-semibold ${latest && latest.gap_count + latest.mismatch_count > 0 ? 'text-rose-700' : 'text-emerald-700'}`}>
                  {latest ? `${latest.gap_count} gaps · ${latest.mismatch_count} mismatches` : '—'}
                </span>
              </div>
              <div className="flex flex-wrap justify-end gap-2 pt-2">
                <Btn
                  small
                  secondary
                  icon={ShieldCheck}
                  disabled={Boolean(runningCheck)}
                  onClick={() => runCheck('incremental')}
                  title="Verify the events added since the last passing check"
                >
                  {runningCheck === 'incremental' ? 'Checking…' : 'Run check'}
                </Btn>
                {isSuperAdmin && (
                  <Btn
                    small
                    icon={Lock}
                    disabled={Boolean(runningCheck)}
                    onClick={() => runCheck('full')}
                    title="Re-verify every event from the first one (super admin)"
                  >
                    {runningCheck === 'full' ? 'Checking…' : 'Full check'}
                  </Btn>
                )}
              </div>
            </div>
          </Card>

          <Card title="Recent Integrity Checks" titleIcon={Activity}>
            {checksError ? (
              <ErrorBlock title="Could not load integrity checks" message={checksError} onRetry={reload} />
            ) : !checks ? (
              <LoadingBlock label="Loading integrity checks…" rows={1} />
            ) : checks.items.length === 0 ? (
              <EmptyBlock title="No integrity checks yet" hint="Run a check above, or schedule scripts/verify_audit_chain.py on the server." />
            ) : (
              <ResponsiveTable>
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                      {['Check', 'Mode', 'Events', 'Gaps', 'Mismatches', 'Source', 'Status', 'Checked at'].map((h) => (
                        <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {checks.items.map((c) => (
                      <tr key={c.id} className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4]">
                        <td className="p-3 font-mono font-medium text-[#0F1B2D]">#{c.id}</td>
                        <td className="p-3 text-[#4A5568] capitalize">{c.mode}</td>
                        <td className="p-3 font-mono text-[#4A5568]">
                          {c.verified_through >= c.from_id ? `#${c.from_id}–#${c.verified_through}` : 'none new'}
                        </td>
                        <td className="p-3 font-mono text-[#4A5568]">{c.gap_count}</td>
                        <td className="p-3 font-mono text-[#4A5568]">{c.mismatch_count}</td>
                        <td className="p-3 text-[#4A5568]">{c.source === 'cli' ? 'Server script' : 'Admin console'}</td>
                        <td className="p-3"><StatChip status={c.status} /></td>
                        <td className="p-3 text-[#4A5568] whitespace-nowrap">{fmtDateTime(c.checked_at)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ResponsiveTable>
            )}
          </Card>
        </div>
      )}

      {/* Detail Drawer */}
      {selectedId && (
        <DetailDrawer open onClose={() => setSelectedId(null)} title={`Audit Event: #${selectedId}`}>
          {detailError ? (
            <ErrorBlock title="Could not load this event" message={detailError} onRetry={() => {
              const id = selectedId;
              setSelectedId(null);
              setTimeout(() => setSelectedId(id), 0);
            }} />
          ) : !detail ? (
            <LoadingBlock label="Loading event…" rows={2} />
          ) : (
            <EventDetail detail={detail} onClose={() => setSelectedId(null)} />
          )}
        </DetailDrawer>
      )}

      {exportDrawer && (
        <ExportRequestDrawer
          scope={scopeForExport}
          onClose={() => setExportDrawer(false)}
          onCreated={() => {
            setExportDrawer(false);
            toast('Export requested. A different super admin must approve it.');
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
            toast(message);
            reload();
          }}
        />
      )}
    </AdminShell>
  );
}

function Pager({ offset, limit, total, noun, onChange }) {
  if (total <= limit && offset === 0) {
    return <p className="px-3 py-2 text-[11px] text-[#A0A7B4]">{fmtCount(total)} {noun}</p>;
  }
  const end = Math.min(offset + limit, total);
  return (
    <div className="flex items-center justify-between gap-2 px-3 py-2 text-[11px] text-[#4A5568]">
      <span>
        {fmtCount(offset + 1)}–{fmtCount(end)} of {fmtCount(total)} {noun}
      </span>
      <div className="flex gap-2">
        <Btn small secondary disabled={offset === 0} onClick={() => onChange(Math.max(0, offset - limit))}>
          Previous
        </Btn>
        <Btn small secondary disabled={end >= total} onClick={() => onChange(offset + limit)}>
          Next
        </Btn>
      </div>
    </div>
  );
}

function JsonBlock({ value }) {
  return (
    <pre className="p-2.5 rounded-lg border border-[#E5E1D8] bg-white font-mono text-[11px] text-[#0F1B2D] whitespace-pre-wrap break-all max-h-56 overflow-y-auto">
      {value ? JSON.stringify(value, null, 2) : '—'}
    </pre>
  );
}

function EventDetail({ detail, onClose }) {
  return (
    <div className="space-y-4 text-xs">
      <div className="grid grid-cols-2 gap-3 rounded-lg bg-[#FAF8F4] border border-[#E5E1D8] p-3">
        <div>
          <span className="text-[#A0A7B4] block text-[11px]">Timestamp</span>
          <span className="font-mono text-[#0F1B2D] font-medium">{fmtDateTime(detail.created_at)}</span>
        </div>
        <div>
          <span className="text-[#A0A7B4] block text-[11px]">Outcome</span>
          <StatChip status={detail.outcome} />
        </div>
        <div>
          <span className="text-[#A0A7B4] block text-[11px]">Actor</span>
          <span className="text-[#0F1B2D] font-medium">{actorText(detail)}</span>
          {detail.actor_id && <span className="block font-mono text-[10px] text-[#A0A7B4] break-all">{detail.actor_id}</span>}
        </div>
        <div>
          <span className="text-[#A0A7B4] block text-[11px]">Actor Role</span>
          <span className="text-[#0F1B2D] capitalize">{label(detail.actor_role)}</span>
        </div>
        <div>
          <span className="text-[#A0A7B4] block text-[11px]">Action</span>
          <span className="font-mono text-[#0F1B2D]">{detail.action}</span>
        </div>
        <div>
          <span className="text-[#A0A7B4] block text-[11px]">Permission used</span>
          <span className="font-mono text-[#0F1B2D]">{detail.permission || '—'}</span>
        </div>
      </div>
      <div>
        <span className="text-[#A0A7B4] block text-[11px] mb-1">Target Object</span>
        <div className="p-2.5 rounded-lg border border-[#E5E1D8] bg-white font-mono text-[11px] text-[#0F1B2D] break-all">
          Type: {detail.target_type || '—'} | ID: {detail.target_id || '—'}
          {detail.target_field ? ` | Field: ${detail.target_field}` : ''}
          {detail.org_id ? ` | Org: ${detail.org_id}` : ''}
        </div>
      </div>
      {detail.reason && (
        <div>
          <span className="text-[#A0A7B4] block text-[11px] mb-1">Reason</span>
          <div className="p-2.5 rounded-lg border border-[#E5E1D8] bg-white text-[11px] text-[#0F1B2D] whitespace-pre-wrap">
            {detail.reason}
          </div>
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <span className="text-[#A0A7B4] block text-[11px] mb-1">Before</span>
          <JsonBlock value={detail.before_state} />
        </div>
        <div>
          <span className="text-[#A0A7B4] block text-[11px] mb-1">After</span>
          <JsonBlock value={detail.after_state} />
        </div>
      </div>
      <div>
        <span className="text-[#A0A7B4] block text-[11px] mb-1">Source & Route</span>
        <div className="p-2.5 rounded-lg border border-[#E5E1D8] bg-white font-mono text-[11px] text-[#0F1B2D] break-all space-y-0.5">
          <div>App: {detail.source_app} | Route: {detail.source_route || '—'}</div>
          <div>Request ID: {detail.request_id || '—'}</div>
          <div>IP: {detail.ip || '—'} | Device: {detail.device || '—'}</div>
        </div>
      </div>
      <div>
        <span className="text-[#A0A7B4] block text-[11px] mb-1">Hash Chain</span>
        <div className="p-2.5 rounded-lg border border-[#E5E1D8] bg-white font-mono text-[10px] text-[#0F1B2D] break-all space-y-1">
          <div><span className="text-[#A0A7B4]">prev</span> {detail.prev_hash}</div>
          <div><span className="text-[#A0A7B4]">row </span> {detail.row_hash}</div>
        </div>
      </div>
      <div className="pt-2">
        <Btn onClick={onClose} className="w-full">
          Close Drawer
        </Btn>
      </div>
    </div>
  );
}

function ExportRequestDrawer({ scope, onClose, onCreated }) {
  const [purpose, setPurpose] = useState('');
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e) => {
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
      if (!fields.purpose && !scopeError) setFormError(err?.message || 'Could not request the export.');
    } finally {
      setSaving(false);
    }
  };

  const scopeError = Object.entries(errors).find(([k]) => isScopeKey(k))?.[1];

  return (
    <DetailDrawer open onClose={onClose} title="Request Audit Export (CSV)">
      <form onSubmit={submit} className="space-y-4 text-xs">
        <div>
          <span className="text-[#A0A7B4] block text-[11px] mb-1">Scope (from the current view)</span>
          <div className="p-2.5 rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] text-[11px] text-[#0F1B2D]">
            {scope ? scopeText(scope) : 'Pick a complete date range first.'}
          </div>
          <FieldError>{scopeError}</FieldError>
          <p className="text-[11px] text-[#A0A7B4] mt-1">
            At most 92 days. A different super admin must approve the request; only you can download the file.
          </p>
        </div>
        <div>
          <label htmlFor="export-purpose" className="text-[#A0A7B4] block text-[11px] mb-1">Purpose</label>
          <textarea
            id="export-purpose"
            value={purpose}
            onChange={(e) => setPurpose(e.target.value)}
            rows={4}
            maxLength={500}
            placeholder="Why is this export needed? (10–500 characters)"
            aria-invalid={Boolean(errors.purpose)}
            className="w-full rounded-lg border border-[#E5E1D8] bg-white p-2.5 text-xs text-[#0F1B2D] outline-none"
          />
          <FieldError>{errors.purpose}</FieldError>
        </div>
        {formError && <p role="alert" className="text-[11px] text-rose-700">{formError}</p>}
        <div className="flex gap-2 pt-2">
          <Btn type="submit" disabled={saving || !scope} className="flex-1">
            {saving ? 'Requesting…' : 'Request export'}
          </Btn>
          <Btn secondary onClick={onClose}>Cancel</Btn>
        </div>
      </form>
    </DetailDrawer>
  );
}

function ExportDecisionDrawer({ request, onClose, onDone }) {
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState('');

  const decide = async (kind) => {
    setSaving(kind);
    setErrors({});
    setFormError('');
    try {
      if (kind === 'approve') {
        const result = await api.admin.audit.approveExport(request.id, note.trim() || undefined);
        onDone(
          result.status === 'ready'
            ? `Export approved: ${fmtCount(result.row_count)} rows ready for the requester`
            : `Export approved, status: ${result.status}`,
        );
      } else {
        await api.admin.audit.denyExport(request.id, note);
        onDone('Export request denied');
      }
    } catch (err) {
      const fields = apiFieldErrors(err);
      const message = fields.reason || fields.note;
      if (message) setErrors({ note: message });
      else setFormError(err?.message || 'Could not record the decision.');
    } finally {
      setSaving('');
    }
  };

  return (
    <DetailDrawer open onClose={onClose} title={`Review Export ${shortId(request.id)}`}>
      <div className="space-y-4 text-xs">
        <div className="grid grid-cols-2 gap-3 rounded-lg bg-[#FAF8F4] border border-[#E5E1D8] p-3">
          <div>
            <span className="text-[#A0A7B4] block text-[11px]">Requester</span>
            <span className="text-[#0F1B2D] font-medium">{request.requester_name || shortId(request.requester_id)}</span>
          </div>
          <div>
            <span className="text-[#A0A7B4] block text-[11px]">Requested</span>
            <span className="text-[#0F1B2D]">{fmtDateTime(request.created_at)}</span>
          </div>
          <div className="col-span-2">
            <span className="text-[#A0A7B4] block text-[11px]">Scope</span>
            <span className="text-[#0F1B2D]">{scopeText(request.scope)}</span>
          </div>
          <div className="col-span-2">
            <span className="text-[#A0A7B4] block text-[11px]">Purpose</span>
            <span className="text-[#0F1B2D] whitespace-pre-wrap">{request.purpose}</span>
          </div>
        </div>
        <div>
          <label htmlFor="export-decision-note" className="text-[#A0A7B4] block text-[11px] mb-1">
            Note (optional to approve, required to deny)
          </label>
          <textarea
            id="export-decision-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={3}
            maxLength={500}
            aria-invalid={Boolean(errors.note)}
            className="w-full rounded-lg border border-[#E5E1D8] bg-white p-2.5 text-xs text-[#0F1B2D] outline-none"
          />
          <FieldError>{errors.note}</FieldError>
        </div>
        {formError && <p role="alert" className="text-[11px] text-rose-700">{formError}</p>}
        <div className="flex gap-2 pt-2">
          <Btn disabled={Boolean(saving)} onClick={() => decide('approve')} className="flex-1">
            {saving === 'approve' ? 'Approving…' : 'Approve & generate CSV'}
          </Btn>
          <Btn destructive disabled={Boolean(saving)} onClick={() => decide('deny')}>
            {saving === 'deny' ? 'Denying…' : 'Deny'}
          </Btn>
        </div>
      </div>
    </DetailDrawer>
  );
}

export { AdminAuditPage };
