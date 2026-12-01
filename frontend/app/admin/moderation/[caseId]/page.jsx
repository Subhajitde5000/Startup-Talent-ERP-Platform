'use client';

import React, { useState, useEffect } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  ShieldAlert,
  Eye,
  EyeOff,
  Scale,
  UserCheck,
  ArrowUpCircle,
  History,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import {
  Card,
  Btn,
  StatChip,
  toast,
} from '@/components/admin-ui';
import { ErrorBlock, FieldError, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import ReasonDialog, { ActionToast, apiFieldErrors } from '../../users/reason-dialog';
import { fmtCount, fmtDateTime } from '../../users/format';
import {
  ACTION_LABEL,
  ACTIVE_STATUSES,
  PRIORITIES,
  SOURCE_LABEL,
  TRIAGE_STATUSES,
  actionsFor,
  ago,
  caseRef,
  categoryLabel,
  policyText,
  slaText,
  statusLabel,
  subjectText,
  targetLabel,
} from '../format';

const HISTORY_LABEL = {
  'moderation.case.opened': 'Case opened by staff',
  'moderation.case.updated': 'Case updated',
  'moderation.case.assigned': 'Assignment changed',
  'moderation.case.escalated': 'Escalated',
  'moderation.case.resolved': 'Resolved',
  'moderation.report.dismissed': 'Report dismissed',
};

export default function ModerationCaseDetailPage({ params }) {
  return (
    <RoleGuard adminLevel="support">
      <ModerationCaseView caseId={params?.caseId} />
    </RoleGuard>
  );
}

function ModerationCaseView({ caseId }) {
  const { admin, hasPermission } = useAdminAuth();
  const canTriage = hasPermission('moderation.triage');
  const canEnforce = hasPermission('moderation.enforce');

  const [detail, setDetail] = useState(null);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [blurred, setBlurred] = useState(true);
  const [actionChoice, setActionChoice] = useState('');
  const [actionReason, setActionReason] = useState('');
  const [actionNote, setActionNote] = useState('');
  const [actionErrors, setActionErrors] = useState({});
  const [actionError, setActionError] = useState('');
  const [saving, setSaving] = useState(false);
  const [triage, setTriage] = useState({ status: '', priority: '' });
  const [dialog, setDialog] = useState(null); // 'triage' | 'escalate'
  const [assignError, setAssignError] = useState('');

  const reload = () => setReloadKey((k) => k + 1);

  useEffect(() => {
    if (!caseId) return undefined;
    const controller = new AbortController();
    setError('');
    api.admin.moderation
      .getCase(caseId, controller.signal)
      .then((d) => {
        setDetail(d);
        setTriage({ status: TRIAGE_STATUSES.includes(d.status) ? d.status : '', priority: d.priority });
        setActionChoice((prev) => prev || actionsFor(d.subject.type).find((a) => !a.manager || canEnforce)?.value || '');
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') setError(err?.status === 404 ? 'This case does not exist.' : err?.message || 'Could not load this case.');
      });
    return () => controller.abort();
  }, [caseId, reloadKey, canEnforce]);

  if (error) {
    return (
      <AdminShell active="Moderation">
        <div className="mb-4">
          <Link href="/admin/moderation" className="inline-flex items-center gap-1 text-xs text-[#718096] hover:text-[#0F1B2D]">
            <ArrowLeft size={13} /> Back to Moderation
          </Link>
        </div>
        <ErrorBlock title="Could not load this case" message={error} onRetry={reload} />
      </AdminShell>
    );
  }
  if (!detail) {
    return (
      <AdminShell active="Moderation">
        <LoadingBlock label="Loading the case" rows={4} />
      </AdminShell>
    );
  }

  const active = ACTIVE_STATUSES.includes(detail.status);
  const escalated = detail.status === 'escalated';
  // Escalated cases need a manager for any change (backend rule).
  const canChange = active && canTriage && (!escalated || canEnforce);
  const mine = detail.assigned_to?.id && detail.assigned_to.id === admin?.id;
  const subject = detail.subject_detail;
  const options = actionsFor(detail.subject.type);
  const sla = slaText(detail);

  const handleExecuteAction = async (e) => {
    e.preventDefault();
    setSaving(true);
    setActionErrors({});
    setActionError('');
    try {
      await api.admin.moderation.resolveCase(detail.id, {
        action: actionChoice,
        reason: actionReason,
        note: actionNote.trim() || null,
      });
      toast(
        actionChoice === 'dismissed'
          ? `Report dismissed for case ${caseRef(detail.id)}.`
          : `Action ${actionChoice.toUpperCase()} applied to case ${caseRef(detail.id)}. Audit record generated.`,
      );
      setActionReason('');
      setActionNote('');
      reload();
    } catch (err) {
      const fields = apiFieldErrors(err);
      setActionErrors(fields);
      if (!fields.reason && !fields.action && !fields.note) setActionError(err?.message || 'The action could not be completed.');
    } finally {
      setSaving(false);
    }
  };

  const assign = async (assigneeId) => {
    setAssignError('');
    try {
      await api.admin.moderation.assignCase(detail.id, { assignee_id: assigneeId });
      toast(assigneeId ? `You are now assigned to ${caseRef(detail.id)}` : `${caseRef(detail.id)} is unassigned`);
      reload();
    } catch (err) {
      setAssignError(err?.message || 'The assignment could not be changed.');
    }
  };

  const triageChanges = {};
  if (triage.status && triage.status !== detail.status) triageChanges.status = triage.status;
  if (triage.priority && triage.priority !== detail.priority) triageChanges.priority = triage.priority;
  const hasTriageChange = Object.keys(triageChanges).length > 0;

  return (
    <AdminShell active="Moderation">
      <ActionToast />
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 border-b border-[#E5E1D8] pb-5">
        <div className="flex items-center gap-3">
          <Link
            href="/admin/moderation"
            className="p-2 rounded-lg border border-[#E5E1D8] bg-white text-[#4A5568] hover:text-[#0F1B2D] transition"
            title="Back to Moderation"
          >
            <ArrowLeft size={16} />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-bold text-[#B8955A]" title={detail.id}>{caseRef(detail.id)}</span>
              <span className="px-2 py-0.2 rounded text-[10px] bg-[#FBE9E7] text-[#B42318] font-semibold capitalize">
                {detail.severity} severity · {SOURCE_LABEL[detail.source] || detail.source} · {statusLabel(detail.status)}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">
              {subjectText(detail.subject)}: {policyText(detail)}
            </h1>
            <p className="text-[11px] text-[#718096] mt-0.5">
              Priority <strong className="capitalize">{detail.priority}</strong> • SLA{' '}
              <strong className={sla.breached ? 'text-rose-700' : sla.atRisk ? 'text-amber-700' : ''}>{sla.text}</strong> • Assigned to{' '}
              <strong>{detail.assigned_to?.display_name || 'nobody'}</strong> • Opened {fmtDateTime(detail.created_at)}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canChange && !mine && (!detail.assigned_to || canEnforce) && (
            <Btn small secondary icon={UserCheck} onClick={() => assign(admin.id)}>
              Assign to me
            </Btn>
          )}
          {canChange && mine && (
            <Btn small secondary icon={UserCheck} onClick={() => assign(null)}>
              Unassign me
            </Btn>
          )}
          {active && canTriage && !escalated && (
            <Btn small secondary icon={ArrowUpCircle} onClick={() => setDialog('escalate')}>
              Escalate
            </Btn>
          )}
          {canChange && (
            <Btn
              icon={ShieldAlert}
              disabled={saving || !actionChoice}
              onClick={() => document.getElementById('moderation-action-form')?.requestSubmit()}
            >
              Enforce Policy Action
            </Btn>
          )}
        </div>
      </div>
      {assignError && <p className="mb-4 text-xs text-rose-700" role="alert">{assignError}</p>}

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left 2 Cols: Content Snapshot & Evidence */}
        <div className="lg:col-span-2 space-y-6">
          <Card title="Reported Content Snapshot" titleIcon={ShieldAlert}>
            <div className="space-y-3 text-xs">
              <div className="flex items-center justify-between text-[#4A5568] border-b border-[#E5E1D8] pb-2">
                <span>
                  Subject: <b>{targetLabel(subject.type)} &quot;{subject.label || subject.id}&quot;</b>
                  {subject.org_name && subject.type !== 'organization' ? ` · ${subject.org_name}` : ''} • Current state:{' '}
                  <b className="capitalize">{subject.exists ? subject.status || '—' : subject.status || 'gone'}</b>
                </span>
                {subject.preview && (
                  <button
                    type="button"
                    onClick={() => setBlurred(!blurred)}
                    className="inline-flex items-center gap-1 text-[#B8955A] hover:underline"
                  >
                    {blurred ? <Eye size={13} /> : <EyeOff size={13} />}
                    <span>{blurred ? 'Reveal Blurred Content' : 'Blur Content'}</span>
                  </button>
                )}
              </div>

              <div className={`p-4 rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] leading-relaxed transition-all ${
                blurred && subject.preview ? 'filter blur-sm select-none' : ''
              }`}>
                <h4 className="font-bold text-[#0F1B2D] mb-2 text-sm">{subject.label || targetLabel(subject.type)}</h4>
                <p className="text-[#0F1B2D] whitespace-pre-line">
                  {subject.preview || (subject.exists ? 'No text to preview for this subject.' : 'This subject no longer exists.')}
                </p>
              </div>

              <div className="rounded-lg border border-[#F3EBDD] bg-[#FAF8F4] p-3 text-xs text-[#9A7A45] space-y-2">
                <span className="font-semibold block">
                  Corroborating Reports: {fmtCount(detail.report_count)} open of {fmtCount(detail.reports_total)} filed
                </span>
                {detail.reports.length === 0 ? (
                  <p>No user reports: this case was opened by staff.</p>
                ) : (
                  <ul className="space-y-2">
                    {detail.reports.map((r) => (
                      <li key={r.id} className="rounded-lg border border-[#E5E1D8] bg-white p-2.5 text-[#4A5568]">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-semibold text-[#0F1B2D]">{categoryLabel(r.category)}</span>
                          <span className="text-[11px]">
                            {r.reporter ? `${r.reporter.display_name} (${r.reporter.email})` : 'Deleted account'} • {ago(r.created_at)} •{' '}
                            <span className="capitalize">{r.status === 'closed' ? 'dismissed' : r.status}</span>
                          </span>
                        </div>
                        <p className="mt-1 whitespace-pre-line">{r.description}</p>
                        {r.dismiss_reason && <p className="mt-1 text-[11px] text-[#718096]">Dismissed: {r.dismiss_reason}</p>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </Card>

          <Card title="Case History" titleIcon={History}>
            {detail.history.length === 0 ? (
              <p className="text-xs text-[#718096]">No staff actions on this case yet.</p>
            ) : (
              <ul className="divide-y divide-[#E5E1D8] text-xs">
                {detail.history.map((h) => (
                  <li key={h.id} className="py-2.5 first:pt-0 last:pb-0">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-semibold text-[#0F1B2D]">{HISTORY_LABEL[h.action] || h.action}</span>
                      <span className="text-[11px] text-[#718096]">
                        {h.actor?.display_name || h.actor_role} • {fmtDateTime(h.created_at)}
                      </span>
                    </div>
                    {h.reason && <p className="mt-0.5 text-[#4A5568]">{h.reason}</p>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        {/* Right Col: Action Ladder */}
        <div className="space-y-4 text-xs">
          <Card title="Policy Action Ladder" titleIcon={Scale}>
            {!active ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-medium text-[#0F1B2D]">Decision</span>
                  <StatChip status={detail.resolution_action === 'dismissed' ? 'resolved' : 'blocked'} />
                </div>
                <p className="text-[#4A5568]">
                  <strong>{ACTION_LABEL[detail.resolution_action] || statusLabel(detail.status)}</strong> by{' '}
                  {detail.resolved_by?.display_name || 'staff'} on {fmtDateTime(detail.resolved_at)}.
                </p>
                {detail.resolution_note && <p className="text-[#4A5568] whitespace-pre-line">{detail.resolution_note}</p>}
                {detail.resolution_action === 'warned' && (
                  <p className="text-[11px] text-[#718096]">The warning is recorded only; no notice was sent.</p>
                )}
              </div>
            ) : !canChange ? (
              <p className="text-[#4A5568]">
                {escalated ? 'This case is escalated: a manager must decide it.' : 'Your access level cannot act on cases.'}
              </p>
            ) : (
              <div className="space-y-4">
                <div className="space-y-2 border-b border-[#E5E1D8] pb-4">
                  <span className="block font-medium text-[#0F1B2D]">Triage</span>
                  <div className="grid grid-cols-2 gap-2">
                    <label className="block">
                      <span className="text-[#A0A7B4] block text-[11px] mb-1">Status</span>
                      <select
                        value={triage.status}
                        onChange={(e) => setTriage((t) => ({ ...t, status: e.target.value }))}
                        className="w-full rounded-lg border border-[#E5E1D8] bg-white px-2 py-1.5 text-xs"
                      >
                        {!TRIAGE_STATUSES.includes(detail.status) && <option value="">{statusLabel(detail.status)}</option>}
                        {TRIAGE_STATUSES.map((st) => <option key={st} value={st}>{statusLabel(st)}</option>)}
                      </select>
                    </label>
                    <label className="block">
                      <span className="text-[#A0A7B4] block text-[11px] mb-1">Priority</span>
                      <select
                        value={triage.priority}
                        onChange={(e) => setTriage((t) => ({ ...t, priority: e.target.value }))}
                        className="w-full rounded-lg border border-[#E5E1D8] bg-white px-2 py-1.5 text-xs capitalize"
                      >
                        {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
                      </select>
                    </label>
                  </div>
                  <Btn small secondary disabled={!hasTriageChange} onClick={() => setDialog('triage')}>
                    Save Triage
                  </Btn>
                </div>

                <form id="moderation-action-form" onSubmit={handleExecuteAction} className="space-y-4">
                  <div>
                    <label className="block font-medium text-[#0F1B2D] mb-2">
                      Select Enforcement Action
                    </label>
                    <div className="space-y-1.5">
                      {options.map((o) => {
                        const locked = o.manager && !canEnforce;
                        return (
                          <label
                            key={o.value}
                            className={`flex items-center gap-2 p-2 rounded-lg border border-[#E5E1D8] bg-white ${locked ? 'opacity-60 cursor-not-allowed' : 'cursor-pointer'}`}
                          >
                            <input
                              type="radio"
                              name="action"
                              value={o.value}
                              checked={actionChoice === o.value}
                              disabled={locked}
                              onChange={() => setActionChoice(o.value)}
                              className="text-[#B8955A] focus:ring-[#B8955A]"
                            />
                            <span className={`font-medium ${o.value === 'dismissed' || o.value === 'warned' ? 'text-[#4A5568]' : 'text-[#B42318]'}`}>
                              {o.label}
                              {locked ? ' · manager' : ''}
                            </span>
                          </label>
                        );
                      })}
                    </div>
                    <FieldError>{actionErrors.action}</FieldError>
                  </div>

                  <div>
                    <label htmlFor="moderation-action-reason" className="text-[#A0A7B4] block text-[11px] mb-1">
                      Reason (recorded in the audit log)
                    </label>
                    <textarea
                      id="moderation-action-reason"
                      value={actionReason}
                      onChange={(e) => setActionReason(e.target.value)}
                      rows={3}
                      maxLength={500}
                      placeholder="e.g. POL-001 zero fee solicitation rule (3–500 characters)"
                      aria-invalid={Boolean(actionErrors.reason)}
                      className="w-full rounded-lg border border-[#E5E1D8] p-2 text-xs"
                    />
                    <FieldError>{actionErrors.reason}</FieldError>
                  </div>

                  <div>
                    <label htmlFor="moderation-action-note" className="text-[#A0A7B4] block text-[11px] mb-1">
                      Resolution note (optional, staff only)
                    </label>
                    <textarea
                      id="moderation-action-note"
                      value={actionNote}
                      onChange={(e) => setActionNote(e.target.value)}
                      rows={2}
                      maxLength={2000}
                      aria-invalid={Boolean(actionErrors.note)}
                      className="w-full rounded-lg border border-[#E5E1D8] p-2 text-xs"
                    />
                    <FieldError>{actionErrors.note}</FieldError>
                  </div>

                  {actionError && <p className="text-xs text-rose-700" role="alert">{actionError}</p>}

                  <Btn
                    type="submit"
                    disabled={saving || !actionChoice}
                    className="w-full justify-center py-2.5"
                  >
                    {saving ? 'Applying…' : 'Confirm Enforcement Action'}
                  </Btn>
                </form>
              </div>
            )}
          </Card>
        </div>
      </div>

      {dialog === 'triage' && (
        <ReasonDialog
          title={`Update ${caseRef(detail.id)}`}
          description={Object.entries(triageChanges)
            .map(([k, v]) => `${k === 'status' ? 'Status' : 'Priority'}: ${k === 'status' ? statusLabel(detail.status) : detail.priority} → ${k === 'status' ? statusLabel(v) : v}`)
            .join(' • ')}
          confirmLabel="Save"
          onSubmit={async ({ reason }) => {
            await api.admin.moderation.updateCase(detail.id, { ...triageChanges, reason });
            toast(`${caseRef(detail.id)} updated`);
            setDialog(null);
            reload();
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog === 'escalate' && (
        <ReasonDialog
          title={`Escalate ${caseRef(detail.id)}`}
          description="Raises the priority one step and hands the decision to a manager. After escalation only managers can change or resolve the case."
          confirmLabel="Escalate"
          onSubmit={async ({ reason }) => {
            await api.admin.moderation.escalateCase(detail.id, reason);
            toast(`${caseRef(detail.id)} escalated`);
            setDialog(null);
            reload();
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </AdminShell>
  );
}
