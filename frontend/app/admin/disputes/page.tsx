'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  Drawer,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  ProgressBar,
  SearchPill,
  SkeletonRow,
  SkeletonTable,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { ReasonDrawer, type ReasonSubmitValues } from '@/components/ui/ReasonDrawer';
import RoleGuard from '@/components/role-guard';
import {
  api,
  type AdminDisputeDetail,
  type AdminDisputeListItem,
  type AdminDisputePage,
} from '@/lib/api/client';

type DisputeStatus = AdminDisputeDetail['status'];
type DisputeOutcome = NonNullable<AdminDisputeDetail['resolution_outcome']>;
type DisputeContextType = NonNullable<AdminDisputeDetail['context']>['type'];
import { useAdminAuth } from '@/lib/auth-context';
import { fmtCount, fmtDate, fmtDateTime } from '../users/format';
import {
  DISPUTE_CONTEXT_LABEL,
  DISPUTE_OUTCOME_LABEL,
  DISPUTE_STATUS_LABEL,
  disputeRef,
  fmtMoney,
  partyName,
} from '../moderation/format';
import { AdminDisputesSkeletonContent } from './loading';

const PAGE_SIZE = 20;
const WORK_STATUSES: Array<Exclude<DisputeStatus, 'resolved'>> = [
  'open',
  'in_review',
  'awaiting_info',
];

type DisputeStatusFilter = 'all' | DisputeStatus;

const STATUS_OPTIONS: Array<{ value: DisputeStatusFilter; label: string }> = [
  { value: 'all', label: 'All disputes' },
  { value: 'open', label: 'Open' },
  { value: 'in_review', label: 'In mediation' },
  { value: 'awaiting_info', label: 'Awaiting info' },
  { value: 'resolved', label: 'Resolved' },
];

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

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

function initialId(): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('id');
}

function partiesText(d: AdminDisputeListItem | AdminDisputeDetail): string {
  return `${partyName(d.claimant)} vs. ${partyName(d.respondent)}`;
}

function statusVariant(status: string): 'soft' | 'warn' {
  return status === 'resolved' ? 'soft' : 'warn';
}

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

function bodyError(err: unknown): string {
  const e = err as { details?: Array<{ loc?: unknown[]; msg?: string }> };
  const d = Array.isArray(e?.details)
    ? e.details.find((x) => Array.isArray(x.loc) && x.loc.every((p) => p === 'body'))
    : null;
  return d?.msg ? String(d.msg).replace(/^Value error, /, '') : '';
}

function DisputesView() {
  const adminAuth = useAdminAuth() as unknown as {
    admin?: { id?: string; name?: string | null; email?: string | null } | null;
    hasPermission?: (perm: string) => boolean;
  } | null;
  const admin = adminAuth?.admin ?? null;
  const canManage = adminAuth?.hasPermission ? adminAuth.hasPermission('disputes.manage') : false;
  const canResolve = adminAuth?.hasPermission ? adminAuth.hasPermission('disputes.resolve') : false;
  const { toast } = useToast();

  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<DisputeStatusFilter>('all');
  const [offset, setOffset] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [manualSync, setManualSync] = useState(false);

  const [page, setPage] = useState<AdminDisputePage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [selectedId, setSelectedId] = useState<string | null>(initialId);
  const [detail, setDetail] = useState<AdminDisputeDetail | null>(null);
  const [detailError, setDetailError] = useState('');
  const [dialog, setDialog] = useState<'status' | 'resolve' | null>(null);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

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
      .then((res) => {
        if (!controller.signal.aborted) setPage(res);
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; message?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) {
          setError(e?.message || 'Could not load the disputes.');
        }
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
      .then((res) => {
        if (!controller.signal.aborted) setDetail(res);
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; message?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) {
          setDetailError(e?.message || 'Could not load this dispute.');
        }
      });
    return () => controller.abort();
  }, [selectedId, reloadKey]);

  useEffect(() => {
    if (!manualSync || loading) return;
    setManualSync(false);
    if (!error) toast({ title: 'Disputes registry refreshed' });
  }, [manualSync, loading, error, toast]);

  const handleRefresh = useCallback(() => {
    setManualSync(true);
    reload();
  }, [reload]);

  const resetFilters = () => {
    setSearchInput('');
    setSearchQuery('');
    setStatusFilter('all');
    setOffset(0);
  };

  const disputes = page?.items ?? [];
  const total = page?.total ?? 0;
  const counts = page?.counts;
  const filtered = Boolean(searchQuery) || statusFilter !== 'all';

  const mine = Boolean(detail?.assigned_to?.id && detail.assigned_to.id === admin?.id);
  const active = Boolean(detail && detail.status !== 'resolved');

  const closeDrawer = () => {
    setSelectedId(null);
    setActionError('');
  };

  const assign = async (assigneeId: string | null) => {
    if (!detail) return;
    setBusy(true);
    setActionError('');
    try {
      const next = await api.admin.disputes.update(detail.id, {
        assignee_id: assigneeId,
        reason: assigneeId ? 'Taking this dispute' : 'Releasing this dispute',
      });
      setDetail(next);
      toast({
        title: assigneeId
          ? `Dispute ${disputeRef(next.id)} assigned to you`
          : `Dispute ${disputeRef(next.id)} released`,
      });
      reload();
    } catch (err: unknown) {
      const msg = (err as { message?: string })?.message;
      setActionError(msg || 'The dispute could not be assigned.');
    } finally {
      setBusy(false);
    }
  };

  const submitStatus = async ({ reason, choice }: ReasonSubmitValues) => {
    if (!detail) return;
    const next = await api.admin.disputes.update(detail.id, {
      status: choice as 'open' | 'in_review' | 'awaiting_info',
      reason,
    });
    toast({
      title: `Dispute ${disputeRef(next.id)} moved to ${(DISPUTE_STATUS_LABEL as Record<string, string>)[next.status] || next.status}`,
    });
    setDialog(null);
    setDetail(next);
    reload();
  };

  const submitResolve = async ({ reason, choice, applicant_message }: ReasonSubmitValues) => {
    if (!detail) return;
    const next = await api.admin.disputes.resolve(detail.id, {
      outcome: choice as DisputeOutcome,
      resolution: applicant_message || '',
      reason,
    });
    toast({
      title: `Dispute ${disputeRef(next.id)} resolved`,
      description:
        (DISPUTE_OUTCOME_LABEL as Record<string, string>)[next.resolution_outcome || ''] ||
        undefined,
    });
    setDialog(null);
    setDetail(next);
    reload();
  };

  return (
    <AppShell role="admin" userName={admin?.name || admin?.email || 'Admin'}>
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Admin', href: '/admin/dashboard' },
            { label: 'Moderation', href: '/admin/moderation' },
            { label: 'Platform Disputes' },
          ]}
          title="Contract Disputes Mediation Console"
          subtitle="Neutral mediation of contested offers, hires, mentorships, and deliverables. The platform holds no escrow."
          actions={
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <Button variant="ghost" loading={loading} onClick={handleRefresh}>
                {!loading && <Icon name="activity" size={16} />}
                <span>{loading ? 'Syncing…' : 'Sync'}</span>
              </Button>
              {canManage && (
                <Button variant="dark" onClick={() => setRecording(true)}>
                  <Icon name="add" size={16} />
                  <span>Record dispute</span>
                </Button>
              )}
            </div>
          }
        />

        {loading && page && <ProgressBar value={65} aria-label="Refreshing disputes" />}

        {/* 4 KPI Stat Cards */}
        <div className="fm-row">
          <StatCard
            className="fm-stat-flex"
            label="Total disputes logged"
            value={counts ? fmtCount(counts.total) : error ? null : '…'}
            icon="policies"
            hint="All-time cases"
          />
          <StatCard
            className="fm-stat-flex"
            label="Active in mediation"
            value={counts ? fmtCount(counts.active) : error ? null : '…'}
            icon="runway"
            hint="Open, in mediation or awaiting info"
          />
          <StatCard
            className="fm-stat-flex"
            label="Past deadline"
            value={counts ? fmtCount(counts.overdue) : error ? null : '…'}
            icon="warning"
            hint="Active disputes past deadline"
          />
          <StatCard
            className="fm-stat-flex"
            label="Resolved cases"
            value={counts ? fmtCount(counts.resolved) : error ? null : '…'}
            icon="done"
            hint="Outcome recorded"
          />
        </div>

        {/* Filter Chips & Search */}
        <Card style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <FilterChips
            ariaLabel="Filter disputes by status"
            value={statusFilter}
            onChange={(val) => {
              setStatusFilter(val as DisputeStatusFilter);
              setOffset(0);
            }}
            options={STATUS_OPTIONS}
          />
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
              paddingTop: 10,
              borderTop: '1px solid var(--fm-track)',
            }}
          >
            <div style={{ flex: '1 1 260px', maxWidth: 420 }}>
              <SearchPill
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                maxLength={100}
                placeholder="Search dispute title or full dispute ID…"
                aria-label="Search disputes"
              />
            </div>
            <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
              Showing {fmtCount(disputes.length)} of {fmtCount(total)} disputes
            </span>
          </div>
        </Card>

        {/* Disputes Table / Mobile Cards */}
        {loading && !page ? (
          <Card>
            <SkeletonTable rows={6} />
          </Card>
        ) : error ? (
          <Banner
            action={
              <Button variant="sm" onClick={reload}>
                Retry
              </Button>
            }
          >
            <strong>Could not load the disputes.</strong> {error}
          </Banner>
        ) : disputes.length === 0 ? (
          <Card>
            <EmptyState
              icon="policies"
              title={filtered ? 'No disputes match these filters' : 'No disputes recorded yet'}
              description={
                filtered
                  ? 'Search matches the dispute title or a full dispute ID.'
                  : 'Support staff record disputes reported to them with Record dispute.'
              }
              actionLabel={filtered ? 'Reset filters' : canManage ? 'Record dispute' : 'Back to moderation'}
              onAction={filtered ? resetFilters : canManage ? () => setRecording(true) : undefined}
              actionHref={!filtered && !canManage ? '/admin/moderation' : undefined}
            />
          </Card>
        ) : (
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
              <h2 className="fm-section-title" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Icon name="policies" size={18} />
                <span>Disputes arbitration registry</span>
              </h2>
              <Badge variant="soft">{fmtCount(total)} total</Badge>
            </div>

            <style>{`
              .fm-disputes-desktop { display: block; overflow-x: auto; }
              .fm-disputes-mobile { display: none; flex-direction: column; gap: 12px; }
              @media (max-width: 767px) {
                .fm-disputes-desktop { display: none; }
                .fm-disputes-mobile { display: flex; }
              }
            `}</style>

            <div className="fm-disputes-desktop">
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--fm-border)' }}>
                    {[
                      'Dispute ID',
                      'Subject / Contract Milestone',
                      'Contesting Parties',
                      'Disputed Amount',
                      'Status',
                      'Outcome',
                      'Deadline',
                      'Action',
                    ].map((h) => (
                      <th key={h} style={{ padding: '10px', color: 'var(--fm-muted)', fontWeight: 600, whiteSpace: 'nowrap' }}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {disputes.map((d) => (
                    <tr key={d.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                      <td style={{ padding: '10px', fontSize: 12, color: 'var(--fm-muted)', whiteSpace: 'nowrap' }} title={d.id}>
                        {disputeRef(d.id)}
                      </td>
                      <td style={{ padding: '10px', maxWidth: 240 }} title={d.title}>
                        <div style={{ fontWeight: 700 }}>{d.title}</div>
                        {d.context && (
                          <div style={{ fontSize: 11, color: 'var(--fm-muted)', marginTop: 2 }}>
                            {(DISPUTE_CONTEXT_LABEL as Record<string, string>)[d.context.type]}
                            {d.context.label ? `: ${d.context.label}` : ''}
                          </div>
                        )}
                      </td>
                      <td style={{ padding: '10px', color: 'var(--fm-muted)', maxWidth: 220 }} title={partiesText(d)}>
                        {partiesText(d)}
                      </td>
                      <td style={{ padding: '10px', fontWeight: 700, whiteSpace: 'nowrap' }}>
                        {fmtMoney(d.amount, d.currency)}
                      </td>
                      <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                        <Badge variant={statusVariant(d.status)}>
                          {(DISPUTE_STATUS_LABEL as Record<string, string>)[d.status] || d.status}
                        </Badge>
                      </td>
                      <td style={{ padding: '10px', fontSize: 12, color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                        {d.resolution_outcome
                          ? (DISPUTE_OUTCOME_LABEL as Record<string, string>)[d.resolution_outcome]
                          : '—'}
                      </td>
                      <td
                        style={{
                          padding: '10px',
                          whiteSpace: 'nowrap',
                          fontWeight: d.overdue ? 700 : 400,
                          color: d.overdue ? 'var(--fm-amber-ink)' : 'var(--fm-muted)',
                        }}
                      >
                        {d.deadline ? `${fmtDate(d.deadline)}${d.overdue ? ' (overdue)' : ''}` : '—'}
                      </td>
                      <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                        <Button variant="sm" onClick={() => setSelectedId(d.id)}>
                          Mediate
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="fm-disputes-mobile">
              {disputes.map((d) => (
                <Card key={d.id} style={{ padding: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 15 }}>{d.title}</div>
                      <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                        {disputeRef(d.id)} · {partiesText(d)}
                      </div>
                    </div>
                    <Badge variant={statusVariant(d.status)}>
                      {(DISPUTE_STATUS_LABEL as Record<string, string>)[d.status] || d.status}
                    </Badge>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 12 }}>
                    <strong>{fmtMoney(d.amount, d.currency)}</strong>
                    <Button variant="sm" onClick={() => setSelectedId(d.id)}>
                      Mediate
                    </Button>
                  </div>
                </Card>
              ))}
            </div>

            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
                marginTop: 16,
                paddingTop: 12,
                borderTop: '1px solid var(--fm-track)',
                fontSize: 13,
                color: 'var(--fm-muted)',
              }}
            >
              <span>
                Showing {fmtCount(offset + 1)}–{fmtCount(offset + disputes.length)} of{' '}
                {fmtCount(total)}
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <Button
                  variant="sm"
                  disabled={loading || offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                >
                  Previous
                </Button>
                <Button
                  variant="sm"
                  disabled={loading || offset + disputes.length >= total}
                  onClick={() => setOffset(offset + PAGE_SIZE)}
                >
                  Next
                </Button>
              </div>
            </div>
          </Card>
        )}

        {/* Dispute Inspection Drawer */}
        <Drawer
          open={Boolean(selectedId) && !dialog}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) closeDrawer();
          }}
          title={selectedId ? `Dispute: ${disputeRef(selectedId)}` : 'Dispute details'}
          footer={
            <Button variant="ghost" onClick={closeDrawer}>
              Close
            </Button>
          }
        >
          {detailError ? (
            <Banner
              action={
                <Button variant="sm" onClick={reload}>
                  Retry
                </Button>
              }
            >
              <strong>Could not load this dispute.</strong> {detailError}
            </Banner>
          ) : !detail ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <Card variant="soft">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                  <strong style={{ fontSize: 14 }}>{detail.title}</strong>
                  <strong style={{ fontSize: 15, color: 'var(--fm-green)', whiteSpace: 'nowrap' }}>
                    {fmtMoney(detail.amount, detail.currency)}
                  </strong>
                </div>
                <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 6 }}>
                  Claimant: <strong>{partyName(detail.claimant)}</strong>
                  {detail.claimant?.email ? ` (${detail.claimant.email})` : ''} · Respondent:{' '}
                  <strong>{partyName(detail.respondent)}</strong>
                  {detail.respondent?.email ? ` (${detail.respondent.email})` : ''}
                </div>
                <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 4 }}>
                  Status:{' '}
                  <strong>{(DISPUTE_STATUS_LABEL as Record<string, string>)[detail.status]}</strong> ·
                  Assigned: <strong>{detail.assigned_to?.display_name || 'Unassigned'}</strong> ·
                  Deadline:{' '}
                  <strong style={{ color: detail.overdue ? 'var(--fm-amber-ink)' : undefined }}>
                    {detail.deadline ? fmtDate(detail.deadline) : 'None'}
                  </strong>
                </div>
                {detail.context && (
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 4 }}>
                    About:{' '}
                    <strong>
                      {(DISPUTE_CONTEXT_LABEL as Record<string, string>)[detail.context.type]}
                    </strong>
                    {detail.context.label ? ` · ${detail.context.label}` : ''}
                  </div>
                )}
                <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 4 }}>
                  Recorded by {detail.created_by?.display_name || 'a former staff member'} on{' '}
                  {fmtDateTime(detail.created_at)}
                </div>
              </Card>

              <Card>
                <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginBottom: 6 }}>
                  Contested deliverable statement
                </div>
                <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, whiteSpace: 'pre-line' }}>
                  {detail.details || 'No details recorded.'}
                </p>
              </Card>

              {detail.status === 'resolved' ? (
                <Card variant="soft">
                  <div style={{ fontWeight: 700, fontSize: 13 }}>
                    Resolved:{' '}
                    {(DISPUTE_OUTCOME_LABEL as Record<string, string>)[
                      detail.resolution_outcome || ''
                    ]}{' '}
                    — {detail.resolved_by?.display_name || 'a former staff member'},{' '}
                    {fmtDateTime(detail.resolved_at)}
                  </div>
                  <p style={{ margin: '6px 0 0', fontSize: 13, whiteSpace: 'pre-line' }}>
                    {detail.resolution}
                  </p>
                </Card>
              ) : (
                <Card variant="warn">
                  <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>
                    Settlement options
                  </div>
                  <p style={{ margin: 0, fontSize: 12, lineHeight: 1.5 }}>
                    A manager records the outcome: claimant favoured, respondent favoured, a split decision, or withdrawn. The platform holds no funds, so no money is released or refunded here.
                  </p>
                </Card>
              )}

              {actionError && <Banner>{actionError}</Banner>}

              {active && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 12, borderTop: '1px solid var(--fm-track)' }}>
                  {canManage && (
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {mine ? (
                        <Button variant="sm" disabled={busy} onClick={() => assign(null)}>
                          <Icon name="candidates" size={14} />
                          <span>Release dispute</span>
                        </Button>
                      ) : (!detail.assigned_to || canResolve) && admin?.id ? (
                        <Button
                          variant="sm"
                          disabled={busy}
                          onClick={() => assign(admin.id ?? null)}
                        >
                          <Icon name="candidates" size={14} />
                          <span>Assign to me</span>
                        </Button>
                      ) : null}
                      <Button variant="sm" onClick={() => setDialog('status')}>
                        <Icon name="filter" size={14} />
                        <span>Update status</span>
                      </Button>
                    </div>
                  )}
                  <Button
                    variant="primary"
                    onClick={() => setDialog('resolve')}
                    disabled={!canResolve}
                    title={canResolve ? undefined : 'Needs manager level'}
                    style={{ width: '100%' }}
                  >
                    <Icon name="done" size={16} />
                    <span>Resolve dispute</span>
                  </Button>
                  {!canResolve && (
                    <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)' }}>
                      Resolving a dispute needs manager level.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </Drawer>

        {detail && (
          <>
            <ReasonDrawer
              open={dialog === 'status'}
              title={`Update ${disputeRef(detail.id)}`}
              description="Move the dispute through mediation. Resolving is a separate, manager-only step."
              confirmLabel="Update status"
              choiceLabel="Status"
              choiceField="status"
              choices={WORK_STATUSES.filter((s) => s !== detail.status).map((s) => ({
                value: s,
                label: (DISPUTE_STATUS_LABEL as Record<string, string>)[s] || s,
              }))}
              onSubmit={submitStatus}
              onClose={() => setDialog(null)}
            />

            <ReasonDrawer
              open={dialog === 'resolve'}
              title={`Resolve ${disputeRef(detail.id)}`}
              description={`${partiesText(detail)}. The outcome is final; no money moves on the platform.`}
              confirmLabel="Record outcome"
              choiceLabel="Outcome"
              choiceField="outcome"
              choices={Object.entries(DISPUTE_OUTCOME_LABEL).map(([value, label]) => ({
                value,
                label,
              }))}
              messageLabel="Resolution (what was agreed)"
              messagePlaceholder="Summarise the settlement the parties agreed to…"
              messageField="resolution"
              messageMaxLength={4000}
              messageRequired
              onSubmit={submitResolve}
              onClose={() => setDialog(null)}
            />
          </>
        )}

        <RecordDisputeDrawer
          open={recording}
          onClose={() => setRecording(false)}
          onCreated={(created) => {
            setRecording(false);
            toast({ title: `Dispute ${disputeRef(created.id)} recorded` });
            reload();
            setSelectedId(created.id);
          }}
        />
      </div>
    </AppShell>
  );
}

interface PartyValue {
  type: 'organization' | 'user';
  id: string;
  label: string;
}

function PartyPicker({
  label,
  value,
  onChange,
  error,
}: {
  label: string;
  value: PartyValue | null;
  onChange: (val: PartyValue | null) => void;
  error?: string;
}) {
  const [type, setType] = useState<'organization' | 'user'>(value?.type || 'organization');
  const [q, setQ] = useState('');
  const [results, setResults] = useState<Array<{ id: string; label: string }>>([]);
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
          ? api.admin.users
              .list({ q: term, limit: 5 }, controller.signal)
              .then((p) => p.items.map((u) => ({ id: u.id, label: `${u.display_name} (${u.email})` })))
          : api.admin.organizations
              .list({ q: term, limit: 5 }, controller.signal)
              .then((p) => p.items.map((o) => ({ id: o.id, label: `${o.name} (${o.type})` })));
      call
        .then((res) => {
          if (!controller.signal.aborted) setResults(res);
        })
        .catch((err: unknown) => {
          const e = err as { name?: string; message?: string };
          if (e?.name !== 'AbortError' && !controller.signal.aborted) {
            setSearchError(e?.message || 'Search failed.');
          }
        });
    }, 300);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [q, type]);

  return (
    <fieldset style={{ border: 0, padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
      <legend style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
        {label}
      </legend>
      {value ? (
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 8,
            padding: '10px 12px',
            borderRadius: 'var(--fm-r-sm)',
            border: '1px solid var(--fm-border)',
            background: 'var(--fm-bg)',
            fontSize: 13,
          }}
        >
          <span>{value.label}</span>
          <Button variant="sm" onClick={() => onChange(null)}>
            Change
          </Button>
        </div>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 8 }}>
            <select
              aria-label={`${label} type`}
              value={type}
              onChange={(e) => {
                setType(e.target.value as 'organization' | 'user');
                setResults([]);
              }}
              className="fm-input"
              style={{ width: 'auto', minHeight: 40 }}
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
              className="fm-input"
              style={{ flex: 1, minHeight: 40 }}
            />
          </div>
          {searchError && (
            <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
              {searchError}
            </span>
          )}
          {results.length > 0 && (
            <div
              style={{
                borderRadius: 'var(--fm-r-sm)',
                border: '1px solid var(--fm-border)',
                background: 'var(--fm-surface)',
                overflow: 'hidden',
              }}
            >
              {results.map((r, idx) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onChange({ type, id: r.id, label: r.label })}
                  style={{
                    width: '100%',
                    textAlign: 'left',
                    padding: '8px 12px',
                    background: 'transparent',
                    border: 0,
                    borderBottom:
                      idx < results.length - 1 ? '1px solid var(--fm-track)' : 'none',
                    cursor: 'pointer',
                    fontSize: 13,
                  }}
                >
                  {r.label}
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {error && (
        <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
          {error}
        </span>
      )}
    </fieldset>
  );
}

function RecordDisputeDrawer({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (created: AdminDisputeDetail) => void;
}) {
  const [title, setTitle] = useState('');
  const [claimant, setClaimant] = useState<PartyValue | null>(null);
  const [respondent, setRespondent] = useState<PartyValue | null>(null);
  const [contextType, setContextType] = useState<DisputeContextType | ''>('');
  const [contextId, setContextId] = useState('');
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState('INR');
  const [deadline, setDeadline] = useState('');
  const [details, setDetails] = useState('');
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrors({});
    setFormError('');
    const local: Record<string, string> = {};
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
        claimant: { type: claimant!.type, id: claimant!.id },
        respondent: { type: respondent!.type, id: respondent!.id },
        context_type: contextType || null,
        context_id: contextType ? contextId.trim() || null : null,
        amount: amount.trim() ? amount.trim() : null,
        currency: currency.trim().toUpperCase(),
        deadline: deadline || null,
        details: details.trim() || null,
        reason,
      });
      onCreated(created);
    } catch (err: unknown) {
      const fields = apiFieldErrors(err);
      setErrors(fields);
      const shown = Object.keys(fields).some((k) => FORM_FIELDS.includes(k));
      const msg = (err as { message?: string })?.message;
      setFormError(shown ? '' : bodyError(err) || msg || 'The dispute could not be recorded.');
      setSaving(false);
    }
  };

  return (
    <Drawer
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !saving) onClose();
      }}
      title="Record a dispute"
      description="Record a disagreement reported to support. If it is about an offer, hire, mentorship, or deliverable, the two parties must be the two sides of it."
    >
      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor="dispute-title" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
            Title
          </label>
          <input
            id="dispute-title"
            className="fm-input"
            value={title}
            maxLength={200}
            onChange={(e) => setTitle(e.target.value)}
            aria-invalid={Boolean(errors.title)}
            style={{ minHeight: 40 }}
          />
          {errors.title && (
            <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
              {errors.title}
            </span>
          )}
        </div>

        <PartyPicker
          label="Claimant"
          value={claimant}
          onChange={setClaimant}
          error={errors['claimant.id'] || errors['claimant.type'] || errors.claimant}
        />

        <PartyPicker
          label="Respondent"
          value={respondent}
          onChange={setRespondent}
          error={errors['respondent.id'] || errors['respondent.type'] || errors.respondent}
        />

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="dispute-context-type" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
              About (optional)
            </label>
            <select
              id="dispute-context-type"
              className="fm-input"
              value={contextType}
              onChange={(e) => setContextType(e.target.value as DisputeContextType | '')}
              style={{ minHeight: 40 }}
            >
              <option value="">Nothing specific</option>
              {Object.entries(DISPUTE_CONTEXT_LABEL).map(([value, text]) => (
                <option key={value} value={value}>
                  {text}
                </option>
              ))}
            </select>
            {errors.context_type && (
              <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                {errors.context_type}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="dispute-context-id" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
              Its ID
            </label>
            <input
              id="dispute-context-id"
              className="fm-input"
              value={contextId}
              disabled={!contextType}
              onChange={(e) => setContextId(e.target.value)}
              placeholder="Full ID"
              aria-invalid={Boolean(errors.context_id)}
              style={{ minHeight: 40 }}
            />
            {errors.context_id && (
              <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                {errors.context_id}
              </span>
            )}
          </div>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 10 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="dispute-amount" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
              Amount in dispute (optional)
            </label>
            <input
              id="dispute-amount"
              className="fm-input"
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="85000"
              aria-invalid={Boolean(errors.amount)}
              style={{ minHeight: 40 }}
            />
            {errors.amount && (
              <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                {errors.amount}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="dispute-currency" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
              Currency
            </label>
            <input
              id="dispute-currency"
              className="fm-input"
              value={currency}
              maxLength={3}
              onChange={(e) => setCurrency(e.target.value)}
              aria-invalid={Boolean(errors.currency)}
              style={{ minHeight: 40 }}
            />
            {errors.currency && (
              <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                {errors.currency}
              </span>
            )}
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor="dispute-deadline" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
            Deadline (optional)
          </label>
          <input
            id="dispute-deadline"
            type="date"
            className="fm-input"
            value={deadline}
            onChange={(e) => setDeadline(e.target.value)}
            aria-invalid={Boolean(errors.deadline)}
            style={{ minHeight: 40 }}
          />
          {errors.deadline && (
            <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
              {errors.deadline}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor="dispute-details" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
            Details
          </label>
          <textarea
            id="dispute-details"
            rows={3}
            maxLength={4000}
            className="fm-input"
            value={details}
            onChange={(e) => setDetails(e.target.value)}
            aria-invalid={Boolean(errors.details)}
            style={{ minHeight: 80, padding: '8px 10px' }}
          />
          {errors.details && (
            <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
              {errors.details}
            </span>
          )}
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor="dispute-reason" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
            Reason (recorded in the audit log)
          </label>
          <textarea
            id="dispute-reason"
            rows={2}
            maxLength={500}
            className="fm-input"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g. Reported by email to support (3–500 characters)"
            aria-invalid={Boolean(errors.reason)}
            style={{ minHeight: 68, padding: '8px 10px' }}
          />
          {errors.reason && (
            <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
              {errors.reason}
            </span>
          )}
        </div>

        {formError && <Banner>{formError}</Banner>}

        <div style={{ display: 'flex', gap: 10, paddingTop: 8 }}>
          <Button type="submit" variant="primary" loading={saving} style={{ flex: 1 }}>
            {saving ? 'Saving…' : 'Record dispute'}
          </Button>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
        </div>
      </form>
    </Drawer>
  );
}

export default function AdminDisputesPage() {
  return (
    <AdminRoleGuard adminLevel="support">
      <ToastProvider>
        <Suspense
          fallback={
            <AppShell role="admin">
              <AdminDisputesSkeletonContent />
            </AppShell>
          }
        >
          <DisputesView />
        </Suspense>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
