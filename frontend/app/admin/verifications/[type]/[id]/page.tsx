'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  ProgressBar,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import RoleGuard from '@/components/role-guard';
import {
  api,
  type AdminVerificationCheck,
  type AdminVerificationDetail,
  type VerificationCheckResult,
} from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { fmtDate, fmtDateTime, label } from '../../../users/format';
import {
  RISK_LABEL,
  caseId,
  checkLabel,
  expiresIn,
  fmtBytes,
  roleTypeLabel,
  slaText,
  typeLabel,
} from '../../format';
import { AdminVerificationDetailSkeletonContent } from './loading';

const RESULT_CHOICES: Array<{ value: VerificationCheckResult; label: string }> = [
  { value: 'passed', label: 'Passed' },
  { value: 'failed', label: 'Failed' },
  { value: 'skipped', label: 'Skipped (not applicable)' },
  { value: 'pending', label: 'Back to pending' },
];

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

function apiFieldErrors(err: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  const e = err as {
    message?: string;
    details?: Array<{ loc?: unknown[]; msg?: string }> | { field?: string };
  };
  if (e && Array.isArray(e.details)) {
    for (const d of e.details) {
      const loc = (Array.isArray(d.loc) ? d.loc : []).filter(
        (p) => p !== 'body' && p !== 'query',
      );
      const key = loc.join('.');
      if (key && !out[key]) out[key] = d.msg || 'Invalid value.';
    }
  } else if (e?.details && !Array.isArray(e.details) && typeof e.details.field === 'string') {
    out[e.details.field] = e.message || 'Invalid value.';
  }
  return out;
}

function statusVariant(status: string | null | undefined): 'soft' | 'warn' {
  if (status === 'verified' || status === 'active' || status === 'passed' || status === 'skipped') {
    return 'soft';
  }
  return 'warn';
}

function ReviewWorkspace({
  detail,
  onChange,
  canReview,
  canDecide,
  onDecided,
  adminName,
}: {
  detail: AdminVerificationDetail;
  onChange: (next: AdminVerificationDetail) => void;
  canReview: boolean;
  canDecide: boolean;
  onDecided: () => void;
  adminName: string;
}) {
  const { toast } = useToast();
  const pending = detail.status === 'pending';
  const current = Boolean(
    detail.status === 'verified' && detail.expires_at && new Date(detail.expires_at) > new Date(),
  );
  const sla = slaText(detail);
  const allChecksDone = detail.checks.every(
    (c) => c.result === 'passed' || c.result === 'skipped',
  );
  const docChecks = detail.checks.filter((c) => c.requires_document);

  // ---- check editor (support+, pending requests only)
  const [editing, setEditing] = useState<string | null>(null);
  const [checkForm, setCheckForm] = useState<{
    result: VerificationCheckResult;
    detail: string;
    reason: string;
  }>({ result: 'passed', detail: '', reason: '' });
  const [checkErrors, setCheckErrors] = useState<Record<string, string>>({});
  const [checkFormError, setCheckFormError] = useState('');
  const [savingCheck, setSavingCheck] = useState(false);

  const openCheck = (check: AdminVerificationCheck) => {
    if (!canReview || !pending) return;
    setEditing(check.id === editing ? null : check.id);
    setCheckForm({
      result: check.result === 'pending' ? 'passed' : check.result,
      detail: check.detail || '',
      reason: '',
    });
    setCheckErrors({});
    setCheckFormError('');
  };

  const saveCheck = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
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
      toast({ title: 'Check result recorded' });
    } catch (err: unknown) {
      const fields = apiFieldErrors(err);
      setCheckErrors(fields);
      if (!fields.reason && !fields.detail && !fields.result) {
        const msg = (err as { message?: string })?.message;
        setCheckFormError(msg || 'Could not save the check.');
      }
    } finally {
      setSavingCheck(false);
    }
  };

  // ---- evidence viewer
  const [docId, setDocId] = useState<string | null>(
    docChecks.find((c) => c.evidence?.state === 'available')?.id || docChecks[0]?.id || null,
  );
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
      toast({ title: 'Secure link opened. This view is recorded in the audit log.' });
    } catch (err: unknown) {
      const msg = (err as { message?: string })?.message;
      setEvidenceError(msg || 'Could not open the document.');
    } finally {
      setOpening(false);
    }
  };

  // ---- decision panel (manager+)
  const [decision, setDecision] = useState<'approve' | 'changes' | 'reject' | 'revoke'>(
    pending ? (allChecksDone ? 'approve' : 'changes') : 'revoke',
  );
  const [internalNote, setInternalNote] = useState('');
  const [applicantMessage, setApplicantMessage] = useState('');
  const [decisionErrors, setDecisionErrors] = useState<Record<string, string>>({});
  const [decisionError, setDecisionError] = useState('');
  const [deciding, setDeciding] = useState(false);
  const canAct = canDecide && (pending || current);

  const handleDecision = async (e?: React.FormEvent) => {
    e?.preventDefault?.();
    if (!canAct || deciding) return;
    setDeciding(true);
    setDecisionErrors({});
    setDecisionError('');
    try {
      const body = {
        reason: internalNote,
        applicant_message: applicantMessage.trim() || undefined,
      };
      let updated: AdminVerificationDetail;
      if (decision === 'approve') {
        updated = await api.admin.verifications.approve(detail.id, internalNote);
        toast({
          title: `Verification approved for ${caseId(detail.id)}`,
          description: 'Verified badge active.',
        });
      } else if (decision === 'revoke') {
        updated = await api.admin.verifications.revoke(detail.id, body);
        toast({
          title: `Verification revoked for ${caseId(detail.id)}`,
          description: 'The applicant has been notified.',
        });
      } else {
        updated = await api.admin.verifications.reject(detail.id, body);
        toast({
          title:
            decision === 'changes'
              ? `Change request sent for ${caseId(detail.id)}`
              : `Application rejected for ${caseId(detail.id)}`,
        });
      }
      onChange(updated);
      onDecided();
    } catch (err: unknown) {
      const fields = apiFieldErrors(err);
      setDecisionErrors(fields);
      if (!fields.reason && !fields.applicant_message) {
        const msg = (err as { message?: string })?.message;
        setDecisionError(msg || 'The decision could not be saved.');
      }
    } finally {
      setDeciding(false);
    }
  };

  const subject = detail.subject;
  const title = `${detail.applicant_name || subject.name} — ${typeLabel(detail.verification_type)} Review`;
  const passedCount = detail.checks.filter(
    (c) => c.result === 'passed' || c.result === 'skipped',
  ).length;
  const checkPct = detail.checks.length
    ? Math.round((passedCount * 100) / detail.checks.length)
    : 0;

  return (
    <AppShell role="admin" userName={adminName}>
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Admin', href: '/admin/dashboard' },
            { label: 'Verifications', href: '/admin/verifications' },
            { label: caseId(detail.id) },
          ]}
          title={title}
          subtitle={
            pending
              ? `Case ${caseId(detail.id)} · SLA: ${sla.text}`
              : `Case ${caseId(detail.id)} · Status: ${label(detail.status)}`
          }
          actions={
            canAct ? (
              <Button
                variant="dark"
                loading={deciding}
                disabled={deciding || (decision === 'approve' && !allChecksDone)}
                onClick={() => handleDecision()}
              >
                <Icon name="trust" size={16} />
                <span>{deciding ? 'Saving…' : 'Submit verification decision'}</span>
              </Button>
            ) : undefined
          }
        />

        {/* Row 1: Hero Applicant Entity Context (2) + Determination Panel (1) */}
        <div className="fm-row">
          <Card
            variant="hero"
            style={{
              flex: '2 1 420px',
              minWidth: 0,
              display: 'flex',
              flexDirection: 'column',
              justifyContent: 'space-between',
              gap: 16,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <span className="fm-eyebrow">Applicant entity context</span>
                <h2
                  className="fm-display"
                  style={{ margin: '4px 0 0', fontSize: 26, fontWeight: 800, letterSpacing: '-0.025em' }}
                >
                  {subject.name}
                  {subject.deleted && ' (deleted)'}
                </h2>
                <div style={{ fontSize: 13, opacity: 0.85, marginTop: 4 }}>
                  {roleTypeLabel(detail)} · {detail.region || '—'} ·{' '}
                  {RISK_LABEL[detail.risk] || detail.risk}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Badge variant={statusVariant(subject.status)}>{label(subject.status)}</Badge>
                <Badge variant={pending ? 'warn' : statusVariant(detail.status)}>
                  {pending ? `SLA: ${sla.text}` : label(detail.status)}
                </Badge>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, opacity: 0.85 }}>
                <span>Checklist progress</span>
                <span>
                  {passedCount} of {detail.checks.length} checks complete
                </span>
              </div>
              <ProgressBar value={checkPct} aria-label="Verification checklist progress" />
            </div>

            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(165px, 1fr))',
                gap: 12,
                paddingTop: 12,
                borderTop: '1px solid rgba(246, 241, 231, 0.16)',
                fontSize: 13,
              }}
            >
              <div>
                <div style={{ opacity: 0.72, fontSize: 12 }}>
                  {subject.kind === 'organization' ? 'Organization type' : 'Email'}
                </div>
                <div style={{ fontWeight: 600, marginTop: 2, textTransform: subject.kind === 'organization' ? 'capitalize' : 'none' }}>
                  {subject.kind === 'organization'
                    ? label(subject.org_type)
                    : subject.email || '—'}
                </div>
              </div>
              <div>
                <div style={{ opacity: 0.72, fontSize: 12 }}>Representative</div>
                <div style={{ fontWeight: 600, marginTop: 2 }}>
                  {detail.submitted_by?.display_name || '—'}
                </div>
              </div>
              <div>
                <div style={{ opacity: 0.72, fontSize: 12 }}>Submitted</div>
                <div style={{ fontWeight: 600, marginTop: 2 }}>
                  {fmtDateTime(detail.submitted_at)}
                </div>
              </div>
              <div>
                <div style={{ opacity: 0.72, fontSize: 12 }}>
                  {detail.expires_at ? 'Expires' : 'On platform since'}
                </div>
                <div style={{ fontWeight: 600, marginTop: 2 }}>
                  {detail.expires_at
                    ? `${fmtDate(detail.expires_at)}${current ? ` (${expiresIn(detail.expires_at)})` : ''}`
                    : fmtDate(subject.created_at)}
                </div>
              </div>
            </div>

            {detail.history.length > 0 && (
              <div style={{ paddingTop: 10, borderTop: '1px solid rgba(246, 241, 231, 0.16)' }}>
                <div style={{ fontSize: 12, opacity: 0.78, marginBottom: 6 }}>Previous requests</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                  {detail.history.map((h) => (
                    <Link
                      key={h.id}
                      href={`/admin/verifications/${h.verification_type}/${h.id}`}
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 8,
                        padding: '6px 12px',
                        borderRadius: 'var(--fm-r-pill)',
                        background: 'rgba(246, 241, 231, 0.12)',
                        color: 'var(--fm-cream)',
                        fontSize: 12,
                        fontWeight: 600,
                      }}
                    >
                      <span>
                        {typeLabel(h.verification_type)} · {fmtDate(h.submitted_at)}
                      </span>
                      <Badge variant={statusVariant(h.status)}>{label(h.status)}</Badge>
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </Card>

          {/* Determination Panel */}
          <Card style={{ flex: '1 1 300px', minWidth: 0 }}>
            <h2 className="fm-card-title" style={{ margin: '0 0 12px', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Icon name="trust" size={18} />
              <span>Determination panel</span>
            </h2>

            {!canAct ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ color: 'var(--fm-muted)' }}>Status</span>
                  <Badge variant={statusVariant(detail.status)}>{label(detail.status)}</Badge>
                </div>
                {detail.reviewed_by && (
                  <p style={{ margin: 0, color: 'var(--fm-muted)' }}>
                    Decided by <strong>{detail.reviewed_by.display_name}</strong> on{' '}
                    {fmtDateTime(detail.reviewed_at)}
                  </p>
                )}
                {detail.applicant_message && (
                  <Card variant="soft" style={{ padding: 12 }}>
                    <div style={{ fontSize: 11, color: 'var(--fm-muted)', marginBottom: 4 }}>
                      Notice to applicant
                    </div>
                    <p style={{ margin: 0 }}>{detail.applicant_message}</p>
                  </Card>
                )}
                {detail.decision_reason && (
                  <Card style={{ padding: 12 }}>
                    <div style={{ fontSize: 11, color: 'var(--fm-muted)', marginBottom: 4 }}>
                      Internal reviewer note
                    </div>
                    <p style={{ margin: 0 }}>{detail.decision_reason}</p>
                  </Card>
                )}
                {!canDecide && (pending || current) && (
                  <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)' }}>
                    Approve, reject and revoke need manager level.
                  </p>
                )}
              </div>
            ) : (
              <form onSubmit={handleDecision} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
                    Action
                  </span>
                  {pending ? (
                    <>
                      <DecisionOption
                        value="approve"
                        current={decision}
                        onChange={setDecision}
                        disabled={!allChecksDone}
                      >
                        Approve &amp; Grant Badge
                      </DecisionOption>
                      <DecisionOption value="changes" current={decision} onChange={setDecision}>
                        Request Changes
                      </DecisionOption>
                      <DecisionOption value="reject" current={decision} onChange={setDecision}>
                        Reject with Reason
                      </DecisionOption>
                    </>
                  ) : (
                    <DecisionOption value="revoke" current={decision} onChange={setDecision}>
                      Revoke Verification
                    </DecisionOption>
                  )}
                  {pending && !allChecksDone && (
                    <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                      Approval opens once every check is passed or skipped.
                    </span>
                  )}
                </div>

                {decision !== 'approve' && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <label htmlFor="applicant-msg" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
                      Notice to applicant
                    </label>
                    <textarea
                      id="applicant-msg"
                      rows={3}
                      maxLength={1000}
                      value={applicantMessage}
                      onChange={(e) => setApplicantMessage(e.target.value)}
                      placeholder={
                        decision === 'changes'
                          ? 'What should they fix before sending it again?'
                          : 'Emailed to the applicant…'
                      }
                      aria-invalid={Boolean(decisionErrors.applicant_message)}
                      className="fm-input"
                      style={{ minHeight: 84, padding: '10px 12px', resize: 'vertical' }}
                    />
                    {decisionErrors.applicant_message && (
                      <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                        {decisionErrors.applicant_message}
                      </span>
                    )}
                  </div>
                )}

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <label htmlFor="internal-note" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
                    Internal reviewer note (audit trail)
                  </label>
                  <textarea
                    id="internal-note"
                    rows={2}
                    maxLength={500}
                    value={internalNote}
                    onChange={(e) => setInternalNote(e.target.value)}
                    placeholder="Private audit log entry (3–500 characters)…"
                    aria-invalid={Boolean(decisionErrors.reason)}
                    className="fm-input"
                    style={{ minHeight: 72, padding: '10px 12px', resize: 'vertical' }}
                  />
                  {decisionErrors.reason && (
                    <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                      {decisionErrors.reason}
                    </span>
                  )}
                </div>

                {decisionError && <Banner>{decisionError}</Banner>}

                <Button
                  type="submit"
                  variant="primary"
                  loading={deciding}
                  disabled={deciding || (decision === 'approve' && !allChecksDone)}
                  style={{ width: '100%' }}
                >
                  {deciding ? 'Saving…' : 'Confirm decision'}
                </Button>
              </form>
            )}
          </Card>
        </div>

        {/* Row 2: Verification Checklist (1) + Statutory Evidence Viewer (1.2) */}
        <div className="fm-row">
          <Card style={{ flex: '1 1 380px', minWidth: 0 }}>
            <h2 className="fm-section-title" style={{ margin: '0 0 8px', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Icon name="tasks" size={18} />
              <span>Verification checklist</span>
            </h2>
            <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--fm-muted)' }}>
              {pending
                ? canReview
                  ? 'Select a check to record its result before approving.'
                  : 'Check results are recorded by support staff and above.'
                : 'Check results as recorded when this request was decided.'}
            </p>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {detail.checks.map((item) => {
                const done = item.result === 'passed' || item.result === 'skipped';
                const editable = canReview && pending;
                const isEditing = editing === item.id;
                return (
                  <div
                    key={item.id}
                    style={{
                      borderRadius: 'var(--fm-r-sm)',
                      border: isEditing ? '1px solid var(--fm-green)' : '1px solid var(--fm-border)',
                      background: 'var(--fm-bg)',
                      padding: 12,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
                      <label
                        style={{
                          display: 'flex',
                          alignItems: 'flex-start',
                          gap: 10,
                          flex: 1,
                          minWidth: 0,
                          cursor: editable ? 'pointer' : 'default',
                        }}
                      >
                        <input
                          type="checkbox"
                          checked={done}
                          disabled={!editable}
                          onChange={() => openCheck(item)}
                          aria-label={`Record result for ${checkLabel(item.check_name)}`}
                          style={{ marginTop: 3 }}
                        />
                        <span style={{ flex: 1, minWidth: 0 }}>
                          <span style={{ display: 'block', fontWeight: 700, fontSize: 13 }}>
                            {checkLabel(item.check_name)}
                          </span>
                          {item.detail && (
                            <span style={{ display: 'block', fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                              {item.detail}
                            </span>
                          )}
                          {item.checked_by && (
                            <span style={{ display: 'block', fontSize: 11, color: 'var(--fm-muted)', marginTop: 2 }}>
                              {item.checked_by.display_name} · {fmtDateTime(item.checked_at)}
                            </span>
                          )}
                        </span>
                      </label>
                      <Badge variant={statusVariant(item.result)}>{label(item.result)}</Badge>
                    </div>

                    {isEditing && (
                      <form
                        onSubmit={saveCheck}
                        style={{
                          marginTop: 12,
                          paddingTop: 12,
                          borderTop: '1px solid var(--fm-border)',
                          display: 'flex',
                          flexDirection: 'column',
                          gap: 10,
                        }}
                      >
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <label htmlFor="check-result" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
                            Result
                          </label>
                          <select
                            id="check-result"
                            value={checkForm.result}
                            onChange={(e) =>
                              setCheckForm({
                                ...checkForm,
                                result: e.target.value as VerificationCheckResult,
                              })
                            }
                            className="fm-input"
                            style={{ minHeight: 40 }}
                          >
                            {RESULT_CHOICES.map((c) => (
                              <option key={c.value} value={c.value}>
                                {c.label}
                              </option>
                            ))}
                          </select>
                          {checkErrors.result && (
                            <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                              {checkErrors.result}
                            </span>
                          )}
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <label htmlFor="check-detail" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
                            Finding (internal, optional)
                          </label>
                          <textarea
                            id="check-detail"
                            rows={2}
                            maxLength={1000}
                            value={checkForm.detail}
                            onChange={(e) => setCheckForm({ ...checkForm, detail: e.target.value })}
                            placeholder="e.g. CIN matches the MCA record"
                            aria-invalid={Boolean(checkErrors.detail)}
                            className="fm-input"
                            style={{ minHeight: 68, padding: '8px 10px' }}
                          />
                          {checkErrors.detail && (
                            <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                              {checkErrors.detail}
                            </span>
                          )}
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                          <label htmlFor="check-reason" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
                            Reason (recorded in the audit log)
                          </label>
                          <textarea
                            id="check-reason"
                            rows={2}
                            maxLength={500}
                            value={checkForm.reason}
                            onChange={(e) => setCheckForm({ ...checkForm, reason: e.target.value })}
                            placeholder="3–500 characters"
                            aria-invalid={Boolean(checkErrors.reason)}
                            className="fm-input"
                            style={{ minHeight: 68, padding: '8px 10px' }}
                          />
                          {checkErrors.reason && (
                            <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                              {checkErrors.reason}
                            </span>
                          )}
                        </div>

                        {checkFormError && <Banner>{checkFormError}</Banner>}

                        <div style={{ display: 'flex', gap: 8 }}>
                          <Button type="submit" variant="sm" loading={savingCheck}>
                            {savingCheck ? 'Saving…' : 'Save result'}
                          </Button>
                          <Button
                            variant="sm"
                            onClick={() => setEditing(null)}
                            disabled={savingCheck}
                          >
                            Cancel
                          </Button>
                        </div>
                      </form>
                    )}
                  </div>
                );
              })}
            </div>
          </Card>

          {/* Statutory Evidence Document */}
          <Card style={{ flex: '1.2 1 420px', minWidth: 0 }}>
            <h2 className="fm-section-title" style={{ margin: '0 0 12px', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
              <Icon name="documents" size={18} />
              <span>Statutory evidence document</span>
            </h2>

            {docChecks.length === 0 ? (
              <EmptyState
                icon="documents"
                title="No documents for this check type"
                description="Every check on this request is a review step without an uploaded file."
                actionLabel="Back to queue"
                actionHref="/admin/verifications"
              />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {docChecks.length > 1 && (
                  <FilterChips
                    ariaLabel="Select evidence document"
                    value={docId || ''}
                    onChange={(val) => {
                      setDocId(val);
                      setEvidenceError('');
                    }}
                    options={docChecks.map((c) => ({
                      value: c.id,
                      label: checkLabel(c.check_name),
                    }))}
                  />
                )}

                {doc && (
                  <>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        flexWrap: 'wrap',
                        paddingBottom: 10,
                        borderBottom: '1px solid var(--fm-track)',
                        fontSize: 13,
                      }}
                    >
                      <span>
                        File: <strong>{doc.evidence?.file_name || '—'}</strong>
                      </span>
                      <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                        {[
                          fmtBytes(doc.evidence?.byte_size),
                          doc.evidence?.uploaded_at &&
                            `Uploaded ${fmtDateTime(doc.evidence.uploaded_at)}`,
                        ]
                          .filter(Boolean)
                          .join(' · ') || '—'}
                      </span>
                    </div>

                    <Card
                      variant="soft"
                      style={{
                        minHeight: 320,
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                        gap: 16,
                      }}
                    >
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                        <div
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 8,
                            paddingBottom: 10,
                            borderBottom: '1px solid var(--fm-border)',
                          }}
                        >
                          <span style={{ fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fm-green)' }}>
                            {checkLabel(doc.check_name)}
                          </span>
                          <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                            {doc.evidence?.mime_type || ''}
                          </span>
                        </div>

                        {doc.evidence?.state === 'available' ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'flex-start' }}>
                            <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-ink)' }}>
                              The file is kept in private storage. Opening it creates a short-lived signed link, and the view is recorded in the audit log as sensitive access.
                            </p>
                            <Button
                              variant="dark"
                              loading={opening}
                              onClick={openEvidence}
                            >
                              <Icon name="openElsewhere" size={16} />
                              <span>{opening ? 'Opening…' : 'Open document securely'}</span>
                            </Button>
                            {evidenceError && <Banner>{evidenceError}</Banner>}
                          </div>
                        ) : doc.evidence?.state === 'not_ready' ? (
                          <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                            This file is still being uploaded or scanned. Try again shortly.
                          </p>
                        ) : (
                          <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                            No file is available for this check: it was deleted by its owner after submission or was never attached.
                          </p>
                        )}
                      </div>

                      <div
                        style={{
                          paddingTop: 12,
                          borderTop: '1px solid var(--fm-border)',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          fontSize: 12,
                        }}
                      >
                        <span style={{ color: 'var(--fm-muted)' }}>Private storage · audited access</span>
                        <Badge variant={statusVariant(doc.result)}>{label(doc.result)}</Badge>
                      </div>
                    </Card>
                  </>
                )}
              </div>
            )}
          </Card>
        </div>
      </div>
    </AppShell>
  );
}

function DecisionOption<T extends string>({
  value,
  current,
  onChange,
  disabled = false,
  children,
}: {
  value: T;
  current: T;
  onChange: (val: T) => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  const checked = current === value;
  return (
    <label
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: '10px 12px',
        borderRadius: 'var(--fm-r-sm)',
        border: checked ? '1px solid var(--fm-green)' : '1px solid var(--fm-border)',
        background: checked ? 'var(--fm-green-soft)' : 'var(--fm-surface)',
        opacity: disabled ? 0.55 : 1,
        cursor: disabled ? 'not-allowed' : 'pointer',
        fontSize: 13,
        fontWeight: 600,
      }}
    >
      <input
        type="radio"
        name="decision"
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={() => onChange(value)}
      />
      <span>{children}</span>
    </label>
  );
}

function VerificationReviewContent({ id }: { id?: string }) {
  const router = useRouter();
  const adminAuth = useAdminAuth() as unknown as {
    admin?: { name?: string | null; email?: string | null } | null;
    hasPermission?: (perm: string) => boolean;
  } | null;
  const adminName = adminAuth?.admin?.name || adminAuth?.admin?.email || 'Admin';
  const canReview = adminAuth?.hasPermission
    ? adminAuth.hasPermission('verifications.review')
    : false;
  const canDecide = adminAuth?.hasPermission
    ? adminAuth.hasPermission('verifications.decide')
    : false;

  const [detail, setDetail] = useState<AdminVerificationDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    if (!id) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.admin.verifications
      .get(id, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setDetail(res);
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; status?: number; message?: string };
        if (e?.name === 'AbortError' || controller.signal.aborted) return;
        setError(
          e?.status === 404 || e?.status === 422
            ? 'This verification request does not exist.'
            : e?.message || 'Could not load this verification request.',
        );
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [id, reloadKey]);

  if (loading && !detail) {
    return (
      <AppShell role="admin" userName={adminName}>
        <AdminVerificationDetailSkeletonContent />
      </AppShell>
    );
  }

  if (error || !detail) {
    return (
      <AppShell role="admin" userName={adminName}>
        <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Admin', href: '/admin/dashboard' },
              { label: 'Verifications', href: '/admin/verifications' },
              { label: 'Review' },
            ]}
            title="Verification review"
          />
          <Banner
            action={
              <Button variant="sm" onClick={reload}>
                Retry
              </Button>
            }
          >
            <strong>Could not open this request.</strong> {error}
          </Banner>
        </div>
      </AppShell>
    );
  }

  return (
    <ReviewWorkspace
      detail={detail}
      onChange={setDetail}
      canReview={canReview}
      canDecide={canDecide}
      adminName={adminName}
      onDecided={() => setTimeout(() => router.push('/admin/verifications'), 700)}
    />
  );
}

export default function VerificationReviewPage({
  params,
}: {
  params?: { type?: string; id?: string };
}) {
  return (
    <AdminRoleGuard adminLevel="support">
      <ToastProvider>
        <Suspense
          fallback={
            <AppShell role="admin">
              <AdminVerificationDetailSkeletonContent />
            </AppShell>
          }
        >
          <VerificationReviewContent id={params?.id} />
        </Suspense>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
