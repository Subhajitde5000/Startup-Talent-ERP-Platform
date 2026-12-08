'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import RoleGuard from '@/components/role-guard';
import { useAdminAuth } from '@/lib/auth-context';
import {
  api,
  ApiError,
  type AiReviewDecision,
  type AiReviewDetail,
  type AiReviewStatus,
  type AiReviewSubjectView,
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
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { ReasonDrawer, type ReasonSubmitValues } from '@/components/ui/ReasonDrawer';
import { AdminAiReviewDetailSkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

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

const AI_DECISIONS: { value: AiReviewDecision; label: string }[] = [
  { value: 'confirm', label: 'Confirm the AI score' },
  { value: 'overturn', label: 'Overturn the AI score' },
  { value: 'recalibrate', label: 'Needs rubric recalibration' },
];

const featureLabel = (f: string) => AI_FEATURES[f] ?? f;
const sourceLabel = (s: string) => AI_REVIEW_SOURCES[s] ?? s;
const reviewStatusLabel = (s: string) => AI_REVIEW_STATUSES[s] ?? s;
const decisionLabel = (d: string | null | undefined) =>
  AI_DECISIONS.find((x) => x.value === d)?.label ?? d ?? '—';

function slaText(review: Pick<AiReviewDetail, 'status' | 'sla_deadline'>): string {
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

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function statusBadgeVariant(status: AiReviewStatus): 'warn' | 'soft' | 'neutral' {
  if (status === 'open') return 'warn';
  if (status === 'in_review' || status === 'resolved') return 'soft';
  return 'neutral';
}

type DrawerMode = 'claim' | 'close' | 'decide' | null;

function AiReviewDetailView() {
  const params = useParams<{ id: string }>();
  const reviewId = params?.id ?? '';

  const adminAuth = useAdminAuth() as unknown as {
    admin?: { id?: string; name?: string | null; email?: string | null } | null;
    hasPermission?: (perm: string) => boolean;
  } | null;
  const canReview = adminAuth?.hasPermission?.('ai_quality.review') ?? false;
  const currentAdminId = adminAuth?.admin?.id ?? null;
  const { toast } = useToast();

  const [review, setReview] = useState<AiReviewDetail | null>(null);
  const [subject, setSubject] = useState<AiReviewSubjectView | null>(null);
  const [subjectError, setSubjectError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showBaseline, setShowBaseline] = useState(false);
  const [decision, setDecision] = useState<AiReviewDecision>('confirm');
  const [humanScore, setHumanScore] = useState('');
  const [decisionNotes, setDecisionNotes] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const [drawerMode, setDrawerMode] = useState<DrawerMode>(null);

  const loadReview = useCallback(async () => {
    if (!reviewId) return;
    setLoading(true);
    setError(null);
    try {
      const detail = await api.admin.aiQuality.getReview(reviewId);
      setReview(detail);
      if (detail.decision) setDecision(detail.decision);
      if (detail.human_score != null) setHumanScore(String(detail.human_score));
      if (detail.decision_notes) setDecisionNotes(detail.decision_notes);

      try {
        const subj = await api.admin.aiQuality.reviewSubject(reviewId);
        setSubject(subj);
        setSubjectError(null);
      } catch (subErr) {
        setSubjectError(
          subErr instanceof ApiError ? subErr.message : 'Unable to load blinded subject output.'
        );
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load review case.');
    } finally {
      setLoading(false);
    }
  }, [reviewId]);

  useEffect(() => {
    void loadReview();
  }, [loadReview]);

  const handleDrawerSubmit = async (values: ReasonSubmitValues) => {
    if (!review) return;
    if (drawerMode === 'claim') {
      const updated = await api.admin.aiQuality.claim(review.id, values.reason);
      setReview(updated);
      toast({ title: 'Review claimed', description: 'You are now the assigned reviewer.' });
      setDrawerMode(null);
      return;
    }

    if (drawerMode === 'close') {
      const updated = await api.admin.aiQuality.close(review.id, values.reason);
      setReview(updated);
      toast({ title: 'Review closed', description: 'Case closed without modifying score.' });
      setDrawerMode(null);
      return;
    }

    if (drawerMode === 'decide') {
      const parsedScore = humanScore.trim() === '' ? null : Number(humanScore.trim());
      if (parsedScore === null || Number.isNaN(parsedScore) || parsedScore < 0 || parsedScore > 100) {
        setFormError('Human score must be a number between 0 and 100.');
        setDrawerMode(null);
        return;
      }
      const trimmedNotes = decisionNotes.trim();
      if (!trimmedNotes) {
        setFormError('Decision notes are required.');
        setDrawerMode(null);
        return;
      }

      try {
        const updated = await api.admin.aiQuality.decide(review.id, {
          reason: values.reason,
          decision,
          human_score: parsedScore,
          decision_notes: trimmedNotes,
        });
        setReview(updated);
        setFormError(null);
        toast({
          title: 'Determination recorded',
          description: `Decision saved: ${decisionLabel(decision)}.`,
        });
        setDrawerMode(null);
      } catch (err) {
        if (err instanceof ApiError) {
          setFormError(err.message);
        }
        throw err;
      }
    }
  };

  if (loading && !review) {
    return <AdminAiReviewDetailSkeletonContent />;
  }

  if (error && !review) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[{ label: 'AI Quality & Oversight', href: '/admin/ai-quality' }, { label: 'Review Case' }]}
          title="Review Case"
          actions={
            <Link href="/admin/ai-quality" style={{ textDecoration: 'none' }}>
              <Button variant="sm">Back to queue</Button>
            </Link>
          }
        />
        <Banner
          action={
            <Button variant="sm" onClick={() => void loadReview()}>
              Retry
            </Button>
          }
        >
          <strong>Could not load review case:</strong> {error}
        </Banner>
      </div>
    );
  }

  if (!review) {
    return (
      <EmptyState
        icon="practice"
        title="Review not found"
        description="This AI quality review case could not be located."
        actionLabel="Return to AI Quality Queue"
        actionHref="/admin/ai-quality"
      />
    );
  }

  const isFinal = review.status === 'resolved' || review.status === 'closed';
  const claimedByMe = Boolean(currentAdminId && review.reviewer?.id === currentAdminId);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <PageHeader
        breadcrumbs={[{ label: 'AI Quality & Oversight', href: '/admin/ai-quality' }, { label: 'Review Case' }]}
        title={featureLabel(review.feature)}
        subtitle={`${sourceLabel(review.source)} · ${review.disputed_dimension || review.category || 'General output review'} · ${slaText(review)}`}
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <Link href="/admin/ai-quality" style={{ textDecoration: 'none' }}>
              <Button variant="sm">Back to queue</Button>
            </Link>
            {canReview && !isFinal && !claimedByMe && (
              <Button variant="sm" onClick={() => setDrawerMode('claim')}>
                {review.reviewer ? 'Take over review' : 'Claim review'}
              </Button>
            )}
            {canReview && !isFinal && (
              <Button variant="sm" onClick={() => setDrawerMode('close')}>
                Close
              </Button>
            )}
            {canReview && !isFinal && (
              <Button
                variant="primary"
                onClick={() => {
                  setFormError(null);
                  setDrawerMode('decide');
                }}
              >
                <Icon name="done" size={15} />
                Submit determination
              </Button>
            )}
          </div>
        }
      />

      {error && (
        <Banner
          action={
            <Button variant="sm" onClick={() => void loadReview()}>
              Retry
            </Button>
          }
        >
          <strong>Refresh failed:</strong> {error}
        </Banner>
      )}

      <div className="fm-row">
        <Card variant="hero" style={{ flex: '2 1 460px', minWidth: 0 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 12 }}>
            <div>
              <div style={{ fontSize: 12, opacity: 0.72, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                Blinded Subject Output
              </div>
              <div style={{ fontSize: 18, fontWeight: 700, marginTop: 2 }}>
                {subject?.practice
                  ? subject.practice.title || subject.practice.target_role || 'Mock Interview Session'
                  : subject?.tailor
                    ? subject.tailor.job_title || subject.tailor.resume_target_role || 'Resume Tailoring Run'
                    : 'Subject Snapshot'}
              </div>
            </div>
            <Badge variant={statusBadgeVariant(review.status)}>{reviewStatusLabel(review.status)}</Badge>
          </div>

          {subjectError && (
            <Banner>
              <strong>Subject output unavailable:</strong> {subjectError}
            </Banner>
          )}

          {subject?.practice && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', fontSize: 12, opacity: 0.8 }}>
                <span>Role: {subject.practice.target_role ?? '—'}</span>
                <span>·</span>
                <span>Focus: {subject.practice.focus_area ?? 'General'}</span>
                <span>·</span>
                <span>Difficulty: {subject.practice.difficulty}</span>
                <span>·</span>
                <span>Completed: {formatDateTime(subject.practice.completed_at)}</span>
              </div>

              <div
                style={{
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                  maxHeight: 340,
                  overflowY: 'auto',
                  paddingRight: 4,
                }}
              >
                {subject.practice.turns.map((turn, idx) => (
                  <div
                    key={idx}
                    style={{
                      padding: '10px 12px',
                      borderRadius: 'var(--fm-r-md)',
                      background: 'rgba(255, 255, 255, 0.08)',
                    }}
                  >
                    <div style={{ fontSize: 11, fontWeight: 700, opacity: 0.75, marginBottom: 4 }}>
                      {turn.speaker.toUpperCase()}
                      {turn.question_index != null ? ` · Q${turn.question_index + 1}` : ''}
                    </div>
                    <div style={{ fontSize: 13, lineHeight: 1.5, whiteSpace: 'pre-wrap' }}>{turn.content}</div>
                  </div>
                ))}
              </div>

              {subject.practice.feedback && (
                <div
                  style={{
                    padding: '10px 12px',
                    borderRadius: 'var(--fm-r-md)',
                    background: 'rgba(255, 255, 255, 0.06)',
                    fontSize: 13,
                    lineHeight: 1.5,
                  }}
                >
                  <div style={{ fontSize: 11, fontWeight: 700, opacity: 0.75, marginBottom: 4 }}>
                    GENERATED FEEDBACK
                  </div>
                  {subject.practice.feedback}
                </div>
              )}
            </div>
          )}

          {subject?.tailor && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontSize: 12, opacity: 0.8 }}>
                Target Role: {subject.tailor.resume_target_role ?? '—'} · Generated{' '}
                {formatDateTime(subject.tailor.created_at)}
              </div>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                <div style={{ flex: '1 1 200px' }}>
                  <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>
                    Matched Keywords ({subject.tailor.matched_keywords.length})
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {subject.tailor.matched_keywords.map((kw) => (
                      <Badge key={kw} variant="soft">
                        {kw}
                      </Badge>
                    ))}
                  </div>
                </div>
                <div style={{ flex: '1 1 200px' }}>
                  <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>
                    Missing Keywords ({subject.tailor.missing_keywords.length})
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                    {subject.tailor.missing_keywords.map((kw) => (
                      <Badge key={kw} variant="warn">
                        {kw}
                      </Badge>
                    ))}
                  </div>
                </div>
              </div>
              {subject.tailor.suggestions.length > 0 && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ fontSize: 12, fontWeight: 700 }}>AI Suggestions</div>
                  {subject.tailor.suggestions.map((s, idx) => (
                    <div
                      key={idx}
                      style={{
                        padding: '8px 10px',
                        borderRadius: 'var(--fm-r-sm)',
                        background: 'rgba(255, 255, 255, 0.08)',
                        fontSize: 12,
                      }}
                    >
                      {JSON.stringify(s)}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </Card>

        <Card style={{ flex: '1 1 280px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <div style={{ fontSize: 16, fontWeight: 700 }}>Governance Safeguards</div>
              <div style={{ fontSize: 13, color: 'var(--fm-muted)' }}>
                AI baseline score is masked by default to prevent anchoring bias.
              </div>
            </div>

            <div
              style={{
                padding: 12,
                borderRadius: 'var(--fm-r-md)',
                background: 'var(--fm-surface-soft)',
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 10,
              }}
            >
              <div>
                <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>AI Baseline Score</div>
                <div style={{ fontSize: 18, fontWeight: 700 }}>
                  {showBaseline ? (review.ai_score != null ? `${review.ai_score}/100` : '—') : 'Blinded'}
                </div>
              </div>
              <Button variant="sm" onClick={() => setShowBaseline((v) => !v)}>
                {showBaseline ? 'Mask score' : 'Reveal score'}
              </Button>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ color: 'var(--fm-muted)' }}>Rubric Version</span>
                <span style={{ fontWeight: 600 }}>{review.rubric_version ?? '—'}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ color: 'var(--fm-muted)' }}>Requester</span>
                <span style={{ fontWeight: 600 }}>
                  {review.requested_by?.display_name ?? 'Automated sample'}
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ color: 'var(--fm-muted)' }}>Assigned Reviewer</span>
                <span style={{ fontWeight: 600 }}>{review.reviewer?.display_name ?? 'Unassigned'}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ color: 'var(--fm-muted)' }}>Submitted</span>
                <span>{formatDateTime(review.submitted_at)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ color: 'var(--fm-muted)' }}>SLA Status</span>
                <Badge variant={review.is_overdue ? 'warn' : 'neutral'}>{slaText(review)}</Badge>
              </div>
            </div>
          </div>
        </Card>
      </div>

      <div className="fm-row">
        <Card style={{ flex: '1.5 1 400px', minWidth: 0 }}>
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 16, fontWeight: 700 }}>Human Senior Reviewer Evaluation</div>
            <div style={{ fontSize: 13, color: 'var(--fm-muted)' }}>
              {isFinal
                ? 'Final determination has been recorded and audited.'
                : 'Score independently against the rubric before submitting your determination.'}
            </div>
          </div>

          {formError && (
            <div style={{ marginBottom: 12 }}>
              <Banner>
                <strong>Validation error:</strong> {formError}
              </Banner>
            </div>
          )}

          {isFinal ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--fm-muted)' }}>Final Decision</span>
                <span style={{ fontWeight: 700 }}>{decisionLabel(review.decision)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--fm-muted)' }}>Human Score</span>
                <span style={{ fontWeight: 700 }}>
                  {review.human_score != null ? `${review.human_score}/100` : '—'}
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ color: 'var(--fm-muted)' }}>Decided At</span>
                <span>{formatDateTime(review.decided_at)}</span>
              </div>
              {review.decision_notes && (
                <div
                  style={{
                    marginTop: 4,
                    padding: 12,
                    borderRadius: 'var(--fm-r-md)',
                    background: 'var(--fm-surface-soft)',
                  }}
                >
                  <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--fm-muted)', marginBottom: 4 }}>
                    DECISION NOTES
                  </div>
                  <div style={{ whiteSpace: 'pre-wrap' }}>{review.decision_notes}</div>
                </div>
              )}
            </div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                <label style={{ flex: '1 1 220px', display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
                  <span style={{ fontWeight: 600 }}>Determination</span>
                  <select
                    value={decision}
                    onChange={(e) => setDecision(e.target.value as AiReviewDecision)}
                    disabled={!canReview}
                    style={{
                      height: 40,
                      padding: '0 12px',
                      borderRadius: 'var(--fm-r-sm)',
                      border: '1px solid var(--fm-line)',
                      background: 'var(--fm-surface)',
                      fontSize: 13,
                    }}
                  >
                    {AI_DECISIONS.map((d) => (
                      <option key={d.value} value={d.value}>
                        {d.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label style={{ flex: '1 1 160px', display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
                  <span style={{ fontWeight: 600 }}>Human Score (0–100)</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={humanScore}
                    onChange={(e) => setHumanScore(e.target.value)}
                    disabled={!canReview}
                    placeholder="e.g. 82"
                    style={{
                      height: 40,
                      padding: '0 12px',
                      borderRadius: 'var(--fm-r-sm)',
                      border: '1px solid var(--fm-line)',
                      background: 'var(--fm-surface)',
                      fontSize: 13,
                    }}
                  />
                </label>
              </div>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
                <span style={{ fontWeight: 600 }}>Rubric &amp; Scoring Notes</span>
                <textarea
                  rows={4}
                  value={decisionNotes}
                  onChange={(e) => setDecisionNotes(e.target.value)}
                  disabled={!canReview}
                  placeholder="Document evidence from the transcript or tailoring run justifying your determination…"
                  style={{
                    padding: 12,
                    borderRadius: 'var(--fm-r-sm)',
                    border: '1px solid var(--fm-line)',
                    background: 'var(--fm-surface)',
                    fontSize: 13,
                    resize: 'vertical',
                  }}
                />
              </label>

              {canReview && (
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <Button
                    variant="primary"
                    onClick={() => {
                      setFormError(null);
                      setDrawerMode('decide');
                    }}
                  >
                    <Icon name="done" size={16} />
                    Submit determination
                  </Button>
                </div>
              )}
            </div>
          )}
        </Card>

        <Card style={{ flex: '1 1 280px', minWidth: 0 }}>
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 16, fontWeight: 700 }}>Review History</div>
            <div style={{ fontSize: 13, color: 'var(--fm-muted)' }}>Immutable audit trail for this case.</div>
          </div>

          {review.history.length === 0 ? (
            <EmptyState icon="activity" title="No history yet" description="Case events will appear here." />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {review.history.map((item) => (
                <div
                  key={item.id}
                  style={{
                    paddingBottom: 10,
                    borderBottom: '1px solid var(--fm-track)',
                    fontSize: 13,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ fontWeight: 600 }}>{item.action}</span>
                    <span style={{ fontSize: 11, color: 'var(--fm-muted)' }}>
                      {formatDateTime(item.created_at)}
                    </span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                    {item.actor?.display_name ?? item.actor_role}
                  </div>
                  {item.reason && <div style={{ fontSize: 12, marginTop: 4 }}>{item.reason}</div>}
                </div>
              ))}
            </div>
          )}
        </Card>
      </div>

      <ReasonDrawer
        open={drawerMode !== null}
        title={
          drawerMode === 'claim'
            ? review.reviewer
              ? 'Take over review'
              : 'Claim review'
            : drawerMode === 'close'
              ? 'Close review case'
              : 'Confirm Human Determination'
        }
        description={
          drawerMode === 'claim'
            ? 'Assign this review to yourself and record the reason in the audit log.'
            : drawerMode === 'close'
              ? 'Close this review without issuing a score determination.'
              : `Record final decision (${decisionLabel(decision)}) in the immutable audit log.`
        }
        confirmLabel={
          drawerMode === 'claim'
            ? review.reviewer
              ? 'Take over'
              : 'Claim'
            : drawerMode === 'close'
              ? 'Close case'
              : 'Submit determination'
        }
        destructive={drawerMode === 'close'}
        messageLabel="Audit Reason"
        messagePlaceholder="Explain why you are taking this action…"
        messageField="reason"
        messageRequired
        onSubmit={handleDrawerSubmit}
        onClose={() => setDrawerMode(null)}
      />
    </div>
  );
}

export default function AdminAiReviewDetailPage() {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <ToastProvider>
        <AppShell role="admin">
          <Suspense fallback={<AdminAiReviewDetailSkeletonContent />}>
            <AiReviewDetailView />
          </Suspense>
        </AppShell>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
