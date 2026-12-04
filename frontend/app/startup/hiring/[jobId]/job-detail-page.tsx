'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import {
  DEPARTMENT_OPTIONS,
  EMPLOYMENT_TYPE_OPTIONS,
  JOB_STATUS_LABELS,
  PIPELINE_STAGES,
  REJECTION_REASONS,
  REVIEWER_MOVE_STAGES,
  STAGE_LABELS,
  WORK_MODE_OPTIONS,
  errorMessage,
  formatDate,
  labelFor,
} from '../startup-hiring-shared';
import {
  AppShell,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  Modal,
  PageHeader,
  StatCard,
  Switch,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { JobDetailSkeleton } from './loading';

function jobBadgeVariant(status: string): 'soft' | 'warn' | 'neutral' {
  if (status === 'open') return 'soft';
  if (status === 'paused' || status === 'closed') return 'warn';
  return 'neutral';
}

function stageBadgeVariant(stage: string): 'soft' | 'warn' | 'neutral' {
  if (stage === 'hired' || stage === 'offered') return 'soft';
  if (stage === 'rejected' || stage === 'withdrawn') return 'warn';
  return 'neutral';
}

function JobDetailContent({ jobId }: { jobId: string }) {
  const { user } = useAuth() as { user: { id?: string; display_name?: string; avatar_url?: string } | null };
  const { toast } = useToast();

  const [org, setOrg] = useState<any>(null);
  const [orgState, setOrgState] = useState<'loading' | 'ready' | 'error' | 'empty'>('loading');
  const [orgError, setOrgError] = useState('');
  const [orgReloadKey, setOrgReloadKey] = useState(0);

  const [tab, setTab] = useState<'Pipeline' | 'Applicants' | 'Job post' | 'Insights'>('Pipeline');
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [err, setErr] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const [job, setJob] = useState<any>(null);
  const [applicantsPage, setApplicantsPage] = useState<{ items: any[]; stage_counts: Record<string, number>; total: number }>({
    items: [],
    stage_counts: {},
    total: 0,
  });
  const [analytics, setAnalytics] = useState<any>(null);
  const [busyAction, setBusyAction] = useState(false);

  const [rejectTarget, setRejectTarget] = useState<any>(null);
  const [rejectReason, setRejectReason] = useState('skills_mismatch');
  const [rejectDetail, setRejectDetail] = useState('');
  const [rejectSaving, setRejectSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setOrgState('loading');
    setOrgError('');
    api.organizations
      .mine(controller.signal)
      .then((orgs) => {
        if (controller.signal.aborted) return;
        const found = (orgs || []).find((o) => o.type === 'startup') || null;
        setOrg(found);
        setOrgState(found ? 'ready' : 'empty');
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setOrgError(errorMessage(e, 'Could not load your startup organization.'));
        setOrgState('error');
      });
    return () => controller.abort();
  }, [orgReloadKey]);

  const myRole = org?.my_role || 'viewer';
  const isAdmin = myRole === 'owner' || myRole === 'admin';
  const isReviewer = isAdmin || myRole === 'member';

  const loadAll = useCallback(
    async (signal: AbortSignal) => {
      if (!org?.id) return;
      const [jobRes, appsRes, analyticsRes] = await Promise.all([
        api.jobs.get(org.id, jobId, signal),
        isReviewer
          ? api.applicants.list(org.id, jobId, { limit: 100 }, signal)
          : Promise.resolve({ items: [], stage_counts: {}, total: 0 }),
        api.hiringInsights.analytics(org.id, signal),
      ]);
      if (signal.aborted) return;
      setJob(jobRes);
      setApplicantsPage(appsRes as any);
      setAnalytics(analyticsRes);
    },
    [org?.id, jobId, isReviewer]
  );

  useEffect(() => {
    if (!org?.id) return undefined;
    const controller = new AbortController();
    setState('loading');
    setErr('');
    loadAll(controller.signal)
      .then(() => {
        if (!controller.signal.aborted) setState('ready');
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setErr(errorMessage(e, 'Could not load job details.'));
        setState('error');
      });
    return () => controller.abort();
  }, [org?.id, loadAll, reloadKey]);

  const handleLifecycle = async (actionName: 'pause' | 'publish') => {
    if (!org?.id || !job) return;
    setBusyAction(true);
    try {
      const updated = await api.jobs[actionName](org.id, job.id);
      setJob(updated);
      toast({ title: `Job ${updated.status}.` });
    } catch (e) {
      toast({ title: errorMessage(e, 'Could not update job status.'), variant: 'warn' });
    } finally {
      setBusyAction(false);
    }
  };

  const handleStageChange = async (app: any, nextStage: string) => {
    if (!org?.id || nextStage === app.stage) return;
    if (nextStage === 'rejected') {
      setRejectTarget(app);
      return;
    }
    try {
      const updated = await api.applicants.update(org.id, jobId, app.id, {
        stage: nextStage as any,
        expected_stage: app.stage,
      });
      setApplicantsPage((prev) => ({
        ...prev,
        items: prev.items.map((item) => (item.id === app.id ? updated : item)),
      }));
      toast({ title: `Moved to ${(STAGE_LABELS as Record<string, string>)[nextStage] || nextStage}.` });
    } catch (e) {
      toast({ title: errorMessage(e, 'Could not update stage.'), variant: 'warn' });
    }
  };

  const handleConfirmReject = async () => {
    if (!org?.id || !rejectTarget) return;
    setRejectSaving(true);
    try {
      const updated = await api.applicants.update(org.id, jobId, rejectTarget.id, {
        stage: 'rejected',
        expected_stage: rejectTarget.stage,
        rejected_reason: rejectReason as any,
        rejection_detail: rejectReason === 'other' ? rejectDetail.trim() : undefined,
      });
      setApplicantsPage((prev) => ({
        ...prev,
        items: prev.items.map((item) => (item.id === rejectTarget.id ? updated : item)),
      }));
      setRejectTarget(null);
      setRejectDetail('');
      toast({ title: 'Candidate rejected.' });
    } catch (e) {
      toast({ title: errorMessage(e, 'Could not reject candidate.'), variant: 'warn' });
    } finally {
      setRejectSaving(false);
    }
  };

  const handleToggleBlind = async () => {
    if (!org?.id || !job || !isAdmin) return;
    try {
      const res = await api.applicants.settings(org.id, job.id, {
        blind_review_enabled: !job.blind_review_enabled,
      });
      setJob((prev: any) => (prev ? { ...prev, blind_review_enabled: res.blind_review_enabled } : prev));
      setReloadKey((k) => k + 1);
      toast({ title: res.blind_review_enabled ? 'Blind review enabled.' : 'Blind review disabled.' });
    } catch (e) {
      toast({ title: errorMessage(e, 'Could not update blind review setting.'), variant: 'warn' });
    }
  };

  const jobAnalytics = (analytics?.by_job || []).find((j: any) => j.job_id === job?.id);

  return (
    <AppShell
      role="startup"
      userName={user?.display_name || undefined}
      userAvatarUrl={user?.avatar_url || undefined}
    >
      {orgState === 'loading' || (orgState === 'ready' && state === 'loading') ? (
        <JobDetailSkeleton />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          {orgState === 'error' ? (
            <>
              <PageHeader
                breadcrumbs={[
                  { label: 'Startup', href: '/startup/dashboard' },
                  { label: 'Hiring', href: '/startup/hiring' },
                  { label: 'Job' },
                ]}
                title="Job pipeline"
                actions={
                  <Link href="/startup/hiring" className="fm-btn fm-btn--ghost">
                    Back to hiring
                  </Link>
                }
              />
              <Card variant="warn">
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <Icon name="warning" size={18} />
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 15 }}>Could not load your startup organization</div>
                      <div style={{ fontSize: 13, color: 'var(--fm-amber-ink)', marginTop: 2 }}>{orgError}</div>
                    </div>
                  </div>
                  <Button variant="dark" onClick={() => setOrgReloadKey((k) => k + 1)}>
                    Retry
                  </Button>
                </div>
              </Card>
            </>
          ) : orgState === 'empty' || !org ? (
            <>
              <PageHeader
                breadcrumbs={[
                  { label: 'Startup', href: '/startup/dashboard' },
                  { label: 'Hiring', href: '/startup/hiring' },
                  { label: 'Job' },
                ]}
                title="Job pipeline"
              />
              <Card variant="lg">
                <EmptyState
                  icon="hiring"
                  title="No startup workspace yet"
                  description="Create or join a startup organization to view job pipelines."
                  actionLabel="Set up your startup"
                  actionHref="/onboarding"
                />
              </Card>
            </>
          ) : state === 'error' ? (
            <>
              <PageHeader
                breadcrumbs={[
                  { label: 'Startup', href: '/startup/dashboard' },
                  { label: 'Hiring', href: '/startup/hiring' },
                  { label: 'Job' },
                ]}
                title="Job pipeline"
                actions={
                  <Link href="/startup/hiring" className="fm-btn fm-btn--ghost">
                    Back to hiring
                  </Link>
                }
              />
              <Card variant="warn">
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <Icon name="warning" size={18} />
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 15 }}>Could not load job details</div>
                      <div style={{ fontSize: 13, color: 'var(--fm-amber-ink)', marginTop: 2 }}>{err}</div>
                    </div>
                  </div>
                  <Button variant="dark" onClick={() => setReloadKey((k) => k + 1)}>
                    Retry
                  </Button>
                </div>
              </Card>
            </>
          ) : job ? (
            <>
              <PageHeader
                breadcrumbs={[
                  { label: 'Startup', href: '/startup/dashboard' },
                  { label: 'Hiring', href: '/startup/hiring' },
                  { label: job.title },
                ]}
                title={job.title}
                subtitle={`${labelFor(DEPARTMENT_OPTIONS, job.department)} · ${job.location || 'Remote'} · ${labelFor(
                  EMPLOYMENT_TYPE_OPTIONS,
                  job.employment_type
                )}`}
                actions={
                  <>
                    <Link href="/startup/hiring" className="fm-btn fm-btn--ghost">
                      Back to hiring
                    </Link>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        if (typeof window !== 'undefined' && navigator.clipboard) {
                          navigator.clipboard.writeText(window.location.href).catch(() => {});
                        }
                        toast({ title: 'Job link copied.' });
                      }}
                    >
                      <Icon name="integrations" size={15} />
                      <span>Share</span>
                    </Button>
                    {isAdmin && (
                      <>
                        <Link href={`/startup/hiring/jobs/new?jobId=${job.id}`} className="fm-btn fm-btn--ghost">
                          <Icon name="edit" size={15} />
                          <span>Edit job</span>
                        </Link>
                        {job.status === 'open' ? (
                          <Button variant="ghost" loading={busyAction} onClick={() => handleLifecycle('pause')}>
                            Pause
                          </Button>
                        ) : job.status === 'paused' || job.status === 'draft' ? (
                          <Button variant="dark" loading={busyAction} onClick={() => handleLifecycle('publish')}>
                            {job.status === 'paused' ? 'Resume' : 'Publish'}
                          </Button>
                        ) : null}
                      </>
                    )}
                  </>
                }
              />

              {/* Hero row (2:1) */}
              <div className="fm-row">
                <Card variant="hero" style={{ flex: '2 1 520px', minWidth: 0 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                    <Badge variant={jobBadgeVariant(job.status)}>
                      {(JOB_STATUS_LABELS as Record<string, string>)[job.status] || job.status}
                    </Badge>
                    {job.blind_review_enabled && <Badge variant="soft">Blind review on</Badge>}
                  </div>
                  <div className="fm-display" style={{ fontSize: 26, fontWeight: 800, marginTop: 10 }}>
                    {job.title}
                  </div>
                  <p style={{ fontSize: 13, opacity: 0.88, margin: '6px 0 0', lineHeight: 1.5 }}>
                    {org.name} · {job.location || labelFor(WORK_MODE_OPTIONS, job.work_mode)} ·{' '}
                    {labelFor(EMPLOYMENT_TYPE_OPTIONS, job.employment_type)}
                  </p>
                </Card>

                <Card variant="lg" style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12 }}>
                  <div className="fm-eyebrow">Role metrics</div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                    <span className="fm-muted">Total applicants</span>
                    <strong>{jobAnalytics ? jobAnalytics.applicants : applicantsPage.total}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                    <span className="fm-muted">Avg time to hire</span>
                    <strong>
                      {jobAnalytics?.avg_time_to_hire_days != null ? `${jobAnalytics.avg_time_to_hire_days} days` : '—'}
                    </strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                    <span className="fm-muted">Time to first interview</span>
                    <strong>
                      {jobAnalytics?.avg_time_to_first_interview_days != null
                        ? `${jobAnalytics.avg_time_to_first_interview_days} days`
                        : '—'}
                    </strong>
                  </div>
                </Card>
              </div>

              <Card variant="lg">
                <div style={{ marginBottom: 16 }}>
                  <FilterChips
                    ariaLabel="Job sections"
                    value={tab}
                    onChange={(v) => setTab(v as typeof tab)}
                    options={[
                      { value: 'Pipeline', label: 'Pipeline', count: isReviewer ? applicantsPage.items.length : undefined },
                      { value: 'Applicants', label: 'Applicants', count: isReviewer ? applicantsPage.items.length : undefined },
                      { value: 'Job post', label: 'Job post' },
                      { value: 'Insights', label: 'Insights' },
                    ]}
                  />
                </div>

                {tab === 'Pipeline' ? (
                  !isReviewer ? (
                    <EmptyState
                      icon="candidates"
                      title="Restricted"
                      description="Viewers cannot access the applicant pipeline."
                    />
                  ) : (
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fill, minmax(215px, 1fr))',
                        gap: 'var(--fm-gap)',
                        alignItems: 'start',
                      }}
                    >
                      {PIPELINE_STAGES.map((st) => {
                        const stageItems = applicantsPage.items.filter((a) => a.stage === st);
                        return (
                          <div
                            key={st}
                            style={{
                              background: 'var(--fm-bg)',
                              borderRadius: 'var(--fm-r-md)',
                              padding: 12,
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 10,
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                              <span style={{ fontWeight: 700, fontSize: 13 }}>
                                {(STAGE_LABELS as Record<string, string>)[st] || st}
                              </span>
                              <Badge variant="neutral">{stageItems.length}</Badge>
                            </div>

                            {stageItems.length === 0 ? (
                              <div className="fm-muted" style={{ fontSize: 12, padding: '8px 2px' }}>
                                No candidates here yet.
                              </div>
                            ) : (
                              stageItems.map((a) => {
                                const displayName = a.is_blind ? a.label : a.profile?.full_name || a.label;
                                return (
                                  <div
                                    key={a.id}
                                    style={{
                                      background: 'var(--fm-surface)',
                                      border: '1px solid var(--fm-border)',
                                      borderRadius: 'var(--fm-r-sm)',
                                      padding: 12,
                                    }}
                                  >
                                    <Link
                                      href={`/startup/hiring/${job.id}/applicants/${a.id}`}
                                      style={{ fontWeight: 700, fontSize: 13, color: 'inherit', textDecoration: 'none' }}
                                    >
                                      {displayName}
                                    </Link>
                                    {a.profile?.headline && (
                                      <div className="fm-muted" style={{ fontSize: 12, marginTop: 3 }}>
                                        {a.profile.headline}
                                      </div>
                                    )}
                                    <div className="fm-muted" style={{ fontSize: 11, marginTop: 6 }}>
                                      {formatDate(a.created_at)} · {a.source}
                                    </div>
                                    {REVIEWER_MOVE_STAGES.includes(a.stage) && (
                                      <select
                                        value={a.stage}
                                        aria-label={`Stage for ${displayName}`}
                                        onChange={(e) => handleStageChange(a, e.target.value)}
                                        style={{
                                          marginTop: 8,
                                          width: '100%',
                                          minHeight: 32,
                                          padding: '0 8px',
                                          borderRadius: 'var(--fm-r-sm)',
                                          border: '1px solid var(--fm-border)',
                                          background: 'var(--fm-surface)',
                                          fontSize: 12,
                                        }}
                                      >
                                        {REVIEWER_MOVE_STAGES.map((opt) => (
                                          <option key={opt} value={opt}>
                                            {(STAGE_LABELS as Record<string, string>)[opt] || opt}
                                          </option>
                                        ))}
                                      </select>
                                    )}
                                  </div>
                                );
                              })
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )
                ) : tab === 'Applicants' ? (
                  !isReviewer ? (
                    <EmptyState
                      icon="candidates"
                      title="Restricted"
                      description="Viewers cannot access applicant details."
                    />
                  ) : (
                    <>
                      {isAdmin && (
                        <div style={{ marginBottom: 14 }}>
                          <Switch
                            label="Blind review"
                            checked={Boolean(job.blind_review_enabled)}
                            onCheckedChange={handleToggleBlind}
                          />
                        </div>
                      )}

                      {applicantsPage.items.length === 0 ? (
                        <EmptyState
                          icon="candidates"
                          title="No applicants yet"
                          description="Applications submitted to this job will appear here."
                        />
                      ) : (
                        <div className="fm-list">
                          {applicantsPage.items.map((a) => {
                            const displayName = a.is_blind ? a.label : a.profile?.full_name || a.label;
                            return (
                              <div key={a.id} className="fm-list-row" style={{ padding: '14px 0' }}>
                                <div className="fm-list-row__left">
                                  <Avatar name={displayName} size={38} />
                                  <div style={{ minWidth: 0 }}>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                                      <Link
                                        href={`/startup/hiring/${job.id}/applicants/${a.id}`}
                                        style={{ fontWeight: 700, fontSize: 14, color: 'inherit', textDecoration: 'none' }}
                                      >
                                        {displayName}
                                      </Link>
                                      <Badge variant={stageBadgeVariant(a.stage)}>
                                        {(STAGE_LABELS as Record<string, string>)[a.stage] || a.stage}
                                      </Badge>
                                    </div>
                                    <div className="fm-muted" style={{ fontSize: 12, marginTop: 3 }}>
                                      {[
                                        a.profile?.headline,
                                        a.profile?.location,
                                        a.experience_years ? `${a.experience_years} yrs` : null,
                                        `Applied ${formatDate(a.created_at)}`,
                                      ]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </div>
                                  </div>
                                </div>
                                <div className="fm-list-row__right">
                                  <Link
                                    href={`/startup/hiring/${job.id}/applicants/${a.id}`}
                                    className="fm-btn fm-btn--sm-outline"
                                  >
                                    View
                                  </Link>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )
                ) : tab === 'Job post' ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                      <div>
                        <div className="fm-display" style={{ fontSize: 22, fontWeight: 700 }}>{job.title}</div>
                        <div className="fm-muted" style={{ fontSize: 13, marginTop: 4 }}>
                          {org.name} · {job.location || labelFor(WORK_MODE_OPTIONS, job.work_mode)} ·{' '}
                          {labelFor(EMPLOYMENT_TYPE_OPTIONS, job.employment_type)}
                        </div>
                      </div>
                      {isAdmin && (
                        <Link href={`/startup/hiring/jobs/new?jobId=${job.id}`} className="fm-btn fm-btn--sm-outline">
                          <Icon name="edit" size={14} />
                          <span>Edit</span>
                        </Link>
                      )}
                    </div>

                    {job.description && (
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 14 }}>About this role</div>
                        <p className="fm-muted" style={{ fontSize: 14, margin: '6px 0 0', whiteSpace: 'pre-line', lineHeight: 1.55 }}>
                          {job.description}
                        </p>
                      </div>
                    )}

                    {job.requirements && (
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 14 }}>Requirements</div>
                        <p className="fm-muted" style={{ fontSize: 14, margin: '6px 0 0', whiteSpace: 'pre-line', lineHeight: 1.55 }}>
                          {job.requirements}
                        </p>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="fm-row">
                    <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                      <StatCard
                        icon="candidates"
                        label="Total applicants"
                        value={jobAnalytics ? jobAnalytics.applicants : 0}
                        hint="Across all stages for this role"
                      />
                    </div>
                    <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                      <StatCard
                        icon="runway"
                        label="Average time to hire"
                        value={
                          jobAnalytics?.avg_time_to_hire_days != null
                            ? `${jobAnalytics.avg_time_to_hire_days} days`
                            : undefined
                        }
                        hint="Calculated from completed hires"
                      />
                    </div>
                    <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                      <StatCard
                        icon="calendar"
                        label="Time to first interview"
                        value={
                          jobAnalytics?.avg_time_to_first_interview_days != null
                            ? `${jobAnalytics.avg_time_to_first_interview_days} days`
                            : undefined
                        }
                        hint="From application to first interview"
                      />
                    </div>
                  </div>
                )}
              </Card>
            </>
          ) : null}

          {/* Reject candidate modal */}
          <Modal
            open={Boolean(rejectTarget)}
            onOpenChange={(open) => {
              if (!open) setRejectTarget(null);
            }}
            title="Reject candidate"
            description="Select a reason to record with this decision."
            footer={
              <>
                <Button variant="ghost" onClick={() => setRejectTarget(null)}>
                  Cancel
                </Button>
                <Button
                  variant="dark"
                  loading={rejectSaving}
                  disabled={rejectReason === 'other' && !rejectDetail.trim()}
                  onClick={handleConfirmReject}
                >
                  {rejectSaving ? 'Saving…' : 'Confirm rejection'}
                </Button>
              </>
            }
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label htmlFor="fm-reject-reason" style={{ display: 'block', fontSize: 13, fontWeight: 600 }}>
                  Reason
                </label>
                <select
                  id="fm-reject-reason"
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  style={{
                    width: '100%',
                    minHeight: 42,
                    padding: '0 12px',
                    borderRadius: 'var(--fm-r-sm)',
                    border: '1px solid var(--fm-border)',
                    background: 'var(--fm-surface)',
                    fontSize: 14,
                    marginTop: 6,
                  }}
                >
                  {REJECTION_REASONS.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>

              {rejectReason === 'other' && (
                <div>
                  <label htmlFor="fm-reject-detail" style={{ display: 'block', fontSize: 13, fontWeight: 600 }}>
                    Detail
                  </label>
                  <textarea
                    id="fm-reject-detail"
                    rows={3}
                    value={rejectDetail}
                    onChange={(e) => setRejectDetail(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '10px 12px',
                      borderRadius: 'var(--fm-r-sm)',
                      border: '1px solid var(--fm-border)',
                      fontSize: 14,
                      marginTop: 6,
                    }}
                  />
                </div>
              )}
            </div>
          </Modal>
        </div>
      )}
    </AppShell>
  );
}

export default function StartupJobDetailPage({ jobId }: { jobId: string }) {
  return (
    <ToastProvider>
      <JobDetailContent jobId={jobId} />
    </ToastProvider>
  );
}
