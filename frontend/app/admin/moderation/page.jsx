'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  ShieldAlert,
  RefreshCcw,
  CheckCircle2,
  Trash2,
  ChevronRight,
  ArrowRight,
  ExternalLink,
  Flag,
  RotateCcw,
  Scale,
  Zap,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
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
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import ReasonDialog, { ActionToast } from '../users/reason-dialog';
import { fmtCount, fmtDateTime } from '../users/format';
import {
  ACTION_LABEL,
  APPEAL_STATE_LABEL,
  DETECTION_STATE_LABEL,
  DISPUTE_STATUS_LABEL,
  SOURCE_LABEL,
  actionsFor,
  appealRef,
  appealState,
  detectionState,
  disputeRef,
  fmtMoney,
  fraudRef,
  partyName,
  threatLabel,
  ago,
  caseRef,
  categoryLabel,
  policyText,
  reportOutcome,
  reportRef,
  slaText,
  statusLabel,
  subjectText,
  targetLabel,
} from './format';

// Counts come from the API: the summary carries cases, reports, pending
// appeals and active disputes (Step 15f); open fraud detections (Step 15g)
// come from the detections list for staff who can review them.
const MODERATION_TABS = [
  { key: 'queue', label: 'Active Moderation Queue' },
  { key: 'reports', label: 'User Reports' },
  { key: 'appeals', label: 'Appeals & Re-reviews' },
  { key: 'disputes', label: 'Platform Disputes' },
  { key: 'fraud', label: 'Automated Fraud Detections' },
];
const PREVIEW_SIZE = 5;
const PAGE_SIZE = 20;

export default function AdminTrustSafetyPage({ initialTab = 'queue' }) {
  // Analysts see the queue totals; cases and reports are support+.
  return (
    <RoleGuard adminLevel="analyst">
      <AdminTrustSafetyView initialTab={initialTab} />
    </RoleGuard>
  );
}

function AdminTrustSafetyView({ initialTab }) {
  const { hasPermission } = useAdminAuth();
  const canRead = hasPermission('moderation.read');
  const canTriage = hasPermission('moderation.triage');
  const canEnforce = hasPermission('moderation.enforce');
  const canAppeals = hasPermission('appeals.read');
  const canDisputes = hasPermission('disputes.manage');
  const canFraud = hasPermission('fraud.review');

  const [activeTab, setActiveTab] = useState(initialTab);
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [selectedItem, setSelectedItem] = useState(null);
  const [drawerType, setDrawerType] = useState('case'); // 'case' | 'report'
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [confirming, setConfirming] = useState(null); // resolution action

  const [summary, setSummary] = useState(null);
  const [summaryError, setSummaryError] = useState('');
  const [page, setPage] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reports, setReports] = useState(null);
  const [reportsError, setReportsError] = useState('');
  // Step 15f / 15g previews: the newest five of each, full lists on their pages.
  const [appeals, setAppeals] = useState({ page: null, error: '' });
  const [disputes, setDisputes] = useState({ page: null, error: '' });
  const [fraud, setFraud] = useState({ page: null, error: '' });

  const reload = () => setReloadKey((k) => k + 1);

  // Debounce the search box; the API matches the subject name or an exact id.
  useEffect(() => {
    const t = setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setOffset(0);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    const controller = new AbortController();
    setSummaryError('');
    api.admin.moderation
      .summary(controller.signal)
      .then(setSummary)
      .catch((err) => {
        if (err?.name !== 'AbortError') setSummaryError(err?.message || 'Could not load the totals.');
      });
    return () => controller.abort();
  }, [reloadKey]);

  useEffect(() => {
    if (!canRead) {
      setLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.admin.moderation
      .listCases(
        { active_only: true, q: searchQuery || undefined, sort: 'sla_asc', limit: PAGE_SIZE, offset },
        controller.signal,
      )
      .then(setPage)
      .catch((err) => {
        if (err?.name !== 'AbortError') setError(err?.message || 'Could not load the moderation queue.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [canRead, searchQuery, offset, reloadKey]);

  // The reports tab shows the 5 newest; the full list is /admin/reports.
  useEffect(() => {
    if (!canRead || activeTab !== 'reports') return undefined;
    const controller = new AbortController();
    setReportsError('');
    api.admin.reports
      .list({ limit: 5 }, controller.signal)
      .then(setReports)
      .catch((err) => {
        if (err?.name !== 'AbortError') setReportsError(err?.message || 'Could not load the reports.');
      });
    return () => controller.abort();
  }, [canRead, activeTab, reloadKey]);

  useEffect(() => {
    if (!canAppeals || activeTab !== 'appeals') return undefined;
    const controller = new AbortController();
    setAppeals((s) => ({ ...s, error: '' }));
    api.admin.appeals
      .list({ limit: PREVIEW_SIZE }, controller.signal)
      .then((page) => setAppeals({ page, error: '' }))
      .catch((err) => {
        if (err?.name !== 'AbortError') setAppeals({ page: null, error: err?.message || 'Could not load the appeals.' });
      });
    return () => controller.abort();
  }, [canAppeals, activeTab, reloadKey]);

  useEffect(() => {
    if (!canDisputes || activeTab !== 'disputes') return undefined;
    const controller = new AbortController();
    setDisputes((s) => ({ ...s, error: '' }));
    api.admin.disputes
      .list({ limit: PREVIEW_SIZE }, controller.signal)
      .then((page) => setDisputes({ page, error: '' }))
      .catch((err) => {
        if (err?.name !== 'AbortError') setDisputes({ page: null, error: err?.message || 'Could not load the disputes.' });
      });
    return () => controller.abort();
  }, [canDisputes, activeTab, reloadKey]);

  // Loaded up front: it also gives the fraud tab its count.
  useEffect(() => {
    if (!canFraud) return undefined;
    const controller = new AbortController();
    setFraud((s) => ({ ...s, error: '' }));
    api.admin.fraud
      .list({ open_only: true, sort: 'risk_desc', limit: PREVIEW_SIZE }, controller.signal)
      .then((page) => setFraud({ page, error: '' }))
      .catch((err) => {
        if (err?.name !== 'AbortError') setFraud({ page: null, error: err?.message || 'Could not load the fraud detections.' });
      });
    return () => controller.abort();
  }, [canFraud, reloadKey]);

  const handleRefresh = useCallback(() => {
    setReloadKey((k) => k + 1);
    toast('Moderation queue refreshed');
  }, []);

  const casesList = page?.items || [];
  const total = page?.total ?? 0;
  const recentReports = reports?.items || [];
  const reportsTotal = reports?.counts?.total ?? 0;
  const kpi = (fn) => (summary ? fn(summary) : summaryError ? '—' : '…');
  const tabs = MODERATION_TABS.map((t) => ({
    ...t,
    count: {
      queue: summary?.active_cases,
      reports: summary?.open_reports,
      appeals: summary?.pending_appeals,
      disputes: summary?.open_disputes,
      fraud: fraud.page?.counts?.open,
    }[t.key],
  }));

  const openItem = (item, type) => {
    setSelectedItem(item);
    setDrawerType(type);
    setDrawerOpen(true);
  };

  // Escalated cases need a manager for any change (backend rule).
  const blockedByEscalation = (item) => item?.status === 'escalated' && !canEnforce;
  const enforceOption = selectedItem && drawerType === 'case' ? actionsFor(selectedItem.subject?.type)[0] : null;

  const submitResolution = async ({ reason }) => {
    const target = selectedItem;
    await api.admin.moderation.resolveCase(target.id, { action: confirming, reason });
    toast(
      confirming === 'dismissed'
        ? `Case ${caseRef(target.id)} resolved as benign`
        : `Case ${caseRef(target.id)} resolved: ${confirming}. Audit record written.`,
    );
    setConfirming(null);
    setDrawerOpen(false);
    setSelectedItem(null);
    reload();
  };

  return (
    <AdminShell active="Moderation" onRefresh={handleRefresh}>
      <ActionToast />
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6 border-b border-[#E5E1D8] pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">Trust, Safety & Moderation</h1>
          <p className="text-xs text-[#4A5568] mt-1 max-w-2xl">
            Content violation queue, user fraud reports, scam prevention, appeals, and platform policy enforcement.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Btn small secondary icon={RefreshCcw} onClick={handleRefresh} title="Sync queue">
            Sync
          </Btn>
          {canRead && (
            <Btn
              small
              disabled={!casesList.length}
              onClick={() => casesList.length > 0 && openItem(casesList[0], 'case')}
              title="Review next item (closest SLA first)"
            >
              Review Next
            </Btn>
          )}
        </div>
      </div>

      {/* KPI Overview */}
      {summaryError && (
        <div className="mb-4">
          <ErrorBlock title="Could not load the totals" message={summaryError} onRetry={reload} />
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-6">
        <MetricCard
          label="Open Moderation Cases"
          value={kpi((x) => fmtCount(x.active_cases))}
          sub={summary ? `${fmtCount(summary.by_severity?.critical || 0)} critical severity • ${fmtCount(summary.sla_breached)} breached SLA` : undefined}
          status={summary?.by_severity?.critical || summary?.sla_breached ? 'critical' : 'live'}
        />
        <MetricCard
          label="Active Content Reports"
          value={kpi((x) => fmtCount(x.open_reports))}
          sub={summary ? `${fmtCount(summary.reports_last_24h)} in the last 24 hours` : undefined}
          status="medium"
        />
        <MetricCard
          label="Appeals Pending"
          value={kpi((x) => fmtCount(x.pending_appeals ?? 0))}
          sub={summary ? `${fmtCount(summary.open_disputes ?? 0)} active disputes` : undefined}
          status={summary?.pending_appeals ? 'medium' : 'live'}
        />
        <MetricCard label="Auto-Mitigation Rate" value="—" sub="Not available: no automated mitigation yet" status="unknown" />
      </div>

      {/* Tabs */}
      <TabBar active={activeTab} onChange={setActiveTab} tabs={tabs} />

      {!canRead && (activeTab === 'queue' || activeTab === 'reports') && (
        <EmptyBlock
          title="Cases and reports need support level"
          hint="Your access level can see the queue totals above. Ask a super admin if you need to work the queue."
        />
      )}

      {/* =========================================================================
          TAB 1: Active Moderation Queue
         ========================================================================= */}
      {canRead && activeTab === 'queue' && (
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#E5E1D8] pb-3 mb-2">
            <div>
              <label htmlFor="moderation-search-input" className="sr-only">Search moderation queue</label>
              <input
                id="moderation-search-input"
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                maxLength={100}
                placeholder="Search subject name or full case / subject ID…"
                className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-3 text-xs w-64 sm:w-80 outline-none"
              />
            </div>
            <span className="text-xs text-[#718096]">Showing {fmtCount(casesList.length)} of {fmtCount(total)} active queue items</span>
          </div>

          {loading && !page ? (
            <LoadingBlock label="Loading the moderation queue" />
          ) : error ? (
            <ErrorBlock title="Could not load the moderation queue" message={error} onRetry={reload} />
          ) : casesList.length === 0 ? (
            <EmptyBlock
              title={searchQuery ? 'No active cases match this search' : 'The moderation queue is empty'}
              hint={
                searchQuery
                  ? 'Search matches the subject name, or a full case or subject id.'
                  : 'New cases appear here when users report something or staff open a case.'
              }
            />
          ) : (
          <Card title="Violation Queue" titleIcon={ShieldAlert} padded={false}>
            <ResponsiveTable>
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                    {['Case ID', 'Flagged Content Subject', 'Policy Violated', 'Source', 'Severity', 'SLA Clock', 'Created', 'Action'].map((h) => (
                      <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {casesList.map((c) => {
                    const sla = slaText(c);
                    return (
                    <tr
                      key={c.id}
                      onClick={() => openItem(c, 'case')}
                      className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] cursor-pointer transition"
                    >
                      <td className="p-3 font-mono font-medium text-[#0F1B2D] whitespace-nowrap" title={c.id}>{caseRef(c.id)}</td>
                      <td className="p-3 font-semibold text-[#0F1B2D] max-w-xs truncate" title={subjectText(c.subject)}>
                        {subjectText(c.subject)}
                      </td>
                      <td className="p-3 text-[#4A5568] whitespace-nowrap">{policyText(c)}</td>
                      <td className="p-3 font-mono text-[11px] text-[#A0A7B4] whitespace-nowrap">{SOURCE_LABEL[c.source] || c.source}</td>
                      <td className="p-3 whitespace-nowrap">
                        <StatChip status={c.severity} />
                      </td>
                      <td className="p-3 whitespace-nowrap">
                        <span className={`font-medium ${sla.breached ? 'text-rose-700' : sla.atRisk ? 'text-amber-700' : 'text-[#4A5568]'}`}>
                          {sla.text}
                        </span>
                      </td>
                      <td className="p-3 text-[#4A5568] whitespace-nowrap">{fmtDateTime(c.created_at)}</td>
                      <td className="p-3 whitespace-nowrap">
                        <span className="text-xs font-medium text-[#B8955A] hover:underline flex items-center gap-1">
                          Review <ChevronRight size={13} />
                        </span>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </ResponsiveTable>
            <div className="flex items-center justify-between gap-3 border-t border-[#E5E1D8] px-3 py-2.5 text-[11px] text-[#4A5568]">
              <span>
                Showing {fmtCount(offset + 1)}–{fmtCount(offset + casesList.length)} of {fmtCount(total)}
              </span>
              <div className="flex gap-2">
                <Btn small secondary disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
                  Previous
                </Btn>
                <Btn small secondary disabled={loading || offset + casesList.length >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>
                  Next
                </Btn>
              </div>
            </div>
          </Card>
          )}
        </div>
      )}

      {/* =========================================================================
          TAB 2: User Reports (Showing only last 5 + Open Page button)
         ========================================================================= */}
      {canRead && activeTab === 'reports' && (
        <div className="space-y-4">
          {/* Header Action Banner */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-4 bg-gradient-to-r from-[#FAF8F4] to-amber-50/50 rounded-xl border border-[#E5E1D8]">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-[#B8955A]/15 text-[#B8955A] flex items-center justify-center shrink-0 mt-0.5">
                <Flag size={18} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-[#0F1B2D]">Community & User Incident Reports</h2>
                  <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#B8955A]/15 text-[#8C6D37]">
                    Last 5 Recent
                  </span>
                </div>
                <p className="text-xs text-[#4A5568] mt-0.5">
                  Showing the {fmtCount(recentReports.length)} newest of {fmtCount(reportsTotal)} user reports. Full triage tools, search, and resolution history available on the dedicated console.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Link
                href="/admin/reports"
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#0F1B2D] text-white hover:bg-[#1C2B42] text-xs font-semibold transition shadow-xs group"
                title="Open dedicated Reports page"
              >
                <span>Open Reports Page</span>
                <ExternalLink size={13} className="text-[#B8955A] group-hover:translate-x-0.5 transition-transform" />
              </Link>
            </div>
          </div>

          {reportsError ? (
            <ErrorBlock title="Could not load the reports" message={reportsError} onRetry={reload} />
          ) : !reports ? (
            <LoadingBlock label="Loading the latest reports" />
          ) : recentReports.length === 0 ? (
            <EmptyBlock title="No user reports yet" hint="Reports appear here when users flag a user, organization, job or review." />
          ) : (
          <Card title="Latest 5 User Reports" titleIcon={Flag} padded={false}>
            <ResponsiveTable>
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                    {['Report ID', 'Flagged Content / Entity', 'Category', 'Reporter', 'Severity', 'Status', 'Submitted', 'Action'].map((h) => (
                      <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {recentReports.map((r) => (
                    <tr
                      key={r.id}
                      onClick={() => openItem(r, 'report')}
                      className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] cursor-pointer transition"
                    >
                      <td className="p-3 font-mono font-medium text-[#0F1B2D] whitespace-nowrap" title={r.id}>{reportRef(r.id)}</td>
                      <td className="p-3 font-semibold text-[#0F1B2D] max-w-xs truncate" title={subjectText(r.target)}>
                        {subjectText(r.target)}
                      </td>
                      <td className="p-3 text-[#4A5568] whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded bg-[#FAF8F4] border border-[#E5E1D8] text-[11px] font-medium text-[#0F1B2D]">
                          {categoryLabel(r.category)}
                        </span>
                      </td>
                      <td className="p-3 font-mono text-[11px] text-[#4A5568] whitespace-nowrap">{r.reporter?.email || 'Deleted account'}</td>
                      <td className="p-3 whitespace-nowrap">
                        <StatChip status={r.severity} />
                      </td>
                      <td className="p-3 whitespace-nowrap">
                        <span className="capitalize font-medium text-[#4A5568]">{reportOutcome(r).replace('_', ' ')}</span>
                      </td>
                      <td className="p-3 text-[#718096] whitespace-nowrap">{ago(r.created_at)}</td>
                      <td className="p-3 whitespace-nowrap">
                        <span className="text-xs font-medium text-[#B8955A] hover:underline flex items-center gap-1">
                          Inspect <ChevronRight size={13} />
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </ResponsiveTable>
            <div className="p-3 bg-[#FAF8F4]/60 border-t border-[#E5E1D8] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 text-xs">
              <span className="text-[#718096]">
                Showing {fmtCount(recentReports.length)} most recent incident reports. Total registry contains {fmtCount(reportsTotal)} items.
              </span>
              <Link
                href="/admin/reports"
                className="inline-flex items-center gap-1.5 font-semibold text-[#B8955A] hover:text-[#9A7B44] transition"
              >
                <span>View All {fmtCount(reportsTotal)} Reports on Reports Console</span>
                <ArrowRight size={13} />
              </Link>
            </div>
          </Card>
          )}
        </div>
      )}

      {/* =========================================================================
          TAB 3: Appeals & Re-reviews (Showing only last 5 + Open Page button)
         ========================================================================= */}
      {activeTab === 'appeals' && (
        <div className="space-y-4">
          {/* Header Action Banner */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-4 bg-gradient-to-r from-[#FAF8F4] to-blue-50/40 rounded-xl border border-[#E5E1D8]">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center shrink-0 mt-0.5">
                <RotateCcw size={18} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-[#0F1B2D]">Account & Credential Appeals</h2>
                </div>
                <p className="text-xs text-[#4A5568] mt-0.5">
                  Appeals of warnings, take-downs and suspensions from the affected users, review authors and organization owners. Newest five shown.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Link
                href="/admin/appeals"
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#0F1B2D] text-white hover:bg-[#1C2B42] text-xs font-semibold transition shadow-xs group"
                title="Open dedicated Appeals page"
              >
                <span>Open Appeals Page</span>
                <ExternalLink size={13} className="text-[#B8955A] group-hover:translate-x-0.5 transition-transform" />
              </Link>
            </div>
          </div>

          <PreviewList
            allowed={canAppeals}
            state={appeals}
            emptyTitle="No appeals yet"
            emptyHint="Appeals appear here when someone appeals a moderation decision."
            headers={['Appeal ID', 'Appellant', 'Original Decision', 'Status', 'Submitted']}
            row={(a) => {
              const state = appealState(a);
              return {
                key: a.id,
                href: `/admin/appeals?id=${a.id}`,
                cells: [
                  <span key="id" className="font-mono" title={a.id}>{appealRef(a.id)}</span>,
                  a.appellant?.display_name || a.organization?.name || 'Deleted account',
                  `${ACTION_LABEL[a.original_decision] || a.original_decision} · ${subjectText(a.subject)}`,
                  APPEAL_STATE_LABEL[state],
                  ago(a.created_at),
                ],
              };
            }}
          />
        </div>
      )}

      {/* =========================================================================
          TAB 4: Platform Disputes (Showing only last 5 + Open Page button)
         ========================================================================= */}
      {activeTab === 'disputes' && (
        <div className="space-y-4">
          {/* Header Action Banner */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-4 bg-gradient-to-r from-[#FAF8F4] to-emerald-50/40 rounded-xl border border-[#E5E1D8]">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0 mt-0.5">
                <Scale size={18} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-[#0F1B2D]">Offer, Hire & Mentorship Disputes</h2>
                </div>
                <p className="text-xs text-[#4A5568] mt-0.5">
                  Contested offers, hires, mentorships and deliverables in mediation. The platform holds no escrow. Newest five shown.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Link
                href="/admin/disputes"
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#0F1B2D] text-white hover:bg-[#1C2B42] text-xs font-semibold transition shadow-xs group"
                title="Open dedicated Disputes page"
              >
                <span>Open Disputes Page</span>
                <ExternalLink size={13} className="text-[#B8955A] group-hover:translate-x-0.5 transition-transform" />
              </Link>
            </div>
          </div>

          <PreviewList
            allowed={canDisputes}
            state={disputes}
            emptyTitle="No disputes yet"
            emptyHint="Support staff record disputes from the Disputes page."
            headers={['Dispute ID', 'Title', 'Parties', 'Amount', 'Status']}
            row={(d) => ({
              key: d.id,
              href: `/admin/disputes?id=${d.id}`,
              cells: [
                <span key="id" className="font-mono" title={d.id}>{disputeRef(d.id)}</span>,
                d.title,
                `${partyName(d.claimant)} vs. ${partyName(d.respondent)}`,
                fmtMoney(d.amount, d.currency),
                `${DISPUTE_STATUS_LABEL[d.status] || d.status}${d.overdue ? ' (overdue)' : ''}`,
              ],
            })}
          />
        </div>
      )}

      {/* =========================================================================
          TAB 5: Automated Fraud Detections (Showing only last 5 + Open Page button)
         ========================================================================= */}
      {activeTab === 'fraud' && (
        <div className="space-y-4">
          {/* Header Action Banner */}
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-4 bg-gradient-to-r from-[#FAF8F4] to-purple-50/40 rounded-xl border border-[#E5E1D8]">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-purple-100 text-purple-700 flex items-center justify-center shrink-0 mt-0.5">
                <Zap size={18} />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h2 className="text-sm font-semibold text-[#0F1B2D]">Automated Fraud & Threat Telemetry</h2>
                </div>
                <p className="text-xs text-[#4A5568] mt-0.5">
                  Open detections from the platform&apos;s fraud checks, highest risk first. Top five shown.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Link
                href="/admin/fraud"
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-[#0F1B2D] text-white hover:bg-[#1C2B42] text-xs font-semibold transition shadow-xs group"
                title="Open dedicated Fraud page"
              >
                <span>Open Fraud Page</span>
                <ExternalLink size={13} className="text-[#B8955A] group-hover:translate-x-0.5 transition-transform" />
              </Link>
            </div>
          </div>

          <PreviewList
            allowed={canFraud}
            state={fraud}
            emptyTitle="No open fraud detections"
            emptyHint="Detections appear here when a fraud check flags an account, organization or listing."
            headers={['Threat ID', 'Pattern', 'Target', 'Risk', 'Status']}
            row={(f) => ({
              key: f.id,
              href: `/admin/fraud?id=${f.id}`,
              cells: [
                <span key="id" className="font-mono" title={f.id}>{fraudRef(f.id)}</span>,
                threatLabel(f.threat_type),
                f.target?.label || f.target_label || '—',
                <span key="risk" className="font-mono font-bold">{f.risk_score}</span>,
                DETECTION_STATE_LABEL[detectionState(f)],
              ],
            })}
          />
        </div>
      )}

      {/* =========================================================================
          Universal Detail Drawer
         ========================================================================= */}
      {drawerOpen && selectedItem && !confirming && (
        <DetailDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          title={`${drawerType.toUpperCase()}: ${drawerType === 'case' ? caseRef(selectedItem.id) : reportRef(selectedItem.id)}`}
        >
          <div className="space-y-4 text-xs">
            {/* Case Type */}
            {drawerType === 'case' && (
              <>
                <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-sm text-[#0F1B2D]">{policyText(selectedItem)}</span>
                    <StatChip status={selectedItem.severity} />
                  </div>
                  <div className="text-[11px] text-[#4A5568]">
                    Detection Source: <strong>{SOURCE_LABEL[selectedItem.source] || selectedItem.source}</strong> • Reports: <strong>{fmtCount(selectedItem.report_count)}</strong> • Status: <strong>{statusLabel(selectedItem.status)}</strong>
                  </div>
                  <div className="text-[11px] text-[#4A5568]">
                    Assigned To: <strong>{selectedItem.assigned_to?.display_name || 'Unassigned'}</strong> • SLA: <strong>{slaText(selectedItem).text}</strong>
                  </div>
                </div>

                <div>
                  <span className="text-[#A0A7B4] block text-[11px] mb-1">Target Content Item</span>
                  <div className="p-3 rounded-xl border border-[#E5E1D8] bg-white font-medium text-[#0F1B2D]">
                    {subjectText(selectedItem.subject)}
                  </div>
                </div>

                <div className="p-3 rounded-xl border border-rose-200 bg-rose-50/60 text-rose-900 space-y-1">
                  <span className="font-bold block">Enforcement Action Required</span>
                  <p className="text-xs">
                    {selectedItem.subject?.type === 'job'
                      ? 'Taking down this listing closes the job immediately. The decision and your reason are recorded in the audit log; no notice is sent to the owner yet.'
                      : selectedItem.subject?.type === 'review'
                        ? 'Taking down this review hides it from the profile and recalculates the rating. The decision is recorded in the audit log.'
                        : 'Suspending this account signs it out and blocks access until it is restored. The decision is recorded in the audit log.'}
                  </p>
                </div>

                <div className="pt-2">
                  <Link
                    href={`/admin/moderation/${selectedItem.id}`}
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F1B2D] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#1C2B42] transition shadow-xs"
                  >
                    <span>Open Full Case Workspace</span>
                    <ArrowRight size={14} />
                  </Link>
                </div>

                <div className="flex gap-2 pt-2 border-t border-[#E5E1D8]">
                  <Btn
                    destructive
                    disabled={!canEnforce || !enforceOption?.manager}
                    onClick={() => setConfirming(enforceOption.value)}
                    className="flex-1"
                    icon={Trash2}
                    title={canEnforce ? undefined : 'Needs manager level'}
                  >
                    {enforceOption?.value === 'suspended' ? 'Suspend Account' : 'Take Down Content'}
                  </Btn>
                  <Btn
                    secondary
                    disabled={!canTriage || blockedByEscalation(selectedItem)}
                    onClick={() => setConfirming('dismissed')}
                    className="flex-1"
                    icon={CheckCircle2}
                    title={blockedByEscalation(selectedItem) ? 'Escalated cases need a manager' : undefined}
                  >
                    Mark Benign
                  </Btn>
                </div>
                {!canEnforce && (
                  <p className="text-[11px] text-[#718096]">
                    Take-downs and suspensions need manager level{selectedItem.status === 'escalated' ? '; escalated cases also need a manager to dismiss' : ''}.
                  </p>
                )}
              </>
            )}

            {/* Report Type */}
            {drawerType === 'report' && (
              <>
                <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-sm text-[#0F1B2D]">{categoryLabel(selectedItem.category)}</span>
                    <StatChip status={selectedItem.severity} />
                  </div>
                  <div className="text-[11px] text-[#4A5568]">
                    Filed By: <strong className="font-mono">{selectedItem.reporter?.email || 'Deleted account'}</strong> • Submitted: <strong>{fmtDateTime(selectedItem.created_at)}</strong>
                  </div>
                </div>

                <div>
                  <span className="text-[#A0A7B4] block text-[11px] mb-1">Subject Entity</span>
                  <div className="p-3 rounded-xl border border-[#E5E1D8] bg-white font-medium text-[#0F1B2D]">
                    {targetLabel(selectedItem.target?.type)}: {selectedItem.target?.label || selectedItem.target?.id}
                  </div>
                </div>

                <div>
                  <span className="text-[#A0A7B4] block text-[11px] mb-1">Reporter Statement</span>
                  <p className="p-3 rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] text-[#4A5568] leading-relaxed whitespace-pre-line">
                    {selectedItem.description}
                  </p>
                </div>

                <div className="pt-2">
                  <Link
                    href="/admin/reports"
                    className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F1B2D] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#1C2B42] transition shadow-xs"
                  >
                    <span>Open in Full Reports Console</span>
                    <ExternalLink size={14} />
                  </Link>
                </div>
              </>
            )}
          </div>
        </DetailDrawer>
      )}

      {confirming && selectedItem && (
        <ReasonDialog
          title={
            confirming === 'dismissed'
              ? `Mark ${caseRef(selectedItem.id)} as benign`
              : confirming === 'suspended'
                ? `Suspend ${selectedItem.subject?.label || 'this account'}`
                : `Take down ${selectedItem.subject?.label || 'this content'}`
          }
          description={
            confirming === 'dismissed'
              ? 'The case is resolved as dismissed and its open reports are closed. The reported party keeps full access.'
              : confirming === 'suspended'
                ? `Resolves the case as suspended and suspends the ${targetLabel(selectedItem.subject?.type).toLowerCase()} (same as the users console). Restoring is done from the users or organizations page.`
                : 'Resolves the case as removed. The content is taken down immediately.'
          }
          confirmLabel={confirming === 'dismissed' ? 'Mark Benign' : confirming === 'suspended' ? 'Suspend' : 'Take Down'}
          destructive={confirming !== 'dismissed'}
          onSubmit={submitResolution}
          onClose={() => setConfirming(null)}
        />
      )}
    </AdminShell>
  );
}

export { AdminTrustSafetyPage };

/**
 * Step 15f / 15g tab body: the newest few rows of a list, each linking to
 * the item on its own page. `state` is { page, error } (page null = loading).
 */
function PreviewList({ allowed, state, emptyTitle, emptyHint, headers, row }) {
  if (!allowed) {
    return (
      <EmptyBlock
        title="This list needs support level"
        hint="Your access level can see the totals above. Ask a super admin if you need to work this queue."
      />
    );
  }
  if (state.error) return <ErrorBlock message={state.error} />;
  if (!state.page) return <LoadingBlock rows={3} />;
  if (state.page.items.length === 0) return <EmptyBlock title={emptyTitle} hint={emptyHint} />;
  const rows = state.page.items.map(row);
  return (
    <Card padded={false}>
      <ResponsiveTable>
        <table className="w-full text-left text-xs border-collapse">
          <thead>
            <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
              {headers.map((h) => (
                <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
              ))}
              <th className="p-3" aria-label="Open" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] transition">
                {r.cells.map((c, i) => (
                  <td key={i} className={`p-3 ${i === 0 ? 'font-medium text-[#0F1B2D] whitespace-nowrap' : 'text-[#4A5568] max-w-xs truncate'}`}>
                    {c}
                  </td>
                ))}
                <td className="p-3 whitespace-nowrap">
                  <Link href={r.href} className="text-xs font-medium text-[#B8955A] hover:underline inline-flex items-center gap-1">
                    Open <ChevronRight size={13} />
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </ResponsiveTable>
      <div className="border-t border-[#E5E1D8] px-3 py-2.5 text-[11px] text-[#4A5568]">
        Showing {fmtCount(rows.length)} of {fmtCount(state.page.total)}
      </div>
    </Card>
  );
}
