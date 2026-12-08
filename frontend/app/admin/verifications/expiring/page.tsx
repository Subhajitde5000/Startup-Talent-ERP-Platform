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
} from '@/components/ui/index';
import RoleGuard from '@/components/role-guard';
import { api, type AdminVerificationPage } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { fmtCount, fmtDate, label } from '../../users/format';
import { caseId, expiresIn, roleTypeLabel, typeLabel } from '../format';
import { AdminExpiringVerificationsSkeletonContent } from './loading';

const WINDOW_DAYS = 30;
const PAGE_SIZE = 50;
const NO_REMINDERS =
  'Reminder notices are not available yet. The applicant is e-mailed automatically when the verification expires.';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

function ExpiringView() {
  const adminAuth = useAdminAuth() as unknown as {
    admin?: { name?: string | null; email?: string | null } | null;
  } | null;
  const admin = adminAuth?.admin ?? null;

  const [page, setPage] = useState<AdminVerificationPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [offset, setOffset] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.admin.verifications
      .list(
        {
          expiring_within_days: WINDOW_DAYS,
          sort: 'expires_asc',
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
          setError(e?.message || 'Could not load expiring verifications.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [offset, reloadKey]);

  const handleRefresh = useCallback(() => {
    setReloadKey((k) => k + 1);
  }, []);

  const items = page?.items ?? [];
  const total = page?.total ?? 0;

  return (
    <AppShell role="admin" userName={admin?.name || admin?.email || 'Admin'}>
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Admin', href: '/admin/dashboard' },
            { label: 'Verifications', href: '/admin/verifications' },
            { label: 'Expiring' },
          ]}
          title="Re-Verification & Expiry Management"
          subtitle={`Lifecycle governance for verifications expiring within the next ${WINDOW_DAYS} days.`}
          actions={
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <Button variant="ghost" loading={loading} onClick={handleRefresh}>
                {!loading && <Icon name="activity" size={16} />}
                <span>{loading ? 'Syncing…' : 'Sync'}</span>
              </Button>
              <Button variant="dark" disabled title={NO_REMINDERS}>
                <Icon name="message" size={16} />
                <span>Dispatch all reminders</span>
              </Button>
            </div>
          }
        />

        {loading && page && (
          <ProgressBar value={65} aria-label="Refreshing expiring verifications" />
        )}

        {loading && !page ? (
          <AdminExpiringVerificationsSkeletonContent />
        ) : error ? (
          <Banner
            action={
              <Button variant="sm" onClick={handleRefresh}>
                Retry
              </Button>
            }
          >
            <strong>Could not load expiring verifications.</strong> {error}
          </Banner>
        ) : items.length === 0 ? (
          <Card>
            <EmptyState
              icon="runway"
              title={`No verifications expire in the next ${WINDOW_DAYS} days`}
              description="Current verifications appear here during their last 30 days, when the applicant can submit a renewal."
              actionLabel="Back to verification queue"
              actionHref="/admin/verifications"
            />
          </Card>
        ) : (
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
              <h2 className="fm-section-title" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Icon name="runway" size={18} />
                <span>Verifications expiring in the next {WINDOW_DAYS} days</span>
              </h2>
              <Badge variant="warn">{fmtCount(total)} accounts due</Badge>
            </div>

            <style>{`
              .fm-expiring-desktop { display: block; overflow-x: auto; }
              .fm-expiring-mobile { display: none; flex-direction: column; gap: 12px; }
              @media (max-width: 767px) {
                .fm-expiring-desktop { display: none; }
                .fm-expiring-mobile { display: flex; }
              }
            `}</style>

            {/* Desktop Table */}
            <div className="fm-expiring-desktop">
              <table
                style={{
                  width: '100%',
                  borderCollapse: 'collapse',
                  textAlign: 'left',
                  fontSize: 13,
                  opacity: loading ? 0.65 : 1,
                }}
                aria-busy={loading}
              >
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--fm-border)' }}>
                    {[
                      'Entity / User',
                      'Platform Role',
                      'Verified On',
                      'Expires In',
                      'Trigger Reason',
                      'Workflow Status',
                      'Action',
                    ].map((h) => (
                      <th
                        key={h}
                        style={{ padding: '10px', color: 'var(--fm-muted)', fontWeight: 600, whiteSpace: 'nowrap' }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr key={item.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                      <td style={{ padding: '10px' }}>
                        <Link
                          href={`/admin/verifications/${item.verification_type}/${item.id}`}
                          className="fm-link"
                          title={caseId(item.id)}
                        >
                          {item.applicant_name || caseId(item.id)}
                        </Link>
                        <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                          {item.subject_email ||
                            (item.subject_kind === 'organization' ? 'Organization account' : '—')}
                        </div>
                      </td>
                      <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                        <Badge variant="soft">{roleTypeLabel(item)}</Badge>
                      </td>
                      <td style={{ padding: '10px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                        {fmtDate(item.reviewed_at)}
                      </td>
                      <td
                        style={{ padding: '10px', fontWeight: 700, color: 'var(--fm-amber-ink)', whiteSpace: 'nowrap' }}
                        title={fmtDate(item.expires_at)}
                      >
                        {expiresIn(item.expires_at)}
                      </td>
                      <td style={{ padding: '10px', color: 'var(--fm-muted)', maxWidth: 280 }}>
                        {typeLabel(item.verification_type)} verification reaches its expiry date (
                        {fmtDate(item.expires_at)})
                      </td>
                      <td style={{ padding: '10px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }} title={NO_REMINDERS}>
                        <span style={{ textTransform: 'capitalize' }}>{label(item.status)}</span> · no reminders yet
                      </td>
                      <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                        <Button variant="sm" disabled title={NO_REMINDERS}>
                          <Icon name="message" size={13} />
                          <span>Send notice</span>
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked Cards */}
            <div className="fm-expiring-mobile">
              {items.map((item) => (
                <Card key={item.id} style={{ padding: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                    <div>
                      <Link
                        href={`/admin/verifications/${item.verification_type}/${item.id}`}
                        className="fm-link"
                        style={{ fontWeight: 700, fontSize: 15 }}
                      >
                        {item.applicant_name || caseId(item.id)}
                      </Link>
                      <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                        {roleTypeLabel(item)} · Verified {fmtDate(item.reviewed_at)}
                      </div>
                    </div>
                    <Badge variant="warn">{expiresIn(item.expires_at)}</Badge>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 8 }}>
                    {typeLabel(item.verification_type)} expires {fmtDate(item.expires_at)}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 12 }}>
                    <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>No reminders yet</span>
                    <Button variant="sm" disabled title={NO_REMINDERS}>
                      Send notice
                    </Button>
                  </div>
                </Card>
              ))}
            </div>

            {total > PAGE_SIZE && (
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
                  Showing {fmtCount(offset + 1)}–{fmtCount(offset + items.length)} of{' '}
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
                    disabled={loading || offset + items.length >= total}
                    onClick={() => setOffset(offset + PAGE_SIZE)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </Card>
        )}
      </div>
    </AppShell>
  );
}

export default function AdminExpiringVerificationsPage() {
  return (
    <AdminRoleGuard adminLevel="support">
      <ToastProvider>
        <Suspense
          fallback={
            <AppShell role="admin">
              <AdminExpiringVerificationsSkeletonContent />
            </AppShell>
          }
        >
          <ExpiringView />
        </Suspense>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
