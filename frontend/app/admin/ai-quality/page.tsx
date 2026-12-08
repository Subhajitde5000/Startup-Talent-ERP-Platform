'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import RoleGuard from '@/components/role-guard';
import { useAdminAuth } from '@/lib/auth-context';
import {
  api,
  ApiError,
  type AiModelStatus,
  type AiReviewRead,
  type AiReviewStatus,
  type AiQualityOverview,
} from '@/lib/api/client';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  StatCard,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { ReasonDrawer, type ReasonSubmitValues } from '@/components/ui/ReasonDrawer';
import { AdminAiQualitySkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

type ModelPage = Awaited<ReturnType<typeof api.admin.aiQuality.listModels>>;
type ModelRow = ModelPage['items'][number];
type UnregisteredModel = ModelPage['unregistered'][number];

const PAGE_SIZE = 20;

const AI_FEATURES: Record<string, string> = {
  practice_turn: 'Mock Interview Turns',
  practice_score: 'Mock Interview Scoring',
  resume_tailor: 'Resume Tailoring',
};

const AI_REVIEW_SOURCES: Record<string, string> = {
  user_appeal: 'User Appeal',
  escalation: 'Staff Escalation',
  qa_sample: 'Quality Sample',
};

const AI_REVIEW_STATUSES: Record<string, string> = {
  open: 'Ready for Review',
  in_review: 'In Review',
  resolved: 'Resolved',
  closed: 'Closed',
};

const AI_MODEL_STATUSES: { value: AiModelStatus; label: string }[] = [
  { value: 'active', label: 'Healthy' },
  { value: 'degraded', label: 'Degraded' },
  { value: 'disabled', label: 'Disabled' },
  { value: 'retired', label: 'Retired' },
];

const featureLabel = (f: string) => AI_FEATURES[f] ?? f;
const sourceLabel = (s: string) => AI_REVIEW_SOURCES[s] ?? s;
const reviewStatusLabel = (s: string) => AI_REVIEW_STATUSES[s] ?? s;
const modelStatusLabel = (s: string) => AI_MODEL_STATUSES.find((x) => x.value === s)?.label ?? s;

function slaText(review: Pick<AiReviewRead, 'status' | 'sla_deadline'>): string {
  if (review.status === 'resolved' || review.status === 'closed') {
    return reviewStatusLabel(review.status);
  }
  const ms = new Date(review.sla_deadline).getTime() - Date.now();
  const days = Math.ceil(Math.abs(ms) / 86_400_000);
  const unit = `${days} day${days === 1 ? '' : 's'}`;
  if (ms < 0) return `Overdue by ${unit}`;
  if (ms < 86_400_000) return 'Due today';
  return `${unit} remaining`;
}

function turnaroundText(hours: number | null | undefined): string {
  if (hours == null) return '—';
  if (hours < 48) return `${Math.round(hours * 10) / 10} hours`;
  return `${Math.round((hours / 24) * 10) / 10} days`;
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function statusBadgeVariant(status: AiReviewStatus): 'warn' | 'soft' | 'neutral' {
  if (status === 'open') return 'warn';
  if (status === 'in_review' || status === 'resolved') return 'soft';
  return 'neutral';
}

function modelBadgeVariant(status: AiModelStatus): 'soft' | 'warn' | 'neutral' {
  if (status === 'active') return 'soft';
  if (status === 'degraded' || status === 'disabled') return 'warn';
  return 'neutral';
}

function AiQualityView() {
  const adminAuth = useAdminAuth() as unknown as {
    hasPermission?: (perm: string) => boolean;
  } | null;
  const canManageModels = adminAuth?.hasPermission?.('ai_quality.models.manage') ?? false;
  const { toast } = useToast();

  const [activeTab, setActiveTab] = useState('queue');
  const [statusFilter, setStatusFilter] = useState('open');
  const [offset, setOffset] = useState(0);

  const [overview, setOverview] = useState<AiQualityOverview | null>(null);
  const [reviews, setReviews] = useState<AiReviewRead[]>([]);
  const [reviewTotal, setReviewTotal] = useState(0);
  const [models, setModels] = useState<ModelRow[]>([]);
  const [unregistered, setUnregistered] = useState<UnregisteredModel[]>([]);

  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [auditingModel, setAuditingModel] = useState<ModelRow | null>(null);

  const loadData = useCallback(async (isSync = false) => {
    if (isSync) setSyncing(true);
    else setLoading(true);
    setError(null);

    try {
      const reviewQuery =
        statusFilter === 'overdue'
          ? { overdue: true, limit: PAGE_SIZE, offset }
          : statusFilter === 'all'
            ? { limit: PAGE_SIZE, offset }
            : { status: statusFilter as AiReviewStatus, limit: PAGE_SIZE, offset };

      const [ov, revPage, modPage] = await Promise.all([
        api.admin.aiQuality.overview(),
        api.admin.aiQuality.listReviews(reviewQuery),
        api.admin.aiQuality.listModels({ limit: 50 }),
      ]);

      setOverview(ov);
      setReviews(revPage.items);
      setReviewTotal(revPage.total);
      setModels(modPage.items);
      setUnregistered(modPage.unregistered ?? []);
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Unable to load AI quality metrics.';
      setError(msg);
    } finally {
      setLoading(false);
      setSyncing(false);
    }
  }, [offset, statusFilter]);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const handleAuditSubmit = async (values: ReasonSubmitValues) => {
    if (!auditingModel) return;
    const nextStatus = (values.choice || auditingModel.status) as AiModelStatus;
    await api.admin.aiQuality.updateModel(auditingModel.id, {
      status: nextStatus,
      reason: values.reason,
    });
    toast({
      title: 'Model audit saved',
      description: `${auditingModel.model_name} updated to ${modelStatusLabel(nextStatus)}.`,
    });
    setAuditingModel(null);
    await loadData(true);
  };

  if (loading && !overview) {
    return <AdminAiQualitySkeletonContent />;
  }

  const overturnPct =
    overview?.overturn_rate_30d != null ? Math.round(overview.overturn_rate_30d * 100) : null;

  const queueContent = (
    <Card>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
          marginBottom: 16,
        }}
      >
        <div>
          <div style={{ fontSize: 16, fontWeight: 700 }}>Score Appeal &amp; Escalation Queue</div>
          <div style={{ fontSize: 13, color: 'var(--fm-muted)' }}>
            {reviewTotal === 0
              ? 'No reviews match this filter'
              : `Showing ${offset + 1}–${Math.min(offset + reviews.length, reviewTotal)} of ${reviewTotal}`}
          </div>
        </div>

        <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
          <Icon name="filter" size={15} />
          <span style={{ color: 'var(--fm-muted)' }}>Status</span>
          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setOffset(0);
            }}
            aria-label="Filter reviews by status"
            style={{
              height: 38,
              padding: '0 12px',
              borderRadius: 'var(--fm-r-pill)',
              border: '1px solid var(--fm-line)',
              background: 'var(--fm-surface)',
              fontSize: 13,
              color: 'var(--fm-ink)',
            }}
          >
            <option value="open">Ready for Review</option>
            <option value="in_review">In Review</option>
            <option value="overdue">Overdue SLAs</option>
            <option value="resolved">Resolved</option>
            <option value="closed">Closed</option>
            <option value="all">All statuses</option>
          </select>
        </label>
      </div>

      {reviews.length === 0 ? (
        <EmptyState
          icon="practice"
          title="No human reviews in this view"
          description="All score appeals and quality samples matching this filter have been processed."
          actionLabel={statusFilter !== 'all' ? 'Show all statuses' : undefined}
          onAction={
            statusFilter !== 'all'
              ? () => {
                  setStatusFilter('all');
                  setOffset(0);
                }
              : undefined
          }
        />
      ) : (
        <>
          <div className="fm-aiq-desktop" style={{ overflowX: 'auto' }}>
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
                  <th style={{ padding: '10px 8px' }}>Target Feature &amp; Appeal</th>
                  <th style={{ padding: '10px 8px' }}>Source &amp; Requester</th>
                  <th style={{ padding: '10px 8px' }}>AI Score</th>
                  <th style={{ padding: '10px 8px' }}>SLA Deadline</th>
                  <th style={{ padding: '10px 8px' }}>Reviewer &amp; Status</th>
                  <th style={{ padding: '10px 8px', textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {reviews.map((r) => (
                  <tr key={r.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                    <td style={{ padding: '12px 8px' }}>
                      <div style={{ fontWeight: 600 }}>{featureLabel(r.feature)}</div>
                      <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                        {r.disputed_dimension || r.category || 'General output review'}
                      </div>
                    </td>
                    <td style={{ padding: '12px 8px' }}>
                      <div>{sourceLabel(r.source)}</div>
                      <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                        {r.requested_by?.display_name ?? 'Automated sample'}
                      </div>
                    </td>
                    <td style={{ padding: '12px 8px' }}>
                      <div style={{ fontWeight: 600 }}>
                        {r.ai_score != null ? `${r.ai_score}/100` : '—'}
                      </div>
                      {r.rubric_version && (
                        <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>{r.rubric_version}</div>
                      )}
                    </td>
                    <td style={{ padding: '12px 8px' }}>
                      <Badge variant={r.is_overdue ? 'warn' : 'neutral'}>{slaText(r)}</Badge>
                    </td>
                    <td style={{ padding: '12px 8px' }}>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'flex-start' }}>
                        <Badge variant={statusBadgeVariant(r.status)}>{reviewStatusLabel(r.status)}</Badge>
                        <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                          {r.reviewer?.display_name ?? 'Unassigned'}
                        </span>
                      </div>
                    </td>
                    <td style={{ padding: '12px 8px', textAlign: 'right' }}>
                      <Link
                        href={`/admin/ai-quality/reviews/${r.id}`}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          padding: '6px 12px',
                          borderRadius: 'var(--fm-r-pill)',
                          border: '1px solid var(--fm-line)',
                          fontSize: 12,
                          fontWeight: 600,
                          color: 'var(--fm-ink)',
                          textDecoration: 'none',
                        }}
                      >
                        Inspect
                        <Icon name="chevronRight" size={14} />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="fm-aiq-mobile">
            {reviews.map((r) => (
              <div
                key={r.id}
                style={{
                  padding: 14,
                  borderRadius: 'var(--fm-r-md)',
                  border: '1px solid var(--fm-track)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>{featureLabel(r.feature)}</div>
                    <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                      {r.disputed_dimension || r.category || 'General output review'}
                    </div>
                  </div>
                  <Badge variant={statusBadgeVariant(r.status)}>{reviewStatusLabel(r.status)}</Badge>
                </div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 12, color: 'var(--fm-muted)' }}>
                  <span>{sourceLabel(r.source)}</span>
                  <span>·</span>
                  <span>AI: {r.ai_score != null ? `${r.ai_score}/100` : '—'}</span>
                  <span>·</span>
                  <Badge variant={r.is_overdue ? 'warn' : 'neutral'}>{slaText(r)}</Badge>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                    Reviewer: {r.reviewer?.display_name ?? 'Unassigned'}
                  </span>
                  <Link
                    href={`/admin/ai-quality/reviews/${r.id}`}
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      fontSize: 13,
                      fontWeight: 600,
                      color: 'var(--fm-ink)',
                      textDecoration: 'none',
                    }}
                  >
                    Inspect
                    <Icon name="chevronRight" size={14} />
                  </Link>
                </div>
              </div>
            ))}
          </div>

          {reviewTotal > PAGE_SIZE && (
            <div
              style={{
                display: 'flex',
                justifyContent: 'flex-end',
                gap: 8,
                marginTop: 16,
                paddingTop: 12,
                borderTop: '1px solid var(--fm-track)',
              }}
            >
              <Button
                variant="sm"
                disabled={offset === 0}
                onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              >
                Previous
              </Button>
              <Button
                variant="sm"
                disabled={offset + reviews.length >= reviewTotal}
                onClick={() => setOffset(offset + PAGE_SIZE)}
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
    </Card>
  );

  const biasContent = (
    <Card>
      <EmptyState
        icon="analytics"
        title="Fairness &amp; Drift Telemetry"
        description="Cohort score parity, rubric calibration drift, and matching fairness metrics are monitored in the Matching &amp; Fairness console."
        actionLabel="Open Matching &amp; Fairness"
        actionHref="/admin/matching"
      />
    </Card>
  );

  const modelsContent = (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      {unregistered.length > 0 && (
        <Banner>
          <strong>{unregistered.length} unregistered model(s) seen in 30d usage logs: </strong>
          {unregistered.map((u) => `${u.model_name} (${featureLabel(u.feature)}: ${u.usage_30d.calls} calls)`).join(', ')}
        </Banner>
      )}

      <Card>
        <div style={{ marginBottom: 14 }}>
          <div style={{ fontSize: 16, fontWeight: 700 }}>Model &amp; Prompt Registry</div>
          <div style={{ fontSize: 13, color: 'var(--fm-muted)' }}>
            Registered inference endpoints, 30-day token consumption, and audit status.
          </div>
        </div>

        {models.length === 0 ? (
          <EmptyState
            icon="config"
            title="No models registered"
            description="No AI models have been registered in the quality registry yet."
          />
        ) : (
          <>
            <div className="fm-aiq-desktop" style={{ overflowX: 'auto' }}>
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
                    <th style={{ padding: '10px 8px' }}>Model Name</th>
                    <th style={{ padding: '10px 8px' }}>Target Feature</th>
                    <th style={{ padding: '10px 8px' }}>Status</th>
                    <th style={{ padding: '10px 8px' }}>30d Calls &amp; Tokens</th>
                    <th style={{ padding: '10px 8px' }}>Last Audited</th>
                    {canManageModels && <th style={{ padding: '10px 8px', textAlign: 'right' }}>Action</th>}
                  </tr>
                </thead>
                <tbody>
                  {models.map((m) => (
                    <tr key={m.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                      <td style={{ padding: '12px 8px' }}>
                        <div style={{ fontWeight: 600 }}>{m.model_name}</div>
                        <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                          {m.provider ?? 'Default provider'}
                        </div>
                      </td>
                      <td style={{ padding: '12px 8px' }}>{featureLabel(m.feature)}</td>
                      <td style={{ padding: '12px 8px' }}>
                        <Badge variant={modelBadgeVariant(m.status)}>{modelStatusLabel(m.status)}</Badge>
                      </td>
                      <td style={{ padding: '12px 8px' }}>
                        <div style={{ fontWeight: 600 }}>{m.usage_30d.calls.toLocaleString()} calls</div>
                        <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                          {m.usage_30d.input_tokens.toLocaleString()} in /{' '}
                          {m.usage_30d.output_tokens.toLocaleString()} out
                        </div>
                      </td>
                      <td style={{ padding: '12px 8px', color: 'var(--fm-muted)' }}>
                        {formatDate(m.last_audited_at)}
                      </td>
                      {canManageModels && (
                        <td style={{ padding: '12px 8px', textAlign: 'right' }}>
                          <Button variant="sm" onClick={() => setAuditingModel(m)}>
                            <Icon name="edit" size={14} />
                            Audit
                          </Button>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="fm-aiq-mobile">
              {models.map((m) => (
                <div
                  key={m.id}
                  style={{
                    padding: 14,
                    borderRadius: 'var(--fm-r-md)',
                    border: '1px solid var(--fm-track)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>{m.model_name}</div>
                      <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                        {featureLabel(m.feature)} · {m.provider ?? 'Default provider'}
                      </div>
                    </div>
                    <Badge variant={modelBadgeVariant(m.status)}>{modelStatusLabel(m.status)}</Badge>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                    {m.usage_30d.calls.toLocaleString()} calls · Last audited {formatDate(m.last_audited_at)}
                  </div>
                  {canManageModels && (
                    <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                      <Button variant="sm" onClick={() => setAuditingModel(m)}>
                        <Icon name="edit" size={14} />
                        Audit
                      </Button>
                    </div>
                  )}
                </div>
              ))}
            </div>
          </>
        )}
      </Card>
    </div>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <style>{`
        .fm-aiq-desktop { display: block; }
        .fm-aiq-mobile { display: none; }
        @media (max-width: 767px) {
          .fm-aiq-desktop { display: none; }
          .fm-aiq-mobile { display: flex; flex-direction: column; gap: 12px; }
        }
      `}</style>

      <PageHeader
        breadcrumbs={[{ label: 'AI Quality & Oversight' }]}
        title="AI Quality Control & Human Review"
        subtitle="Govern LLM/ML scoring systems, handle human score appeals, and track rubric drift."
        actions={
          <Button variant="light" onClick={() => void loadData(true)} disabled={syncing}>
            <Icon name="activity" size={16} />
            {syncing ? 'Syncing…' : 'Sync'}
          </Button>
        }
      />

      {error && (
        <Banner
          action={
            <Button variant="sm" onClick={() => void loadData(false)}>
              Retry
            </Button>
          }
        >
          <strong>Could not load AI quality data:</strong> {error}
        </Banner>
      )}

      <div className="fm-row">
        <StatCard
          label="Human Review Queue"
          value={overview?.waiting ?? 0}
          hint="Open + in-review"
          icon="practice"
        />
        <StatCard
          label="Overdue SLAs"
          value={overview?.overdue ?? 0}
          hint="> 3 business days"
          icon="warning"
        />
        <StatCard
          label="Median Turnaround"
          value={turnaroundText(overview?.median_turnaround_hours)}
          hint="Last 30 days"
          icon="analytics"
        />
        <StatCard
          label="Overturn Rate (30d)"
          value={overturnPct != null ? `${overturnPct}%` : '—'}
          hint={overview ? `${overview.overturned_30d} of ${overview.decided_30d}` : '—'}
          icon="readiness"
        />
      </div>

      <Tabs
        value={activeTab}
        onValueChange={setActiveTab}
        items={[
          {
            value: 'queue',
            label: `Human Review Queue (${overview?.waiting ?? 0})`,
            content: queueContent,
          },
          {
            value: 'bias',
            label: 'Bias & Drift Monitoring',
            content: biasContent,
          },
          {
            value: 'models',
            label: `Model & Prompt Registry (${models.length})`,
            content: modelsContent,
          },
        ]}
      />

      <ReasonDrawer
        open={Boolean(auditingModel)}
        title={auditingModel ? `Audit ${auditingModel.model_name}` : 'Audit Model'}
        description={
          auditingModel
            ? `Update operational health status for ${featureLabel(auditingModel.feature)} and record an audit note.`
            : undefined
        }
        confirmLabel="Save model audit"
        choices={AI_MODEL_STATUSES}
        initialChoice={auditingModel?.status ?? 'active'}
        choiceLabel="Health Status"
        choiceField="status"
        messageLabel="Audit Summary & Reason"
        messagePlaceholder="Describe calibration checks, latency observations, or reason for status change…"
        messageField="reason"
        messageRequired
        onSubmit={handleAuditSubmit}
        onClose={() => setAuditingModel(null)}
      />
    </div>
  );
}

export default function AdminAiQualityPage() {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <ToastProvider>
        <AppShell role="admin">
          <Suspense fallback={<AdminAiQualitySkeletonContent />}>
            <AiQualityView />
          </Suspense>
        </AppShell>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
