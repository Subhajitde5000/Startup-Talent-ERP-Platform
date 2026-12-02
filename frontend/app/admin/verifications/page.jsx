'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  Building,
  Clock,
  RefreshCcw,
  CheckCircle2,
  XCircle,
  ArrowRight,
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
import { fmtCount, fmtDate } from '../users/format';
import {
  caseId,
  checkLabel,
  checksSummary,
  resultChip,
  roleTypeLabel,
  slaText,
  typeLabel,
} from './format';

// Tab keys are the API's `category` filter; counts are live pending totals.
const QUEUE_TABS = [
  { key: 'all', label: 'All Verification Requests' },
  { key: 'startup', label: 'Startup KYC' },
  { key: 'mentor', label: 'Mentor Credentials' },
  { key: 'investor', label: 'Accredited Investor / Full KYC' },
  { key: 'employer', label: 'Employer Entity Deeds' },
];
const PAGE_SIZE = 20;

export default function AdminVerificationPage({ initialTab = 'all' }) {
  // Analysts see the head-of-queue numbers; the queue itself is support+.
  return (
    <RoleGuard adminLevel="analyst">
      <AdminVerificationView initialTab={initialTab} />
    </RoleGuard>
  );
}

function AdminVerificationView({ initialTab }) {
  const { hasPermission } = useAdminAuth();
  const canRead = hasPermission('verifications.read');
  const canDecide = hasPermission('verifications.decide');

  const [activeTab, setActiveTab] = useState(initialTab);
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);

  const [page, setPage] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState(null);
  const [summaryError, setSummaryError] = useState('');
  const [tabCounts, setTabCounts] = useState({});

  const [selectedCase, setSelectedCase] = useState(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [detail, setDetail] = useState(null);
  const [detailError, setDetailError] = useState('');
  const [confirming, setConfirming] = useState(null); // 'approve' | 'reject'

  // Debounce the search box; the API matches the applicant name or an exact id.
  useEffect(() => {
    const t = setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setOffset(0);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    if (!canRead) {
      setLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.admin.verifications
      .list(
        {
          status: 'pending',
          category: activeTab === 'all' ? undefined : activeTab,
          q: searchQuery || undefined,
          sort: 'sla_asc',
          limit: PAGE_SIZE,
          offset,
        },
        controller.signal,
      )
      .then(setPage)
      .catch((err) => {
        if (err?.name !== 'AbortError') setError(err?.message || 'Could not load the verification queue.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [canRead, activeTab, searchQuery, offset, reloadKey]);

  useEffect(() => {
    const controller = new AbortController();
    setSummaryError('');
    api.admin.verifications
      .summary(controller.signal)
      .then(setSummary)
      .catch((err) => {
        if (err?.name !== 'AbortError') setSummaryError(err?.message || 'Could not load the totals.');
      });
    return () => controller.abort();
  }, [reloadKey]);

  // Pending count per tab: the summary has totals by type only, and a tab
  // (category) also depends on the organization type, so ask the list.
  useEffect(() => {
    if (!canRead) return undefined;
    const controller = new AbortController();
    Promise.all(
      QUEUE_TABS.filter((t) => t.key !== 'all').map((t) =>
        api.admin.verifications
          .list({ status: 'pending', category: t.key, limit: 1 }, controller.signal)
          .then((r) => [t.key, r.total]),
      ),
    )
      .then((pairs) => setTabCounts(Object.fromEntries(pairs)))
      .catch(() => setTabCounts({}));
    return () => controller.abort();
  }, [canRead, reloadKey]);

  // The drawer shows the real checks, so load the detail when it opens.
  useEffect(() => {
    if (!drawerOpen || !selectedCase) return undefined;
    const controller = new AbortController();
    setDetail(null);
    setDetailError('');
    api.admin.verifications
      .get(selectedCase.id, controller.signal)
      .then(setDetail)
      .catch((err) => {
        if (err?.name !== 'AbortError') setDetailError(err?.message || 'Could not load this request.');
      });
    return () => controller.abort();
  }, [drawerOpen, selectedCase]);

  const handleRefresh = useCallback(() => {
    setReloadKey((k) => k + 1);
    toast('Verification queue refreshed');
  }, []);

  const changeTab = (key) => {
    setActiveTab(key);
    setOffset(0);
    setPage(null);
    setDrawerOpen(false);
  };

  const openCase = (item) => {
    setSelectedCase(item);
    setDrawerOpen(true);
  };

  const submitDecision = async ({ reason, applicant_message: message }) => {
    const target = selectedCase;
    if (confirming === 'approve') {
      await api.admin.verifications.approve(target.id, reason);
      toast(`Verification approved for ${target.applicant_name || caseId(target.id)}`);
    } else {
      await api.admin.verifications.reject(target.id, { reason, applicant_message: message });
      toast(`Verification rejected for ${target.applicant_name || caseId(target.id)}. The applicant has been notified.`);
    }
    setConfirming(null);
    setDrawerOpen(false);
    setSelectedCase(null);
    setReloadKey((k) => k + 1);
  };

  const items = page?.items || [];
  const total = page?.total ?? 0;
  const kpi = (fn) => (summary ? fn(summary) : summaryError ? '—' : '…');
  const tabs = QUEUE_TABS.map((t) => ({
    ...t,
    count: t.key === 'all' ? summary?.pending : tabCounts[t.key],
  }));
  const allChecksDone = detail && detail.checks.every((c) => c.result === 'passed' || c.result === 'skipped');

  return (
    <AdminShell active="Verifications" onRefresh={handleRefresh}>
      <ActionToast />
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6 border-b border-[#E5E1D8] pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">Entity & Identity Verification Queue</h1>
          <p className="text-xs text-[#4A5568] mt-1 max-w-2xl">
            KYC/AML validation, incorporation deed reviews, accredited investor certifications, and mentor credentials.
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canRead && (
            <Link
              href="/admin/verifications/expiring"
              className="inline-flex items-center gap-2 rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] px-2.5 py-1.5 text-xs font-medium text-[#4A5568] transition hover:bg-[#F3EBDD] hover:text-[#0F1B2D]"
            >
              <Clock size={13} />
              Expiring
            </Link>
          )}
          <Btn small secondary icon={RefreshCcw} onClick={handleRefresh} title="Sync verifications">
            Sync
          </Btn>
          {canRead && (
            <Btn
              small
              disabled={!items.length}
              onClick={() => items.length > 0 && openCase(items[0])}
              title="Review next verification (closest SLA first)"
            >
              Review Next
            </Btn>
          )}
        </div>
      </div>

      {/* KPI Overview */}
      {summaryError && (
        <div className="mb-4">
          <ErrorBlock title="Could not load the totals" message={summaryError} onRetry={() => setReloadKey((k) => k + 1)} />
        </div>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-6">
        <MetricCard
          label="Pending Verifications"
          value={kpi((s) => fmtCount(s.pending))}
          sub={summary ? `${fmtCount(summary.sla_breached)} breached SLA` : undefined}
          status={summary?.sla_breached ? 'critical' : 'live'}
        />
        <MetricCard
          label="Verified This Week"
          value={kpi((s) => fmtCount(s.approved_last_7_days))}
          sub={summary ? `${fmtCount(summary.rejected_last_7_days)} rejected in the last 7 days` : undefined}
          status="resolved"
        />
        <MetricCard
          label="Avg Turnaround Time"
          value={kpi((s) => (s.avg_turnaround_hours_7d == null ? '—' : `${s.avg_turnaround_hours_7d}h`))}
          sub={
            summary
              ? summary.avg_turnaround_hours_7d == null
                ? 'No decisions in the last 7 days'
                : 'Submission to decision, last 7 days'
              : undefined
          }
          status="live"
        />
        <MetricCard
          label="Auto-Screening Pass Rate"
          value="—"
          sub="Not available: no automated screening yet"
          status="unknown"
        />
      </div>

      {!canRead ? (
        <EmptyBlock
          title="Queue details need support level"
          hint="Your access level can see the queue totals above. Ask a super admin if you need to review requests."
        />
      ) : (
        <>
          {/* Tabs */}
          <TabBar active={activeTab} onChange={changeTab} tabs={tabs} />

          {/* Search Bar */}
          <div className="flex items-center justify-between border-b border-[#E5E1D8] pb-3 mb-6">
            <div>
              <label htmlFor="verification-search-input" className="sr-only">Search verifications</label>
              <input
                id="verification-search-input"
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                maxLength={100}
                placeholder="Search applicant name, case ID…"
                className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-3 text-xs w-64 sm:w-80 outline-none"
              />
            </div>
          </div>

          {/* Table */}
          {loading && !page ? (
            <LoadingBlock label="Loading the verification queue" />
          ) : error ? (
            <ErrorBlock title="Could not load the verification queue" message={error} onRetry={() => setReloadKey((k) => k + 1)} />
          ) : items.length === 0 ? (
            <EmptyBlock
              title={searchQuery ? 'No pending requests match this search' : 'No pending verification requests'}
              hint={
                searchQuery
                  ? 'Search matches the applicant name, or a full request, user or organization id.'
                  : 'New requests appear here when users or organizations submit them.'
              }
            />
          ) : (
            <Card title="Pending Applications" titleIcon={Building} padded={false}>
              <ResponsiveTable>
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                      {['Case ID', 'Applicant Entity', 'Role Type', 'Region', 'Check Status', 'Risk Tier', 'SLA Clock', 'Submitted'].map((h) => (
                        <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((c) => {
                      const sla = slaText(c);
                      return (
                        <tr
                          key={c.id}
                          onClick={() => openCase(c)}
                          className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] cursor-pointer transition"
                        >
                          <td className="p-3 font-mono font-medium text-[#0F1B2D] whitespace-nowrap" title={c.id}>{caseId(c.id)}</td>
                          <td className="p-3 font-semibold text-[#0F1B2D] whitespace-nowrap">{c.applicant_name || '—'}</td>
                          <td className="p-3 text-[#4A5568] whitespace-nowrap">
                            {roleTypeLabel(c)} <span className="text-[#A0A7B4]">· {typeLabel(c.verification_type)}</span>
                          </td>
                          <td className="p-3 text-[#4A5568] whitespace-nowrap">{c.region || '—'}</td>
                          <td className="p-3 text-[#4A5568] whitespace-nowrap">{checksSummary(c)}</td>
                          <td className="p-3 whitespace-nowrap">
                            <StatChip status={c.risk} />
                          </td>
                          <td className="p-3 whitespace-nowrap">
                            <span className={`font-medium ${sla.breached ? 'text-rose-700' : 'text-[#4A5568]'}`}>{sla.text}</span>
                          </td>
                          <td className="p-3 text-[#4A5568] whitespace-nowrap">{fmtDate(c.submitted_at)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </ResponsiveTable>
              <div className="flex items-center justify-between gap-3 border-t border-[#E5E1D8] px-3 py-2.5 text-[11px] text-[#4A5568]">
                <span>
                  Showing {fmtCount(offset + 1)}–{fmtCount(offset + items.length)} of {fmtCount(total)}
                </span>
                <div className="flex gap-2">
                  <Btn small secondary disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
                    Previous
                  </Btn>
                  <Btn small secondary disabled={loading || offset + items.length >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>
                    Next
                  </Btn>
                </div>
              </div>
            </Card>
          )}
        </>
      )}

      {/* Inspection Drawer */}
      {drawerOpen && selectedCase && !confirming && (
        <DetailDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          title={`Verification Case: ${caseId(selectedCase.id)}`}
        >
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 space-y-1">
              <div className="font-semibold text-sm text-[#0F1B2D]">{selectedCase.applicant_name || '—'}</div>
              <div className="text-[11px] text-[#4A5568]">
                Role: <strong>{roleTypeLabel(selectedCase)}</strong> • Type: <strong>{typeLabel(selectedCase.verification_type)}</strong> • Location:{' '}
                <strong>{selectedCase.region || '—'}</strong>
              </div>
              {selectedCase.subject_email && <div className="text-[11px] text-[#A0A7B4]">{selectedCase.subject_email}</div>}
            </div>

            <div>
              <span className="text-[#A0A7B4] block text-[11px] mb-1">Identity & Registry Checks</span>
              <div className="p-3 rounded-xl border border-[#E5E1D8] bg-white space-y-2">
                {detailError ? (
                  <p role="alert" className="text-rose-700">{detailError}</p>
                ) : !detail ? (
                  <p className="text-[#A0A7B4]" role="status">Loading checks…</p>
                ) : (
                  detail.checks.map((ch) => (
                    <div key={ch.id} className="flex items-center justify-between gap-2">
                      <span>{checkLabel(ch.check_name)}</span>
                      <StatChip status={resultChip(ch.result)} />
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="pt-2">
              <Link
                href={`/admin/verifications/${selectedCase.verification_type}/${selectedCase.id}`}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg bg-[#0F1B2D] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#1C2B42] transition shadow-xs"
              >
                <span>Open Full Review Workspace</span>
                <ArrowRight size={14} />
              </Link>
            </div>

            {canDecide ? (
              <div className="pt-2 border-t border-[#E5E1D8] space-y-2">
                <div className="flex gap-2">
                  <Btn
                    onClick={() => setConfirming('approve')}
                    className="flex-1"
                    icon={CheckCircle2}
                    disabled={!allChecksDone}
                    title={allChecksDone ? 'Approve this request' : 'Every check must be passed or skipped first'}
                  >
                    Quick Approve
                  </Btn>
                  <Btn destructive onClick={() => setConfirming('reject')} className="flex-1" icon={XCircle}>
                    Reject / Request Info
                  </Btn>
                </div>
                {detail && !allChecksDone && (
                  <p className="text-[11px] text-[#A0A7B4]">
                    Approval opens once every check is passed or skipped. Record check results in the full review workspace.
                  </p>
                )}
              </div>
            ) : (
              <p className="pt-2 border-t border-[#E5E1D8] text-[11px] text-[#A0A7B4]">
                Approve and reject need manager level. You can record check results in the full review workspace.
              </p>
            )}
          </div>
        </DetailDrawer>
      )}

      {confirming && selectedCase && (
        <ReasonDialog
          title={confirming === 'approve' ? `Approve ${caseId(selectedCase.id)}` : `Reject ${caseId(selectedCase.id)}`}
          description={
            confirming === 'approve'
              ? `${selectedCase.applicant_name || 'The applicant'} becomes verified for ${typeLabel(selectedCase.verification_type)}. The reason is internal and never shown to the applicant.`
              : 'The applicant is emailed that the request was not approved, with the message below. The reason stays internal.'
          }
          confirmLabel={confirming === 'approve' ? 'Approve verification' : 'Reject request'}
          destructive={confirming === 'reject'}
          messageLabel={confirming === 'reject' ? 'Message to the applicant (optional, they will see this)' : undefined}
          messagePlaceholder="What should they fix before sending it again?"
          onSubmit={submitDecision}
          onClose={() => setConfirming(null)}
        />
      )}
    </AdminShell>
  );
}

export { AdminVerificationPage };
