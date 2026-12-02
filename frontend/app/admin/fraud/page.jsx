'use client';

/**
 * Step 15g: fraud detections. Detections are recorded by the platform's
 * checks; support staff review them: "confirmed" opens (or joins) a fraud
 * moderation case for the target, "false positive" closes the detection.
 * Every value comes from /admin/fraud-detections.
 */
import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  Zap,
  Search,
  RefreshCcw,
  CheckCircle2,
  ArrowLeft,
  ChevronRight,
  ExternalLink,
  Lock,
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
  DETECTION_STATE_LABEL,
  ago,
  caseRef,
  detectionState,
  fraudRef,
  policyActionLabel,
  targetLabel,
  threatLabel,
} from '../moderation/format';

const PAGE_SIZE = 20;
const HIGH_RISK = 80;

const STATE_CLASS = {
  open: 'bg-rose-100 text-rose-800',
  in_review: 'bg-amber-100 text-amber-800',
  confirmed: 'bg-rose-100 text-rose-800',
  false_positive: 'bg-emerald-100 text-emerald-800',
};

const scoreClass = (score) =>
  score >= HIGH_RISK ? 'bg-rose-100 text-rose-800' : score >= 50 ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-700';

/** "Job · Senior Engineer at Acme" for the detection's target. */
function targetText(d) {
  if (!d.target) return d.target_label || 'No linked target';
  const kind = targetLabel(d.target.type);
  return `${kind} · ${d.target.label || d.target_label || d.target.id.slice(0, 8)}`;
}

function initialId() {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('id');
}

export default function AdminFraudMonitoringPage() {
  return (
    <RoleGuard adminLevel="support">
      <FraudView />
    </RoleGuard>
  );
}

function FraudView() {
  const { hasPermission } = useAdminAuth();
  const canReview = hasPermission('fraud.review');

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
  const [reviewing, setReviewing] = useState(null); // 'confirmed' | 'false_positive'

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
    const filter =
      statusFilter === 'all'
        ? {}
        : statusFilter === 'high_risk'
        ? { open_only: true, min_score: HIGH_RISK }
        : { status: statusFilter };
    api.admin.fraud
      .list({ ...filter, q: searchQuery || undefined, sort: 'risk_desc', limit: PAGE_SIZE, offset }, controller.signal)
      .then(setPage)
      .catch((err) => {
        if (err?.name !== 'AbortError') setError(err?.message || 'Could not load the fraud detections.');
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
    api.admin.fraud
      .get(selectedId, controller.signal)
      .then(setDetail)
      .catch((err) => {
        if (err?.name !== 'AbortError') setDetailError(err?.message || 'Could not load this detection.');
      });
    return () => controller.abort();
  }, [selectedId, reloadKey]);

  const handleRefresh = useCallback(() => {
    setReloadKey((k) => k + 1);
    toast('Fraud detections refreshed');
  }, []);

  const detections = page?.items || [];
  const total = page?.total ?? 0;
  const counts = page?.counts;
  const kpi = (n) => (counts ? fmtCount(n) : error ? '—' : '…');

  const submitReview = async ({ reason, applicant_message }) => {
    const next = await api.admin.fraud.review(detail.id, {
      outcome: reviewing,
      reason,
      note: applicant_message || null,
    });
    toast(
      reviewing === 'confirmed'
        ? `Detection ${fraudRef(next.id)} confirmed${next.case_id ? `; fraud case ${caseRef(next.case_id)} opened` : ''}`
        : `Detection ${fraudRef(next.id)} closed as a false positive`,
    );
    setReviewing(null);
    setDetail(next);
    reload();
  };

  const open = detail && detail.status !== 'resolved';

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
        <span className="text-[#0F1B2D] font-medium">Automated Fraud Telemetry</span>
      </div>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6 border-b border-[#E5E1D8] pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D] flex items-center gap-2">
            <Zap size={22} className="text-[#B8955A]" />
            <span>Automated Fraud & Threat Telemetry Console</span>
          </h1>
          <p className="text-xs text-[#4A5568] mt-1 max-w-2xl">
            Detections recorded by the platform&apos;s checks, ranked by risk score. Confirming one opens a fraud case in the moderation queue; a false positive just closes it.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Btn small secondary icon={RefreshCcw} onClick={handleRefresh} title="Sync telemetry">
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
        <MetricCard
          label="Open Detections"
          value={kpi(counts?.open)}
          sub="Open or in review"
          status={counts?.open ? 'critical' : 'live'}
        />
        <MetricCard
          label="High-Risk Open"
          value={kpi(counts?.high_risk_open)}
          sub={`Risk score ${HIGH_RISK} or above`}
          status={counts?.high_risk_open ? 'critical' : 'live'}
        />
        <MetricCard label="Confirmed Fraud" value={kpi(counts?.confirmed)} sub="Sent to a fraud case" status="medium" />
        <MetricCard label="False Positives" value={kpi(counts?.false_positive)} sub="Closed after review" status="resolved" />
      </div>

      {/* Filters Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#E5E1D8] pb-3 mb-6">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search size={14} className="absolute left-2.5 top-2.5 text-[#718096]" />
            <label htmlFor="fraud-search" className="sr-only">Search fraud cases</label>
            <input
              id="fraud-search"
              type="text"
              value={searchInput}
              maxLength={100}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search target name, or a full detection / target ID…"
              className="h-9 rounded-lg border border-[#E5E1D8] bg-white pl-8 pr-3 text-xs w-64 sm:w-80 outline-none"
            />
          </div>

          <label htmlFor="fraud-status-filter" className="sr-only">Filter by status</label>
          <select
            id="fraud-status-filter"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setOffset(0);
            }}
            className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-2.5 text-xs text-[#0F1B2D] outline-none"
          >
            <option value="all">Status: All Threats</option>
            <option value="open">Open</option>
            <option value="in_review">In Review</option>
            <option value="high_risk">High-risk open</option>
            <option value="resolved">Reviewed</option>
          </select>
        </div>

        <span className="text-xs text-[#718096]">
          Showing {fmtCount(detections.length)} of {fmtCount(total)} telemetry records
        </span>
      </div>

      {/* Main Table */}
      {loading && !page ? (
        <LoadingBlock label="Loading fraud detections" />
      ) : error ? (
        <ErrorBlock title="Could not load the fraud detections" message={error} onRetry={reload} />
      ) : detections.length === 0 ? (
        <EmptyBlock
          title={searchQuery || statusFilter !== 'all' ? 'No detections match these filters' : 'No fraud detections'}
          hint={
            searchQuery || statusFilter !== 'all'
              ? 'Search matches the target name, or a full detection or target id.'
              : 'Detections appear here when one of the platform’s fraud checks flags an account, organization or listing.'
          }
        />
      ) : (
      <Card title="Real-Time Threat Detection Log" titleIcon={Zap} padded={false}>
        <ResponsiveTable>
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                {['Threat ID', 'Threat Pattern', 'Target / Attacker Entity', 'Risk Score', 'Automated Defense Action', 'Status', 'Detected', 'Action'].map((h) => (
                  <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {detections.map((f) => {
                const state = detectionState(f);
                return (
                <tr
                  key={f.id}
                  onClick={() => setSelectedId(f.id)}
                  className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] cursor-pointer transition"
                >
                  <td className="p-3 font-mono font-medium text-[#0F1B2D] whitespace-nowrap" title={f.id}>{fraudRef(f.id)}</td>
                  <td className="p-3 font-semibold text-[#0F1B2D] max-w-xs truncate" title={threatLabel(f.threat_type)}>
                    {threatLabel(f.threat_type)}
                  </td>
                  <td className="p-3 font-mono text-[11px] text-[#4A5568] max-w-xs truncate" title={targetText(f)}>
                    {targetText(f)}
                  </td>
                  <td className="p-3 whitespace-nowrap">
                    <span className={`px-2 py-0.5 rounded font-mono font-bold text-[11px] ${scoreClass(f.risk_score)}`}>
                      {f.risk_score}
                    </span>
                  </td>
                  <td className="p-3 whitespace-nowrap">
                    <span className="px-2 py-0.5 rounded bg-[#FAF8F4] border border-[#E5E1D8] text-[11px] font-medium text-[#0F1B2D]">
                      {f.automated_action ? policyActionLabel(f.automated_action) : 'None'}
                    </span>
                  </td>
                  <td className="p-3 whitespace-nowrap">
                    <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${STATE_CLASS[state]}`}>
                      {DETECTION_STATE_LABEL[state]}
                    </span>
                  </td>
                  <td className="p-3 text-[#718096] whitespace-nowrap" title={fmtDateTime(f.detected_at)}>{ago(f.detected_at)}</td>
                  <td className="p-3 whitespace-nowrap">
                    <span className="text-xs font-medium text-[#B8955A] hover:underline flex items-center gap-1">
                      Investigate <ChevronRight size={13} />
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
            Showing {fmtCount(offset + 1)}–{fmtCount(offset + detections.length)} of {fmtCount(total)}
          </span>
          <div className="flex gap-2">
            <Btn small secondary disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
              Previous
            </Btn>
            <Btn small secondary disabled={loading || offset + detections.length >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>
              Next
            </Btn>
          </div>
        </div>
      </Card>
      )}

      {/* Drawer */}
      {selectedId && !reviewing && (
        <DetailDrawer open onClose={() => setSelectedId(null)} title={`Threat: ${fraudRef(selectedId)}`}>
          {detailError ? (
            <ErrorBlock title="Could not load this detection" message={detailError} onRetry={reload} />
          ) : !detail ? (
            <LoadingBlock label="Loading the detection" rows={3} />
          ) : (
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-sm text-[#0F1B2D]">{threatLabel(detail.threat_type)}</span>
                <span className={`px-2 py-0.5 rounded font-mono font-bold text-xs ${scoreClass(detail.risk_score)}`}>
                  Risk: {detail.risk_score}
                </span>
              </div>
              <div className="text-[11px] text-[#4A5568]">
                Target Entity: <strong className="font-mono">{targetText(detail)}</strong> • Detected: <strong>{fmtDateTime(detail.detected_at)}</strong>
              </div>
              <div className="text-[11px] text-[#4A5568]">
                Status: <strong>{DETECTION_STATE_LABEL[detectionState(detail)]}</strong>
              </div>
            </div>

            <div>
              <span className="text-[#A0A7B4] block text-[11px] mb-1">Defense Action Taken</span>
              <div className="p-3 rounded-xl border border-[#E5E1D8] bg-white font-medium text-[#0F1B2D]">
                {detail.automated_action
                  ? `${policyActionLabel(detail.automated_action)} (recorded by the check that raised it)`
                  : 'No automated action was taken.'}
              </div>
            </div>

            <div>
              <span className="text-[#A0A7B4] block text-[11px] mb-1">Telemetry Heuristics & Signals</span>
              {detail.signals?.length ? (
                <ul className="list-disc list-inside p-3 rounded-xl border border-[#E5E1D8] bg-white text-[#4A5568] space-y-1">
                  {detail.signals.map((s, idx) => (
                    <li key={idx} className="text-xs">{s}</li>
                  ))}
                </ul>
              ) : (
                <p className="p-3 rounded-xl border border-[#E5E1D8] bg-white text-[#718096]">No signals recorded.</p>
              )}
            </div>

            {detail.status === 'resolved' && (
              <div className={`p-3 rounded-xl border space-y-1 ${detail.outcome === 'confirmed' ? 'border-rose-200 bg-rose-50/50 text-rose-900' : 'border-emerald-200 bg-emerald-50/60 text-emerald-900'}`}>
                <span className="font-bold block">
                  {detail.outcome === 'confirmed' ? 'Confirmed as fraud' : 'Closed as a false positive'} by {detail.reviewed_by?.display_name || 'a former staff member'}, {fmtDateTime(detail.reviewed_at)}
                </span>
                {detail.review_note && <p className="whitespace-pre-line">{detail.review_note}</p>}
              </div>
            )}

            {detail.case_id && (
              <Link
                href={`/admin/moderation/${detail.case_id}`}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#B8955A] hover:underline"
              >
                Open fraud case {caseRef(detail.case_id)} <ExternalLink size={12} />
              </Link>
            )}

            {open && (
              <>
                <div className="flex gap-2 pt-2 border-t border-[#E5E1D8]">
                  <Btn
                    destructive
                    onClick={() => setReviewing('confirmed')}
                    disabled={!canReview}
                    className="flex-1"
                    icon={Lock}
                    title={canReview ? undefined : 'Needs support level'}
                  >
                    Confirm Fraud
                  </Btn>
                  <Btn
                    secondary
                    onClick={() => setReviewing('false_positive')}
                    disabled={!canReview}
                    className="flex-1"
                    icon={CheckCircle2}
                  >
                    False Positive
                  </Btn>
                </div>
                <p className="text-[11px] text-[#718096]">
                  Confirming opens a fraud case for the target (or adds to its open one); the enforcement itself is decided in that case.
                </p>
              </>
            )}
          </div>
          )}
        </DetailDrawer>
      )}

      {reviewing && detail && (
        <ReasonDialog
          title={reviewing === 'confirmed' ? `Confirm ${fraudRef(detail.id)}` : `Close ${fraudRef(detail.id)}`}
          description={
            reviewing === 'confirmed'
              ? detail.target
                ? `${targetText(detail)} goes to the moderation queue as a fraud case. Nothing is suspended or removed until that case is decided.`
                : 'This detection has no linked account or listing, so it is recorded as confirmed without opening a case.'
              : 'The detection is closed with no action on the target.'
          }
          confirmLabel={reviewing === 'confirmed' ? 'Confirm & Open Case' : 'Close as False Positive'}
          destructive={reviewing === 'confirmed'}
          messageLabel="Review note (optional, staff only)"
          messagePlaceholder="What did you check?"
          messageField="note"
          messageMaxLength={4000}
          onSubmit={submitReview}
          onClose={() => setReviewing(null)}
        />
      )}
    </AdminShell>
  );
}
