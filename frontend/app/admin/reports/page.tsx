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
  Icon,
  PageHeader,
  ProgressBar,
  SearchPill,
  SkeletonTable,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { ReasonDrawer, type ReasonSubmitValues } from '@/components/ui/ReasonDrawer';
import RoleGuard from '@/components/role-guard';
import {
  api,
  type AdminReportListItem,
  type AdminReportPage,
  type ModerationSeverity,
} from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { fmtCount, fmtDateTime } from '../users/format';
import {
  CATEGORIES,
  ago,
  caseRef,
  categoryLabel,
  reportOutcome,
  reportRef,
  statusLabel,
  targetLabel,
} from '../moderation/format';
import { AdminReportsSkeletonContent } from './loading';

const PAGE_SIZE = 25;

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

function severityVariant(sev: string | null | undefined): 'soft' | 'warn' {
  return sev === 'low' ? 'soft' : 'warn';
}

function outcomeVariant(outcome: string): 'soft' | 'warn' {
  if (outcome === 'actioned' || outcome === 'dismissed') return 'soft';
  return 'warn';
}

function AdminReportsView() {
  const adminAuth = useAdminAuth() as unknown as {
    admin?: { name?: string | null; email?: string | null } | null;
    hasPermission?: (perm: string) => boolean;
  } | null;
  const admin = adminAuth?.admin ?? null;
  const canTriage = adminAuth?.hasPermission ? adminAuth.hasPermission('moderation.triage') : false;
  const { toast } = useToast();

  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [severityFilter, setSeverityFilter] = useState('all');
  const [offset, setOffset] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [manualSync, setManualSync] = useState(false);

  const [page, setPage] = useState<AdminReportPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedReport, setSelectedReport] = useState<AdminReportListItem | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [dismissing, setDismissing] = useState(false);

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
    api.admin.reports
      .list(
        {
          category:
            categoryFilter === 'all'
              ? undefined
              : (categoryFilter as NonNullable<
                  Parameters<typeof api.admin.reports.list>[0]
                >['category']),
          severity:
            severityFilter === 'all' ? undefined : (severityFilter as ModerationSeverity),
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
          setError(e?.message || 'Could not load the reports.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [categoryFilter, severityFilter, searchQuery, offset, reloadKey]);

  useEffect(() => {
    if (!manualSync || loading) return;
    setManualSync(false);
    if (!error) toast({ title: 'User reports registry refreshed' });
  }, [manualSync, loading, error, toast]);

  const handleRefresh = useCallback(() => {
    setManualSync(true);
    reload();
  }, [reload]);

  const resetFilters = () => {
    setSearchInput('');
    setSearchQuery('');
    setCategoryFilter('all');
    setSeverityFilter('all');
    setOffset(0);
  };

  const filteredReports = page?.items ?? [];
  const total = page?.total ?? 0;
  const counts = page?.counts;
  const filtered =
    Boolean(searchQuery) || categoryFilter !== 'all' || severityFilter !== 'all';

  const submitDismiss = async ({ reason }: ReasonSubmitValues) => {
    if (!selectedReport) return;
    await api.admin.reports.dismiss(selectedReport.id, reason);
    toast({ title: `Report ${reportRef(selectedReport.id)} marked as dismissed` });
    setDismissing(false);
    setDrawerOpen(false);
    setSelectedReport(null);
    reload();
  };

  return (
    <AppShell role="admin" userName={admin?.name || admin?.email || 'Admin'}>
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Admin', href: '/admin/dashboard' },
            { label: 'Moderation', href: '/admin/moderation' },
            { label: 'User Reports' },
          ]}
          title="Community & Incident Reports Console"
          subtitle="Complete incident report database submitted across all platform features."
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

        {loading && page && <ProgressBar value={65} aria-label="Refreshing reports" />}

        {/* 4 KPI Stat Cards */}
        <div className="fm-row">
          <StatCard
            className="fm-stat-flex"
            label="Total incident reports"
            value={counts ? fmtCount(counts.total) : error ? null : '…'}
            icon="warning"
            hint="All time registry"
          />
          <StatCard
            className="fm-stat-flex"
            label="Pending triage"
            value={counts ? fmtCount(counts.open) : error ? null : '…'}
            icon="runway"
            hint="Requires staff decision"
          />
          <StatCard
            className="fm-stat-flex"
            label="Actioned violations"
            value={counts ? fmtCount(counts.actioned) : error ? null : '…'}
            icon="done"
            hint="Takedowns or warnings"
          />
          <StatCard
            className="fm-stat-flex"
            label="Dismissed as benign"
            value={counts ? fmtCount(counts.dismissed) : error ? null : '…'}
            icon="trust"
            hint="No violation found"
          />
        </div>

        {/* Search & Filters */}
        <Card>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', flex: '1 1 380px' }}>
              <div style={{ flex: '1 1 240px', maxWidth: 340 }}>
                <SearchPill
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  maxLength={100}
                  placeholder="Search subject, reporter email, statement, ID…"
                  aria-label="Search reports"
                />
              </div>

              <label htmlFor="reports-category-filter" className="fm-sr-only">
                Filter by category
              </label>
              <select
                id="reports-category-filter"
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setOffset(0);
                }}
                className="fm-input"
                style={{ width: 'auto', minHeight: 44 }}
              >
                {['all', ...CATEGORIES].map((c) => (
                  <option key={c} value={c}>
                    Category: {c === 'all' ? 'All Categories' : categoryLabel(c)}
                  </option>
                ))}
              </select>

              <label htmlFor="reports-severity-filter" className="fm-sr-only">
                Filter by severity
              </label>
              <select
                id="reports-severity-filter"
                value={severityFilter}
                onChange={(e) => {
                  setSeverityFilter(e.target.value);
                  setOffset(0);
                }}
                className="fm-input"
                style={{ width: 'auto', minHeight: 44 }}
              >
                <option value="all">Severity: All</option>
                <option value="critical">Critical</option>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
            </div>

            <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
              Showing {fmtCount(filteredReports.length)} of {fmtCount(total)} reports
            </span>
          </div>
        </Card>

        {/* Table / Mobile Cards */}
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
            <strong>Could not load the reports.</strong> {error}
          </Banner>
        ) : filteredReports.length === 0 ? (
          <Card>
            <EmptyState
              icon="warning"
              title={filtered ? 'No reports match these filters' : 'No user reports yet'}
              description="Reports appear here when users flag a user, organization, job, or review."
              actionLabel={filtered ? 'Reset filters' : 'Open moderation queue'}
              onAction={filtered ? resetFilters : undefined}
              actionHref={filtered ? undefined : '/admin/moderation'}
            />
          </Card>
        ) : (
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
              <h2 className="fm-section-title" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Icon name="warning" size={18} />
                <span>Incident reports master registry</span>
              </h2>
              <Badge variant="soft">{fmtCount(total)} total</Badge>
            </div>

            <style>{`
              .fm-reports-desktop { display: block; overflow-x: auto; }
              .fm-reports-mobile { display: none; flex-direction: column; gap: 12px; }
              @media (max-width: 767px) {
                .fm-reports-desktop { display: none; }
                .fm-reports-mobile { display: flex; }
              }
            `}</style>

            <div className="fm-reports-desktop">
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--fm-border)' }}>
                    {[
                      'Report ID',
                      'Flagged Content Subject',
                      'Target Type',
                      'Violation Category',
                      'Reporter',
                      'Severity',
                      'Status',
                      'Date',
                      'Action',
                    ].map((h) => (
                      <th key={h} style={{ padding: '10px', color: 'var(--fm-muted)', fontWeight: 600, whiteSpace: 'nowrap' }}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filteredReports.map((r) => {
                    const outcome = reportOutcome(r);
                    return (
                      <tr key={r.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                        <td style={{ padding: '10px', fontSize: 12, color: 'var(--fm-muted)', whiteSpace: 'nowrap' }} title={r.id}>
                          {reportRef(r.id)}
                        </td>
                        <td style={{ padding: '10px', fontWeight: 700, maxWidth: 240 }} title={r.target?.label || r.target?.id}>
                          {r.target?.label || r.target?.id}
                        </td>
                        <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                          <Badge variant="soft">{r.target?.type}</Badge>
                        </td>
                        <td style={{ padding: '10px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                          {categoryLabel(r.category)}
                        </td>
                        <td style={{ padding: '10px', fontSize: 12, color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                          {r.reporter?.email || 'Deleted account'}
                        </td>
                        <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                          <Badge variant={severityVariant(r.severity)}>{r.severity}</Badge>
                        </td>
                        <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                          <Badge variant={outcomeVariant(outcome)}>{outcome.replace('_', ' ')}</Badge>
                        </td>
                        <td style={{ padding: '10px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }} title={fmtDateTime(r.created_at)}>
                          {ago(r.created_at)}
                        </td>
                        <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                          <Button
                            variant="sm"
                            onClick={() => {
                              setSelectedReport(r);
                              setDrawerOpen(true);
                            }}
                          >
                            Details
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="fm-reports-mobile">
              {filteredReports.map((r) => {
                const outcome = reportOutcome(r);
                return (
                  <Card key={r.id} style={{ padding: 14 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 15 }}>
                          {r.target?.label || r.target?.id}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                          {reportRef(r.id)} · {categoryLabel(r.category)} · {ago(r.created_at)}
                        </div>
                      </div>
                      <Badge variant={severityVariant(r.severity)}>{r.severity}</Badge>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 12 }}>
                      <Badge variant={outcomeVariant(outcome)}>{outcome.replace('_', ' ')}</Badge>
                      <Button
                        variant="sm"
                        onClick={() => {
                          setSelectedReport(r);
                          setDrawerOpen(true);
                        }}
                      >
                        Details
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
                Showing {fmtCount(offset + 1)}–{fmtCount(offset + filteredReports.length)} of{' '}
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
                  disabled={loading || offset + filteredReports.length >= total}
                  onClick={() => setOffset(offset + PAGE_SIZE)}
                >
                  Next
                </Button>
              </div>
            </div>
          </Card>
        )}

        {/* Report Inspection Drawer */}
        <Drawer
          open={drawerOpen && Boolean(selectedReport) && !dismissing}
          onOpenChange={setDrawerOpen}
          title={selectedReport ? `Report: ${reportRef(selectedReport.id)}` : 'Report details'}
          footer={
            <Button variant="ghost" onClick={() => setDrawerOpen(false)}>
              Close
            </Button>
          }
        >
          {selectedReport && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <Card variant="soft">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <strong style={{ fontSize: 14 }}>{categoryLabel(selectedReport.category)}</strong>
                  <Badge variant={severityVariant(selectedReport.severity)}>
                    {selectedReport.severity}
                  </Badge>
                </div>
                <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 6 }}>
                  Target: <strong>{selectedReport.target?.type}</strong> · Filed by:{' '}
                  <strong>{selectedReport.reporter?.email || 'Deleted account'}</strong> ·{' '}
                  {fmtDateTime(selectedReport.created_at)}
                </div>
              </Card>

              <Card>
                <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginBottom: 4 }}>
                  Subject entity
                </div>
                <div style={{ fontWeight: 700, fontSize: 14 }}>
                  {targetLabel(selectedReport.target?.type)}:{' '}
                  {selectedReport.target?.label || selectedReport.target?.id}
                </div>
              </Card>

              <Card>
                <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginBottom: 6 }}>
                  Incident report statement
                </div>
                <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, whiteSpace: 'pre-line' }}>
                  {selectedReport.description}
                </p>
              </Card>

              <Card variant="warn">
                <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>Triage options</div>
                <p style={{ margin: 0, fontSize: 12, lineHeight: 1.5 }}>
                  {selectedReport.case_id
                    ? `This report is part of case ${caseRef(selectedReport.case_id)} (${statusLabel(selectedReport.case_status)}). Take-downs and suspensions are decided on the case; dismissing here closes this report only.`
                    : 'This report is no longer linked to a case.'}
                </p>
                {selectedReport.dismiss_reason && (
                  <p style={{ margin: '6px 0 0', fontSize: 12 }}>
                    Dismissed: {selectedReport.dismiss_reason}
                  </p>
                )}
              </Card>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 12, borderTop: '1px solid var(--fm-track)' }}>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  {selectedReport.case_id && (
                    <Link
                      href={`/admin/moderation/${selectedReport.case_id}`}
                      className="fm-btn fm-btn--dark"
                      style={{ flex: 1 }}
                    >
                      <Icon name="moderation" size={16} />
                      <span>Open case</span>
                    </Link>
                  )}
                  <Button
                    variant="ghost"
                    disabled={!canTriage || selectedReport.status !== 'open'}
                    onClick={() => setDismissing(true)}
                    title={
                      selectedReport.status !== 'open'
                        ? 'Only open reports can be dismissed'
                        : undefined
                    }
                    style={{ flex: 1 }}
                  >
                    <Icon name="done" size={16} />
                    <span>Dismiss report</span>
                  </Button>
                </div>
                <Link href="/admin/moderation" className="fm-btn fm-btn--ghost" style={{ width: '100%' }}>
                  <span>View full moderation queue</span>
                  <Icon name="chevronRight" size={14} />
                </Link>
              </div>
            </div>
          )}
        </Drawer>

        {selectedReport && (
          <ReasonDrawer
            open={dismissing}
            title={`Dismiss ${reportRef(selectedReport.id)}`}
            description="Marks this report as dismissed with no violation found. If all reports on the case are dismissed, the case closes automatically."
            confirmLabel="Dismiss report"
            onSubmit={submitDismiss}
            onClose={() => setDismissing(false)}
          />
        )}
      </div>
    </AppShell>
  );
}

export default function AdminReportsPage() {
  return (
    <AdminRoleGuard adminLevel="support">
      <ToastProvider>
        <Suspense
          fallback={
            <AppShell role="admin">
              <AdminReportsSkeletonContent />
            </AppShell>
          }
        >
          <AdminReportsView />
        </Suspense>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
