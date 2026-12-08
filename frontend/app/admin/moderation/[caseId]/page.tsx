'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  ProgressBar,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { ReasonDrawer } from '@/components/ui/ReasonDrawer';
import RoleGuard from '@/components/role-guard';
import {
  api,
  type AdminCaseDetail,
  type ModerationPriority,
  type ModerationResolutionAction,
} from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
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
import { AdminModerationCaseSkeletonContent } from './loading';

const HISTORY_LABEL: Record<string, string> = {
  'moderation.case.opened': 'Case opened by staff',
  'moderation.case.updated': 'Case updated',
  'moderation.case.assigned': 'Assignment changed',
  'moderation.case.escalated': 'Escalated',
  'moderation.case.resolved': 'Resolved',
  'moderation.report.dismissed': 'Report dismissed',
};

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

function ModerationCaseView({ caseId }: { caseId?: string }) {
  const adminAuth = useAdminAuth() as unknown as {
    admin?: { id?: string; name?: string | null; email?: string | null } | null;
    hasPermission?: (perm: string) => boolean;
  } | null;
  const admin = adminAuth?.admin ?? null;
  const canTriage = adminAuth?.hasPermission ? adminAuth.hasPermission('moderation.triage') : false;
  const canEnforce = adminAuth?.hasPermission
    ? adminAuth.hasPermission('moderation.enforce')
    : false;
  const { toast } = useToast();

  const [detail, setDetail] = useState<AdminCaseDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [blurred, setBlurred] = useState(true);
  const [actionChoice, setActionChoice] = useState<ModerationResolutionAction | ''>('');
  const [actionReason, setActionReason] = useState('');
  const [actionNote, setActionNote] = useState('');
  const [actionErrors, setActionErrors] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState('');
  const [saving, setSaving] = useState(false);
  const [triage, setTriage] = useState<{ status: string; priority: string }>({
    status: '',
    priority: '',
  });
  const [dialog, setDialog] = useState<'triage' | 'escalate' | null>(null);
  const [assignError, setAssignError] = useState('');

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    if (!caseId) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.admin.moderation
      .getCase(caseId, controller.signal)
      .then((d) => {
        if (controller.signal.aborted) return;
        setDetail(d);
        setTriage({
          status: TRIAGE_STATUSES.includes(d.status) ? d.status : '',
          priority: d.priority,
        });
        const opts = actionsFor(d.subject.type) as Array<{
          value: ModerationResolutionAction;
          label: string;
          manager: boolean;
        }>;
        setActionChoice((prev) => prev || opts.find((a) => !a.manager || canEnforce)?.value || '');
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; status?: number; message?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) {
          setError(
            e?.status === 404
              ? 'This case does not exist.'
              : e?.message || 'Could not load this case.',
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [caseId, reloadKey, canEnforce]);

  const handleExecuteAction = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!detail || !actionChoice) return;
    setSaving(true);
    setActionErrors({});
    setActionError('');
    try {
      await api.admin.moderation.resolveCase(detail.id, {
        action: actionChoice,
        reason: actionReason,
        note: actionNote.trim() || null,
      });
      toast({
        title:
          actionChoice === 'dismissed'
            ? `Report dismissed for case ${caseRef(detail.id)}.`
            : `Action ${actionChoice.toUpperCase()} applied to case ${caseRef(detail.id)}.`,
        description: actionChoice === 'dismissed' ? undefined : 'Audit record generated.',
      });
      setActionReason('');
      setActionNote('');
      reload();
    } catch (err: unknown) {
      const fields = apiFieldErrors(err);
      setActionErrors(fields);
      if (!fields.reason && !fields.action && !fields.note) {
        const msg = (err as { message?: string })?.message;
        setActionError(msg || 'The action could not be completed.');
      }
    } finally {
      setSaving(false);
    }
  };

  const assign = async (assigneeId: string | null) => {
    if (!detail) return;
    setAssignError('');
    try {
      await api.admin.moderation.assignCase(detail.id, { assignee_id: assigneeId });
      toast({
        title: assigneeId
          ? `You are now assigned to ${caseRef(detail.id)}`
          : `${caseRef(detail.id)} is unassigned`,
      });
      reload();
    } catch (err: unknown) {
      const msg = (err as { message?: string })?.message;
      setAssignError(msg || 'The assignment could not be changed.');
    }
  };

  return (
    <AppShell role="admin" userName={admin?.name || admin?.email || 'Admin'}>
      {loading && !detail ? (
        <AdminModerationCaseSkeletonContent />
      ) : error || !detail ? (
        <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Admin', href: '/admin/dashboard' },
              { label: 'Moderation', href: '/admin/moderation' },
              { label: 'Case' },
            ]}
            title="Moderation case"
          />
          <Banner
            action={
              <Button variant="sm" onClick={reload}>
                Retry
              </Button>
            }
          >
            <strong>Could not load this case.</strong> {error}
          </Banner>
        </div>
      ) : (
        <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {(() => {
            const active = ACTIVE_STATUSES.includes(detail.status);
            const escalated = detail.status === 'escalated';
            const canChange = active && canTriage && (!escalated || canEnforce);
            const mine = Boolean(detail.assigned_to?.id && detail.assigned_to.id === admin?.id);
            const subject = detail.subject_detail;
            const options = actionsFor(detail.subject.type) as Array<{
              value: ModerationResolutionAction;
              label: string;
              manager: boolean;
            }>;
            const sla = slaText(detail);

            type TriageStatus = 'triaged' | 'in_review' | 'awaiting_info';
            const triageChanges: { status?: TriageStatus; priority?: ModerationPriority } = {};
            if (triage.status && triage.status !== detail.status) {
              triageChanges.status = triage.status as TriageStatus;
            }
            if (triage.priority && triage.priority !== detail.priority) {
              triageChanges.priority = triage.priority as ModerationPriority;
            }
            const hasTriageChange = Object.keys(triageChanges).length > 0;

            return (
              <>
                <PageHeader
                  breadcrumbs={[
                    { label: 'Admin', href: '/admin/dashboard' },
                    { label: 'Moderation', href: '/admin/moderation' },
                    { label: caseRef(detail.id) },
                  ]}
                  title={`${subjectText(detail.subject)}: ${policyText(detail)}`}
                  subtitle={`Priority ${detail.priority} · SLA: ${sla.text} · Assigned to ${detail.assigned_to?.display_name || 'nobody'} · Opened ${fmtDateTime(detail.created_at)}`}
                  actions={
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      {canChange && !mine && (!detail.assigned_to || canEnforce) && admin?.id && (
                        <Button variant="ghost" onClick={() => assign(admin.id ?? null)}>
                          <Icon name="candidates" size={16} />
                          <span>Assign to me</span>
                        </Button>
                      )}
                      {canChange && mine && (
                        <Button variant="ghost" onClick={() => assign(null)}>
                          <Icon name="candidates" size={16} />
                          <span>Unassign me</span>
                        </Button>
                      )}
                      {active && canTriage && !escalated && (
                        <Button variant="ghost" onClick={() => setDialog('escalate')}>
                          <Icon name="warning" size={16} />
                          <span>Escalate</span>
                        </Button>
                      )}
                      {canChange && (
                        <Button
                          variant="dark"
                          disabled={saving || !actionChoice}
                          onClick={() => {
                            const form = document.getElementById(
                              'moderation-action-form',
                            ) as HTMLFormElement | null;
                            form?.requestSubmit();
                          }}
                        >
                          <Icon name="moderation" size={16} />
                          <span>Enforce policy action</span>
                        </Button>
                      )}
                    </div>
                  }
                />

                {loading && <ProgressBar value={65} aria-label="Refreshing case" />}
                {assignError && <Banner>{assignError}</Banner>}

                {/* Row 1: Hero Content Snapshot (2) + Policy Action Ladder (1) */}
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
                        <span className="fm-eyebrow">Reported content snapshot</span>
                        <h2
                          className="fm-display"
                          style={{ margin: '4px 0 0', fontSize: 24, fontWeight: 800, letterSpacing: '-0.025em' }}
                        >
                          {targetLabel(subject.type)} &ldquo;{subject.label || subject.id}&rdquo;
                        </h2>
                        <div style={{ fontSize: 13, opacity: 0.85, marginTop: 4 }}>
                          {subject.org_name && subject.type !== 'organization'
                            ? `${subject.org_name} · `
                            : ''}
                          Current state:{' '}
                          <strong style={{ textTransform: 'capitalize' }}>
                            {subject.exists ? subject.status || '—' : subject.status || 'gone'}
                          </strong>
                        </div>
                      </div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                        <Badge variant="warn">{detail.severity} severity</Badge>
                        <Badge variant="soft">
                          {(SOURCE_LABEL as Record<string, string>)[detail.source] || detail.source} · {statusLabel(detail.status)}
                        </Badge>
                      </div>
                    </div>

                    <div
                      style={{
                        borderRadius: 'var(--fm-r-md)',
                        background: 'rgba(246, 241, 231, 0.1)',
                        border: '1px solid rgba(246, 241, 231, 0.18)',
                        padding: 16,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                        <span style={{ fontWeight: 700, fontSize: 13 }}>
                          {subject.label || targetLabel(subject.type)}
                        </span>
                        {subject.preview && (
                          <Button
                            variant="light"
                            onClick={() => setBlurred(!blurred)}
                            style={{ minHeight: 34, padding: '0 12px', fontSize: 12 }}
                          >
                            {blurred ? 'Reveal blurred content' : 'Blur content'}
                          </Button>
                        )}
                      </div>
                      <p
                        style={{
                          margin: 0,
                          fontSize: 13,
                          lineHeight: 1.55,
                          whiteSpace: 'pre-line',
                          filter: blurred && subject.preview ? 'blur(5px)' : 'none',
                          userSelect: blurred && subject.preview ? 'none' : 'auto',
                        }}
                      >
                        {subject.preview ||
                          (subject.exists
                            ? 'No text to preview for this subject.'
                            : 'This subject no longer exists.')}
                      </p>
                    </div>

                    <div style={{ fontSize: 13, opacity: 0.88 }}>
                      Corroborating reports: <strong>{fmtCount(detail.report_count)}</strong> open of{' '}
                      <strong>{fmtCount(detail.reports_total)}</strong> filed
                    </div>
                  </Card>

                  {/* Policy Action Ladder */}
                  <Card style={{ flex: '1 1 300px', minWidth: 0 }}>
                    <h2 className="fm-card-title" style={{ margin: '0 0 12px', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Icon name="policies" size={18} />
                      <span>Policy action ladder</span>
                    </h2>

                    {!active ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <span style={{ color: 'var(--fm-muted)' }}>Decision</span>
                          <Badge variant={detail.resolution_action === 'dismissed' ? 'soft' : 'warn'}>
                            {(ACTION_LABEL as Record<string, string>)[detail.resolution_action || ''] || statusLabel(detail.status)}
                          </Badge>
                        </div>
                        <p style={{ margin: 0, color: 'var(--fm-muted)' }}>
                          Decided by <strong>{detail.resolved_by?.display_name || 'staff'}</strong> on{' '}
                          {fmtDateTime(detail.resolved_at)}.
                        </p>
                        {detail.resolution_note && (
                          <Card variant="soft" style={{ padding: 12 }}>
                            <p style={{ margin: 0, whiteSpace: 'pre-line' }}>
                              {detail.resolution_note}
                            </p>
                          </Card>
                        )}
                        {detail.resolution_action === 'warned' && (
                          <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)' }}>
                            The warning is recorded only; no notice was sent.
                          </p>
                        )}
                      </div>
                    ) : !canChange ? (
                      <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                        {escalated
                          ? 'This case is escalated: a manager must decide it.'
                          : 'Your access level cannot act on cases.'}
                      </p>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                        {/* Triage */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingBottom: 14, borderBottom: '1px solid var(--fm-track)' }}>
                          <div style={{ fontWeight: 700, fontSize: 13 }}>Triage</div>
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                              <span style={{ fontSize: 11, color: 'var(--fm-muted)' }}>Status</span>
                              <select
                                value={triage.status}
                                onChange={(e) =>
                                  setTriage((t) => ({ ...t, status: e.target.value }))
                                }
                                className="fm-input"
                                style={{ minHeight: 38 }}
                              >
                                {!TRIAGE_STATUSES.includes(detail.status) && (
                                  <option value="">{statusLabel(detail.status)}</option>
                                )}
                                {TRIAGE_STATUSES.map((st) => (
                                  <option key={st} value={st}>
                                    {statusLabel(st)}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                              <span style={{ fontSize: 11, color: 'var(--fm-muted)' }}>Priority</span>
                              <select
                                value={triage.priority}
                                onChange={(e) =>
                                  setTriage((t) => ({ ...t, priority: e.target.value }))
                                }
                                className="fm-input"
                                style={{ minHeight: 38, textTransform: 'capitalize' }}
                              >
                                {PRIORITIES.map((p) => (
                                  <option key={p} value={p}>
                                    {p}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>
                          <Button
                            variant="sm"
                            disabled={!hasTriageChange}
                            onClick={() => setDialog('triage')}
                          >
                            Save triage
                          </Button>
                        </div>

                        {/* Enforcement Action */}
                        <form
                          id="moderation-action-form"
                          onSubmit={handleExecuteAction}
                          style={{ display: 'flex', flexDirection: 'column', gap: 12 }}
                        >
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
                              Select enforcement action
                            </span>
                            {options.map((o) => {
                              const locked = o.manager && !canEnforce;
                              const checked = actionChoice === o.value;
                              return (
                                <label
                                  key={o.value}
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 10,
                                    padding: '8px 10px',
                                    borderRadius: 'var(--fm-r-sm)',
                                    border: checked
                                      ? '1px solid var(--fm-green)'
                                      : '1px solid var(--fm-border)',
                                    background: checked ? 'var(--fm-green-soft)' : 'var(--fm-surface)',
                                    opacity: locked ? 0.55 : 1,
                                    cursor: locked ? 'not-allowed' : 'pointer',
                                    fontSize: 12,
                                    fontWeight: 600,
                                  }}
                                >
                                  <input
                                    type="radio"
                                    name="action"
                                    value={o.value}
                                    checked={checked}
                                    disabled={locked}
                                    onChange={() => setActionChoice(o.value)}
                                  />
                                  <span>
                                    {o.label}
                                    {locked ? ' · manager' : ''}
                                  </span>
                                </label>
                              );
                            })}
                            {actionErrors.action && (
                              <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                                {actionErrors.action}
                              </span>
                            )}
                          </div>

                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            <label htmlFor="moderation-action-reason" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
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
                              className="fm-input"
                              style={{ minHeight: 76, padding: '8px 10px' }}
                            />
                            {actionErrors.reason && (
                              <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                                {actionErrors.reason}
                              </span>
                            )}
                          </div>

                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            <label htmlFor="moderation-action-note" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
                              Resolution note (optional, staff only)
                            </label>
                            <textarea
                              id="moderation-action-note"
                              value={actionNote}
                              onChange={(e) => setActionNote(e.target.value)}
                              rows={2}
                              maxLength={2000}
                              aria-invalid={Boolean(actionErrors.note)}
                              className="fm-input"
                              style={{ minHeight: 64, padding: '8px 10px' }}
                            />
                            {actionErrors.note && (
                              <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                                {actionErrors.note}
                              </span>
                            )}
                          </div>

                          {actionError && <Banner>{actionError}</Banner>}

                          <Button
                            type="submit"
                            variant="primary"
                            loading={saving}
                            disabled={saving || !actionChoice}
                            style={{ width: '100%' }}
                          >
                            {saving ? 'Applying…' : 'Confirm enforcement action'}
                          </Button>
                        </form>
                      </div>
                    )}
                  </Card>
                </div>

                {/* Row 2: Corroborating Reports (1.5) + Case History (1) */}
                <div className="fm-row">
                  <Card style={{ flex: '1.5 1 420px', minWidth: 0 }}>
                    <h2 className="fm-section-title" style={{ margin: '0 0 12px', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Icon name="warning" size={18} />
                      <span>Corroborating reports ({fmtCount(detail.reports.length)})</span>
                    </h2>

                    {detail.reports.length === 0 ? (
                      <EmptyState
                        icon="moderation"
                        title="No user reports"
                        description="This case was opened directly by staff."
                        actionLabel="Back to moderation queue"
                        actionHref="/admin/moderation"
                      />
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {detail.reports.map((r) => (
                          <div
                            key={r.id}
                            style={{
                              borderRadius: 'var(--fm-r-sm)',
                              border: '1px solid var(--fm-border)',
                              background: 'var(--fm-bg)',
                              padding: 12,
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                              <strong style={{ fontSize: 13 }}>{categoryLabel(r.category)}</strong>
                              <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                                {r.reporter
                                  ? `${r.reporter.display_name} (${r.reporter.email})`
                                  : 'Deleted account'}{' '}
                                · {ago(r.created_at)} ·{' '}
                                <span style={{ textTransform: 'capitalize' }}>
                                  {r.status === 'closed' ? 'dismissed' : r.status}
                                </span>
                              </span>
                            </div>
                            <p style={{ margin: '6px 0 0', fontSize: 13, whiteSpace: 'pre-line' }}>
                              {r.description}
                            </p>
                            {r.dismiss_reason && (
                              <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                                Dismissed: {r.dismiss_reason}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>

                  <Card style={{ flex: '1 1 300px', minWidth: 0 }}>
                    <h2 className="fm-section-title" style={{ margin: '0 0 12px', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Icon name="runway" size={18} />
                      <span>Case history</span>
                    </h2>

                    {detail.history.length === 0 ? (
                      <EmptyState
                        icon="runway"
                        title="No staff actions yet"
                        description="Triage updates, assignments, and resolutions appear here."
                        actionLabel="Back to moderation queue"
                        actionHref="/admin/moderation"
                      />
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column' }}>
                        {detail.history.map((h, idx) => (
                          <div
                            key={h.id}
                            style={{
                              padding: '10px 0',
                              borderBottom:
                                idx < detail.history.length - 1
                                  ? '1px solid var(--fm-track)'
                                  : 'none',
                            }}
                          >
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                              <strong style={{ fontSize: 13 }}>
                                {HISTORY_LABEL[h.action] || h.action}
                              </strong>
                              <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                                {h.actor?.display_name || h.actor_role} · {fmtDateTime(h.created_at)}
                              </span>
                            </div>
                            {h.reason && (
                              <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                                {h.reason}
                              </p>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                </div>

                {/* Triage & Escalate ReasonDrawers */}
                <ReasonDrawer
                  open={dialog === 'triage'}
                  title={`Update ${caseRef(detail.id)}`}
                  description={Object.entries(triageChanges)
                    .map(
                      ([k, v]) =>
                        `${k === 'status' ? 'Status' : 'Priority'}: ${
                          k === 'status' ? statusLabel(detail.status) : detail.priority
                        } → ${k === 'status' ? statusLabel(v) : v}`,
                    )
                    .join(' • ')}
                  confirmLabel="Save"
                  onSubmit={async ({ reason }) => {
                    await api.admin.moderation.updateCase(detail.id, { ...triageChanges, reason });
                    toast({ title: `${caseRef(detail.id)} updated` });
                    setDialog(null);
                    reload();
                  }}
                  onClose={() => setDialog(null)}
                />

                <ReasonDrawer
                  open={dialog === 'escalate'}
                  title={`Escalate ${caseRef(detail.id)}`}
                  description="Raises the priority one step and hands the decision to a manager. After escalation only managers can change or resolve the case."
                  confirmLabel="Escalate"
                  onSubmit={async ({ reason }) => {
                    await api.admin.moderation.escalateCase(detail.id, reason);
                    toast({ title: `${caseRef(detail.id)} escalated` });
                    setDialog(null);
                    reload();
                  }}
                  onClose={() => setDialog(null)}
                />
              </>
            );
          })()}
        </div>
      )}
    </AppShell>
  );
}

export default function ModerationCaseDetailPage({
  params,
}: {
  params?: { caseId?: string };
}) {
  return (
    <AdminRoleGuard adminLevel="support">
      <ToastProvider>
        <Suspense
          fallback={
            <AppShell role="admin">
              <AdminModerationCaseSkeletonContent />
            </AppShell>
          }
        >
          <ModerationCaseView caseId={params?.caseId} />
        </Suspense>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
