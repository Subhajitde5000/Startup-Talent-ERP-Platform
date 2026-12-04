'use client';

/**
 * Step 15f: disputes between two parties (users or organizations), recorded
 * by support staff (D5), worked in mediation and resolved by a manager with
 * an outcome. There is no escrow (D6): resolving records the outcome, no
 * money moves. Every value comes from /admin/disputes.
 */
import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  Scale,
  Search,
  RefreshCcw,
  CheckCircle2,
  ArrowLeft,
  ChevronRight,
  Plus,
  UserCheck,
  SlidersHorizontal,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { Card, Btn, ResponsiveTable, DetailDrawer, MetricCard, toast } from '@/components/admin-ui';
import { EmptyBlock, ErrorBlock, FieldError, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import ReasonDialog, { ActionToast, apiFieldErrors } from '../users/reason-dialog';
import { fmtCount, fmtDate, fmtDateTime } from '../users/format';
import {
  DISPUTE_CONTEXT_LABEL,
  DISPUTE_OUTCOME_LABEL,
  DISPUTE_STATUS_LABEL,
  disputeRef,
  fmtMoney,
  partyName,
} from '../moderation/format';

const PAGE_SIZE = 20;
const STATUS_CLASS = {
  open: 'bg-rose-100 text-rose-800',
  in_review: 'bg-amber-100 text-amber-800',
  awaiting_info: 'bg-blue-100 text-blue-800',
  resolved: 'bg-emerald-100 text-emerald-800',
};
const WORK_STATUSES = ['open', 'in_review', 'awaiting_info'];
const inputClass = 'h-9 w-full rounded-lg border border-[#E5E1D8] bg-white px-2.5 text-xs text-[#0F1B2D] outline-none';
const labelClass = 'text-[#A0A7B4] block text-[11px] mb-1';

function initialId() {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('id');
}

const partiesText = (d) => `${partyName(d.claimant)} vs. ${partyName(d.respondent)}`;

export default function AdminDisputesPage() {
  return (
    <RoleGuard adminLevel="support">
      <DisputesView />
    </RoleGuard>
  );
}

function DisputesView() {
  const { admin, hasPermission } = useAdminAuth();
  const canManage = hasPermission('disputes.manage');
  const canResolve = hasPermission('disputes.resolve');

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
  const [dialog, setDialog] = useState(null); // 'status' | 'resolve'
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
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
    api.admin.disputes
      .list(
        {
          status: statusFilter === 'all' ? undefined : statusFilter,
          q: searchQuery || undefined,
          limit: PAGE_SIZE,
          offset,
        },
        controller.signal,
      )
      .then(setPage)
      .catch((err) => {
        if (err?.name !== 'AbortError') setError(err?.message || 'Could not load the disputes.');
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
    api.admin.disputes
      .get(selectedId, controller.signal)
      .then(setDetail)
      .catch((err) => {
        if (err?.name !== 'AbortError') setDetailError(err?.message || 'Could not load this dispute.');
      });
    return () => controller.abort();
  }, [selectedId, reloadKey]);

  const handleRefresh = useCallback(() => {
    setReloadKey((k) => k + 1);
    toast('Disputes registry refreshed');
  }, []);

  const disputes = page?.items || [];
  const total = page?.total ?? 0;
  const counts = page?.counts;
  const kpi = (n) => (counts ? fmtCount(n) : error ? '—' : '…');

  const mine = detail?.assigned_to?.id && detail.assigned_to.id === admin?.id;
  const active = detail && detail.status !== 'resolved';

  const closeDrawer = () => {
    setSelectedId(null);
    setActionError('');
  };

  const assign = async (assigneeId) => {
    setBusy(true);
    setActionError('');
    try {
      const next = await api.admin.disputes.update(detail.id, {
        assignee_id: assigneeId,
        reason: assigneeId ? 'Taking this dispute' : 'Releasing this dispute',
      });
      setDetail(next);
      toast(assigneeId ? `Dispute ${disputeRef(next.id)} assigned to you` : `Dispute ${disputeRef(next.id)} released`);
      reload();
    } catch (err) {
      setActionError(err?.message || 'The dispute could not be assigned.');
    } finally {
      setBusy(false);
    }
  };

  const submitStatus = async ({ reason, choice }) => {
    const next = await api.admin.disputes.update(detail.id, { status: choice, reason });
    toast(`Dispute ${disputeRef(next.id)} moved to ${DISPUTE_STATUS_LABEL[next.status]}`);
    setDialog(null);
    setDetail(next);
    reload();
  };

  const submitResolve = async ({ reason, choice, applicant_message }) => {
    const next = await api.admin.disputes.resolve(detail.id, {
      outcome: choice,
      resolution: applicant_message || '',
      reason,
    });
    toast(`Dispute ${disputeRef(next.id)} resolved: ${DISPUTE_OUTCOME_LABEL[next.resolution_outcome]}`);
    setDialog(null);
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
        <span className="text-[#0F1B2D] font-medium">Platform Disputes</span>
      </div>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6 border-b border-[#E5E1D8] pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D] flex items-center gap-2">
            <Scale size={22} className="text-[#B8955A]" />
            <span>Contract Disputes Mediation Console</span>
          </h1>
          <p className="text-xs text-[#4A5568] mt-1 max-w-2xl">
            Neutral mediation of contested offers, hires, mentorships and deliverables, recorded by the support team. The platform holds no escrow: resolving records an outcome and no money moves.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Btn small secondary icon={RefreshCcw} onClick={handleRefresh} title="Sync disputes">
            Sync
          </Btn>
          {canManage && (
            <Btn small icon={Plus} onClick={() => setRecording(true)} title="Record a dispute reported to support">
              Record Dispute
            </Btn>
          )}
        </div>
      </div>

      {/* Metric Cards */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-6">
        <MetricCard label="Total Disputes Logged" value={kpi(counts?.total)} sub="All-time cases" status="live" />
        <MetricCard
          label="Active In Mediation"
          value={kpi(counts?.active)}
          sub="Open, in mediation or awaiting info"
          status={counts?.active ? 'critical' : 'live'}
        />
        <MetricCard
          label="Past Deadline"
          value={kpi(counts?.overdue)}
          sub="Active disputes past their deadline"
          status={counts?.overdue ? 'medium' : 'live'}
        />
        <MetricCard label="Resolved Cases" value={kpi(counts?.resolved)} sub="Outcome recorded" status="resolved" />
      </div>

      {/* Filters Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#E5E1D8] pb-3 mb-6">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={14} className="absolute left-2.5 top-2.5 text-[#718096]" />
            <label htmlFor="disputes-search" className="sr-only">Search disputes</label>
            <input
              id="disputes-search"
              type="text"
              value={searchInput}
              maxLength={100}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search dispute title or full dispute ID…"
              className="h-9 rounded-lg border border-[#E5E1D8] bg-white pl-8 pr-3 text-xs w-64 sm:w-80 outline-none"
            />
          </div>

          <label htmlFor="disputes-status-filter" className="sr-only">Filter by status</label>
          <select
            id="disputes-status-filter"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setOffset(0);
            }}
            className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-2.5 text-xs text-[#0F1B2D] outline-none"
          >
            <option value="all">Status: All Disputes</option>
            <option value="open">Open</option>
            <option value="in_review">In Mediation</option>
            <option value="awaiting_info">Awaiting Info</option>
            <option value="resolved">Resolved</option>
          </select>
        </div>

        <span className="text-xs text-[#718096]">
          Showing {fmtCount(disputes.length)} of {fmtCount(total)} disputes
        </span>
      </div>

      {/* Main Table */}
      {loading && !page ? (
        <LoadingBlock label="Loading disputes" />
      ) : error ? (
        <ErrorBlock title="Could not load the disputes" message={error} onRetry={reload} />
      ) : disputes.length === 0 ? (
        <EmptyBlock
          title={searchQuery || statusFilter !== 'all' ? 'No disputes match these filters' : 'No disputes recorded yet'}
          hint={
            searchQuery || statusFilter !== 'all'
              ? 'Search matches the dispute title or a full dispute id.'
              : 'Support staff record disputes reported to them (for example an unpaid mentorship or a withdrawn offer) with Record Dispute.'
          }
        />
      ) : (
      <Card title="Disputes Arbitration Registry" titleIcon={Scale} padded={false}>
        <ResponsiveTable>
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                {['Dispute ID', 'Subject / Contract Milestone', 'Contesting Parties', 'Disputed Amount', 'Status', 'Outcome', 'Deadline', 'Action'].map((h) => (
                  <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {disputes.map((d) => (
                <tr
                  key={d.id}
                  onClick={() => setSelectedId(d.id)}
                  className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] cursor-pointer transition"
                >
                  <td className="p-3 font-mono font-medium text-[#0F1B2D] whitespace-nowrap" title={d.id}>{disputeRef(d.id)}</td>
                  <td className="p-3 font-semibold text-[#0F1B2D] max-w-xs truncate" title={d.title}>
                    {d.title}
                    {d.context && (
                      <span className="block font-normal text-[11px] text-[#718096] truncate">
                        {DISPUTE_CONTEXT_LABEL[d.context.type]}{d.context.label ? `: ${d.context.label}` : ''}
                      </span>
                    )}
                  </td>
                  <td className="p-3 text-[#4A5568] max-w-xs truncate" title={partiesText(d)}>
                    {partiesText(d)}
                  </td>
                  <td className="p-3 font-mono font-bold text-[#0F1B2D] whitespace-nowrap">{fmtMoney(d.amount, d.currency)}</td>
                  <td className="p-3 whitespace-nowrap">
                    <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${STATUS_CLASS[d.status] || 'bg-slate-100 text-slate-700'}`}>
                      {DISPUTE_STATUS_LABEL[d.status] || d.status}
                    </span>
                  </td>
                  <td className="p-3 whitespace-nowrap text-[11px] text-[#718096]">
                    {d.resolution_outcome ? DISPUTE_OUTCOME_LABEL[d.resolution_outcome] : '—'}
                  </td>
                  <td className={`p-3 whitespace-nowrap ${d.overdue ? 'text-rose-700 font-medium' : 'text-[#718096]'}`}>
                    {d.deadline ? `${fmtDate(d.deadline)}${d.overdue ? ' (overdue)' : ''}` : '—'}
                  </td>
                  <td className="p-3 whitespace-nowrap">
                    <span className="text-xs font-medium text-[#B8955A] hover:underline flex items-center gap-1">
                      Mediate <ChevronRight size={13} />
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </ResponsiveTable>
        <div className="flex items-center justify-between gap-3 border-t border-[#E5E1D8] px-3 py-2.5 text-[11px] text-[#4A5568]">
          <span>
            Showing {fmtCount(offset + 1)}–{fmtCount(offset + disputes.length)} of {fmtCount(total)}
          </span>
          <div className="flex gap-2">
            <Btn small secondary disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
              Previous
            </Btn>
            <Btn small secondary disabled={loading || offset + disputes.length >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>
              Next
            </Btn>
          </div>
        </div>
      </Card>
      )}

      {/* Drawer */}
      {selectedId && !dialog && (
        <DetailDrawer open onClose={closeDrawer} title={`Dispute: ${disputeRef(selectedId)}`}>
          {detailError ? (
            <ErrorBlock title="Could not load this dispute" message={detailError} onRetry={reload} />
          ) : !detail ? (
            <LoadingBlock label="Loading the dispute" rows={3} />
          ) : (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-sm text-[#0F1B2D]">{detail.title}</span>
                <span className="font-mono font-bold text-base text-emerald-800 whitespace-nowrap">{fmtMoney(detail.amount, detail.currency)}</span>
              </div>
              <div className="text-[11px] text-[#4A5568]">
                Claimant: <strong>{partyName(detail.claimant)}</strong>{detail.claimant?.email ? ` (${detail.claimant.email})` : ''} • Respondent: <strong>{partyName(detail.respondent)}</strong>{detail.respondent?.email ? ` (${detail.respondent.email})` : ''}
              </div>
              <div className="text-[11px] text-[#4A5568]">
                Status: <strong>{DISPUTE_STATUS_LABEL[detail.status]}</strong> • Assigned: <strong>{detail.assigned_to?.display_name || 'Unassigned'}</strong> • Deadline: <strong className={detail.overdue ? 'text-rose-700' : undefined}>{detail.deadline ? fmtDate(detail.deadline) : 'None'}</strong>
              </div>
              {detail.context && (
                <div className="text-[11px] text-[#4A5568]">
                  About: <strong>{DISPUTE_CONTEXT_LABEL[detail.context.type]}</strong>{detail.context.label ? ` · ${detail.context.label}` : ''}
                </div>
              )}
              <div className="text-[11px] text-[#718096]">
                Recorded by {detail.created_by?.display_name || 'a former staff member'} on {fmtDateTime(detail.created_at)}
              </div>
            </div>

            <div>
              <span className="text-[#A0A7B4] block text-[11px] mb-1">Contested Deliverable Statement</span>
              <p className="p-3 rounded-xl border border-[#E5E1D8] bg-white text-[#4A5568] leading-relaxed whitespace-pre-line">
                {detail.details || 'No details recorded.'}
              </p>
            </div>

            {detail.status === 'resolved' ? (
              <div className="p-3 rounded-xl border border-emerald-200 bg-emerald-50/60 text-emerald-900 space-y-1">
                <span className="font-bold block">
                  Resolved: {DISPUTE_OUTCOME_LABEL[detail.resolution_outcome]} — {detail.resolved_by?.display_name || 'a former staff member'}, {fmtDateTime(detail.resolved_at)}
                </span>
                <p className="whitespace-pre-line">{detail.resolution}</p>
              </div>
            ) : (
              <div className="p-3 rounded-xl border border-blue-200 bg-blue-50/50 text-blue-900 space-y-1">
                <span className="font-bold block">Settlement Options</span>
                <p className="text-xs">
                  A manager records the outcome: claimant favoured, respondent favoured, a split decision, or withdrawn. The platform holds no funds, so no money is released or refunded here.
                </p>
              </div>
            )}

            {actionError && <p role="alert" className="text-[11px] text-rose-700">{actionError}</p>}

            {active && (
              <div className="flex flex-col gap-2 pt-2 border-t border-[#E5E1D8]">
                {canManage && (
                  <div className="flex gap-2">
                    {mine ? (
                      <Btn small secondary icon={UserCheck} disabled={busy} onClick={() => assign(null)}>
                        Release Dispute
                      </Btn>
                    ) : !detail.assigned_to || canResolve ? (
                      <Btn small secondary icon={UserCheck} disabled={busy} onClick={() => assign(admin?.id)}>
                        Assign to me
                      </Btn>
                    ) : null}
                    <Btn small secondary icon={SlidersHorizontal} onClick={() => setDialog('status')}>
                      Update Status
                    </Btn>
                  </div>
                )}
                <Btn
                  onClick={() => setDialog('resolve')}
                  disabled={!canResolve}
                  className="w-full justify-center"
                  icon={CheckCircle2}
                  title={canResolve ? undefined : 'Needs manager level'}
                >
                  Resolve Dispute
                </Btn>
                {!canResolve && <p className="text-[11px] text-[#718096]">Resolving a dispute needs manager level.</p>}
              </div>
            )}
          </div>
          )}
        </DetailDrawer>
      )}

      {dialog === 'status' && detail && (
        <ReasonDialog
          title={`Update ${disputeRef(detail.id)}`}
          description="Move the dispute through mediation. Resolving is a separate, manager-only step."
          confirmLabel="Update Status"
          choiceLabel="Status"
          choiceField="status"
          choices={WORK_STATUSES.filter((s) => s !== detail.status).map((s) => ({ value: s, label: DISPUTE_STATUS_LABEL[s] }))}
          onSubmit={submitStatus}
          onClose={() => setDialog(null)}
        />
      )}

      {dialog === 'resolve' && detail && (
        <ReasonDialog
          title={`Resolve ${disputeRef(detail.id)}`}
          description={`${partiesText(detail)}. The outcome is final; no money moves on the platform.`}
          confirmLabel="Record Outcome"
          choiceLabel="Outcome"
          choiceField="outcome"
          choices={Object.entries(DISPUTE_OUTCOME_LABEL).map(([value, label]) => ({ value, label }))}
          messageLabel="Resolution (what was agreed)"
          messagePlaceholder="Summarise the settlement the parties agreed to…"
          messageField="resolution"
          messageMaxLength={4000}
          messageRequired
          onSubmit={submitResolve}
          onClose={() => setDialog(null)}
        />
      )}

      {recording && (
        <RecordDisputeDrawer
          onClose={() => setRecording(false)}
          onCreated={(created) => {
            setRecording(false);
            toast(`Dispute ${disputeRef(created.id)} recorded`);
            reload();
            setSelectedId(created.id);
          }}
        />
      )}
    </AdminShell>
  );
}

/** One side of a dispute: a user or an organization, picked by search. */
function PartyPicker({ label, value, onChange, error }) {
  const [type, setType] = useState(value?.type || 'organization');
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [searchError, setSearchError] = useState('');

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) {
      setResults([]);
      return undefined;
    }
    const controller = new AbortController();
    const t = setTimeout(() => {
      setSearchError('');
      const call =
        type === 'user'
          ? api.admin.users.list({ q: term, limit: 5 }, controller.signal).then((p) =>
              p.items.map((u) => ({ id: u.id, label: `${u.display_name} (${u.email})` })),
            )
          : api.admin.organizations.list({ q: term, limit: 5 }, controller.signal).then((p) =>
              p.items.map((o) => ({ id: o.id, label: `${o.name} (${o.type})` })),
            );
      call.then(setResults).catch((err) => {
        if (err?.name !== 'AbortError') setSearchError(err?.message || 'Search failed.');
      });
    }, 300);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [q, type]);

  return (
    <fieldset className="space-y-1.5">
      <legend className={labelClass}>{label}</legend>
      {value ? (
        <div className="flex items-center justify-between rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] px-2.5 py-2">
          <span className="text-[#0F1B2D]">{value.label}</span>
          <button type="button" className="text-[11px] text-[#B8955A] hover:underline" onClick={() => onChange(null)}>
            Change
          </button>
        </div>
      ) : (
        <>
          <div className="flex gap-2">
            <select
              aria-label={`${label} type`}
              value={type}
              onChange={(e) => {
                setType(e.target.value);
                setResults([]);
              }}
              className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-2 text-xs"
            >
              <option value="organization">Organization</option>
              <option value="user">User</option>
            </select>
            <input
              type="text"
              aria-label={`Search ${label.toLowerCase()}`}
              value={q}
              maxLength={100}
              onChange={(e) => setQ(e.target.value)}
              placeholder={type === 'user' ? 'Search name or email…' : 'Search organization name…'}
              className={inputClass}
            />
          </div>
          {searchError && <p className="text-[11px] text-rose-700">{searchError}</p>}
          {results.length > 0 && (
            <ul className="rounded-lg border border-[#E5E1D8] bg-white divide-y divide-[#E5E1D8]">
              {results.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    className="w-full text-left px-2.5 py-1.5 hover:bg-[#FAF8F4]"
                    onClick={() => onChange({ type, id: r.id, label: r.label })}
                  >
                    {r.label}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      <FieldError>{error}</FieldError>
    </fieldset>
  );
}

function RecordDisputeDrawer({ onClose, onCreated }) {
  const [title, setTitle] = useState('');
  const [claimant, setClaimant] = useState(null);
  const [respondent, setRespondent] = useState(null);
  const [contextType, setContextType] = useState('');
  const [contextId, setContextId] = useState('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState('INR');
  const [deadline, setDeadline] = useState('');
  const [details, setDetails] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setErrors({});
    setFormError('');
    const local = {};
    if (!claimant) local['claimant.id'] = 'Pick the claimant.';
    if (!respondent) local['respondent.id'] = 'Pick the respondent.';
    if (Object.keys(local).length) {
      setErrors(local);
      return;
    }
    setSaving(true);
    try {
      const created = await api.admin.disputes.create({
        title,
        claimant: { type: claimant.type, id: claimant.id },
        respondent: { type: respondent.type, id: respondent.id },
        context_type: contextType || null,
        context_id: contextType ? contextId.trim() || null : null,
        amount: amount.trim() ? amount.trim() : null,
        currency: currency.trim().toUpperCase(),
        deadline: deadline || null,
        details: details.trim() || null,
        reason,
      });
      onCreated(created);
    } catch (err) {
      const fields = apiFieldErrors(err);
      setErrors(fields);
      // Errors without a matching input (e.g. "the two sides must differ") show above the buttons.
      const shown = Object.keys(fields).some((k) => FORM_FIELDS.includes(k));
      setFormError(shown ? '' : bodyError(err) || err?.message || 'The dispute could not be recorded.');
      setSaving(false);
    }
  };

  return (
    <DetailDrawer open onClose={saving ? () => {} : onClose} title="Record a dispute">
      <form onSubmit={submit} className="space-y-4 text-xs">
        <p className="text-[#4A5568] leading-relaxed">
          Record a disagreement reported to support. If it is about an offer, hire, mentorship or deliverable, the two parties must be the two sides of it.
        </p>
        <div>
          <label htmlFor="dispute-title" className={labelClass}>Title</label>
          <input id="dispute-title" className={inputClass} value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} aria-invalid={Boolean(errors.title)} />
          <FieldError>{errors.title}</FieldError>
        </div>
        <PartyPicker label="Claimant" value={claimant} onChange={setClaimant} error={errors['claimant.id'] || errors['claimant.type'] || errors.claimant} />
        <PartyPicker label="Respondent" value={respondent} onChange={setRespondent} error={errors['respondent.id'] || errors['respondent.type'] || errors.respondent} />
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="dispute-context-type" className={labelClass}>About (optional)</label>
            <select id="dispute-context-type" className={inputClass} value={contextType} onChange={(e) => setContextType(e.target.value)}>
              <option value="">Nothing specific</option>
              {Object.entries(DISPUTE_CONTEXT_LABEL).map(([value, text]) => (
                <option key={value} value={value}>{text}</option>
              ))}
            </select>
            <FieldError>{errors.context_type}</FieldError>
          </div>
          <div>
            <label htmlFor="dispute-context-id" className={labelClass}>Its ID</label>
            <input id="dispute-context-id" className={inputClass} value={contextId} disabled={!contextType} onChange={(e) => setContextId(e.target.value)} placeholder="Full ID" aria-invalid={Boolean(errors.context_id)} />
            <FieldError>{errors.context_id}</FieldError>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div className="col-span-2">
            <label htmlFor="dispute-amount" className={labelClass}>Amount in dispute (optional)</label>
            <input id="dispute-amount" className={inputClass} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="85000" aria-invalid={Boolean(errors.amount)} />
            <FieldError>{errors.amount}</FieldError>
          </div>
          <div>
            <label htmlFor="dispute-currency" className={labelClass}>Currency</label>
            <input id="dispute-currency" className={inputClass} value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value)} aria-invalid={Boolean(errors.currency)} />
            <FieldError>{errors.currency}</FieldError>
          </div>
        </div>
        <div>
          <label htmlFor="dispute-deadline" className={labelClass}>Deadline (optional)</label>
          <input id="dispute-deadline" type="date" className={inputClass} value={deadline} onChange={(e) => setDeadline(e.target.value)} aria-invalid={Boolean(errors.deadline)} />
          <FieldError>{errors.deadline}</FieldError>
        </div>
        <div>
          <label htmlFor="dispute-details" className={labelClass}>Details</label>
          <textarea id="dispute-details" rows={4} maxLength={4000} className="w-full rounded-lg border border-[#E5E1D8] bg-white p-2.5 text-xs outline-none" value={details} onChange={(e) => setDetails(e.target.value)} aria-invalid={Boolean(errors.details)} />
          <FieldError>{errors.details}</FieldError>
        </div>
        <div>
          <label htmlFor="dispute-reason" className={labelClass}>Reason (recorded in the audit log)</label>
          <textarea id="dispute-reason" rows={2} maxLength={500} className="w-full rounded-lg border border-[#E5E1D8] bg-white p-2.5 text-xs outline-none" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Reported by email to support (3–500 characters)" aria-invalid={Boolean(errors.reason)} />
          <FieldError>{errors.reason}</FieldError>
        </div>
        {formError && <p role="alert" className="text-[11px] text-rose-700">{formError}</p>}
        <div className="flex gap-2 pt-2">
          <Btn type="submit" disabled={saving} className="flex-1">{saving ? 'Saving…' : 'Record Dispute'}</Btn>
          <Btn secondary onClick={onClose} disabled={saving}>Cancel</Btn>
        </div>
      </form>
    </DetailDrawer>
  );
}

/** A model-level 422 (loc ["body"], e.g. "the two sides must differ") as plain text. */
function bodyError(err) {
  const d = Array.isArray(err?.details)
    ? err.details.find((x) => Array.isArray(x.loc) && x.loc.every((p) => p === 'body'))
    : null;
  return d?.msg ? String(d.msg).replace(/^Value error, /, '') : '';
}

const FORM_FIELDS = [
  'title',
  'claimant',
  'claimant.id',
  'claimant.type',
  'respondent',
  'respondent.id',
  'respondent.type',
  'context_type',
  'context_id',
  'amount',
  'currency',
  'deadline',
  'details',
  'reason',
];
