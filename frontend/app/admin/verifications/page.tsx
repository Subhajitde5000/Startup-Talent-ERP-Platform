'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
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
  type AdminVerificationDetail,
  type AdminVerificationListItem,
  type AdminVerificationPage,
  type AdminVerificationSummary,
} from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { fmtCount, fmtDate, label } from '../users/format';
import {
  caseId,
  checkLabel,
  checksSummary,
  roleTypeLabel,
  slaText,
  typeLabel,
} from './format';
import { AdminVerificationsSkeletonContent } from './loading';

const QUEUE_TABS = [
  { key: 'all', label: 'All Verification Requests' },
  { key: 'startup', label: 'Startup KYC' },
  { key: 'mentor', label: 'Mentor Credentials' },
  { key: 'investor', label: 'Accredited Investor / Full KYC' },
  { key: 'employer', label: 'Employer Entity Deeds' },
] as const;

type QueueTabKey = (typeof QUEUE_TABS)[number]['key'];
const PAGE_SIZE = 20;

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

function riskVariant(risk: string | null | undefined): 'soft' | 'warn' {
  if (risk === 'low') return 'soft';
  return 'warn';
}

function checkVariant(result: string | null | undefined): 'soft' | 'warn' {
  if (result === 'passed' || result === 'skipped') return 'soft';
  return 'warn';
}

function AdminVerificationView() {
  const adminAuth = useAdminAuth() as unknown as {
    admin?: { name?: string | null; email?: string | null } | null;
    hasPermission?: (perm: string) => boolean;
  } | null;
  const admin = adminAuth?.admin ?? null;
  const canRead = adminAuth?.hasPermission ? adminAuth.hasPermission('verifications.read') : false;
  const canDecide = adminAuth?.hasPermission
    ? adminAuth.hasPermission('verifications.decide')
    : false;
  const { toast } = useToast();

  const [activeTab, setActiveTab] = useState<QueueTabKey>('all');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [manualSync, setManualSync] = useState(false);

  const [page, setPage] = useState<AdminVerificationPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState<AdminVerificationSummary | null>(null);
  const [summaryError, setSummaryError] = useState('');
  const [tabCounts, setTabCounts] = useState<Record<string, number>>({});

  const [selectedCase, setSelectedCase] = useState<AdminVerificationListItem | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [detail, setDetail] = useState<AdminVerificationDetail | null>(null);
  const [detailError, setDetailError] = useState('');
  const [confirming, setConfirming] = useState<'approve' | 'reject' | null>(null);

  useEffect(() => {
    const t = setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setOffset(0);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    if (!canRead) {
      setLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.admin.verifications
      .list(
        {
          status: 'pending',
          category: activeTab === 'all' ? undefined : activeTab,
          q: searchQuery || undefined,
          sort: 'sla_asc',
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
          setError(e?.message || 'Could not load the verification queue.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [canRead, activeTab, searchQuery, offset, reloadKey]);

  useEffect(() => {
    const controller = new AbortController();
    setSummaryError('');
    api.admin.verifications
      .summary(controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setSummary(res);
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; message?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) {
          setSummaryError(e?.message || 'Could not load the totals.');
        }
      });
    return () => controller.abort();
  }, [reloadKey]);

  useEffect(() => {
    if (!canRead) return undefined;
    const controller = new AbortController();
    Promise.all(
      QUEUE_TABS.filter((t) => t.key !== 'all').map((t) =>
        api.admin.verifications
          .list({ status: 'pending', category: t.key, limit: 1 }, controller.signal)
          .then((r) => [t.key, r.total] as const),
      ),
    )
      .then((pairs) => {
        if (!controller.signal.aborted) setTabCounts(Object.fromEntries(pairs));
      })
      .catch(() => {
        if (!controller.signal.aborted) setTabCounts({});
      });
    return () => controller.abort();
  }, [canRead, reloadKey]);

  useEffect(() => {
    if (!drawerOpen || !selectedCase) return undefined;
    const controller = new AbortController();
    setDetail(null);
    setDetailError('');
    api.admin.verifications
      .get(selectedCase.id, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setDetail(res);
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; message?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) {
          setDetailError(e?.message || 'Could not load this request.');
        }
      });
    return () => controller.abort();
  }, [drawerOpen, selectedCase]);

  useEffect(() => {
    if (!manualSync || loading) return;
    setManualSync(false);
    if (!error) {
      toast({ title: 'Verification queue refreshed' });
    }
  }, [manualSync, loading, error, toast]);

  const handleRefresh = useCallback(() => {
    setManualSync(true);
    setReloadKey((k) => k + 1);
  }, []);

  const changeTab = (key: string) => {
    setActiveTab(key as QueueTabKey);
    setOffset(0);
    setPage(null);
    setDrawerOpen(false);
  };

  const openCase = (item: AdminVerificationListItem) => {
    setSelectedCase(item);
    setDrawerOpen(true);
  };

  const submitDecision = async ({ reason, applicant_message: message }: ReasonSubmitValues) => {
    if (!selectedCase) return;
    const target = selectedCase;
    if (confirming === 'approve') {
      await api.admin.verifications.approve(target.id, reason);
      toast({ title: `Verification approved for ${target.applicant_name || caseId(target.id)}` });
    } else {
      await api.admin.verifications.reject(target.id, { reason, applicant_message: message });
      toast({
        title: `Verification rejected for ${target.applicant_name || caseId(target.id)}`,
        description: 'The applicant has been notified.',
      });
    }
    setConfirming(null);
    setDrawerOpen(false);
    setSelectedCase(null);
    setReloadKey((k) => k + 1);
  };

  const items = page?.items ?? [];
  const total = page?.total ?? 0;

  const chipOptions = useMemo(
    () =>
      QUEUE_TABS.map((t) => ({
        value: t.key,
        label: t.label,
        count: t.key === 'all' ? summary?.pending : tabCounts[t.key],
      })),
    [summary, tabCounts],
  );

  const allChecksDone = Boolean(
    detail && detail.checks.every((c) => c.result === 'passed' || c.result === 'skipped'),
  );

  return (
    <AppShell role="admin" userName={admin?.name || admin?.email || 'Admin'}>
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Admin', href: '/admin/dashboard' },
            { label: 'Verifications' },
          ]}
          title="Entity & Identity Verification Queue"
          subtitle="KYC/AML validation, incorporation deed reviews, accredited investor certifications, and mentor credentials."
          actions={
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              {canRead && (
                <Link href="/admin/verifications/expiring" className="fm-btn fm-btn--ghost">
                  <Icon name="runway" size={16} />
                  <span>Expiring</span>
                </Link>
              )}
              <Button variant="ghost" loading={loading} onClick={handleRefresh}>
                {!loading && <Icon name="activity" size={16} />}
                <span>{loading ? 'Syncing…' : 'Sync'}</span>
              </Button>
              {canRead && (
                <Button
                  variant="dark"
                  disabled={!items.length}
                  onClick={() => items.length > 0 && openCase(items[0])}
                >
                  <span>Review next</span>
                  <Icon name="next" size={16} />
                </Button>
              )}
            </div>
          }
        />

        {loading && page && <ProgressBar value={65} aria-label="Refreshing verification queue" />}

        {summaryError && (
          <Banner
            action={
              <Button variant="sm" onClick={handleRefresh}>
                Retry
              </Button>
            }
          >
            <strong>Could not load the totals.</strong> {summaryError}
          </Banner>
        )}

        {/* 4 KPI Stat Cards */}
        <div className="fm-row">
          <StatCard
            className="fm-stat-flex"
            label="Pending verifications"
            value={summary ? fmtCount(summary.pending) : summaryError ? null : '…'}
            icon="runway"
            hint={summary ? `${fmtCount(summary.sla_breached)} breached SLA` : undefined}
          />
          <StatCard
            className="fm-stat-flex"
            label="Verified this week"
            value={summary ? fmtCount(summary.approved_last_7_days) : summaryError ? null : '…'}
            icon="done"
            hint={
              summary
                ? `${fmtCount(summary.rejected_last_7_days)} rejected in last 7 days`
                : undefined
            }
          />
          <StatCard
            className="fm-stat-flex"
            label="Avg turnaround time"
            value={
              summary
                ? summary.avg_turnaround_hours_7d == null
                  ? null
                  : `${summary.avg_turnaround_hours_7d}h`
                : summaryError
                  ? null
                  : '…'
            }
            icon="analytics"
            hint={
              summary
                ? summary.avg_turnaround_hours_7d == null
                  ? 'No decisions in the last 7 days'
                  : 'Submission to decision, last 7 days'
                : undefined
            }
          />
          <StatCard
            className="fm-stat-flex"
            label="Auto-screening pass rate"
            value={null}
            icon="trust"
            hint="Automated screening not enabled"
          />
        </div>

        {!canRead ? (
          <Card>
            <EmptyState
              icon="trust"
              title="Queue details need support level"
              description="Your access level can see the queue totals above. Ask a super admin if you need to review requests."
              actionLabel="Back to dashboard"
              actionHref="/admin/dashboard"
            />
          </Card>
        ) : (
          <>
            {/* Category Filter Chips & Search */}
            <Card style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <FilterChips
                ariaLabel="Filter verification queue by category"
                value={activeTab}
                onChange={changeTab}
                options={chipOptions}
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
                    placeholder="Search applicant name, case ID…"
                    aria-label="Search verifications"
                  />
                </div>
                <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                  Sorted by closest SLA deadline
                </span>
              </div>
            </Card>

            {/* Queue Table / Mobile Cards */}
            {loading && !page ? (
              <Card>
                <SkeletonTable rows={6} />
              </Card>
            ) : error ? (
              <Banner
                action={
                  <Button variant="sm" onClick={handleRefresh}>
                    Retry
                  </Button>
                }
              >
                <strong>Could not load the verification queue.</strong> {error}
              </Banner>
            ) : items.length === 0 ? (
              <Card>
                <EmptyState
                  icon="done"
                  title={
                    searchQuery
                      ? 'No pending requests match this search'
                      : 'No pending verification requests'
                  }
                  description={
                    searchQuery
                      ? 'Search matches the applicant name, or a full request, user or organization ID.'
                      : 'New requests appear here when users or organizations submit them.'
                  }
                  actionLabel={searchQuery ? 'Clear search' : 'View expiring verifications'}
                  onAction={searchQuery ? () => setSearchInput('') : undefined}
                  actionHref={searchQuery ? undefined : '/admin/verifications/expiring'}
                />
              </Card>
            ) : (
              <Card>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
                  <h2 className="fm-section-title" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <Icon name="startupProfile" size={18} />
                    <span>Pending applications</span>
                  </h2>
                  <Badge variant="soft">{fmtCount(total)} pending</Badge>
                </div>

                <style>{`
                  .fm-verif-desktop { display: block; overflow-x: auto; }
                  .fm-verif-mobile { display: none; flex-direction: column; gap: 12px; }
                  @media (max-width: 767px) {
                    .fm-verif-desktop { display: none; }
                    .fm-verif-mobile { display: flex; }
                  }
                `}</style>

                {/* Desktop Table */}
                <div className="fm-verif-desktop">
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
                          'Case ID',
                          'Applicant Entity',
                          'Role & Type',
                          'Region',
                          'Check Status',
                          'Risk Tier',
                          'SLA Clock',
                          'Submitted',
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
                      {items.map((c) => {
                        const sla = slaText(c);
                        return (
                          <tr key={c.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                            <td style={{ padding: '10px', fontSize: 12, color: 'var(--fm-muted)', whiteSpace: 'nowrap' }} title={c.id}>
                              {caseId(c.id)}
                            </td>
                            <td style={{ padding: '10px', fontWeight: 700, whiteSpace: 'nowrap' }}>
                              {c.applicant_name || '—'}
                            </td>
                            <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                              <span>{roleTypeLabel(c)}</span>
                              <span style={{ color: 'var(--fm-muted)' }}> · {typeLabel(c.verification_type)}</span>
                            </td>
                            <td style={{ padding: '10px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                              {c.region || '—'}
                            </td>
                            <td style={{ padding: '10px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                              {checksSummary(c)}
                            </td>
                            <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                              <Badge variant={riskVariant(c.risk)}>{label(c.risk)}</Badge>
                            </td>
                            <td
                              style={{
                                padding: '10px',
                                whiteSpace: 'nowrap',
                                fontWeight: 600,
                                color: sla.breached ? 'var(--fm-amber-ink)' : 'var(--fm-muted)',
                              }}
                            >
                              {sla.text}
                            </td>
                            <td style={{ padding: '10px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                              {fmtDate(c.submitted_at)}
                            </td>
                            <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                              <Button variant="sm" onClick={() => openCase(c)}>
                                Inspect
                              </Button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Mobile Stacked Cards */}
                <div className="fm-verif-mobile">
                  {items.map((c) => {
                    const sla = slaText(c);
                    return (
                      <Card key={c.id} style={{ padding: 14 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                          <div>
                            <div style={{ fontWeight: 700, fontSize: 15 }}>{c.applicant_name || '—'}</div>
                            <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                              {caseId(c.id)} · {roleTypeLabel(c)} · {typeLabel(c.verification_type)}
                            </div>
                          </div>
                          <Badge variant={riskVariant(c.risk)}>{label(c.risk)}</Badge>
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 8 }}>
                          {checksSummary(c)} · {c.region || '—'}
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 12 }}>
                          <span style={{ fontSize: 12, fontWeight: 600, color: sla.breached ? 'var(--fm-amber-ink)' : 'var(--fm-muted)' }}>
                            {sla.text}
                          </span>
                          <Button variant="sm" onClick={() => openCase(c)}>
                            Inspect
                          </Button>
                        </div>
                      </Card>
                    );
                  })}
                </div>

                {/* Pagination Footer */}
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
              </Card>
            )}
          </>
        )}

        {/* Case Inspection Drawer */}
        <Drawer
          open={drawerOpen && Boolean(selectedCase) && !confirming}
          onOpenChange={setDrawerOpen}
          title={selectedCase ? `Verification case: ${caseId(selectedCase.id)}` : 'Case details'}
          description={selectedCase ? `${roleTypeLabel(selectedCase)} · ${typeLabel(selectedCase.verification_type)}` : undefined}
          footer={
            <Button variant="ghost" onClick={() => setDrawerOpen(false)}>
              Close
            </Button>
          }
        >
          {selectedCase && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <Card variant="soft">
                <div style={{ fontWeight: 700, fontSize: 15 }}>
                  {selectedCase.applicant_name || '—'}
                </div>
                <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 4 }}>
                  Role: <strong>{roleTypeLabel(selectedCase)}</strong> · Type:{' '}
                  <strong>{typeLabel(selectedCase.verification_type)}</strong> · Location:{' '}
                  <strong>{selectedCase.region || '—'}</strong>
                </div>
                {selectedCase.subject_email && (
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 4 }}>
                    {selectedCase.subject_email}
                  </div>
                )}
              </Card>

              <div>
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 8 }}>
                  Identity &amp; registry checks
                </div>
                <Card style={{ padding: '4px 16px' }}>
                  {detailError ? (
                    <Banner>{detailError}</Banner>
                  ) : !detail ? (
                    <div style={{ padding: '12px 0', display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <SkeletonRow />
                      <SkeletonRow />
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      {detail.checks.map((ch, idx) => (
                        <div
                          key={ch.id}
                          style={{
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 10,
                            padding: '10px 0',
                            borderBottom:
                              idx < detail.checks.length - 1 ? '1px solid var(--fm-track)' : 'none',
                          }}
                        >
                          <span style={{ fontSize: 13 }}>{checkLabel(ch.check_name)}</span>
                          <Badge variant={checkVariant(ch.result)}>{label(ch.result)}</Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </div>

              <Link
                href={`/admin/verifications/${selectedCase.verification_type}/${selectedCase.id}`}
                className="fm-btn fm-btn--dark"
                style={{ width: '100%', color: 'var(--fm-cream)' }}
              >
                <span>Open full review workspace</span>
                <Icon name="trust" size={16} />
              </Link>

              {canDecide ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 12, borderTop: '1px solid var(--fm-track)' }}>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    <Button
                      variant="primary"
                      onClick={() => setConfirming('approve')}
                      disabled={!allChecksDone}
                      title={
                        allChecksDone
                          ? 'Approve this request'
                          : 'Every check must be passed or skipped first'
                      }
                      style={{ flex: 1 }}
                    >
                      <Icon name="done" size={16} />
                      <span>Quick approve</span>
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => setConfirming('reject')}
                      style={{ flex: 1 }}
                    >
                      <Icon name="close" size={16} />
                      <span>Reject / request info</span>
                    </Button>
                  </div>
                  {detail && !allChecksDone && (
                    <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)' }}>
                      Approval opens once every check is passed or skipped. Record check results in the full review workspace.
                    </p>
                  )}
                </div>
              ) : (
                <p style={{ margin: 0, paddingTop: 12, borderTop: '1px solid var(--fm-track)', fontSize: 12, color: 'var(--fm-muted)' }}>
                  Approve and reject need manager level. You can record check results in the full review workspace.
                </p>
              )}
            </div>
          )}
        </Drawer>

        {/* Approval / Rejection Reason Drawer */}
        {selectedCase && (
          <ReasonDrawer
            open={Boolean(confirming)}
            title={
              confirming === 'approve'
                ? `Approve ${caseId(selectedCase.id)}`
                : `Reject ${caseId(selectedCase.id)}`
            }
            description={
              confirming === 'approve'
                ? `${selectedCase.applicant_name || 'The applicant'} becomes verified for ${typeLabel(selectedCase.verification_type)}. The reason is internal and never shown to the applicant.`
                : 'The applicant is emailed that the request was not approved, with the message below. The reason stays internal.'
            }
            confirmLabel={confirming === 'approve' ? 'Approve verification' : 'Reject request'}
            destructive={confirming === 'reject'}
            messageLabel={
              confirming === 'reject'
                ? 'Message to the applicant (optional, they will see this)'
                : undefined
            }
            messagePlaceholder="What should they fix before sending it again?"
            onSubmit={submitDecision}
            onClose={() => setConfirming(null)}
          />
        )}
      </div>
    </AppShell>
  );
}

export default function AdminVerificationPage() {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <ToastProvider>
        <Suspense
          fallback={
            <AppShell role="admin">
              <AdminVerificationsSkeletonContent />
            </AppShell>
          }
        >
          <AdminVerificationView />
        </Suspense>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
