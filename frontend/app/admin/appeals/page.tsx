'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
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
  type AdminAppealDetail,
  type AdminAppealListItem,
  type AdminAppealPage,
} from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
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
import { AdminAppealsSkeletonContent } from './loading';

const PAGE_SIZE = 20;

type AppealStatusFilter = 'all' | 'submitted' | 'in_review' | 'overturned' | 'upheld';

const FILTER_QUERY: Record<
  AppealStatusFilter,
  { status?: 'open' | 'in_review'; outcome?: 'overturned' | 'upheld' }
> = {
  all: {},
  submitted: { status: 'open' },
  in_review: { status: 'in_review' },
  overturned: { outcome: 'overturned' },
  upheld: { outcome: 'upheld' },
};

const FILTER_OPTIONS: Array<{ value: AppealStatusFilter; label: string }> = [
  { value: 'all', label: 'All appeals' },
  { value: 'submitted', label: 'Submitted' },
  { value: 'in_review', label: 'In review' },
  { value: 'overturned', label: 'Overturned (reinstated)' },
  { value: 'upheld', label: 'Upheld (rejected)' },
];

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

function reversalText(rev: AdminAppealDetail['reversal'] | null | undefined): string | null {
  if (!rev) return null;
  if (rev.user_restored) return 'The account was restored.';
  if (rev.org_restored) return 'The organization was restored.';
  if (rev.job_reopened) {
    return `The job was reopened (${String(rev.job_status_after || '').replace(/_/g, ' ')}).`;
  }
  if (rev.review_restored) return 'The review is visible again.';
  if (rev.warning_overturned) return 'The warning was withdrawn.';
  if (rev.user_status || rev.org_status || rev.job_status) {
    return `Nothing was changed: the subject is now ${String(
      rev.user_status || rev.org_status || rev.job_status,
    ).replace(/_/g, ' ')}.`;
  }
  return 'Nothing could be reversed.';
}

function appellantText(a: AdminAppealListItem | AdminAppealDetail): string {
  const person = a.appellant?.display_name || (a.appellant ? a.appellant.email : null);
  const org = a.organization?.name;
  if (person && org) return `${person} (${org})`;
  return person || org || 'Deleted account';
}

function initialId(): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('id');
}

function stateVariant(state: string): 'soft' | 'warn' {
  return state === 'overturned' ? 'soft' : 'warn';
}

function priorityVariant(priority: string): 'soft' | 'warn' {
  return priority === 'urgent' || priority === 'critical' || priority === 'high' ? 'warn' : 'soft';
}

function AppealsView() {
  const adminAuth = useAdminAuth() as unknown as {
    admin?: { id?: string; name?: string | null; email?: string | null } | null;
    hasPermission?: (perm: string) => boolean;
  } | null;
  const admin = adminAuth?.admin ?? null;
  const canManage = adminAuth?.hasPermission ? adminAuth.hasPermission('appeals.manage') : false;
  const canDecide = adminAuth?.hasPermission ? adminAuth.hasPermission('appeals.decide') : false;
  const { toast } = useToast();

  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<AppealStatusFilter>('all');
  const [offset, setOffset] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [manualSync, setManualSync] = useState(false);

  const [page, setPage] = useState<AdminAppealPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [selectedId, setSelectedId] = useState<string | null>(initialId);
  const [detail, setDetail] = useState<AdminAppealDetail | null>(null);
  const [detailError, setDetailError] = useState('');
  const [deciding, setDeciding] = useState<'overturned' | 'upheld' | null>(null);
  const [assigning, setAssigning] = useState(false);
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
    api.admin.appeals
      .list(
        {
          ...FILTER_QUERY[statusFilter],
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
          setError(e?.message || 'Could not load the appeals.');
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
    api.admin.appeals
      .get(selectedId, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setDetail(res);
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; message?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) {
          setDetailError(e?.message || 'Could not load this appeal.');
        }
      });
    return () => controller.abort();
  }, [selectedId, reloadKey]);

  useEffect(() => {
    if (!manualSync || loading) return;
    setManualSync(false);
    if (!error) toast({ title: 'Appeals registry refreshed' });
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

  const appeals = page?.items ?? [];
  const total = page?.total ?? 0;
  const counts = page?.counts;
  const filtered = Boolean(searchQuery) || statusFilter !== 'all';

  const closeDrawer = () => {
    setSelectedId(null);
    setActionError('');
  };

  const mine = Boolean(detail?.assigned_to?.id && detail.assigned_to.id === admin?.id);
  const open = Boolean(detail && detail.status !== 'resolved');

  const assign = async (assigneeId: string | null) => {
    if (!detail) return;
    setAssigning(true);
    setActionError('');
    try {
      const next = await api.admin.appeals.assign(detail.id, { assignee_id: assigneeId });
      setDetail(next);
      toast({
        title: assigneeId
          ? `Appeal ${appealRef(next.id)} assigned to you`
          : `Appeal ${appealRef(next.id)} released`,
      });
      reload();
    } catch (err: unknown) {
      const msg = (err as { message?: string })?.message;
      setActionError(msg || 'The appeal could not be assigned.');
    } finally {
      setAssigning(false);
    }
  };

  const submitDecision = async ({ reason, applicant_message }: ReasonSubmitValues) => {
    if (!detail || !deciding) return;
    const next = await api.admin.appeals.decide(detail.id, {
      outcome: deciding,
      reason,
      decision_note: applicant_message || null,
    });
    toast({
      title:
        deciding === 'overturned'
          ? `Appeal ${appealRef(next.id)} overturned`
          : `Appeal ${appealRef(next.id)} upheld`,
      description:
        deciding === 'overturned'
          ? reversalText(next.reversal) || undefined
          : 'The original decision stands.',
    });
    setDeciding(null);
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
            { label: 'Appeals & Re-reviews' },
          ]}
          title="Appeals & Re-reviews Console"
          subtitle="Appeals of moderation decisions from affected users, review authors, and organization owners within 30 days."
          actions={
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <Button variant="ghost" loading={loading} onClick={handleRefresh}>
                {!loading && <Icon name="activity" size={16} />}
                <span>{loading ? 'Syncing…' : 'Sync'}</span>
              </Button>
              <Link
                href="/admin/moderation"
                className="fm-btn fm-btn--dark"
                style={{ color: 'var(--fm-cream)' }}
              >
                <span>Moderation queue</span>
                <Icon name="moderation" size={16} />
              </Link>
            </div>
          }
        />

        {loading && page && <ProgressBar value={65} aria-label="Refreshing appeals" />}

        {/* 4 KPI Stat Cards */}
        <div className="fm-row">
          <StatCard
            className="fm-stat-flex"
            label="Total appeals"
            value={counts ? fmtCount(counts.total) : error ? null : '…'}
            icon="policies"
            hint="All time registry"
          />
          <StatCard
            className="fm-stat-flex"
            label="Pending review"
            value={counts ? fmtCount(counts.pending) : error ? null : '…'}
            icon="runway"
            hint="Submitted or in review"
          />
          <StatCard
            className="fm-stat-flex"
            label="Reinstated (overturned)"
            value={counts ? fmtCount(counts.overturned) : error ? null : '…'}
            icon="done"
            hint="Decision reversed"
          />
          <StatCard
            className="fm-stat-flex"
            label="Rejected (upheld)"
            value={counts ? fmtCount(counts.upheld) : error ? null : '…'}
            icon="moderation"
            hint="Decision maintained"
          />
        </div>

        {/* Filter Chips & Search */}
        <Card style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <FilterChips
            ariaLabel="Filter appeals by status"
            value={statusFilter}
            onChange={(val) => {
              setStatusFilter(val as AppealStatusFilter);
              setOffset(0);
            }}
            options={FILTER_OPTIONS}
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
                placeholder="Search appellant, organization, subject or full ID…"
                aria-label="Search appeals"
              />
            </div>
            <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
              Showing {fmtCount(appeals.length)} of {fmtCount(total)} appeals
            </span>
          </div>
        </Card>

        {/* Appeals Table / Mobile Cards */}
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
            <strong>Could not load the appeals.</strong> {error}
          </Banner>
        ) : appeals.length === 0 ? (
          <Card>
            <EmptyState
              icon="policies"
              title={filtered ? 'No appeals match these filters' : 'No appeals yet'}
              description={
                filtered
                  ? 'Search matches the appellant, organization, subject name, or a full appeal / case ID.'
                  : 'Appeals appear here when someone appeals a warning, take-down, or suspension.'
              }
              actionLabel={filtered ? 'Reset filters' : 'Open moderation queue'}
              onAction={filtered ? resetFilters : undefined}
              actionHref={filtered ? undefined : '/admin/moderation'}
            />
          </Card>
        ) : (
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
              <h2 className="fm-section-title" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Icon name="policies" size={18} />
                <span>Appeals master queue</span>
              </h2>
              <Badge variant="soft">{fmtCount(total)} total</Badge>
            </div>

            <style>{`
              .fm-appeals-desktop { display: block; overflow-x: auto; }
              .fm-appeals-mobile { display: none; flex-direction: column; gap: 12px; }
              @media (max-width: 767px) {
                .fm-appeals-desktop { display: none; }
                .fm-appeals-mobile { display: flex; }
              }
            `}</style>

            <div className="fm-appeals-desktop">
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--fm-border)' }}>
                    {[
                      'Appeal ID',
                      'Appellant Account / Entity',
                      'Original Penalty / Decision',
                      'Priority',
                      'Status',
                      'Assigned Specialist',
                      'Submitted',
                      'Action',
                    ].map((h) => (
                      <th key={h} style={{ padding: '10px', color: 'var(--fm-muted)', fontWeight: 600, whiteSpace: 'nowrap' }}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {appeals.map((a) => {
                    const state = appealState(a);
                    const who = appellantText(a);
                    const origLabel =
                      (ACTION_LABEL as Record<string, string>)[a.original_decision] ||
                      a.original_decision;
                    const decision = `${origLabel} · ${subjectText(a.subject)}`;
                    return (
                      <tr key={a.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                        <td style={{ padding: '10px', fontSize: 12, color: 'var(--fm-muted)', whiteSpace: 'nowrap' }} title={a.id}>
                          {appealRef(a.id)}
                        </td>
                        <td style={{ padding: '10px', fontWeight: 700, maxWidth: 220 }} title={who}>
                          {who}
                        </td>
                        <td style={{ padding: '10px', color: 'var(--fm-muted)', maxWidth: 240 }} title={decision}>
                          {decision}
                        </td>
                        <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                          <Badge variant={priorityVariant(a.priority)}>{a.priority}</Badge>
                        </td>
                        <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                          <Badge variant={stateVariant(state)}>
                            {(APPEAL_STATE_LABEL as Record<string, string>)[state] || state}
                          </Badge>
                        </td>
                        <td style={{ padding: '10px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                          {a.assigned_to?.display_name || 'Unassigned'}
                        </td>
                        <td style={{ padding: '10px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }} title={fmtDateTime(a.created_at)}>
                          {ago(a.created_at)}
                        </td>
                        <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                          <Button variant="sm" onClick={() => setSelectedId(a.id)}>
                            Review
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="fm-appeals-mobile">
              {appeals.map((a) => {
                const state = appealState(a);
                const who = appellantText(a);
                return (
                  <Card key={a.id} style={{ padding: 14 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 15 }}>{who}</div>
                        <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                          {appealRef(a.id)} · {ago(a.created_at)}
                        </div>
                      </div>
                      <Badge variant={stateVariant(state)}>
                        {(APPEAL_STATE_LABEL as Record<string, string>)[state] || state}
                      </Badge>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 12 }}>
                      <Badge variant={priorityVariant(a.priority)}>{a.priority}</Badge>
                      <Button variant="sm" onClick={() => setSelectedId(a.id)}>
                        Review
                      </Button>
                    </div>
                  </Card>
                );
              })}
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
                Showing {fmtCount(offset + 1)}–{fmtCount(offset + appeals.length)} of{' '}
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
                  disabled={loading || offset + appeals.length >= total}
                  onClick={() => setOffset(offset + PAGE_SIZE)}
                >
                  Next
                </Button>
              </div>
            </div>
          </Card>
        )}

        {/* Appeal Inspection Drawer */}
        <Drawer
          open={Boolean(selectedId) && !deciding}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) closeDrawer();
          }}
          title={selectedId ? `Appeal: ${appealRef(selectedId)}` : 'Appeal details'}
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
              <strong>Could not load this appeal.</strong> {detailError}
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
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <strong style={{ fontSize: 14 }}>{appellantText(detail)}</strong>
                  <Badge variant={stateVariant(appealState(detail))}>
                    {(APPEAL_STATE_LABEL as Record<string, string>)[appealState(detail)] ||
                      appealState(detail)}
                  </Badge>
                </div>
                <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 6 }}>
                  Assigned: <strong>{detail.assigned_to?.display_name || 'Unassigned'}</strong> ·
                  Submitted: <strong>{fmtDateTime(detail.created_at)}</strong> · Priority:{' '}
                  <strong>{detail.priority}</strong>
                </div>
                {detail.appellant?.email && (
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 4 }}>
                    {detail.appellant.email}
                  </div>
                )}
                {detail.recorded_by && (
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 4 }}>
                    Recorded by {detail.recorded_by.display_name} (received outside the product)
                  </div>
                )}
              </Card>

              <Card variant="warn">
                <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 4 }}>
                  Original sanction decision
                </div>
                <div style={{ fontSize: 13, fontWeight: 600 }}>
                  {(ACTION_LABEL as Record<string, string>)[detail.original_decision] ||
                    detail.original_decision}{' '}
                  · {subjectText(detail.subject)}
                </div>
                {detail.case_resolution_note && (
                  <p style={{ margin: '6px 0 0', fontSize: 12, whiteSpace: 'pre-line' }}>
                    {detail.case_resolution_note}
                  </p>
                )}
                <div style={{ marginTop: 6, fontSize: 12 }}>
                  Decided by {detail.case_resolved_by?.display_name || 'a former staff member'} on{' '}
                  {fmtDateTime(detail.case?.resolved_at)}.{' '}
                  <Link href={`/admin/moderation/${detail.case_id}`} className="fm-link">
                    Case {caseRef(detail.case_id)}
                  </Link>
                </div>
              </Card>

              <Card>
                <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginBottom: 6 }}>
                  Appellant rebuttal statement
                </div>
                <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, whiteSpace: 'pre-line' }}>
                  {detail.reason}
                </p>
              </Card>

              {detail.status === 'resolved' && (
                <Card variant={detail.outcome === 'overturned' ? 'soft' : undefined}>
                  <div style={{ fontWeight: 700, fontSize: 13 }}>
                    {detail.outcome === 'overturned' ? 'Overturned' : 'Upheld'} by{' '}
                    {detail.decided_by?.display_name || 'a former staff member'} on{' '}
                    {fmtDateTime(detail.decided_at)}
                  </div>
                  {detail.outcome === 'overturned' && (
                    <p style={{ margin: '6px 0 0', fontSize: 13 }}>{reversalText(detail.reversal)}</p>
                  )}
                  {detail.decision_note && (
                    <p style={{ margin: '6px 0 0', fontSize: 12, whiteSpace: 'pre-line' }}>
                      Note to the appellant: {detail.decision_note}
                    </p>
                  )}
                </Card>
              )}

              {actionError && <Banner>{actionError}</Banner>}

              {open && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 12, borderTop: '1px solid var(--fm-track)' }}>
                  {canManage && (
                    <div style={{ display: 'flex', gap: 8 }}>
                      {mine ? (
                        <Button
                          variant="sm"
                          disabled={assigning}
                          onClick={() => assign(null)}
                        >
                          <Icon name="candidates" size={14} />
                          <span>Release appeal</span>
                        </Button>
                      ) : (!detail.assigned_to || canDecide) && admin?.id ? (
                        <Button
                          variant="sm"
                          disabled={assigning}
                          onClick={() => assign(admin.id ?? null)}
                        >
                          <Icon name="candidates" size={14} />
                          <span>Assign to me</span>
                        </Button>
                      ) : null}
                    </div>
                  )}
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    <Button
                      variant="primary"
                      onClick={() => setDeciding('overturned')}
                      disabled={!canDecide}
                      title={canDecide ? undefined : 'Needs manager level'}
                      style={{ flex: 1 }}
                    >
                      <Icon name="done" size={16} />
                      <span>Approve &amp; reinstate</span>
                    </Button>
                    <Button
                      variant="dark"
                      onClick={() => setDeciding('upheld')}
                      disabled={!canDecide}
                      title={canDecide ? undefined : 'Needs manager level'}
                      style={{ flex: 1 }}
                    >
                      <Icon name="close" size={16} />
                      <span>Reject appeal</span>
                    </Button>
                  </div>
                  {!canDecide && (
                    <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)' }}>
                      Deciding an appeal needs manager level. The manager who made the original decision cannot decide its appeal.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}
        </Drawer>

        {detail && (
          <ReasonDrawer
            open={Boolean(deciding)}
            title={
              deciding === 'overturned'
                ? `Overturn ${appealRef(detail.id)}`
                : `Uphold ${appealRef(detail.id)}`
            }
            description={
              deciding === 'overturned'
                ? `The original decision (${(
                    (ACTION_LABEL as Record<string, string>)[detail.original_decision] ||
                    detail.original_decision
                  ).toLowerCase()}) is reversed: a suspended account or organization is restored, a removed job is reopened, a hidden review is shown again. The case keeps its history.`
                : 'The original decision stays in place. The appellant sees the outcome and your note in their decisions list.'
            }
            confirmLabel={deciding === 'overturned' ? 'Overturn & reinstate' : 'Uphold decision'}
            destructive={deciding === 'upheld'}
            messageLabel="Note to the appellant (optional, shown to them)"
            messagePlaceholder="Explain the outcome in plain words…"
            messageField="decision_note"
            messageMaxLength={4000}
            onSubmit={submitDecision}
            onClose={() => setDeciding(null)}
          />
        )}
      </div>
    </AppShell>
  );
}

export default function AdminAppealsPage() {
  return (
    <AdminRoleGuard adminLevel="support">
      <ToastProvider>
        <Suspense
          fallback={
            <AppShell role="admin">
              <AdminAppealsSkeletonContent />
            </AppShell>
          }
        >
          <AppealsView />
        </Suspense>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
