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
  Icon,
  PageHeader,
  ProgressBar,
  SearchPill,
  SkeletonTable,
  StatCard,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { ReasonDrawer, type ReasonSubmitValues } from '@/components/ui/ReasonDrawer';
import RoleGuard from '@/components/role-guard';
import {
  api,
  type AdminAppealPage,
  type AdminCaseListItem,
  type AdminCasePage,
  type AdminDetectionPage,
  type AdminDisputePage,
  type AdminModerationSummary,
  type AdminReportListItem,
  type AdminReportPage,
  type ModerationResolutionAction,
} from '@/lib/api/client';
import type { IconName } from '@/lib/icons';
import { useAdminAuth } from '@/lib/auth-context';
import { fmtCount, fmtDateTime } from '../users/format';
import {
  ACTION_LABEL,
  APPEAL_STATE_LABEL,
  DETECTION_STATE_LABEL,
  DISPUTE_STATUS_LABEL,
  SOURCE_LABEL,
  actionsFor,
  ago,
  appealRef,
  appealState,
  caseRef,
  categoryLabel,
  detectionState,
  disputeRef,
  fmtMoney,
  fraudRef,
  partyName,
  policyText,
  reportOutcome,
  reportRef,
  slaText,
  statusLabel,
  subjectText,
  targetLabel,
  threatLabel,
} from './format';
import { AdminModerationSkeletonContent } from './loading';

const PREVIEW_SIZE = 5;
const PAGE_SIZE = 20;

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

function severityVariant(sev: string | null | undefined): 'soft' | 'warn' {
  if (sev === 'low') return 'soft';
  return 'warn';
}

interface PreviewRow {
  key: string;
  href: string;
  cells: React.ReactNode[];
}

function AdminTrustSafetyView() {
  const adminAuth = useAdminAuth() as unknown as {
    admin?: { name?: string | null; email?: string | null } | null;
    hasPermission?: (perm: string) => boolean;
  } | null;
  const admin = adminAuth?.admin ?? null;
  const canRead = adminAuth?.hasPermission ? adminAuth.hasPermission('moderation.read') : false;
  const canTriage = adminAuth?.hasPermission
    ? adminAuth.hasPermission('moderation.triage')
    : false;
  const canEnforce = adminAuth?.hasPermission
    ? adminAuth.hasPermission('moderation.enforce')
    : false;
  const canAppeals = adminAuth?.hasPermission ? adminAuth.hasPermission('appeals.read') : false;
  const canDisputes = adminAuth?.hasPermission
    ? adminAuth.hasPermission('disputes.manage')
    : false;
  const canFraud = adminAuth?.hasPermission ? adminAuth.hasPermission('fraud.review') : false;
  const { toast } = useToast();

  const [activeTab, setActiveTab] = useState('queue');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [manualSync, setManualSync] = useState(false);

  const [selectedCase, setSelectedCase] = useState<AdminCaseListItem | null>(null);
  const [selectedReport, setSelectedReport] = useState<AdminReportListItem | null>(null);
  const [drawerType, setDrawerType] = useState<'case' | 'report'>('case');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [confirming, setConfirming] = useState<ModerationResolutionAction | null>(null);

  const [summary, setSummary] = useState<AdminModerationSummary | null>(null);
  const [summaryError, setSummaryError] = useState('');
  const [page, setPage] = useState<AdminCasePage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reports, setReports] = useState<AdminReportPage | null>(null);
  const [reportsError, setReportsError] = useState('');
  const [appeals, setAppeals] = useState<{ page: AdminAppealPage | null; error: string }>({
    page: null,
    error: '',
  });
  const [disputes, setDisputes] = useState<{ page: AdminDisputePage | null; error: string }>({
    page: null,
    error: '',
  });
  const [fraud, setFraud] = useState<{ page: AdminDetectionPage | null; error: string }>({
    page: null,
    error: '',
  });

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
    setSummaryError('');
    api.admin.moderation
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
    if (!canRead) {
      setLoading(false);
      return undefined;
    }
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.admin.moderation
      .listCases(
        {
          active_only: true,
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
          setError(e?.message || 'Could not load the moderation queue.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [canRead, searchQuery, offset, reloadKey]);

  useEffect(() => {
    if (!canRead || activeTab !== 'reports') return undefined;
    const controller = new AbortController();
    setReportsError('');
    api.admin.reports
      .list({ limit: 5 }, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setReports(res);
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; message?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) {
          setReportsError(e?.message || 'Could not load the reports.');
        }
      });
    return () => controller.abort();
  }, [canRead, activeTab, reloadKey]);

  useEffect(() => {
    if (!canAppeals || activeTab !== 'appeals') return undefined;
    const controller = new AbortController();
    setAppeals((s) => ({ ...s, error: '' }));
    api.admin.appeals
      .list({ limit: PREVIEW_SIZE }, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setAppeals({ page: res, error: '' });
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; message?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) {
          setAppeals({ page: null, error: e?.message || 'Could not load the appeals.' });
        }
      });
    return () => controller.abort();
  }, [canAppeals, activeTab, reloadKey]);

  useEffect(() => {
    if (!canDisputes || activeTab !== 'disputes') return undefined;
    const controller = new AbortController();
    setDisputes((s) => ({ ...s, error: '' }));
    api.admin.disputes
      .list({ limit: PREVIEW_SIZE }, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setDisputes({ page: res, error: '' });
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; message?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) {
          setDisputes({ page: null, error: e?.message || 'Could not load the disputes.' });
        }
      });
    return () => controller.abort();
  }, [canDisputes, activeTab, reloadKey]);

  useEffect(() => {
    if (!canFraud) return undefined;
    const controller = new AbortController();
    setFraud((s) => ({ ...s, error: '' }));
    api.admin.fraud
      .list({ open_only: true, sort: 'risk_desc', limit: PREVIEW_SIZE }, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setFraud({ page: res, error: '' });
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; message?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) {
          setFraud({ page: null, error: e?.message || 'Could not load the fraud detections.' });
        }
      });
    return () => controller.abort();
  }, [canFraud, reloadKey]);

  useEffect(() => {
    if (!manualSync || loading) return;
    setManualSync(false);
    if (!error) {
      toast({ title: 'Moderation queue refreshed' });
    }
  }, [manualSync, loading, error, toast]);

  const handleRefresh = useCallback(() => {
    setManualSync(true);
    reload();
  }, [reload]);

  const casesList = useMemo(() => page?.items ?? [], [page]);
  const total = page?.total ?? 0;
  const recentReports = useMemo(() => reports?.items ?? [], [reports]);
  const reportsTotal = reports?.counts?.total ?? 0;

  const openCaseDrawer = (item: AdminCaseListItem) => {
    setSelectedCase(item);
    setSelectedReport(null);
    setDrawerType('case');
    setDrawerOpen(true);
  };

  const openReportDrawer = (item: AdminReportListItem) => {
    setSelectedReport(item);
    setSelectedCase(null);
    setDrawerType('report');
    setDrawerOpen(true);
  };

  const blockedByEscalation = (item: AdminCaseListItem | null) =>
    item?.status === 'escalated' && !canEnforce;
  const enforceOption =
    selectedCase && drawerType === 'case'
      ? (actionsFor(selectedCase.subject?.type)[0] as
          | { value: ModerationResolutionAction; label: string; manager: boolean }
          | undefined)
      : undefined;

  const submitResolution = async ({ reason }: ReasonSubmitValues) => {
    if (!selectedCase || !confirming) return;
    await api.admin.moderation.resolveCase(selectedCase.id, {
      action: confirming,
      reason,
    });
    toast({
      title:
        confirming === 'dismissed'
          ? `Case ${caseRef(selectedCase.id)} resolved as benign`
          : `Case ${caseRef(selectedCase.id)} resolved: ${confirming}`,
      description: confirming === 'dismissed' ? undefined : 'Audit record written.',
    });
    setConfirming(null);
    setDrawerOpen(false);
    setSelectedCase(null);
    reload();
  };

  const tabLabelWithCount = (label: string, count?: number) =>
    typeof count === 'number' ? `${label} (${fmtCount(count)})` : label;

  const tabItems = [
    {
      value: 'queue',
      label: tabLabelWithCount('Active Moderation Queue', summary?.active_cases),
      content: !canRead ? (
        <Card>
          <EmptyState
            icon="moderation"
            title="Cases and reports need support level"
            description="Your access level can see the queue totals above. Ask a super admin if you need to work the queue."
            actionLabel="Back to dashboard"
            actionHref="/admin/dashboard"
          />
        </Card>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ flex: '1 1 260px', maxWidth: 420 }}>
              <SearchPill
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                maxLength={100}
                placeholder="Search subject name or full case / subject ID…"
                aria-label="Search moderation queue"
              />
            </div>
            <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
              Showing {fmtCount(casesList.length)} of {fmtCount(total)} active queue items
            </span>
          </Card>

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
              <strong>Could not load the moderation queue.</strong> {error}
            </Banner>
          ) : casesList.length === 0 ? (
            <Card>
              <EmptyState
                icon="done"
                title={
                  searchQuery
                    ? 'No active cases match this search'
                    : 'The moderation queue is empty'
                }
                description={
                  searchQuery
                    ? 'Search matches the subject name, or a full case or subject ID.'
                    : 'New cases appear here when users report something or staff open a case.'
                }
                actionLabel={searchQuery ? 'Clear search' : 'View user reports'}
                onAction={searchQuery ? () => setSearchInput('') : () => setActiveTab('reports')}
              />
            </Card>
          ) : (
            <Card>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
                <h2 className="fm-section-title" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                  <Icon name="moderation" size={18} />
                  <span>Violation queue</span>
                </h2>
                <Badge variant="soft">{fmtCount(total)} active</Badge>
              </div>

              <style>{`
                .fm-mod-desktop { display: block; overflow-x: auto; }
                .fm-mod-mobile { display: none; flex-direction: column; gap: 12px; }
                @media (max-width: 767px) {
                  .fm-mod-desktop { display: none; }
                  .fm-mod-mobile { display: flex; }
                }
              `}</style>

              <div className="fm-mod-desktop">
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--fm-border)' }}>
                      {[
                        'Case ID',
                        'Flagged Content Subject',
                        'Policy Violated',
                        'Source',
                        'Severity',
                        'SLA Clock',
                        'Created',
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
                    {casesList.map((c) => {
                      const sla = slaText(c);
                      return (
                        <tr key={c.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                          <td style={{ padding: '10px', fontSize: 12, color: 'var(--fm-muted)', whiteSpace: 'nowrap' }} title={c.id}>
                            {caseRef(c.id)}
                          </td>
                          <td style={{ padding: '10px', fontWeight: 700, maxWidth: 260 }} title={subjectText(c.subject)}>
                            {subjectText(c.subject)}
                          </td>
                          <td style={{ padding: '10px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                            {policyText(c)}
                          </td>
                          <td style={{ padding: '10px', fontSize: 12, color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                            {(SOURCE_LABEL as Record<string, string>)[c.source] || c.source}
                          </td>
                          <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                            <Badge variant={severityVariant(c.severity)}>{c.severity}</Badge>
                          </td>
                          <td
                            style={{
                              padding: '10px',
                              whiteSpace: 'nowrap',
                              fontWeight: 600,
                              color: sla.breached || sla.atRisk ? 'var(--fm-amber-ink)' : 'var(--fm-muted)',
                            }}
                          >
                            {sla.text}
                          </td>
                          <td style={{ padding: '10px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                            {fmtDateTime(c.created_at)}
                          </td>
                          <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                            <Button variant="sm" onClick={() => openCaseDrawer(c)}>
                              Review
                            </Button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="fm-mod-mobile">
                {casesList.map((c) => {
                  const sla = slaText(c);
                  return (
                    <Card key={c.id} style={{ padding: 14 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 15 }}>{subjectText(c.subject)}</div>
                          <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                            {caseRef(c.id)} · {policyText(c)}
                          </div>
                        </div>
                        <Badge variant={severityVariant(c.severity)}>{c.severity}</Badge>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 12 }}>
                        <span style={{ fontSize: 12, fontWeight: 600, color: sla.breached ? 'var(--fm-amber-ink)' : 'var(--fm-muted)' }}>
                          {sla.text}
                        </span>
                        <Button variant="sm" onClick={() => openCaseDrawer(c)}>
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
                  Showing {fmtCount(offset + 1)}–{fmtCount(offset + casesList.length)} of{' '}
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
                    disabled={loading || offset + casesList.length >= total}
                    onClick={() => setOffset(offset + PAGE_SIZE)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            </Card>
          )}
        </div>
      ),
    },
    {
      value: 'reports',
      label: tabLabelWithCount('User Reports', summary?.open_reports),
      content: !canRead ? (
        <Card>
          <EmptyState
            icon="moderation"
            title="Cases and reports need support level"
            description="Your access level can see the queue totals above. Ask a super admin if you need to work the queue."
            actionLabel="Back to dashboard"
            actionHref="/admin/dashboard"
          />
        </Card>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <AreaBanner
            icon="warning"
            title="Community & user incident reports"
            badge="Last 5 recent"
            description={`Showing the ${fmtCount(recentReports.length)} newest of ${fmtCount(reportsTotal)} user reports. Full triage tools, search, and resolution history are on the dedicated console.`}
            href="/admin/reports"
            ctaLabel="Open reports page"
          />

          {reportsError ? (
            <Banner
              action={
                <Button variant="sm" onClick={reload}>
                  Retry
                </Button>
              }
            >
              <strong>Could not load the reports.</strong> {reportsError}
            </Banner>
          ) : !reports ? (
            <Card>
              <SkeletonTable rows={5} />
            </Card>
          ) : recentReports.length === 0 ? (
            <Card>
              <EmptyState
                icon="done"
                title="No user reports yet"
                description="Reports appear here when users flag a user, organization, job, or review."
                actionLabel="Open reports page"
                actionHref="/admin/reports"
              />
            </Card>
          ) : (
            <Card>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--fm-border)' }}>
                      {['Report ID', 'Flagged Content / Entity', 'Category', 'Reporter', 'Severity', 'Status', 'Submitted', 'Action'].map((h) => (
                        <th key={h} style={{ padding: '10px', color: 'var(--fm-muted)', fontWeight: 600, whiteSpace: 'nowrap' }}>
                          {h}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {recentReports.map((r) => (
                      <tr key={r.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                        <td style={{ padding: '10px', fontSize: 12, color: 'var(--fm-muted)', whiteSpace: 'nowrap' }} title={r.id}>
                          {reportRef(r.id)}
                        </td>
                        <td style={{ padding: '10px', fontWeight: 700, maxWidth: 240 }} title={subjectText(r.target)}>
                          {subjectText(r.target)}
                        </td>
                        <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                          <Badge variant="soft">{categoryLabel(r.category)}</Badge>
                        </td>
                        <td style={{ padding: '10px', fontSize: 12, color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                          {r.reporter?.email || 'Deleted account'}
                        </td>
                        <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                          <Badge variant={severityVariant(r.severity)}>{r.severity}</Badge>
                        </td>
                        <td style={{ padding: '10px', whiteSpace: 'nowrap', textTransform: 'capitalize' }}>
                          {reportOutcome(r).replace('_', ' ')}
                        </td>
                        <td style={{ padding: '10px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                          {ago(r.created_at)}
                        </td>
                        <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                          <Button variant="sm" onClick={() => openReportDrawer(r)}>
                            Inspect
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div style={{ paddingTop: 12, marginTop: 12, borderTop: '1px solid var(--fm-track)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10, fontSize: 13 }}>
                <span style={{ color: 'var(--fm-muted)' }}>
                  Showing {fmtCount(recentReports.length)} most recent of {fmtCount(reportsTotal)} reports.
                </span>
                <Link href="/admin/reports" className="fm-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  <span>View all {fmtCount(reportsTotal)} reports</span>
                  <Icon name="next" size={14} />
                </Link>
              </div>
            </Card>
          )}
        </div>
      ),
    },
    {
      value: 'appeals',
      label: tabLabelWithCount('Appeals & Re-reviews', summary?.pending_appeals),
      content: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <AreaBanner
            icon="policies"
            title="Account & credential appeals"
            description="Appeals of warnings, take-downs, and suspensions from affected users, review authors, and organization owners. Newest five shown."
            href="/admin/appeals"
            ctaLabel="Open appeals page"
          />
          <PreviewList
            allowed={canAppeals}
            state={appeals}
            emptyTitle="No appeals yet"
            emptyHint="Appeals appear here when someone appeals a moderation decision."
            emptyHref="/admin/appeals"
            emptyActionLabel="Open appeals page"
            headers={['Appeal ID', 'Appellant', 'Original Decision', 'Status', 'Submitted']}
            rows={(appeals.page?.items ?? []).map((a) => ({
              key: a.id,
              href: `/admin/appeals?id=${a.id}`,
              cells: [
                <span key="id" title={a.id}>{appealRef(a.id)}</span>,
                a.appellant?.display_name || a.organization?.name || 'Deleted account',
                `${ACTION_LABEL[a.original_decision] || a.original_decision} · ${subjectText(a.subject)}`,
                APPEAL_STATE_LABEL[appealState(a)],
                ago(a.created_at),
              ],
            }))}
          />
        </div>
      ),
    },
    {
      value: 'disputes',
      label: tabLabelWithCount('Platform Disputes', summary?.open_disputes),
      content: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <AreaBanner
            icon="policies"
            title="Offer, hire & mentorship disputes"
            description="Contested offers, hires, mentorships, and deliverables in mediation. The platform holds no escrow. Newest five shown."
            href="/admin/disputes"
            ctaLabel="Open disputes page"
          />
          <PreviewList
            allowed={canDisputes}
            state={disputes}
            emptyTitle="No disputes yet"
            emptyHint="Support staff record disputes from the Disputes page."
            emptyHref="/admin/disputes"
            emptyActionLabel="Open disputes page"
            headers={['Dispute ID', 'Title', 'Parties', 'Amount', 'Status']}
            rows={(disputes.page?.items ?? []).map((d) => ({
              key: d.id,
              href: `/admin/disputes?id=${d.id}`,
              cells: [
                <span key="id" title={d.id}>{disputeRef(d.id)}</span>,
                d.title,
                `${partyName(d.claimant)} vs. ${partyName(d.respondent)}`,
                fmtMoney(d.amount, d.currency),
                `${(DISPUTE_STATUS_LABEL as Record<string, string>)[d.status] || d.status}${d.overdue ? ' (overdue)' : ''}`,
              ],
            }))}
          />
        </div>
      ),
    },
    {
      value: 'fraud',
      label: tabLabelWithCount('Automated Fraud Detections', fraud.page?.counts?.open),
      content: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <AreaBanner
            icon="trust"
            title="Automated fraud & threat telemetry"
            description="Open detections from the platform's fraud checks, highest risk first. Top five shown."
            href="/admin/fraud"
            ctaLabel="Open fraud page"
          />
          <PreviewList
            allowed={canFraud}
            state={fraud}
            emptyTitle="No open fraud detections"
            emptyHint="Detections appear here when a fraud check flags an account, organization, or listing."
            emptyHref="/admin/fraud"
            emptyActionLabel="Open fraud page"
            headers={['Threat ID', 'Pattern', 'Target', 'Risk', 'Status']}
            rows={(fraud.page?.items ?? []).map((f) => ({
              key: f.id,
              href: `/admin/fraud?id=${f.id}`,
              cells: [
                <span key="id" title={f.id}>{fraudRef(f.id)}</span>,
                threatLabel(f.threat_type),
                f.target?.label || f.target_label || '—',
                <strong key="risk">{f.risk_score}</strong>,
                (DETECTION_STATE_LABEL as Record<string, string>)[detectionState(f)] || detectionState(f),
              ],
            }))}
          />
        </div>
      ),
    },
  ];

  return (
    <AppShell role="admin" userName={admin?.name || admin?.email || 'Admin'}>
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Admin', href: '/admin/dashboard' },
            { label: 'Moderation' },
          ]}
          title="Trust, Safety & Moderation"
          subtitle="Content violation queue, user fraud reports, scam prevention, appeals, and platform policy enforcement."
          actions={
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <Button variant="ghost" loading={loading} onClick={handleRefresh}>
                {!loading && <Icon name="activity" size={16} />}
                <span>{loading ? 'Syncing…' : 'Sync'}</span>
              </Button>
              {canRead && (
                <Button
                  variant="dark"
                  disabled={!casesList.length}
                  onClick={() => casesList.length > 0 && openCaseDrawer(casesList[0])}
                >
                  <span>Review next</span>
                  <Icon name="next" size={16} />
                </Button>
              )}
            </div>
          }
        />

        {loading && page && <ProgressBar value={65} aria-label="Refreshing moderation queue" />}

        {summaryError && (
          <Banner
            action={
              <Button variant="sm" onClick={reload}>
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
            label="Open moderation cases"
            value={summary ? fmtCount(summary.active_cases) : summaryError ? null : '…'}
            icon="moderation"
            hint={
              summary
                ? `${fmtCount(summary.by_severity?.critical || 0)} critical · ${fmtCount(summary.sla_breached)} breached SLA`
                : undefined
            }
          />
          <StatCard
            className="fm-stat-flex"
            label="Active content reports"
            value={summary ? fmtCount(summary.open_reports) : summaryError ? null : '…'}
            icon="warning"
            hint={
              summary ? `${fmtCount(summary.reports_last_24h)} in the last 24 hours` : undefined
            }
          />
          <StatCard
            className="fm-stat-flex"
            label="Appeals pending"
            value={summary ? fmtCount(summary.pending_appeals ?? 0) : summaryError ? null : '…'}
            icon="policies"
            hint={summary ? `${fmtCount(summary.open_disputes ?? 0)} active disputes` : undefined}
          />
          <StatCard
            className="fm-stat-flex"
            label="Auto-mitigation rate"
            value={null}
            icon="trust"
            hint="Automated mitigation not enabled"
          />
        </div>

        <Tabs value={activeTab} onValueChange={setActiveTab} items={tabItems} />

        {/* Universal Detail Drawer */}
        <Drawer
          open={
            drawerOpen &&
            !confirming &&
            ((drawerType === 'case' && Boolean(selectedCase)) ||
              (drawerType === 'report' && Boolean(selectedReport)))
          }
          onOpenChange={setDrawerOpen}
          title={
            drawerType === 'case' && selectedCase
              ? `Case ${caseRef(selectedCase.id)}`
              : selectedReport
                ? `Report ${reportRef(selectedReport.id)}`
                : 'Details'
          }
          footer={
            <Button variant="ghost" onClick={() => setDrawerOpen(false)}>
              Close
            </Button>
          }
        >
          {drawerType === 'case' && selectedCase && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <Card variant="soft">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <strong style={{ fontSize: 14 }}>{policyText(selectedCase)}</strong>
                  <Badge variant={severityVariant(selectedCase.severity)}>
                    {selectedCase.severity}
                  </Badge>
                </div>
                <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 6 }}>
                  Source: <strong>{(SOURCE_LABEL as Record<string, string>)[selectedCase.source] || selectedCase.source}</strong> ·
                  Reports: <strong>{fmtCount(selectedCase.report_count)}</strong> · Status:{' '}
                  <strong>{statusLabel(selectedCase.status)}</strong>
                </div>
                <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 4 }}>
                  Assigned to: <strong>{selectedCase.assigned_to?.display_name || 'Unassigned'}</strong> ·
                  SLA: <strong>{slaText(selectedCase).text}</strong>
                </div>
              </Card>

              <Card>
                <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginBottom: 4 }}>
                  Target content item
                </div>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{subjectText(selectedCase.subject)}</div>
              </Card>

              <Card variant="warn">
                <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 4 }}>
                  Enforcement action required
                </div>
                <p style={{ margin: 0, fontSize: 12, lineHeight: 1.5 }}>
                  {selectedCase.subject?.type === 'job'
                    ? 'Taking down this listing closes the job immediately. The decision and your reason are recorded in the audit log; no notice is sent to the owner yet.'
                    : selectedCase.subject?.type === 'review'
                      ? 'Taking down this review hides it from the profile and recalculates the rating. The decision is recorded in the audit log.'
                      : 'Suspending this account signs it out and blocks access until it is restored. The decision is recorded in the audit log.'}
                </p>
              </Card>

              <Link
                href={`/admin/moderation/${selectedCase.id}`}
                className="fm-btn fm-btn--dark"
                style={{ width: '100%' }}
              >
                <span>Open full case workspace</span>
                <Icon name="next" size={16} />
              </Link>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 12, borderTop: '1px solid var(--fm-track)' }}>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  <Button
                    variant="dark"
                    disabled={!canEnforce || !enforceOption?.manager}
                    onClick={() => enforceOption && setConfirming(enforceOption.value)}
                    title={canEnforce ? undefined : 'Needs manager level'}
                    style={{ flex: 1 }}
                  >
                    <Icon name="delete" size={16} />
                    <span>
                      {enforceOption?.value === 'suspended' ? 'Suspend account' : 'Take down content'}
                    </span>
                  </Button>
                  <Button
                    variant="ghost"
                    disabled={!canTriage || blockedByEscalation(selectedCase)}
                    onClick={() => setConfirming('dismissed')}
                    title={
                      blockedByEscalation(selectedCase)
                        ? 'Escalated cases need a manager'
                        : undefined
                    }
                    style={{ flex: 1 }}
                  >
                    <Icon name="done" size={16} />
                    <span>Mark benign</span>
                  </Button>
                </div>
                {!canEnforce && (
                  <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)' }}>
                    Take-downs and suspensions need manager level
                    {selectedCase.status === 'escalated'
                      ? '; escalated cases also need a manager to dismiss'
                      : ''}
                    .
                  </p>
                )}
              </div>
            </div>
          )}

          {drawerType === 'report' && selectedReport && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <Card variant="soft">
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <strong style={{ fontSize: 14 }}>{categoryLabel(selectedReport.category)}</strong>
                  <Badge variant={severityVariant(selectedReport.severity)}>
                    {selectedReport.severity}
                  </Badge>
                </div>
                <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 6 }}>
                  Filed by: <strong>{selectedReport.reporter?.email || 'Deleted account'}</strong> ·
                  Submitted: <strong>{fmtDateTime(selectedReport.created_at)}</strong>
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
                  Reporter statement
                </div>
                <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, whiteSpace: 'pre-line' }}>
                  {selectedReport.description}
                </p>
              </Card>

              <Link href="/admin/reports" className="fm-btn fm-btn--dark" style={{ width: '100%' }}>
                <span>Open in full reports console</span>
                <Icon name="openElsewhere" size={16} />
              </Link>
            </div>
          )}
        </Drawer>

        {/* Resolution Reason Drawer */}
        {selectedCase && (
          <ReasonDrawer
            open={Boolean(confirming)}
            title={
              confirming === 'dismissed'
                ? `Mark ${caseRef(selectedCase.id)} as benign`
                : confirming === 'suspended'
                  ? `Suspend ${selectedCase.subject?.label || 'this account'}`
                  : `Take down ${selectedCase.subject?.label || 'this content'}`
            }
            description={
              confirming === 'dismissed'
                ? 'The case is resolved as dismissed and its open reports are closed. The reported party keeps full access.'
                : confirming === 'suspended'
                  ? `Resolves the case as suspended and suspends the ${targetLabel(selectedCase.subject?.type).toLowerCase()} (same as the users console). Restoring is done from the users or organizations page.`
                  : 'Resolves the case as removed. The content is taken down immediately.'
            }
            confirmLabel={
              confirming === 'dismissed'
                ? 'Mark benign'
                : confirming === 'suspended'
                  ? 'Suspend'
                  : 'Take down'
            }
            destructive={confirming !== 'dismissed'}
            onSubmit={submitResolution}
            onClose={() => setConfirming(null)}
          />
        )}
      </div>
    </AppShell>
  );
}

function AreaBanner({
  icon,
  title,
  badge,
  description,
  href,
  ctaLabel,
}: {
  icon: IconName;
  title: string;
  badge?: string;
  description: string;
  href: string;
  ctaLabel: string;
}) {
  return (
    <Card
      variant="soft"
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 14,
        flexWrap: 'wrap',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flex: '1 1 320px', minWidth: 0 }}>
        <span className="fm-stat__icon" aria-hidden="true">
          <Icon name={icon} size={18} />
        </span>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <h2 className="fm-card-title" style={{ margin: 0 }}>
              {title}
            </h2>
            {badge && <Badge variant="soft">{badge}</Badge>}
          </div>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>{description}</p>
        </div>
      </div>
      <Link href={href} className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
        <span>{ctaLabel}</span>
        <Icon name="openElsewhere" size={16} />
      </Link>
    </Card>
  );
}

function PreviewList({
  allowed,
  state,
  emptyTitle,
  emptyHint,
  emptyHref,
  emptyActionLabel,
  headers,
  rows,
}: {
  allowed: boolean;
  state: { page: { items: unknown[]; total: number } | null; error: string };
  emptyTitle: string;
  emptyHint: string;
  emptyHref: string;
  emptyActionLabel: string;
  headers: string[];
  rows: PreviewRow[];
}) {
  if (!allowed) {
    return (
      <Card>
        <EmptyState
          icon="trust"
          title="This list needs support level"
          description="Your access level can see the totals above. Ask a super admin if you need to work this queue."
          actionLabel="Back to moderation queue"
          actionHref="/admin/moderation"
        />
      </Card>
    );
  }
  if (state.error) return <Banner>{state.error}</Banner>;
  if (!state.page) {
    return (
      <Card>
        <SkeletonTable rows={4} />
      </Card>
    );
  }
  if (rows.length === 0) {
    return (
      <Card>
        <EmptyState
          icon="done"
          title={emptyTitle}
          description={emptyHint}
          actionLabel={emptyActionLabel}
          actionHref={emptyHref}
        />
      </Card>
    );
  }
  return (
    <Card>
      <div style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--fm-border)' }}>
              {headers.map((h) => (
                <th key={h} style={{ padding: '10px', color: 'var(--fm-muted)', fontWeight: 600, whiteSpace: 'nowrap' }}>
                  {h}
                </th>
              ))}
              <th style={{ padding: '10px' }} aria-label="Open" />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                {r.cells.map((c, i) => (
                  <td
                    key={i}
                    style={{
                      padding: '10px',
                      fontWeight: i === 0 ? 700 : 400,
                      color: i === 0 ? 'var(--fm-ink)' : 'var(--fm-muted)',
                      whiteSpace: i === 0 ? 'nowrap' : undefined,
                      maxWidth: 260,
                    }}
                  >
                    {c}
                  </td>
                ))}
                <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                  <Link href={r.href} className="fm-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                    <span>Open</span>
                    <Icon name="chevronRight" size={14} />
                  </Link>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div style={{ paddingTop: 12, marginTop: 12, borderTop: '1px solid var(--fm-track)', fontSize: 12, color: 'var(--fm-muted)' }}>
        Showing {fmtCount(rows.length)} of {fmtCount(state.page.total)}
      </div>
    </Card>
  );
}

export default function AdminTrustSafetyPage() {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <ToastProvider>
        <Suspense
          fallback={
            <AppShell role="admin">
              <AdminModerationSkeletonContent />
            </AppShell>
          }
        >
          <AdminTrustSafetyView />
        </Suspense>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
