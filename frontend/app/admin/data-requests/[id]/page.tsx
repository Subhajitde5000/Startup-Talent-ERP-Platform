'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import RoleGuard from '@/components/role-guard';
import { useAdminAuth } from '@/lib/auth-context';
import { api, ApiError } from '@/lib/api/client';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { ReasonDrawer, type ReasonChoice, type ReasonSubmitValues } from '@/components/ui/ReasonDrawer';
import { fmtCount, fmtDate, fmtDateTime } from '../../users/format';
import { AdminDataRequestDetailSkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

type DataRequestDetail = Awaited<ReturnType<typeof api.admin.dataRequests.get>>;
type CloseBody = Parameters<typeof api.admin.dataRequests.close>[1];
type UpdateBody = Parameters<typeof api.admin.dataRequests.update>[1];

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

const WORK_STATUSES = ['received', 'verifying', 'in_progress'] as const;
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

function requesterText(
  r: Pick<DataRequestDetail, 'kind' | 'authority' | 'data_subject' | 'data_subject_label'>
): string {
  if (r.kind === 'authority') return r.authority || 'Authority (name missing)';
  const name = r.data_subject?.display_name || r.data_subject_label;
  return name ? `Data principal request (${name})` : 'Data principal request';
}

function subjectText(r: Pick<DataRequestDetail, 'data_subject' | 'data_subject_label'>): string {
  if (r.data_subject) {
    const who = r.data_subject.deleted ? 'Deleted account' : r.data_subject.display_name || 'Data principal';
    return r.data_subject.email ? `${who} · ${r.data_subject.email}` : who;
  }
  return r.data_subject_label || 'Not linked to an account';
}

function clockText(r: Pick<DataRequestDetail, 'status' | 'days_left' | 'overdue'>): string {
  if (isClosed(r.status)) return statusLabel(r.status);
  if (typeof r.days_left !== 'number') return '—';
  if (r.overdue || r.days_left < 0) {
    const n = Math.abs(r.days_left);
    return n === 0 ? 'Overdue' : `${n} day${n === 1 ? '' : 's'} overdue`;
  }
  return r.days_left === 0 ? 'Due today' : `${r.days_left} day${r.days_left === 1 ? '' : 's'} remaining`;
}

type DialogMode = 'close' | 'status' | 'take' | 'release' | null;

function DataRequestDetailView() {
  const params = useParams<{ id: string }>();
  const requestId = params?.id ?? '';

  const adminAuth = useAdminAuth() as unknown as {
    admin?: { id?: string } | null;
    hasLevel?: (level: string) => boolean;
  } | null;
  const admin = adminAuth?.admin;
  const canDecide = adminAuth?.hasLevel?.('manager') ?? false;
  const { toast } = useToast();

  const [reqItem, setReqItem] = useState<DataRequestDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [dialog, setDialog] = useState<DialogMode>(null);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    if (!requestId) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.admin.dataRequests
      .get(requestId, controller.signal)
      .then(setReqItem)
      .catch((err) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          const status = (err as { status?: number })?.status;
          setError(
            status === 404
              ? 'This request does not exist.'
              : err instanceof ApiError
                ? err.message
                : 'Could not load this request.'
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [requestId, reloadKey]);

  const submitDialog = async ({ reason, choice, applicant_message }: ReasonSubmitValues) => {
    if (!reqItem || !dialog) return;
    let next: DataRequestDetail;
    if (dialog === 'close') {
      next = await api.admin.dataRequests.close(reqItem.id, {
        reason,
        outcome: choice as CloseBody['outcome'],
        note: applicant_message || null,
      });
      toast({
        title: `${requestRef(next.id)} closed`,
        description: `Closed as ${statusLabel(next.status).toLowerCase()}.`,
      });
    } else {
      const body: UpdateBody = { reason };
      if (dialog === 'status') body.status = choice as UpdateBody['status'];
      if (dialog === 'take') body.assignee_id = admin?.id ?? null;
      if (dialog === 'release') body.assignee_id = null;
      next = await api.admin.dataRequests.update(reqItem.id, body);
      toast({ title: `${requestRef(next.id)} updated` });
    }
    setReqItem(next);
    setDialog(null);
  };

  const ref = requestRef(requestId);

  if (loading && !reqItem) {
    return <AdminDataRequestDetailSkeletonContent />;
  }

  if (error || !reqItem) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Data Rights & Statutory Requests', href: '/admin/data-requests' },
            { label: ref },
          ]}
          title="Data Request"
          actions={
            <Link href="/admin/data-requests" style={{ textDecoration: 'none' }}>
              <Button variant="light">Back to Registry</Button>
            </Link>
          }
        />
        <Banner
          action={
            <Button variant="sm" onClick={reload}>
              Retry
            </Button>
          }
        >
          <strong>Could not load this request:</strong> {error || 'Request unavailable.'}
        </Banner>
      </div>
    );
  }

  const closed = isClosed(reqItem.status);
  const mine = Boolean(reqItem.assigned_to?.id && reqItem.assigned_to.id === admin?.id);
  const areas = reqItem.inventory?.areas ?? [];

  const dialogConfig: Record<
    Exclude<DialogMode, null>,
    {
      title: string;
      description?: string;
      confirmLabel: string;
      choices?: ReasonChoice[];
      choiceLabel?: string;
      choiceField?: string;
      messageLabel?: string;
      messageField?: string;
      messageMaxLength?: number;
    }
  > = {
    close: {
      title: `Close ${ref}`,
      description:
        'Closing records the decision and is final. The platform does not export or erase anything by itself — do that work first, then record the outcome here.',
      confirmLabel: 'Close request',
      choices: [
        { value: 'fulfilled', label: 'Fulfilled' },
        { value: 'rejected', label: 'Rejected' },
        { value: 'expired', label: 'Expired' },
      ],
      choiceLabel: 'Outcome',
      choiceField: 'outcome',
      messageLabel: 'Note kept on the request (required when rejected or expired)',
      messageField: 'note',
      messageMaxLength: 2000,
    },
    status: {
      title: `Change status of ${ref}`,
      confirmLabel: 'Change status',
      choices: WORK_STATUSES.filter((s) => s !== reqItem.status).map((s) => ({
        value: s,
        label: statusLabel(s),
      })),
      choiceLabel: 'New status',
      choiceField: 'status',
      description: 'Moving to In progress snapshots how many records were found.',
    },
    take: {
      title: `Take ${ref}`,
      description: reqItem.assigned_to
        ? `It is assigned to ${reqItem.assigned_to.display_name}. Taking over someone else’s request needs the manager level.`
        : 'The request is assigned to you.',
      confirmLabel: 'Assign to me',
    },
    release: {
      title: `Release ${ref}`,
      description: 'The request goes back to the unassigned list.',
      confirmLabel: 'Release request',
    },
  };

  const activeDialog = dialog ? dialogConfig[dialog] : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Governance & Compliance', href: '/admin/compliance' },
          { label: 'Data Requests', href: '/admin/data-requests' },
          { label: ref },
        ]}
        title={requesterText(reqItem)}
        subtitle={`${ref} · ${typeLabel(reqItem.request_type)} · ${statusLabel(reqItem.status)}`}
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link href="/admin/data-requests" style={{ textDecoration: 'none' }}>
              <Button variant="light">Back to Registry</Button>
            </Link>
            {!closed && (
              <Button variant="light" onClick={() => setDialog('status')}>
                Change Status
              </Button>
            )}
            {!closed && canDecide && (
              <Button variant="primary" onClick={() => setDialog('close')}>
                <Icon name="trust" size={16} />
                Close Request
              </Button>
            )}
          </div>
        }
      />

      <div className="fm-row">
        <div style={{ flex: '2 1 460px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="hero">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 14 }}>
              <div>
                <div style={{ fontSize: 12, opacity: 0.75, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  Live Platform Inventory
                </div>
                <div style={{ fontSize: 18, fontWeight: 700, marginTop: 2 }}>
                  Records Held About the Data Principal
                </div>
              </div>
              <Badge variant={statusBadgeVariant(reqItem.status)}>{statusLabel(reqItem.status)}</Badge>
            </div>

            {!reqItem.inventory ? (
              <div style={{ padding: 14, borderRadius: 'var(--fm-r-md)', background: 'rgba(255,255,255,0.08)', fontSize: 13 }}>
                <strong>No account linked.</strong> The inventory lists what the platform holds about a linked account. Link the data subject to see it.
              </div>
            ) : areas.length === 0 ? (
              <div style={{ padding: 14, borderRadius: 'var(--fm-r-md)', background: 'rgba(255,255,255,0.08)', fontSize: 13 }}>
                No records found for this account.
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {areas.map((c) => (
                  <div
                    key={c.area}
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      alignItems: 'center',
                      padding: '10px 12px',
                      borderRadius: 'var(--fm-r-md)',
                      background: 'rgba(255,255,255,0.08)',
                      fontSize: 13,
                    }}
                  >
                    <span style={{ fontWeight: 600 }}>{c.label}</span>
                    <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>
                      {fmtCount(c.count)} {c.count === 1 ? 'record' : 'records'}
                    </span>
                  </div>
                ))}
                <div style={{ fontSize: 12, opacity: 0.8, marginTop: 4 }}>
                  {fmtCount(reqItem.inventory.total)} records in total, counted live. Nothing here is exported or erased automatically.
                </div>
              </div>
            )}
          </Card>

          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <Icon name="documents" size={18} />
              <div style={{ fontSize: 16, fontWeight: 700 }}>Statutory Scope Statement</div>
            </div>
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.6, whiteSpace: 'pre-wrap', color: 'var(--fm-ink)' }}>
              {reqItem.scope || 'No scope recorded.'}
            </p>
            {reqItem.rejection_reason && (
              <div
                style={{
                  marginTop: 12,
                  padding: 12,
                  borderRadius: 'var(--fm-r-md)',
                  background: 'var(--fm-surface-soft)',
                  fontSize: 13,
                }}
              >
                <strong>Closing note: </strong>
                {reqItem.rejection_reason}
              </div>
            )}
          </Card>
        </div>

        <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <Icon name="users" size={18} />
              <div style={{ fontSize: 16, fontWeight: 700 }}>Request Details</div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
              <DetailRow label="Data Principal">
                <strong>{subjectText(reqItem)}</strong>
              </DetailRow>
              {reqItem.kind === 'authority' && (
                <DetailRow label="Authority">{reqItem.authority || '—'}</DetailRow>
              )}
              <DetailRow label="Statutory Basis">{typeLabel(reqItem.request_type)}</DetailRow>
              <DetailRow label="Priority">
                <span style={{ textTransform: 'capitalize' }}>{reqItem.priority}</span>
              </DetailRow>
              <DetailRow label="Received Date">
                <span style={{ fontFamily: 'monospace' }}>{fmtDate(reqItem.received_at)}</span>
              </DetailRow>
              <DetailRow label="Statutory Deadline">
                <span style={{ fontFamily: 'monospace', fontWeight: 700, color: reqItem.overdue ? '#B42318' : 'var(--fm-amber-ink)' }}>
                  {fmtDate(reqItem.due_at)}
                </span>
              </DetailRow>
              <DetailRow label="Compliance Clock">{clockText(reqItem)}</DetailRow>
              <DetailRow label="Assigned To">
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span>{reqItem.assigned_to?.display_name || 'Unassigned'}</span>
                  {!closed && !mine && (
                    <Button variant="sm" onClick={() => setDialog('take')}>
                      Take
                    </Button>
                  )}
                  {!closed && mine && (
                    <Button variant="sm" onClick={() => setDialog('release')}>
                      Release
                    </Button>
                  )}
                </div>
              </DetailRow>
              <DetailRow label="Identified Records" last>
                <strong>{fmtCount(reqItem.records_identified)} records</strong>
              </DetailRow>
            </div>
          </Card>

          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <Icon name="runway" size={18} />
              <div style={{ fontSize: 16, fontWeight: 700 }}>Audit History</div>
            </div>

            {reqItem.history.length === 0 ? (
              <EmptyState icon="activity" title="No staff actions yet" description="Actions on this request appear here." />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {reqItem.history.map((h) => (
                  <div
                    key={h.id}
                    style={{
                      paddingBottom: 10,
                      borderBottom: '1px solid var(--fm-track)',
                      fontSize: 13,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ fontWeight: 600, textTransform: 'capitalize' }}>
                        {String(h.action || '').split('.').pop()?.replace(/_/g, ' ') || 'Updated'}
                      </span>
                      <span style={{ fontSize: 11, color: 'var(--fm-muted)', flexShrink: 0 }}>
                        {fmtDateTime(h.created_at)}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                      {h.actor?.display_name || 'System'}
                      {h.reason ? ` — ${h.reason}` : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      {activeDialog && (
        <ReasonDrawer
          open={dialog !== null}
          title={activeDialog.title}
          description={activeDialog.description}
          confirmLabel={activeDialog.confirmLabel}
          choices={activeDialog.choices}
          choiceLabel={activeDialog.choiceLabel}
          choiceField={activeDialog.choiceField}
          messageLabel={activeDialog.messageLabel ?? 'Audit Reason'}
          messagePlaceholder="Record why you are taking this action…"
          messageField={activeDialog.messageField}
          messageMaxLength={activeDialog.messageMaxLength}
          messageRequired={dialog !== 'close'}
          onSubmit={submitDialog}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

function DetailRow({
  label,
  last = false,
  children,
}: {
  label: string;
  last?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 8,
        paddingBottom: last ? 0 : 8,
        borderBottom: last ? 'none' : '1px solid var(--fm-track)',
      }}
    >
      <span style={{ color: 'var(--fm-muted)', flexShrink: 0 }}>{label}</span>
      <span style={{ textAlign: 'right', fontWeight: 500 }}>{children}</span>
    </div>
  );
}

export default function AdminDataRequestDetailPage() {
  return (
    <AdminRoleGuard adminLevel="support">
      <ToastProvider>
        <AppShell role="admin">
          <Suspense fallback={<AdminDataRequestDetailSkeletonContent />}>
            <DataRequestDetailView />
          </Suspense>
        </AppShell>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
