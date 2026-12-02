'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  ShieldCheck,
  CheckCircle2,
  FileText,
  Lock,
  ExternalLink,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import {
  Card,
  Btn,
  StatChip,
  toast,
} from '@/components/admin-ui';
import { EmptyBlock, ErrorBlock, FieldError, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { ActionToast, apiFieldErrors } from '../../../users/reason-dialog';
import { fmtDate, fmtDateTime, label } from '../../../users/format';
import {
  RISK_LABEL,
  caseId,
  checkLabel,
  expiresIn,
  fmtBytes,
  resultChip,
  roleTypeLabel,
  slaText,
  statusChip,
  typeLabel,
} from '../../format';

const RISK_TEXT = { low: 'text-[#286749]', medium: 'text-[#9A6210]', high: 'text-[#B42318]', critical: 'text-[#B42318]' };
const RESULT_CHOICES = [
  { value: 'passed', label: 'Passed' },
  { value: 'failed', label: 'Failed' },
  { value: 'skipped', label: 'Skipped (not applicable)' },
  { value: 'pending', label: 'Back to pending' },
];

export default function VerificationReviewPage({ params }) {
  // Reading a request and recording check results is support level and up.
  return (
    <RoleGuard adminLevel="support">
      <VerificationReview id={params?.id} />
    </RoleGuard>
  );
}

function VerificationReview({ id }) {
  const router = useRouter();
  const { hasPermission } = useAdminAuth();
  const canReview = hasPermission('verifications.review');
  const canDecide = hasPermission('verifications.decide');

  const [detail, setDetail] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.admin.verifications
      .get(id, controller.signal)
      .then(setDetail)
      .catch((err) => {
        if (err?.name === 'AbortError') return;
        setError(
          err?.status === 404 || err?.status === 422
            ? 'This verification request does not exist.'
            : err?.message || 'Could not load this verification request.',
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [id, reloadKey]);

  if (loading && !detail) {
    return (
      <AdminShell active="Verifications">
        <LoadingBlock label="Loading the verification request" rows={3} />
      </AdminShell>
    );
  }
  if (error || !detail) {
    return (
      <AdminShell active="Verifications">
        <div className="space-y-4">
          <Link href="/admin/verifications" className="inline-flex items-center gap-1 text-xs text-[#4A5568] hover:text-[#0F1B2D]">
            <ArrowLeft size={14} /> Back to Verification Queue
          </Link>
          <ErrorBlock title="Could not open this request" message={error} onRetry={() => setReloadKey((k) => k + 1)} />
        </div>
      </AdminShell>
    );
  }
  return (
    <ReviewWorkspace
      detail={detail}
      onChange={setDetail}
      canReview={canReview}
      canDecide={canDecide}
      onDecided={() => setTimeout(() => router.push('/admin/verifications'), 700)}
    />
  );
}

function ReviewWorkspace({ detail, onChange, canReview, canDecide, onDecided }) {
  const pending = detail.status === 'pending';
  const current = detail.status === 'verified' && detail.expires_at && new Date(detail.expires_at) > new Date();
  const sla = slaText(detail);
  const allChecksDone = detail.checks.every((c) => c.result === 'passed' || c.result === 'skipped');
  const docChecks = detail.checks.filter((c) => c.requires_document);

  // ---- check editor (support+, pending requests only)
  const [editing, setEditing] = useState(null);
  const [checkForm, setCheckForm] = useState({ result: 'passed', detail: '', reason: '' });
  const [checkErrors, setCheckErrors] = useState({});
  const [checkFormError, setCheckFormError] = useState('');
  const [savingCheck, setSavingCheck] = useState(false);

  const openCheck = (check) => {
    if (!canReview || !pending) return;
    setEditing(check.id === editing ? null : check.id);
    setCheckForm({ result: check.result === 'pending' ? 'passed' : check.result, detail: check.detail || '', reason: '' });
    setCheckErrors({});
    setCheckFormError('');
  };

  const saveCheck = async (e) => {
    e.preventDefault();
    setSavingCheck(true);
    setCheckErrors({});
    setCheckFormError('');
    try {
      const updated = await api.admin.verifications.updateCheck(detail.id, editing, {
        result: checkForm.result,
        detail: checkForm.detail.trim() || null,
        reason: checkForm.reason,
      });
      onChange(updated);
      setEditing(null);
      toast('Check result recorded');
    } catch (err) {
      const fields = apiFieldErrors(err);
      setCheckErrors(fields);
      if (!fields.reason && !fields.detail && !fields.result) setCheckFormError(err?.message || 'Could not save the check.');
    } finally {
      setSavingCheck(false);
    }
  };

  // ---- evidence viewer
  const [docId, setDocId] = useState(docChecks.find((c) => c.evidence?.state === 'available')?.id || docChecks[0]?.id || null);
  const [opening, setOpening] = useState(false);
  const [evidenceError, setEvidenceError] = useState('');
  const doc = docChecks.find((c) => c.id === docId) || null;

  const openEvidence = async () => {
    if (!doc) return;
    setOpening(true);
    setEvidenceError('');
    try {
      const link = await api.admin.verifications.evidence(detail.id, doc.id);
      window.open(link.url, '_blank', 'noopener,noreferrer');
      toast('Secure link opened. This view is recorded in the audit log.');
    } catch (err) {
      setEvidenceError(err?.message || 'Could not open the document.');
    } finally {
      setOpening(false);
    }
  };

  // ---- decision panel (manager+)
  const [decision, setDecision] = useState(pending ? (allChecksDone ? 'approve' : 'changes') : 'revoke');
  const [internalNote, setInternalNote] = useState('');
  const [applicantMessage, setApplicantMessage] = useState('');
  const [decisionErrors, setDecisionErrors] = useState({});
  const [decisionError, setDecisionError] = useState('');
  const [deciding, setDeciding] = useState(false);
  const canAct = canDecide && (pending || current);

  const handleDecision = async (e) => {
    e?.preventDefault?.();
    if (!canAct || deciding) return;
    setDeciding(true);
    setDecisionErrors({});
    setDecisionError('');
    try {
      const body = { reason: internalNote, applicant_message: applicantMessage.trim() || undefined };
      let updated;
      if (decision === 'approve') {
        updated = await api.admin.verifications.approve(detail.id, internalNote);
        toast(`Verification approved for ${caseId(detail.id)}. Verified badge active.`);
      } else if (decision === 'revoke') {
        updated = await api.admin.verifications.revoke(detail.id, body);
        toast(`Verification revoked for ${caseId(detail.id)}. The applicant has been notified.`);
      } else {
        updated = await api.admin.verifications.reject(detail.id, body);
        toast(
          decision === 'changes'
            ? `Change request sent to the applicant for ${caseId(detail.id)}.`
            : `Application rejected for ${caseId(detail.id)} with the cited reason.`,
        );
      }
      onChange(updated);
      onDecided();
    } catch (err) {
      const fields = apiFieldErrors(err);
      setDecisionErrors(fields);
      if (!fields.reason && !fields.applicant_message) setDecisionError(err?.message || 'The decision could not be saved.');
    } finally {
      setDeciding(false);
    }
  };

  const subject = detail.subject;
  const title = `${detail.applicant_name || subject.name} — ${typeLabel(detail.verification_type)} Review`;

  return (
    <AdminShell active="Verifications">
      <ActionToast />
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 border-b border-[#E5E1D8] pb-5">
        <div className="flex items-center gap-3">
          <Link
            href="/admin/verifications"
            className="p-2 rounded-lg border border-[#E5E1D8] bg-white text-[#4A5568] hover:text-[#0F1B2D] transition"
            title="Back to Verification Queue"
          >
            <ArrowLeft size={16} />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs font-bold text-[#B8955A]" title={detail.id}>{caseId(detail.id)}</span>
              {pending ? (
                <span className={`px-2 py-0.2 rounded text-[10px] font-semibold ${sla.breached ? 'bg-rose-50 text-rose-700' : 'bg-[#FDF3E0] text-[#9A6210]'}`}>
                  SLA: {sla.text}
                </span>
              ) : (
                <StatChip status={statusChip(detail.status)} />
              )}
            </div>
            <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">{title}</h1>
          </div>
        </div>

        {canAct && (
          <div className="flex items-center gap-2">
            <Btn icon={ShieldCheck} onClick={handleDecision} disabled={deciding || (decision === 'approve' && !allChecksDone)}>
              Submit Verification Decision
            </Btn>
          </div>
        )}
      </div>

      {/* 3-Column Review Workspace */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Left Column: Checklist & Info (4 cols) */}
        <div className="lg:col-span-4 space-y-4">
          <Card title="Verification Checklist" titleIcon={CheckCircle2}>
            <div className="space-y-3 text-xs">
              <p className="text-[#4A5568] leading-relaxed">
                {pending
                  ? canReview
                    ? 'Record each criterion before approving: select a check to set its result. Failures require either requesting changes or citing rejection grounds.'
                    : 'Check results are recorded by support staff and above.'
                  : 'Check results as recorded when this request was decided.'}
              </p>
              <div className="space-y-2 pt-1">
                {detail.checks.map((item) => {
                  const done = item.result === 'passed' || item.result === 'skipped';
                  const editable = canReview && pending;
                  return (
                    <div key={item.id}>
                      <label
                        className={`flex items-start gap-2.5 p-2.5 rounded-lg border bg-[#FAF8F4] transition ${
                          editing === item.id ? 'border-[#B8955A]' : 'border-[#E5E1D8]'
                        } ${editable ? 'cursor-pointer hover:border-[#B8955A]' : ''}`}
                      >
                        <input
                          type="checkbox"
                          checked={done}
                          disabled={!editable}
                          onChange={() => openCheck(item)}
                          aria-label={`Record result for ${checkLabel(item.check_name)}`}
                          className="mt-0.5 rounded border-[#E5E1D8] text-[#B8955A] focus:ring-[#B8955A]"
                        />
                        <span className="flex-1 min-w-0">
                          <span className={`block leading-snug ${done ? 'text-[#0F1B2D] font-medium' : 'text-[#4A5568]'}`}>
                            {checkLabel(item.check_name)}
                          </span>
                          {item.detail && <span className="block text-[11px] text-[#4A5568] mt-0.5">{item.detail}</span>}
                          {item.checked_by && (
                            <span className="block text-[10px] text-[#A0A7B4] mt-0.5">
                              {item.checked_by.display_name} · {fmtDateTime(item.checked_at)}
                            </span>
                          )}
                        </span>
                        <StatChip status={resultChip(item.result)} />
                      </label>
                      {editing === item.id && (
                        <form onSubmit={saveCheck} className="mt-2 space-y-2 rounded-lg border border-[#E5E1D8] bg-white p-2.5">
                          <div>
                            <label htmlFor="check-result" className="text-[#A0A7B4] block text-[11px] mb-1">Result</label>
                            <select
                              id="check-result"
                              value={checkForm.result}
                              onChange={(e) => setCheckForm({ ...checkForm, result: e.target.value })}
                              className="h-8 w-full rounded-lg border border-[#E5E1D8] bg-white px-2 text-xs"
                            >
                              {RESULT_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                            </select>
                            <FieldError>{checkErrors.result}</FieldError>
                          </div>
                          <div>
                            <label htmlFor="check-detail" className="text-[#A0A7B4] block text-[11px] mb-1">Finding (internal, optional)</label>
                            <textarea
                              id="check-detail"
                              rows={2}
                              maxLength={1000}
                              value={checkForm.detail}
                              onChange={(e) => setCheckForm({ ...checkForm, detail: e.target.value })}
                              placeholder="e.g. CIN matches the MCA record"
                              aria-invalid={Boolean(checkErrors.detail)}
                              className="w-full rounded-lg border border-[#E5E1D8] p-2 text-xs"
                            />
                            <FieldError>{checkErrors.detail}</FieldError>
                          </div>
                          <div>
                            <label htmlFor="check-reason" className="text-[#A0A7B4] block text-[11px] mb-1">Reason (recorded in the audit log)</label>
                            <textarea
                              id="check-reason"
                              rows={2}
                              maxLength={500}
                              value={checkForm.reason}
                              onChange={(e) => setCheckForm({ ...checkForm, reason: e.target.value })}
                              placeholder="3–500 characters"
                              aria-invalid={Boolean(checkErrors.reason)}
                              className="w-full rounded-lg border border-[#E5E1D8] p-2 text-xs"
                            />
                            <FieldError>{checkErrors.reason}</FieldError>
                          </div>
                          {checkFormError && <p role="alert" className="text-[11px] text-rose-700">{checkFormError}</p>}
                          <div className="flex gap-2">
                            <Btn small type="submit" disabled={savingCheck}>{savingCheck ? 'Saving…' : 'Save result'}</Btn>
                            <Btn small secondary onClick={() => setEditing(null)} disabled={savingCheck}>Cancel</Btn>
                          </div>
                        </form>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </Card>

          <Card title="Applicant Entity Context">
            <div className="space-y-2 text-xs">
              <ContextRow label={subject.kind === 'organization' ? 'Organization' : 'User'}>
                {subject.name}
                {subject.deleted && <span className="ml-1 text-rose-700">(deleted)</span>}
              </ContextRow>
              {subject.kind === 'organization' ? (
                <ContextRow label="Organization Type"><span className="capitalize">{label(subject.org_type)}</span></ContextRow>
              ) : (
                <ContextRow label="Email"><span className="font-mono">{subject.email || '—'}</span></ContextRow>
              )}
              {subject.roles?.length > 0 && (
                <ContextRow label="Platform Roles"><span className="capitalize">{subject.roles.map(label).join(', ')}</span></ContextRow>
              )}
              <ContextRow label="Representative">{detail.submitted_by?.display_name || '—'}</ContextRow>
              <ContextRow label="Queue / Region">{roleTypeLabel(detail)} · {detail.region || '—'}</ContextRow>
              <ContextRow label="Account Status"><StatChip status={subject.status} /></ContextRow>
              <ContextRow label="Current Verification"><StatChip status={subject.current_verification} /></ContextRow>
              <ContextRow label="On Platform Since"><span className="font-mono">{fmtDate(subject.created_at)}</span></ContextRow>
              <ContextRow label="Submitted"><span className="font-mono">{fmtDateTime(detail.submitted_at)}</span></ContextRow>
              {detail.expires_at && (
                <ContextRow label="Expires">
                  <span className="font-mono">{fmtDate(detail.expires_at)}</span>
                  {current && <span className="text-[#A0A7B4]"> ({expiresIn(detail.expires_at)})</span>}
                </ContextRow>
              )}
              <ContextRow label="Risk Tier" last>
                <span className={`font-bold ${RISK_TEXT[detail.risk] || ''}`}>{RISK_LABEL[detail.risk] || detail.risk}</span>
              </ContextRow>
              {detail.history.length > 0 && (
                <div className="pt-2">
                  <span className="text-[#A0A7B4] block text-[11px] mb-1">Previous requests</span>
                  <div className="space-y-1">
                    {detail.history.map((h) => (
                      <Link
                        key={h.id}
                        href={`/admin/verifications/${h.verification_type}/${h.id}`}
                        className="flex items-center justify-between rounded-lg border border-[#E5E1D8] px-2 py-1.5 hover:border-[#B8955A]"
                      >
                        <span>{typeLabel(h.verification_type)} · {fmtDate(h.submitted_at)}</span>
                        <StatChip status={statusChip(h.status)} />
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </Card>
        </div>

        {/* Center Column: Evidence & Document Viewer (5 cols) */}
        <div className="lg:col-span-5 space-y-4">
          <Card title="Statutory Evidence Document" titleIcon={FileText}>
            {docChecks.length === 0 ? (
              <EmptyBlock title="No documents for this check type" hint="Every check on this request is a review step without an uploaded file." />
            ) : (
              <div className="space-y-3 text-xs">
                {docChecks.length > 1 && (
                  <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Evidence documents">
                    {docChecks.map((c) => (
                      <button
                        key={c.id}
                        type="button"
                        role="tab"
                        aria-selected={c.id === docId}
                        onClick={() => { setDocId(c.id); setEvidenceError(''); }}
                        className={`rounded-full border px-2.5 py-1 text-[11px] ${c.id === docId ? 'border-[#B8955A] bg-[#F3EBDD] text-[#0F1B2D] font-semibold' : 'border-[#E5E1D8] text-[#4A5568]'}`}
                      >
                        {checkLabel(c.check_name)}
                      </button>
                    ))}
                  </div>
                )}
                {doc && (
                  <>
                    <div className="flex items-center justify-between gap-2 text-[#4A5568] border-b border-[#E5E1D8] pb-2">
                      <span className="truncate">File: <b>{doc.evidence?.file_name || '—'}</b></span>
                      <span className="text-[11px] font-mono shrink-0">
                        {[fmtBytes(doc.evidence?.byte_size), doc.evidence?.uploaded_at && `Uploaded ${fmtDateTime(doc.evidence.uploaded_at)}`]
                          .filter(Boolean)
                          .join(' · ') || '—'}
                      </span>
                    </div>

                    {/* Secure Document Viewer */}
                    <div className="relative border border-[#E5E1D8] rounded-xl bg-neutral-900 text-white min-h-[460px] p-6 flex flex-col justify-between overflow-hidden shadow-inner">
                      <div className="absolute inset-0 flex items-center justify-center pointer-events-none rotate-[-25deg] select-none opacity-10 text-xl font-bold font-mono tracking-widest uppercase">
                        CONFIDENTIAL ADMIN REVIEW · {caseId(detail.id)}
                      </div>

                      <div className="space-y-3 relative z-10">
                        <div className="flex items-center justify-between border-b border-white/20 pb-3">
                          <span className="font-serif text-sm font-bold tracking-wider text-[#B8955A]">
                            {checkLabel(doc.check_name).toUpperCase()}
                          </span>
                          <span className="font-mono text-[10px] text-white/60">{doc.evidence?.mime_type || ''}</span>
                        </div>
                        <div className="space-y-3 text-white/90 text-[11px] pt-2">
                          {doc.evidence?.state === 'available' ? (
                            <>
                              <p>
                                The file is kept in private storage. Opening it creates a short-lived signed link, and the view is
                                recorded in the audit log as sensitive access.
                              </p>
                              <button
                                type="button"
                                onClick={openEvidence}
                                disabled={opening}
                                className="inline-flex items-center gap-2 rounded-lg bg-[#B8955A] px-3 py-2 text-xs font-semibold text-[#0F1B2D] disabled:opacity-60"
                              >
                                <ExternalLink size={13} /> {opening ? 'Opening…' : 'Open document securely'}
                              </button>
                              {evidenceError && <p role="alert" className="text-rose-300">{evidenceError}</p>}
                            </>
                          ) : doc.evidence?.state === 'not_ready' ? (
                            <p>This file is still being uploaded or scanned. Try again shortly.</p>
                          ) : (
                            <p>No file is available for this check: it was deleted by its owner after submission or was never attached.</p>
                          )}
                        </div>
                      </div>

                      <div className="pt-4 border-t border-white/20 flex items-center justify-between text-[11px] text-white/70 relative z-10">
                        <span className="inline-flex items-center gap-1"><Lock size={11} /> Private storage · audited access</span>
                        <StatChip status={resultChip(doc.result)} />
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}
          </Card>
        </div>

        {/* Right Column: Decision Panel (3 cols) */}
        <div className="lg:col-span-3 space-y-4">
          <Card title="Determination Panel" titleIcon={ShieldCheck}>
            {!canAct ? (
              <div className="space-y-3 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-[#4A5568]">Status</span>
                  <StatChip status={statusChip(detail.status)} />
                </div>
                {detail.reviewed_by && (
                  <p className="text-[#4A5568]">
                    Decided by <b>{detail.reviewed_by.display_name}</b> on {fmtDateTime(detail.reviewed_at)}
                  </p>
                )}
                {detail.applicant_message && (
                  <div>
                    <span className="text-[#A0A7B4] block text-[11px] mb-1">Notice to applicant</span>
                    <p className="rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] p-2">{detail.applicant_message}</p>
                  </div>
                )}
                {detail.decision_reason && (
                  <div>
                    <span className="text-[#A0A7B4] block text-[11px] mb-1">Internal reviewer note</span>
                    <p className="rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] p-2">{detail.decision_reason}</p>
                  </div>
                )}
                {!canDecide && (pending || current) && (
                  <p className="text-[11px] text-[#A0A7B4]">Approve, reject and revoke need manager level.</p>
                )}
              </div>
            ) : (
              <form onSubmit={handleDecision} className="space-y-4 text-xs">
                <div>
                  <span className="block font-medium text-[#0F1B2D] mb-2">Action</span>
                  <div className="space-y-1.5">
                    {pending ? (
                      <>
                        <DecisionOption value="approve" current={decision} onChange={setDecision} disabled={!allChecksDone} className="text-[#286749]">
                          Approve & Grant Badge
                        </DecisionOption>
                        <DecisionOption value="changes" current={decision} onChange={setDecision} className="text-[#9A6210]">
                          Request Changes
                        </DecisionOption>
                        <DecisionOption value="reject" current={decision} onChange={setDecision} className="text-[#B42318]">
                          Reject with Reason
                        </DecisionOption>
                      </>
                    ) : (
                      <DecisionOption value="revoke" current={decision} onChange={setDecision} className="text-[#B42318]">
                        Revoke Verification
                      </DecisionOption>
                    )}
                  </div>
                  {pending && !allChecksDone && (
                    <p className="mt-1.5 text-[11px] text-[#A0A7B4]">Approval opens once every check is passed or skipped.</p>
                  )}
                </div>

                {decision !== 'approve' && (
                  <div>
                    <label htmlFor="applicant-msg" className="block font-medium text-[#0F1B2D] mb-1.5">
                      Notice to Applicant
                    </label>
                    <textarea
                      id="applicant-msg"
                      rows={3}
                      maxLength={1000}
                      value={applicantMessage}
                      onChange={(e) => setApplicantMessage(e.target.value)}
                      placeholder={decision === 'changes' ? 'What should they fix before sending it again?' : 'Emailed to the applicant…'}
                      aria-invalid={Boolean(decisionErrors.applicant_message)}
                      className="w-full p-2.5 rounded-lg border border-[#E5E1D8] bg-white text-xs focus:outline-none focus:border-[#B8955A]"
                    />
                    <FieldError>{decisionErrors.applicant_message}</FieldError>
                  </div>
                )}

                <div>
                  <label htmlFor="internal-note" className="block font-medium text-[#0F1B2D] mb-1.5">
                    Internal Reviewer Note (Audit Trail)
                  </label>
                  <textarea
                    id="internal-note"
                    rows={2}
                    maxLength={500}
                    value={internalNote}
                    onChange={(e) => setInternalNote(e.target.value)}
                    placeholder="Private audit log entry (3–500 characters)…"
                    aria-invalid={Boolean(decisionErrors.reason)}
                    className="w-full p-2.5 rounded-lg border border-[#E5E1D8] bg-white text-xs focus:outline-none focus:border-[#B8955A]"
                  />
                  <FieldError>{decisionErrors.reason}</FieldError>
                </div>

                {decisionError && <p role="alert" className="text-[11px] text-rose-700">{decisionError}</p>}

                <Btn
                  type="submit"
                  className="w-full justify-center py-2.5"
                  disabled={deciding || (decision === 'approve' && !allChecksDone)}
                >
                  {deciding ? 'Saving…' : 'Confirm Decision'}
                </Btn>
              </form>
            )}
          </Card>
        </div>
      </div>
    </AdminShell>
  );
}

function ContextRow({ label: rowLabel, last = false, children }) {
  return (
    <div className={`flex justify-between gap-3 py-1.5 ${last ? '' : 'border-b border-[#E5E1D8]'}`}>
      <span className="text-[#4A5568] shrink-0">{rowLabel}</span>
      <span className="font-medium text-[#0F1B2D] text-right min-w-0 break-words">{children}</span>
    </div>
  );
}

function DecisionOption({ value, current, onChange, disabled = false, className = '', children }) {
  return (
    <label className={`flex items-center gap-2 p-2 rounded-lg border border-[#E5E1D8] bg-white ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}>
      <input
        type="radio"
        name="decision"
        value={value}
        checked={current === value}
        disabled={disabled}
        onChange={() => onChange(value)}
        className="text-[#B8955A] focus:ring-[#B8955A]"
      />
      <span className={`font-medium ${className}`}>{children}</span>
    </label>
  );
}
