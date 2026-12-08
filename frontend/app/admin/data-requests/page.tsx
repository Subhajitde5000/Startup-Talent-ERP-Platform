'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import RoleGuard from '@/components/role-guard';
import { api, ApiError } from '@/lib/api/client';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  Drawer,
  EmptyState,
  Icon,
  PageHeader,
  SearchPill,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { fmtCount, fmtDate } from '../users/format';
import { AdminDataRequestsSkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

type DataRequestPage = Awaited<ReturnType<typeof api.admin.dataRequests.list>>;
type DataRequestRow = DataRequestPage['items'][number];
type DataRequestQuery = Parameters<typeof api.admin.dataRequests.list>[0];
type DataRequestStatus = NonNullable<DataRequestQuery>['status'];

const PAGE_SIZE = 20;

const TYPE_LABEL: Record<string, string> = {
  access: 'Right of access',
  erasure: 'Right to erasure',
  rectification: 'Right to correction',
  portability: 'Data portability',
  restriction: 'Restriction of processing',
  objection: 'Objection to processing',
  law_enforcement: 'Law enforcement notice',
  regulatory_inquiry: 'Regulatory inquiry',
  legal_process: 'Legal process / subpoena',
};

const STATUS_LABEL: Record<string, string> = {
  received: 'Received',
  verifying: 'Verifying',
  in_progress: 'In progress',
  fulfilled: 'Fulfilled',
  rejected: 'Rejected',
  expired: 'Expired',
};

const CLOSED_STATUSES = ['fulfilled', 'rejected', 'expired'];

const requestRef = (id: string | null | undefined) =>
  id ? `DSR-${String(id).slice(0, 8).toUpperCase()}` : '—';
const typeLabel = (t: string | null | undefined) =>
  (t && TYPE_LABEL[t]) || (t ? String(t).replace(/_/g, ' ') : '—');
const statusLabel = (s: string | null | undefined) =>
  (s && STATUS_LABEL[s]) || (s ? String(s).replace(/_/g, ' ') : '—');
const isClosed = (s: string) => CLOSED_STATUSES.includes(s);

function statusBadgeVariant(s: string): 'warn' | 'soft' | 'neutral' {
  if (s === 'fulfilled') return 'soft';
  if (s === 'rejected' || s === 'expired') return 'neutral';
  return 'warn';
}

function requesterText(r: Pick<DataRequestRow, 'kind' | 'authority' | 'data_subject' | 'data_subject_label'>): string {
  if (r.kind === 'authority') return r.authority || 'Authority (name missing)';
  const name = r.data_subject?.display_name || r.data_subject_label;
  return name ? `Data principal request (${name})` : 'Data principal request';
}

function subjectText(r: Pick<DataRequestRow, 'data_subject' | 'data_subject_label'>): string {
  if (r.data_subject) {
    const who = r.data_subject.deleted ? 'Deleted account' : r.data_subject.display_name || 'Data principal';
    return r.data_subject.email ? `${who} · ${r.data_subject.email}` : who;
  }
  return r.data_subject_label || 'Not linked to an account';
}

function clockText(r: Pick<DataRequestRow, 'status' | 'days_left' | 'overdue'>): string {
  if (isClosed(r.status)) return statusLabel(r.status);
  if (typeof r.days_left !== 'number') return '—';
  if (r.overdue || r.days_left < 0) {
    const n = Math.abs(r.days_left);
    return n === 0 ? 'Overdue' : `${n} day${n === 1 ? '' : 's'} overdue`;
  }
  return r.days_left === 0 ? 'Due today' : `${r.days_left} day${r.days_left === 1 ? '' : 's'} remaining`;
}

function DataRequestsRegisterView() {
  const { toast } = useToast();
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [offset, setOffset] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [page, setPage] = useState<DataRequestPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedRequest, setSelectedRequest] = useState<DataRequestRow | null>(null);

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
    const filter: DataRequestQuery =
      statusFilter === 'all'
        ? {}
        : statusFilter === 'open'
          ? { open_only: true }
          : statusFilter === 'overdue'
            ? { overdue: true }
            : { status: statusFilter as DataRequestStatus };

    api.admin.dataRequests
      .list(
        { ...filter, q: searchQuery || undefined, limit: PAGE_SIZE, offset },
        controller.signal
      )
      .then(setPage)
      .catch((err) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setError(err instanceof ApiError ? err.message : 'Could not load the data requests.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [statusFilter, searchQuery, offset, reloadKey]);

  const handleRefresh = useCallback(() => {
    setReloadKey((k) => k + 1);
    toast({ title: 'Data requests registry refreshed' });
  }, [toast]);

  if (loading && !page) {
    return <AdminDataRequestsSkeletonContent />;
  }

  const requestsList = page?.items ?? [];
  const total = page?.total ?? 0;
  const counts = page?.counts;
  const filtered = statusFilter !== 'all' || Boolean(searchQuery);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <style>{`
        .fm-dsr-desktop { display: block; }
        .fm-dsr-mobile { display: none; }
        @media (max-width: 767px) {
          .fm-dsr-desktop { display: none; }
          .fm-dsr-mobile { display: flex; flex-direction: column; gap: 12px; }
        }
      `}</style>

      <PageHeader
        breadcrumbs={[
          { label: 'Governance & Compliance', href: '/admin/compliance' },
          { label: 'Data Rights & Statutory Requests' },
        ]}
        title="Data Rights & Statutory Requests"
        subtitle="Statutory registry for DPDP user rights (access, erasure, portability) and formal law enforcement disclosures."
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link href="/admin/compliance" style={{ textDecoration: 'none' }}>
              <Button variant="light">Compliance Posture</Button>
            </Link>
            <Button variant="primary" onClick={handleRefresh}>
              <Icon name="activity" size={16} />
              Sync
            </Button>
          </div>
        }
      />

      <div className="fm-row">
        <StatCard
          label="Open Requests"
          value={counts ? fmtCount(counts.open) : '—'}
          hint={
            counts
              ? `${fmtCount(counts.authority_open)} from authorities · ${fmtCount(counts.unassigned)} unassigned`
              : 'Statutory clock ticking'
          }
          icon="documents"
        />
        <StatCard
          label="Overdue"
          value={counts ? fmtCount(counts.overdue) : '—'}
          hint="Past the statutory deadline"
          icon="warning"
        />
        <StatCard
          label="Due Within 7 Days"
          value={counts ? fmtCount(counts.due_within_7_days) : '—'}
          hint="Open, deadline this week"
          icon="runway"
        />
        <StatCard
          label="Closed (Last 30d)"
          value={counts ? fmtCount(counts.closed_last_30_days) : '—'}
          hint="Fulfilled, rejected or expired"
          icon="done"
        />
      </div>

      <Card>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center' }}>
            <SearchPill
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              placeholder="Search authority, principal, scope or ID…"
              label="Search requests"
            />

            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
              <Icon name="filter" size={15} />
              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value);
                  setOffset(0);
                }}
                style={{
                  height: 38,
                  padding: '0 12px',
                  borderRadius: 'var(--fm-r-pill)',
                  border: '1px solid var(--fm-border)',
                  background: 'var(--fm-surface)',
                  fontSize: 13,
                  color: 'var(--fm-ink)',
                }}
              >
                <option value="all">Status: All Requests</option>
                <option value="open">All open</option>
                <option value="overdue">Overdue</option>
                {Object.entries(STATUS_LABEL).map(([key, text]) => (
                  <option key={key} value={key}>
                    {text}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div style={{ fontSize: 13, color: 'var(--fm-muted)' }}>
            {total === 0
              ? 'No statutory requests in this view'
              : `Showing ${fmtCount(offset + 1)}–${fmtCount(offset + requestsList.length)} of ${fmtCount(total)}`}
          </div>
        </div>
      </Card>

      {error ? (
        <Banner
          action={
            <Button variant="sm" onClick={reload}>
              Retry
            </Button>
          }
        >
          <strong>Could not load the data requests:</strong> {error}
        </Banner>
      ) : requestsList.length === 0 ? (
        <Card>
          <EmptyState
            icon="documents"
            title={filtered ? 'No requests match these filters' : 'No data requests yet'}
            description={
              filtered
                ? 'Search matches the authority, the data subject, the scope, or a full request ID.'
                : 'Requests appear here when a user asks for their data or its erasure, or when a manager records an authority notice.'
            }
            actionLabel={filtered ? 'Clear filters' : undefined}
            onAction={
              filtered
                ? () => {
                    setStatusFilter('all');
                    setSearchInput('');
                    setSearchQuery('');
                    setOffset(0);
                  }
                : undefined
            }
          />
        </Card>
      ) : (
        <Card>
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 16, fontWeight: 700 }}>Statutory Requests Registry</div>
          </div>

          <div className="fm-dsr-desktop" style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
              <thead>
                <tr
                  style={{
                    borderBottom: '1px solid var(--fm-track)',
                    textAlign: 'left',
                    color: 'var(--fm-muted)',
                    fontSize: 12,
                  }}
                >
                  <th style={{ padding: '10px 8px' }}>Request ID</th>
                  <th style={{ padding: '10px 8px' }}>Authority / Data Principal</th>
                  <th style={{ padding: '10px 8px' }}>Statutory Scope</th>
                  <th style={{ padding: '10px 8px' }}>Right / Notice Type</th>
                  <th style={{ padding: '10px 8px' }}>Received</th>
                  <th style={{ padding: '10px 8px' }}>Statutory Due</th>
                  <th style={{ padding: '10px 8px' }}>Status</th>
                  <th style={{ padding: '10px 8px', textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {requestsList.map((r) => (
                  <tr
                    key={r.id}
                    onClick={() => setSelectedRequest(r)}
                    style={{ borderBottom: '1px solid var(--fm-track)', cursor: 'pointer' }}
                  >
                    <td style={{ padding: '10px 8px', fontFamily: 'monospace', fontWeight: 700, whiteSpace: 'nowrap' }} title={r.id}>
                      {requestRef(r.id)}
                    </td>
                    <td style={{ padding: '10px 8px', fontWeight: 600, maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={requesterText(r)}>
                      {requesterText(r)}
                    </td>
                    <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', maxWidth: 220, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={r.scope_preview || ''}>
                      {r.scope_preview || '—'}
                    </td>
                    <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>
                      <Badge variant="neutral">{typeLabel(r.request_type)}</Badge>
                    </td>
                    <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                      {fmtDate(r.received_at)}
                    </td>
                    <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>
                      <div style={{ fontWeight: 600, color: r.overdue ? '#B42318' : !isClosed(r.status) ? 'var(--fm-amber-ink)' : 'var(--fm-muted)' }}>
                        {fmtDate(r.due_at)}
                      </div>
                      {!isClosed(r.status) && (
                        <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>{clockText(r)}</div>
                      )}
                    </td>
                    <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>
                      <Badge variant={statusBadgeVariant(r.status)}>{statusLabel(r.status)}</Badge>
                    </td>
                    <td style={{ padding: '10px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                      <Button
                        variant="sm"
                        onClick={(e) => {
                          e.stopPropagation();
                          setSelectedRequest(r);
                        }}
                      >
                        Inspect
                        <Icon name="chevronRight" size={14} />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="fm-dsr-mobile">
            {requestsList.map((r) => (
              <div
                key={r.id}
                style={{
                  padding: 14,
                  borderRadius: 'var(--fm-r-md)',
                  border: '1px solid var(--fm-track)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                  <div>
                    <div style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: 12, color: 'var(--fm-muted)' }}>
                      {requestRef(r.id)}
                    </div>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{requesterText(r)}</div>
                  </div>
                  <Badge variant={statusBadgeVariant(r.status)}>{statusLabel(r.status)}</Badge>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 12, color: 'var(--fm-muted)' }}>
                  <Badge variant="neutral">{typeLabel(r.request_type)}</Badge>
                  <span>·</span>
                  <span>Due {fmtDate(r.due_at)}</span>
                  {!isClosed(r.status) && (
                    <>
                      <span>·</span>
                      <span style={{ color: r.overdue ? '#B42318' : 'inherit', fontWeight: r.overdue ? 600 : 400 }}>
                        {clockText(r)}
                      </span>
                    </>
                  )}
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <Button variant="sm" onClick={() => setSelectedRequest(r)}>
                    Inspect
                    <Icon name="chevronRight" size={14} />
                  </Button>
                </div>
              </div>
            ))}
          </div>

          {total > PAGE_SIZE && (
            <div
              style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
                marginTop: 14,
                paddingTop: 12,
                borderTop: '1px solid var(--fm-track)',
                flexWrap: 'wrap',
              }}
            >
              <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                Showing {fmtCount(offset + 1)}–{fmtCount(offset + requestsList.length)} of {fmtCount(total)}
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
                  disabled={loading || offset + requestsList.length >= total}
                  onClick={() => setOffset(offset + PAGE_SIZE)}
                >
                  Next
                </Button>
              </div>
            </div>
          )}
        </Card>
      )}

      <Drawer
        open={Boolean(selectedRequest)}
        onOpenChange={(open) => {
          if (!open) setSelectedRequest(null);
        }}
        title={selectedRequest ? `Request ${requestRef(selectedRequest.id)}` : 'Request'}
        description={selectedRequest ? typeLabel(selectedRequest.request_type) : undefined}
      >
        {selectedRequest && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 13 }}>
            <Card variant="hero">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 11, opacity: 0.78, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                    Full Request Workspace
                  </div>
                  <div style={{ fontSize: 15, fontWeight: 700, marginTop: 2 }}>{requestRef(selectedRequest.id)}</div>
                  <div style={{ fontSize: 12, opacity: 0.8, marginTop: 2 }}>
                    Records inventory, status, deadline &amp; audit history
                  </div>
                </div>
                <Link href={`/admin/data-requests/${selectedRequest.id}`} style={{ textDecoration: 'none', flexShrink: 0 }}>
                  <Button variant="light">
                    Open
                    <Icon name="openElsewhere" size={15} />
                  </Button>
                </Link>
              </div>
            </Card>

            <div
              style={{
                padding: 12,
                borderRadius: 'var(--fm-r-md)',
                border: '1px solid var(--fm-border)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                <span style={{ fontWeight: 700 }}>{typeLabel(selectedRequest.request_type)}</span>
                <Badge variant={statusBadgeVariant(selectedRequest.status)}>
                  {statusLabel(selectedRequest.status)}
                </Badge>
              </div>
              <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                From <strong>{requesterText(selectedRequest)}</strong> · Due{' '}
                <strong>{fmtDate(selectedRequest.due_at)}</strong>
              </div>
            </div>

            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Target Data Subject
              </div>
              <div
                style={{
                  padding: 12,
                  borderRadius: 'var(--fm-r-md)',
                  border: '1px solid var(--fm-border)',
                  background: 'var(--fm-surface)',
                  fontWeight: 600,
                }}
              >
                {subjectText(selectedRequest)}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Statutory Request Scope
              </div>
              <div
                style={{
                  padding: 12,
                  borderRadius: 'var(--fm-r-md)',
                  border: '1px solid var(--fm-border)',
                  background: 'var(--fm-surface)',
                  lineHeight: 1.5,
                }}
              >
                {selectedRequest.scope_preview || 'No scope recorded.'}
              </div>
            </div>

            <div
              style={{
                padding: 12,
                borderRadius: 'var(--fm-r-md)',
                border: '1px solid var(--fm-border)',
                display: 'flex',
                justifyContent: 'space-between',
                gap: 12,
              }}
            >
              <div>
                <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>Records Identified</div>
                <div style={{ fontWeight: 700, fontSize: 14 }}>
                  {fmtCount(selectedRequest.records_identified)} records
                </div>
              </div>
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>Compliance Clock</div>
                <div
                  style={{
                    fontWeight: 600,
                    color: selectedRequest.overdue ? '#B42318' : 'var(--fm-ink)',
                  }}
                >
                  {clockText(selectedRequest)}
                </div>
              </div>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: 8, borderTop: '1px solid var(--fm-track)' }}>
              <Button variant="light" onClick={() => setSelectedRequest(null)}>
                Close Drawer
              </Button>
            </div>
          </div>
        )}
      </Drawer>
    </div>
  );
}

export default function AdminDataRequestsPage() {
  return (
    <AdminRoleGuard adminLevel="support">
      <ToastProvider>
        <AppShell role="admin">
          <Suspense fallback={<AdminDataRequestsSkeletonContent />}>
            <DataRequestsRegisterView />
          </Suspense>
        </AppShell>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
