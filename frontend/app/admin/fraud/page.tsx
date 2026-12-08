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
  type AdminDetectionDetail,
  type AdminDetectionListItem,
  type AdminDetectionPage,
} from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { fmtCount, fmtDateTime } from '../users/format';
import {
  DETECTION_STATE_LABEL,
  ago,
  caseRef,
  detectionState,
  fraudRef,
  policyActionLabel,
  targetLabel,
  threatLabel,
} from '../moderation/format';
import { AdminFraudSkeletonContent } from './loading';

const PAGE_SIZE = 20;
const HIGH_RISK = 80;

type FraudStatusFilter = 'all' | 'open' | 'in_review' | 'high_risk' | 'resolved';

const STATUS_OPTIONS: Array<{ value: FraudStatusFilter; label: string }> = [
  { value: 'all', label: 'All threats' },
  { value: 'open', label: 'Open' },
  { value: 'in_review', label: 'In review' },
  { value: 'high_risk', label: 'High-risk open' },
  { value: 'resolved', label: 'Reviewed' },
];

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

function targetText(d: AdminDetectionListItem | AdminDetectionDetail): string {
  if (!d.target) return d.target_label || 'No linked target';
  const kind = targetLabel(d.target.type);
  return `${kind} · ${d.target.label || d.target_label || d.target.id.slice(0, 8)}`;
}

function initialId(): string | null {
  if (typeof window === 'undefined') return null;
  return new URLSearchParams(window.location.search).get('id');
}

function stateVariant(state: string): 'soft' | 'warn' {
  return state === 'false_positive' ? 'soft' : 'warn';
}

function scoreVariant(score: number): 'soft' | 'warn' {
  return score >= 50 ? 'warn' : 'soft';
}

function FraudView() {
  const adminAuth = useAdminAuth() as unknown as {
    admin?: { name?: string | null; email?: string | null } | null;
    hasPermission?: (perm: string) => boolean;
  } | null;
  const admin = adminAuth?.admin ?? null;
  const canReview = adminAuth?.hasPermission ? adminAuth.hasPermission('fraud.review') : false;
  const { toast } = useToast();

  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<FraudStatusFilter>('all');
  const [offset, setOffset] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [manualSync, setManualSync] = useState(false);

  const [page, setPage] = useState<AdminDetectionPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [selectedId, setSelectedId] = useState<string | null>(initialId);
  const [detail, setDetail] = useState<AdminDetectionDetail | null>(null);
  const [detailError, setDetailError] = useState('');
  const [reviewing, setReviewing] = useState<'confirmed' | 'false_positive' | null>(null);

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
    const filter =
      statusFilter === 'all'
        ? {}
        : statusFilter === 'high_risk'
          ? { open_only: true, min_score: HIGH_RISK }
          : { status: statusFilter };
    api.admin.fraud
      .list(
        { ...filter, q: searchQuery || undefined, sort: 'risk_desc', limit: PAGE_SIZE, offset },
        controller.signal,
      )
      .then((res) => {
        if (!controller.signal.aborted) setPage(res);
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; message?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) {
          setError(e?.message || 'Could not load the fraud detections.');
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
    api.admin.fraud
      .get(selectedId, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setDetail(res);
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; message?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) {
          setDetailError(e?.message || 'Could not load this detection.');
        }
      });
    return () => controller.abort();
  }, [selectedId, reloadKey]);

  useEffect(() => {
    if (!manualSync || loading) return;
    setManualSync(false);
    if (!error) toast({ title: 'Fraud detections refreshed' });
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

  const detections = page?.items ?? [];
  const total = page?.total ?? 0;
  const counts = page?.counts;
  const filtered = Boolean(searchQuery) || statusFilter !== 'all';
  const open = Boolean(detail && detail.status !== 'resolved');

  const submitReview = async ({ reason, applicant_message }: ReasonSubmitValues) => {
    if (!detail || !reviewing) return;
    const next = await api.admin.fraud.review(detail.id, {
      outcome: reviewing,
      reason,
      note: applicant_message || null,
    });
    toast({
      title:
        reviewing === 'confirmed'
          ? `Detection ${fraudRef(next.id)} confirmed`
          : `Detection ${fraudRef(next.id)} closed as false positive`,
      description:
        reviewing === 'confirmed' && next.case_id
          ? `Fraud case ${caseRef(next.case_id)} opened.`
          : undefined,
    });
    setReviewing(null);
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
            { label: 'Automated Fraud Telemetry' },
          ]}
          title="Automated Fraud & Threat Telemetry Console"
          subtitle="Detections recorded by platform checks, ranked by risk score. Confirming opens a fraud case in the moderation queue."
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

        {loading && page && <ProgressBar value={65} aria-label="Refreshing fraud detections" />}

        {/* 4 KPI Stat Cards */}
        <div className="fm-row">
          <StatCard
            className="fm-stat-flex"
            label="Open detections"
            value={counts ? fmtCount(counts.open) : error ? null : '…'}
            icon="trust"
            hint="Open or in review"
          />
          <StatCard
            className="fm-stat-flex"
            label="High-risk open"
            value={counts ? fmtCount(counts.high_risk_open) : error ? null : '…'}
            icon="warning"
            hint={`Risk score ${HIGH_RISK} or above`}
          />
          <StatCard
            className="fm-stat-flex"
            label="Confirmed fraud"
            value={counts ? fmtCount(counts.confirmed) : error ? null : '…'}
            icon="moderation"
            hint="Sent to a fraud case"
          />
          <StatCard
            className="fm-stat-flex"
            label="False positives"
            value={counts ? fmtCount(counts.false_positive) : error ? null : '…'}
            icon="done"
            hint="Closed after review"
          />
        </div>

        {/* Filter Chips & Search */}
        <Card style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <FilterChips
            ariaLabel="Filter fraud detections by status"
            value={statusFilter}
            onChange={(val) => {
              setStatusFilter(val as FraudStatusFilter);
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
                placeholder="Search target name, or a full detection / target ID…"
                aria-label="Search fraud detections"
              />
            </div>
            <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
              Showing {fmtCount(detections.length)} of {fmtCount(total)} telemetry records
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
            <strong>Could not load the fraud detections.</strong> {error}
          </Banner>
        ) : detections.length === 0 ? (
          <Card>
            <EmptyState
              icon="trust"
              title={filtered ? 'No detections match these filters' : 'No fraud detections'}
              description={
                filtered
                  ? 'Search matches the target name, or a full detection or target ID.'
                  : "Detections appear here when one of the platform's fraud checks flags an account, organization, or listing."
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
                <Icon name="trust" size={18} />
                <span>Real-time threat detection log</span>
              </h2>
              <Badge variant="soft">{fmtCount(total)} total</Badge>
            </div>

            <style>{`
              .fm-fraud-desktop { display: block; overflow-x: auto; }
              .fm-fraud-mobile { display: none; flex-direction: column; gap: 12px; }
              @media (max-width: 767px) {
                .fm-fraud-desktop { display: none; }
                .fm-fraud-mobile { display: flex; }
              }
            `}</style>

            <div className="fm-fraud-desktop">
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--fm-border)' }}>
                    {[
                      'Threat ID',
                      'Threat Pattern',
                      'Target Entity',
                      'Risk Score',
                      'Automated Defense',
                      'Status',
                      'Detected',
                      'Action',
                    ].map((h) => (
                      <th key={h} style={{ padding: '10px', color: 'var(--fm-muted)', fontWeight: 600, whiteSpace: 'nowrap' }}>
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {detections.map((f) => {
                    const state = detectionState(f);
                    return (
                      <tr key={f.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                        <td style={{ padding: '10px', fontSize: 12, color: 'var(--fm-muted)', whiteSpace: 'nowrap' }} title={f.id}>
                          {fraudRef(f.id)}
                        </td>
                        <td style={{ padding: '10px', fontWeight: 700, maxWidth: 220 }} title={threatLabel(f.threat_type)}>
                          {threatLabel(f.threat_type)}
                        </td>
                        <td style={{ padding: '10px', color: 'var(--fm-muted)', maxWidth: 220 }} title={targetText(f)}>
                          {targetText(f)}
                        </td>
                        <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                          <Badge variant={scoreVariant(f.risk_score)}>{f.risk_score}</Badge>
                        </td>
                        <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                          <Badge variant="soft">
                            {f.automated_action ? policyActionLabel(f.automated_action) : 'None'}
                          </Badge>
                        </td>
                        <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                          <Badge variant={stateVariant(state)}>
                            {(DETECTION_STATE_LABEL as Record<string, string>)[state] || state}
                          </Badge>
                        </td>
                        <td style={{ padding: '10px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }} title={fmtDateTime(f.detected_at)}>
                          {ago(f.detected_at)}
                        </td>
                        <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                          <Button variant="sm" onClick={() => setSelectedId(f.id)}>
                            Investigate
                          </Button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <div className="fm-fraud-mobile">
              {detections.map((f) => {
                const state = detectionState(f);
                return (
                  <Card key={f.id} style={{ padding: 14 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 15 }}>{threatLabel(f.threat_type)}</div>
                        <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                          {fraudRef(f.id)} · {targetText(f)}
                        </div>
                      </div>
                      <Badge variant={scoreVariant(f.risk_score)}>Risk {f.risk_score}</Badge>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 12 }}>
                      <Badge variant={stateVariant(state)}>
                        {(DETECTION_STATE_LABEL as Record<string, string>)[state] || state}
                      </Badge>
                      <Button variant="sm" onClick={() => setSelectedId(f.id)}>
                        Investigate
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
                Showing {fmtCount(offset + 1)}–{fmtCount(offset + detections.length)} of{' '}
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
                  disabled={loading || offset + detections.length >= total}
                  onClick={() => setOffset(offset + PAGE_SIZE)}
                >
                  Next
                </Button>
              </div>
            </div>
          </Card>
        )}

        {/* Threat Inspection Drawer */}
        <Drawer
          open={Boolean(selectedId) && !reviewing}
          onOpenChange={(nextOpen) => {
            if (!nextOpen) setSelectedId(null);
          }}
          title={selectedId ? `Threat: ${fraudRef(selectedId)}` : 'Threat details'}
          footer={
            <Button variant="ghost" onClick={() => setSelectedId(null)}>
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
              <strong>Could not load this detection.</strong> {detailError}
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
                  <strong style={{ fontSize: 14 }}>{threatLabel(detail.threat_type)}</strong>
                  <Badge variant={scoreVariant(detail.risk_score)}>
                    Risk: {detail.risk_score}
                  </Badge>
                </div>
                <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 6 }}>
                  Target: <strong>{targetText(detail)}</strong> · Detected:{' '}
                  <strong>{fmtDateTime(detail.detected_at)}</strong>
                </div>
                <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 4 }}>
                  Status:{' '}
                  <strong>
                    {(DETECTION_STATE_LABEL as Record<string, string>)[detectionState(detail)]}
                  </strong>
                </div>
              </Card>

              <Card>
                <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginBottom: 4 }}>
                  Defense action taken
                </div>
                <div style={{ fontWeight: 700, fontSize: 13 }}>
                  {detail.automated_action
                    ? `${policyActionLabel(detail.automated_action)} (recorded by the check that raised it)`
                    : 'No automated action was taken.'}
                </div>
              </Card>

              <Card>
                <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginBottom: 6 }}>
                  Telemetry heuristics &amp; signals
                </div>
                {detail.signals?.length ? (
                  <ul style={{ margin: 0, paddingLeft: 18, fontSize: 13, lineHeight: 1.6, color: 'var(--fm-muted)' }}>
                    {detail.signals.map((s, idx) => (
                      <li key={idx}>{s}</li>
                    ))}
                  </ul>
                ) : (
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                    No signals recorded.
                  </p>
                )}
              </Card>

              {detail.status === 'resolved' && (
                <Card variant={detail.outcome === 'confirmed' ? 'warn' : 'soft'}>
                  <div style={{ fontWeight: 700, fontSize: 13 }}>
                    {detail.outcome === 'confirmed'
                      ? 'Confirmed as fraud'
                      : 'Closed as a false positive'}{' '}
                    by {detail.reviewed_by?.display_name || 'a former staff member'},{' '}
                    {fmtDateTime(detail.reviewed_at)}
                  </div>
                  {detail.review_note && (
                    <p style={{ margin: '6px 0 0', fontSize: 13, whiteSpace: 'pre-line' }}>
                      {detail.review_note}
                    </p>
                  )}
                </Card>
              )}

              {detail.case_id && (
                <Link
                  href={`/admin/moderation/${detail.case_id}`}
                  className="fm-btn fm-btn--dark"
                  style={{ width: '100%' }}
                >
                  <span>Open fraud case {caseRef(detail.case_id)}</span>
                  <Icon name="openElsewhere" size={16} />
                </Link>
              )}

              {open && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, paddingTop: 12, borderTop: '1px solid var(--fm-track)' }}>
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    <Button
                      variant="dark"
                      onClick={() => setReviewing('confirmed')}
                      disabled={!canReview}
                      title={canReview ? undefined : 'Needs support level'}
                      style={{ flex: 1 }}
                    >
                      <Icon name="moderation" size={16} />
                      <span>Confirm fraud</span>
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => setReviewing('false_positive')}
                      disabled={!canReview}
                      style={{ flex: 1 }}
                    >
                      <Icon name="done" size={16} />
                      <span>False positive</span>
                    </Button>
                  </div>
                  <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)' }}>
                    Confirming opens a fraud case for the target (or adds to its open one); the enforcement itself is decided in that case.
                  </p>
                </div>
              )}
            </div>
          )}
        </Drawer>

        {detail && (
          <ReasonDrawer
            open={Boolean(reviewing)}
            title={
              reviewing === 'confirmed'
                ? `Confirm ${fraudRef(detail.id)}`
                : `Close ${fraudRef(detail.id)}`
            }
            description={
              reviewing === 'confirmed'
                ? detail.target
                  ? `${targetText(detail)} goes to the moderation queue as a fraud case. Nothing is suspended or removed until that case is decided.`
                  : 'This detection has no linked account or listing, so it is recorded as confirmed without opening a case.'
                : 'The detection is closed with no action on the target.'
            }
            confirmLabel={
              reviewing === 'confirmed' ? 'Confirm & open case' : 'Close as false positive'
            }
            destructive={reviewing === 'confirmed'}
            messageLabel="Review note (optional, staff only)"
            messagePlaceholder="What did you check?"
            messageField="note"
            messageMaxLength={4000}
            onSubmit={submitReview}
            onClose={() => setReviewing(null)}
          />
        )}
      </div>
    </AppShell>
  );
}

export default function AdminFraudMonitoringPage() {
  return (
    <AdminRoleGuard adminLevel="support">
      <ToastProvider>
        <Suspense
          fallback={
            <AppShell role="admin">
              <AdminFraudSkeletonContent />
            </AppShell>
          }
        >
          <FraudView />
        </Suspense>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
