'use client';

/**
 * Step 15f: appeals of moderation decisions. Support staff read appeals and
 * take or drop them; managers uphold or overturn (an overturn restores what
 * the decision changed). Every value comes from /admin/appeals.
 */
import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  RotateCcw,
  Search,
  RefreshCcw,
  CheckCircle2,
  XCircle,
  ArrowLeft,
  ChevronRight,
  ExternalLink,
  UserCheck,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { Card, Btn, ResponsiveTable, DetailDrawer, MetricCard, toast } from '@/components/admin-ui';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import ReasonDialog, { ActionToast } from '../users/reason-dialog';
import { fmtCount, fmtDateTime } from '../users/format';
import {
  ACTION_LABEL,
  APPEAL_STATE_LABEL,
  ago,
  appealRef,
  appealState,
  caseRef,
  subjectText,
} from '../moderation/format';

const PAGE_SIZE = 20;

/** Status filter: open / in_review are statuses, overturned / upheld are outcomes. */
const FILTER_QUERY = {
  all: {},
  submitted: { status: 'open' },
  in_review: { status: 'in_review' },
  overturned: { outcome: 'overturned' },
  upheld: { outcome: 'upheld' },
};

const STATE_CLASS = {
  overturned: 'bg-emerald-100 text-emerald-800',
  upheld: 'bg-rose-100 text-rose-800',
  in_review: 'bg-blue-100 text-blue-800',
  submitted: 'bg-slate-100 text-slate-700',
};

/** What an overturn changed, from the server's `reversal` record. */
function reversalText(rev) {
  if (!rev) return null;
  if (rev.user_restored) return 'The account was restored.';
  if (rev.org_restored) return 'The organization was restored.';
  if (rev.job_reopened) return `The job was reopened (${String(rev.job_status_after || '').replace(/_/g, ' ')}).`;
  if (rev.review_restored) return 'The review is visible again.';
  if (rev.warning_overturned) return 'The warning was withdrawn.';
  if (rev.user_status || rev.org_status || rev.job_status) {
    return `Nothing was changed: the subject is now ${String(rev.user_status || rev.org_status || rev.job_status).replace(/_/g, ' ')}.`;
  }
  return 'Nothing could be reversed.';
}

/** Opens `?id=` from the moderation overview's links once the page loads. */
function initialId() {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('id');
}

export default function AdminAppealsPage() {
  return (
    <RoleGuard adminLevel="support">
      <AppealsView />
    </RoleGuard>
  );
}

function AppealsView() {
  const { admin, hasPermission } = useAdminAuth();
  const canManage = hasPermission('appeals.manage');
  const canDecide = hasPermission('appeals.decide');

  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [offset, setOffset] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [page, setPage] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [selectedId, setSelectedId] = useState(initialId);
  const [detail, setDetail] = useState(null);
  const [detailError, setDetailError] = useState('');
  const [deciding, setDeciding] = useState(null); // 'overturned' | 'upheld'
  const [assigning, setAssigning] = useState(false);
  const [actionError, setActionError] = useState('');

  const reload = () => setReloadKey((k) => k + 1);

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
    api.admin.appeals
      .list(
        { ...FILTER_QUERY[statusFilter], q: searchQuery || undefined, limit: PAGE_SIZE, offset },
        controller.signal,
      )
      .then(setPage)
      .catch((err) => {
        if (err?.name !== 'AbortError') setError(err?.message || 'Could not load the appeals.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [statusFilter, searchQuery, offset, reloadKey]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return undefined;
    }
    const controller = new AbortController();
    setDetailError('');
    api.admin.appeals
      .get(selectedId, controller.signal)
      .then(setDetail)
      .catch((err) => {
        if (err?.name !== 'AbortError') setDetailError(err?.message || 'Could not load this appeal.');
      });
    return () => controller.abort();
  }, [selectedId, reloadKey]);

  const handleRefresh = useCallback(() => {
    setReloadKey((k) => k + 1);
    toast('Appeals registry refreshed');
  }, []);

  const appeals = page?.items || [];
  const total = page?.total ?? 0;
  const counts = page?.counts;
  const kpi = (n) => (counts ? fmtCount(n) : error ? '—' : '…');

  const closeDrawer = () => {
    setSelectedId(null);
    setActionError('');
  };

  const mine = detail?.assigned_to?.id && detail.assigned_to.id === admin?.id;
  const open = detail && detail.status !== 'resolved';

  const assign = async (assigneeId) => {
    setAssigning(true);
    setActionError('');
    try {
      const next = await api.admin.appeals.assign(detail.id, { assignee_id: assigneeId });
      setDetail(next);
      toast(assigneeId ? `Appeal ${appealRef(next.id)} assigned to you` : `Appeal ${appealRef(next.id)} released`);
      reload();
    } catch (err) {
      setActionError(err?.message || 'The appeal could not be assigned.');
    } finally {
      setAssigning(false);
    }
  };

  const submitDecision = async ({ reason, applicant_message }) => {
    const next = await api.admin.appeals.decide(detail.id, {
      outcome: deciding,
      reason,
      decision_note: applicant_message || null,
    });
    toast(
      deciding === 'overturned'
        ? `Appeal ${appealRef(next.id)} overturned. ${reversalText(next.reversal) || ''}`
        : `Appeal ${appealRef(next.id)} upheld. The decision stands.`,
    );
    setDeciding(null);
    setDetail(next);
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
        <span className="text-[#0F1B2D] font-medium">Appeals & Re-reviews</span>
      </div>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6 border-b border-[#E5E1D8] pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D] flex items-center gap-2">
            <RotateCcw size={22} className="text-[#B8955A]" />
            <span>Appeals & Re-reviews Console</span>
          </h1>
          <p className="text-xs text-[#4A5568] mt-1 max-w-2xl">
            Appeals of moderation decisions (warnings, take-downs and suspensions) from the affected users, review authors and organization owners. One appeal per decision, within 30 days.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Btn small secondary icon={RefreshCcw} onClick={handleRefresh} title="Sync appeals">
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
        <MetricCard label="Total Appeals" value={kpi(counts?.total)} sub="All time registry" status="live" />
        <MetricCard
          label="Pending Review"
          value={kpi(counts?.pending)}
          sub="Submitted or in review"
          status={counts?.pending ? 'critical' : 'live'}
        />
        <MetricCard label="Reinstated (Overturned)" value={kpi(counts?.overturned)} sub="Decision reversed" status="resolved" />
        <MetricCard label="Rejected (Upheld)" value={kpi(counts?.upheld)} sub="Decision maintained" status="medium" />
      </div>

      {/* Filters Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#E5E1D8] pb-3 mb-6">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={14} className="absolute left-2.5 top-2.5 text-[#718096]" />
            <label htmlFor="appeals-search" className="sr-only">Search appeals</label>
            <input
              id="appeals-search"
              type="text"
              value={searchInput}
              maxLength={100}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search appellant, organization, subject or full ID…"
              className="h-9 rounded-lg border border-[#E5E1D8] bg-white pl-8 pr-3 text-xs w-64 sm:w-72 outline-none"
            />
          </div>

          <label htmlFor="appeals-status-filter" className="sr-only">Filter by status</label>
          <select
            id="appeals-status-filter"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setOffset(0);
            }}
            className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-2.5 text-xs text-[#0F1B2D] outline-none"
          >
            <option value="all">Status: All Appeals</option>
            <option value="submitted">Submitted</option>
            <option value="in_review">In Review</option>
            <option value="overturned">Overturned (Reinstated)</option>
            <option value="upheld">Upheld (Rejected)</option>
          </select>
        </div>

        <span className="text-xs text-[#718096]">
          Showing {fmtCount(appeals.length)} of {fmtCount(total)} appeals
        </span>
      </div>

      {/* Main Table */}
      {loading && !page ? (
        <LoadingBlock label="Loading appeals" />
      ) : error ? (
        <ErrorBlock title="Could not load the appeals" message={error} onRetry={reload} />
      ) : appeals.length === 0 ? (
        <EmptyBlock
          title={searchQuery || statusFilter !== 'all' ? 'No appeals match these filters' : 'No appeals yet'}
          hint={
            searchQuery || statusFilter !== 'all'
              ? 'Search matches the appellant, organization or subject name, or a full appeal / case id.'
              : 'Appeals appear here when someone appeals a warning, take-down or suspension.'
          }
        />
      ) : (
      <Card title="Appeals Master Queue" titleIcon={RotateCcw} padded={false}>
        <ResponsiveTable>
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                {['Appeal ID', 'Appellant Account / Entity', 'Original Penalty / Decision', 'Priority', 'Status', 'Assigned Specialist', 'Submitted', 'Action'].map((h) => (
                  <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {appeals.map((a) => {
                const state = appealState(a);
                const who = appellantText(a);
                const decision = `${ACTION_LABEL[a.original_decision] || a.original_decision} · ${subjectText(a.subject)}`;
                return (
                <tr
                  key={a.id}
                  onClick={() => setSelectedId(a.id)}
                  className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] cursor-pointer transition"
                >
                  <td className="p-3 font-mono font-medium text-[#0F1B2D] whitespace-nowrap" title={a.id}>{appealRef(a.id)}</td>
                  <td className="p-3 font-semibold text-[#0F1B2D] max-w-xs truncate" title={who}>
                    {who}
                  </td>
                  <td className="p-3 text-[#4A5568] max-w-xs truncate" title={decision}>
                    {decision}
                  </td>
                  <td className="p-3 whitespace-nowrap">
                    <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                      a.priority === 'urgent' || a.priority === 'critical' ? 'bg-rose-100 text-rose-800' :
                      a.priority === 'high' ? 'bg-amber-100 text-amber-800' :
                      'bg-slate-100 text-slate-700'
                    }`}>
                      {a.priority}
                    </span>
                  </td>
                  <td className="p-3 whitespace-nowrap">
                    <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${STATE_CLASS[state]}`}>
                      {APPEAL_STATE_LABEL[state]}
                    </span>
                  </td>
                  <td className="p-3 text-[#718096] whitespace-nowrap">{a.assigned_to?.display_name || 'Unassigned'}</td>
                  <td className="p-3 text-[#718096] whitespace-nowrap" title={fmtDateTime(a.created_at)}>{ago(a.created_at)}</td>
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
            Showing {fmtCount(offset + 1)}–{fmtCount(offset + appeals.length)} of {fmtCount(total)}
          </span>
          <div className="flex gap-2">
            <Btn small secondary disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
              Previous
            </Btn>
            <Btn small secondary disabled={loading || offset + appeals.length >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>
              Next
            </Btn>
          </div>
        </div>
      </Card>
      )}

      {/* Drawer */}
      {selectedId && !deciding && (
        <DetailDrawer open onClose={closeDrawer} title={`Appeal: ${appealRef(selectedId)}`}>
          {detailError ? (
            <ErrorBlock title="Could not load this appeal" message={detailError} onRetry={reload} />
          ) : !detail ? (
            <LoadingBlock label="Loading the appeal" rows={3} />
          ) : (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-sm text-[#0F1B2D]">{appellantText(detail)}</span>
                <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${STATE_CLASS[appealState(detail)]}`}>
                  {APPEAL_STATE_LABEL[appealState(detail)]}
                </span>
              </div>
              <div className="text-[11px] text-[#4A5568]">
                Assigned Specialist: <strong>{detail.assigned_to?.display_name || 'Unassigned'}</strong> • Submitted: <strong>{fmtDateTime(detail.created_at)}</strong> • Priority: <strong>{detail.priority}</strong>
              </div>
              {detail.appellant?.email && (
                <div className="text-[11px] text-[#4A5568] font-mono">{detail.appellant.email}</div>
              )}
              {detail.recorded_by && (
                <div className="text-[11px] text-[#718096]">Recorded by {detail.recorded_by.display_name} (received outside the product)</div>
              )}
            </div>

            <div>
              <span className="text-[#A0A7B4] block text-[11px] mb-1">Original Sanction Decision</span>
              <div className="p-3 rounded-xl border border-rose-200 bg-rose-50/50 text-rose-900 space-y-1">
                <p className="font-medium">
                  {ACTION_LABEL[detail.original_decision] || detail.original_decision} · {subjectText(detail.subject)}
                </p>
                {detail.case_resolution_note && <p className="text-[11px] whitespace-pre-line">{detail.case_resolution_note}</p>}
                <p className="text-[11px] text-rose-800">
                  Decided by {detail.case_resolved_by?.display_name || 'a former staff member'} on {fmtDateTime(detail.case?.resolved_at)}.{' '}
                  <Link href={`/admin/moderation/${detail.case_id}`} className="underline inline-flex items-center gap-0.5">
                    Case {caseRef(detail.case_id)} <ExternalLink size={11} />
                  </Link>
                </p>
              </div>
            </div>

            <div>
              <span className="text-[#A0A7B4] block text-[11px] mb-1">Appellant Rebuttal Statement</span>
              <p className="p-3 rounded-xl border border-[#E5E1D8] bg-white text-[#4A5568] leading-relaxed whitespace-pre-line">
                {detail.reason}
              </p>
            </div>

            {detail.status === 'resolved' && (
              <div className={`p-3 rounded-xl border space-y-1 ${detail.outcome === 'overturned' ? 'border-emerald-200 bg-emerald-50/60 text-emerald-900' : 'border-[#E5E1D8] bg-[#FAF8F4] text-[#0F1B2D]'}`}>
                <span className="font-bold block">
                  {detail.outcome === 'overturned' ? 'Overturned' : 'Upheld'} by {detail.decided_by?.display_name || 'a former staff member'} on {fmtDateTime(detail.decided_at)}
                </span>
                {detail.outcome === 'overturned' && <p>{reversalText(detail.reversal)}</p>}
                {detail.decision_note && <p className="whitespace-pre-line">Note to the appellant: {detail.decision_note}</p>}
              </div>
            )}

            {actionError && <p role="alert" className="text-[11px] text-rose-700">{actionError}</p>}

            {open && (
              <>
                {canManage && (
                  <div className="flex gap-2">
                    {mine ? (
                      <Btn small secondary icon={UserCheck} disabled={assigning} onClick={() => assign(null)}>
                        Release Appeal
                      </Btn>
                    ) : !detail.assigned_to || canDecide ? (
                      <Btn small secondary icon={UserCheck} disabled={assigning} onClick={() => assign(admin?.id)}>
                        Assign to me
                      </Btn>
                    ) : null}
                  </div>
                )}
                <div className="flex gap-2 pt-2 border-t border-[#E5E1D8]">
                  <Btn
                    onClick={() => setDeciding('overturned')}
                    disabled={!canDecide}
                    className="flex-1"
                    icon={CheckCircle2}
                    title={canDecide ? undefined : 'Needs manager level'}
                  >
                    Approve & Reinstate
                  </Btn>
                  <Btn
                    destructive
                    onClick={() => setDeciding('upheld')}
                    disabled={!canDecide}
                    className="flex-1"
                    icon={XCircle}
                    title={canDecide ? undefined : 'Needs manager level'}
                  >
                    Reject Appeal
                  </Btn>
                </div>
                {!canDecide && (
                  <p className="text-[11px] text-[#718096]">Deciding an appeal needs manager level. The manager who made the original decision cannot decide its appeal.</p>
                )}
              </>
            )}
          </div>
          )}
        </DetailDrawer>
      )}

      {deciding && detail && (
        <ReasonDialog
          title={deciding === 'overturned' ? `Overturn ${appealRef(detail.id)}` : `Uphold ${appealRef(detail.id)}`}
          description={
            deciding === 'overturned'
              ? `The original decision (${(ACTION_LABEL[detail.original_decision] || detail.original_decision).toLowerCase()}) is reversed: a suspended account or organization is restored, a removed job is reopened, a hidden review is shown again. The case keeps its history.`
              : 'The original decision stays in place. The appellant sees the outcome and your note in their decisions list.'
          }
          confirmLabel={deciding === 'overturned' ? 'Overturn & Reinstate' : 'Uphold Decision'}
          destructive={deciding === 'upheld'}
          messageLabel="Note to the appellant (optional, shown to them)"
          messagePlaceholder="Explain the outcome in plain words…"
          messageField="decision_note"
          messageMaxLength={4000}
          onSubmit={submitDecision}
          onClose={() => setDeciding(null)}
        />
      )}
    </AdminShell>
  );
}

/** "Vikram Malhotra (DevSpark Studio)" from the appellant and organization. */
function appellantText(a) {
  const person = a.appellant?.display_name || (a.appellant ? a.appellant.email : null);
  const org = a.organization?.name;
  if (person && org) return `${person} (${org})`;
  return person || org || 'Deleted account';
}
