'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  Flag,
  Search,
  RefreshCcw,
  CheckCircle2,
  ArrowLeft,
  ChevronRight,
  ShieldAlert,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import {
  Card,
  Btn,
  StatChip,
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
  CATEGORIES,
  ago,
  caseRef,
  categoryLabel,
  reportOutcome,
  reportRef,
  statusLabel,
  targetLabel,
} from '../moderation/format';

const PAGE_SIZE = 25;

export default function AdminReportsPage() {
  return (
    <RoleGuard adminLevel="support">
      <AdminReportsView />
    </RoleGuard>
  );
}

function AdminReportsView() {
  const { hasPermission } = useAdminAuth();
  const canTriage = hasPermission('moderation.triage');

  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [severityFilter, setSeverityFilter] = useState('all');
  const [offset, setOffset] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [page, setPage] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedReport, setSelectedReport] = useState(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [dismissing, setDismissing] = useState(false);

  const reload = () => setReloadKey((k) => k + 1);

  // Debounce the search box; the API matches subject, reporter email,
  // statement, or an exact report / target id.
  useEffect(() => {
    const t = setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setOffset(0);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.admin.reports
      .list(
        {
          category: categoryFilter === 'all' ? undefined : categoryFilter,
          severity: severityFilter === 'all' ? undefined : severityFilter,
          q: searchQuery || undefined,
          limit: PAGE_SIZE,
          offset,
        },
        controller.signal,
      )
      .then(setPage)
      .catch((err) => {
        if (err?.name !== 'AbortError') setError(err?.message || 'Could not load the reports.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [categoryFilter, severityFilter, searchQuery, offset, reloadKey]);

  const handleRefresh = useCallback(() => {
    setReloadKey((k) => k + 1);
    toast('User reports registry refreshed');
  }, []);

  const filteredReports = page?.items || [];
  const total = page?.total ?? 0;
  const counts = page?.counts;
  const kpi = (n) => (counts ? fmtCount(n) : error ? '—' : '…');

  const submitDismiss = async ({ reason }) => {
    const report = selectedReport;
    await api.admin.reports.dismiss(report.id, reason);
    toast(`Report ${reportRef(report.id)} marked as dismissed`);
    setDismissing(false);
    setDrawerOpen(false);
    setSelectedReport(null);
    reload();
  };

  return (
    <AdminShell active="Moderation" onRefresh={handleRefresh}>
      <ActionToast />
      {/* Breadcrumb & Navigation */}
      <div className="flex items-center gap-2 text-xs text-[#718096] mb-4">
        <Link href="/admin/moderation" className="hover:text-[#0F1B2D] transition flex items-center gap-1">
          <ArrowLeft size={13} />
          <span>Back to Moderation Overview</span>
        </Link>
        <span>/</span>
        <span className="text-[#0F1B2D] font-medium">User Reports</span>
      </div>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6 border-b border-[#E5E1D8] pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D] flex items-center gap-2">
            <Flag size={22} className="text-[#B8955A]" />
            <span>Community & Incident Reports Console</span>
          </h1>
          <p className="text-xs text-[#4A5568] mt-1 max-w-2xl">
            Complete incident report database submitted by users, jobseekers, founders, and automated crawlers across all platform features.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Btn small secondary icon={RefreshCcw} onClick={handleRefresh} title="Sync reports">
            Sync
          </Btn>
          <Link
            href="/admin/moderation"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E5E1D8] bg-white text-xs font-medium text-[#0F1B2D] hover:bg-[#FAF8F4] transition"
          >
            <span>Moderation Queue</span>
          </Link>
        </div>
      </div>

      {/* Metric Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-6">
        <MetricCard label="Total Incident Reports" value={kpi(counts?.total)} sub="All time registry" status="live" />
        <MetricCard
          label="Pending Triage"
          value={kpi(counts?.open)}
          sub="Requires staff decision"
          status="critical"
        />
        <MetricCard
          label="Actioned Violations"
          value={kpi(counts?.actioned)}
          sub="Takedowns or warnings"
          status="resolved"
        />
        <MetricCard
          label="Dismissed as Benign"
          value={kpi(counts?.dismissed)}
          sub="No violation found"
          status="medium"
        />
      </div>

      {/* Search and Filters */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3 border-b border-[#E5E1D8] pb-3 mb-6">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={14} className="absolute left-2.5 top-2.5 text-[#718096]" />
            <label htmlFor="reports-search" className="sr-only">Search reports</label>
            <input
              id="reports-search"
              type="text"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              maxLength={100}
              placeholder="Search subject, reporter email, statement, full ID…"
              className="h-9 rounded-lg border border-[#E5E1D8] bg-white pl-8 pr-3 text-xs w-64 sm:w-72 outline-none"
            />
          </div>

          <label htmlFor="reports-category-filter" className="sr-only">Filter by category</label>
          <select
            id="reports-category-filter"
            value={categoryFilter}
            onChange={(e) => {
              setCategoryFilter(e.target.value);
              setOffset(0);
            }}
            className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-2.5 text-xs text-[#0F1B2D] outline-none"
          >
            {['all', ...CATEGORIES].map((c) => (
              <option key={c} value={c}>
                Category: {c === 'all' ? 'All Categories' : categoryLabel(c)}
              </option>
            ))}
          </select>

          <label htmlFor="reports-severity-filter" className="sr-only">Filter by severity</label>
          <select
            id="reports-severity-filter"
            value={severityFilter}
            onChange={(e) => {
              setSeverityFilter(e.target.value);
              setOffset(0);
            }}
            className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-2.5 text-xs text-[#0F1B2D] outline-none"
          >
            <option value="all">Severity: All</option>
            <option value="critical">Critical</option>
            <option value="high">High</option>
            <option value="medium">Medium</option>
            <option value="low">Low</option>
          </select>
        </div>

        <span className="text-xs text-[#718096]">
          Showing {fmtCount(filteredReports.length)} of {fmtCount(total)} reports
        </span>
      </div>

      {/* Main Table */}
      {loading && !page ? (
        <LoadingBlock label="Loading the reports" />
      ) : error ? (
        <ErrorBlock title="Could not load the reports" message={error} onRetry={reload} />
      ) : filteredReports.length === 0 ? (
        <EmptyBlock
          title={searchQuery || categoryFilter !== 'all' || severityFilter !== 'all' ? 'No reports match these filters' : 'No user reports yet'}
          hint="Reports appear here when users flag a user, organization, job or review."
        />
      ) : (
      <Card title="Incident Reports Master Registry" titleIcon={Flag} padded={false}>
        <ResponsiveTable>
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                {['Report ID', 'Flagged Content Subject', 'Target Type', 'Violation Category', 'Reporter', 'Severity', 'Status', 'Date', 'Action'].map((h) => (
                  <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredReports.map((r) => {
                const outcome = reportOutcome(r);
                return (
                <tr
                  key={r.id}
                  onClick={() => {
                    setSelectedReport(r);
                    setDrawerOpen(true);
                  }}
                  className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] cursor-pointer transition"
                >
                  <td className="p-3 font-mono font-medium text-[#0F1B2D] whitespace-nowrap" title={r.id}>{reportRef(r.id)}</td>
                  <td className="p-3 font-semibold text-[#0F1B2D] max-w-xs truncate" title={r.target?.label || r.target?.id}>
                    {r.target?.label || r.target?.id}
                  </td>
                  <td className="p-3 whitespace-nowrap">
                    <span className="px-2 py-0.5 rounded text-[11px] font-mono bg-slate-100 text-slate-700">
                      {r.target?.type}
                    </span>
                  </td>
                  <td className="p-3 text-[#4A5568] whitespace-nowrap font-medium">{categoryLabel(r.category)}</td>
                  <td className="p-3 font-mono text-[11px] text-[#718096] whitespace-nowrap">{r.reporter?.email || 'Deleted account'}</td>
                  <td className="p-3 whitespace-nowrap">
                    <StatChip status={r.severity} />
                  </td>
                  <td className="p-3 whitespace-nowrap">
                    <span className={`px-2 py-0.5 rounded text-[11px] font-semibold capitalize ${
                      outcome === 'actioned' ? 'bg-emerald-100 text-emerald-800' :
                      outcome === 'under_review' ? 'bg-amber-100 text-amber-800' :
                      outcome === 'dismissed' ? 'bg-slate-100 text-slate-600' :
                      'bg-blue-100 text-blue-800'
                    }`}>
                      {outcome.replace('_', ' ')}
                    </span>
                  </td>
                  <td className="p-3 text-[#718096] whitespace-nowrap" title={fmtDateTime(r.created_at)}>{ago(r.created_at)}</td>
                  <td className="p-3 whitespace-nowrap">
                    <span className="text-xs font-medium text-[#B8955A] hover:underline flex items-center gap-1">
                      Details <ChevronRight size={13} />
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
            Showing {fmtCount(offset + 1)}–{fmtCount(offset + filteredReports.length)} of {fmtCount(total)}
          </span>
          <div className="flex gap-2">
            <Btn small secondary disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
              Previous
            </Btn>
            <Btn small secondary disabled={loading || offset + filteredReports.length >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>
              Next
            </Btn>
          </div>
        </div>
      </Card>
      )}

      {/* Drawer */}
      {drawerOpen && selectedReport && !dismissing && (
        <DetailDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          title={`Report: ${reportRef(selectedReport.id)}`}
        >
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-sm text-[#0F1B2D]">{categoryLabel(selectedReport.category)}</span>
                <StatChip status={selectedReport.severity} />
              </div>
              <div className="text-[11px] text-[#4A5568]">
                Target: <strong className="font-mono">{selectedReport.target?.type}</strong> • Filed by: <strong className="font-mono">{selectedReport.reporter?.email || 'Deleted account'}</strong> • {fmtDateTime(selectedReport.created_at)}
              </div>
            </div>

            <div>
              <span className="text-[#A0A7B4] block text-[11px] mb-1">Subject Entity</span>
              <div className="p-3 rounded-xl border border-[#E5E1D8] bg-white font-medium text-[#0F1B2D]">
                {targetLabel(selectedReport.target?.type)}: {selectedReport.target?.label || selectedReport.target?.id}
              </div>
            </div>

            <div>
              <span className="text-[#A0A7B4] block text-[11px] mb-1">Incident Report Statement</span>
              <p className="p-3 rounded-xl border border-[#E5E1D8] bg-white text-[#4A5568] leading-relaxed whitespace-pre-line">
                {selectedReport.description}
              </p>
            </div>

            <div className="p-3 rounded-xl border border-amber-200 bg-amber-50/60 text-amber-900 space-y-1">
              <span className="font-bold block">Triage Options</span>
              <p className="text-xs">
                {selectedReport.case_id
                  ? `This report is part of case ${caseRef(selectedReport.case_id)} (${statusLabel(selectedReport.case_status)}). Take-downs and suspensions are decided on the case; dismissing here closes this report only.`
                  : 'This report is no longer linked to a case.'}
              </p>
              {selectedReport.dismiss_reason && (
                <p className="text-xs">Dismissed: {selectedReport.dismiss_reason}</p>
              )}
            </div>

            <div className="flex flex-col gap-2 pt-2 border-t border-[#E5E1D8]">
              <div className="flex gap-2">
                {selectedReport.case_id ? (
                  <Link
                    href={`/admin/moderation/${selectedReport.case_id}`}
                    className="flex-1 inline-flex items-center justify-center gap-2 rounded-lg bg-[#B42318] px-3 py-2 text-xs font-medium text-white hover:bg-[#912018] transition"
                  >
                    <ShieldAlert size={14} />
                    <span>Open Case</span>
                  </Link>
                ) : null}
                <Btn
                  secondary
                  disabled={!canTriage || selectedReport.status !== 'open'}
                  onClick={() => setDismissing(true)}
                  className="flex-1"
                  icon={CheckCircle2}
                  title={selectedReport.status !== 'open' ? 'Only open reports can be dismissed' : undefined}
                >
                  Dismiss Report
                </Btn>
              </div>
              <Link
                href="/admin/moderation"
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-[#E5E1D8] bg-white px-3 py-2 text-xs font-medium text-[#0F1B2D] hover:bg-[#FAF8F4] transition"
              >
                <span>View Full Moderation Queue</span>
                <ChevronRight size={13} />
              </Link>
            </div>
          </div>
        </DetailDrawer>
      )}

      {dismissing && selectedReport && (
        <ReasonDialog
          title={`Dismiss ${reportRef(selectedReport.id)}`}
          description={`Closes this report only. The case${selectedReport.case_id ? ` ${caseRef(selectedReport.case_id)}` : ''} stays open with one report fewer.`}
          confirmLabel="Dismiss Report"
          onSubmit={submitDismiss}
          onClose={() => setDismissing(false)}
        />
      )}
    </AdminShell>
  );
}
