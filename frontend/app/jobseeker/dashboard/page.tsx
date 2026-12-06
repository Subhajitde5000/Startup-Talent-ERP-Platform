'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  ChecklistRow,
  EmptyState,
  Icon,
  Modal,
  PageHeader,
  ProgressRing,
  Skeleton,
  SkeletonCard,
  SkeletonRow,
  SkeletonStat,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import {
  api,
  useCareerResource,
  jobView,
  applicationView,
  dateLabel,
  errorLabel,
} from '@/components/career-data';
import type { MarketplaceJob, UserMeRead } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { DashboardSkeletonContent } from './loading';

// Every number on this page comes from the API. Data the platform does not
// track yet (profile views, percentile ranks, portfolio verification,
// "new postings today") is hidden rather than invented.
const ACTIVE_STAGES = ['applied', 'review', 'shortlisted', 'interview', 'offered'] as const;
const FORMAT_LABELS: Record<string, string> = {
  video: 'Video call',
  phone: 'Phone call',
  onsite: 'On-site',
  async: 'Async',
};
const INTERVIEW_STATUS: Record<string, { label: string; variant: 'soft' | 'warn' | 'neutral' }> = {
  confirmed: { label: 'Confirmed', variant: 'soft' },
  scheduled: { label: 'Awaiting confirmation', variant: 'warn' },
};

interface InterviewItem {
  id: string;
  company_name: string;
  job_title: string;
  round_name?: string | null;
  scheduled_at?: string | null;
  duration_min?: number | null;
  format?: string | null;
  location?: string | null;
  status?: string | null;
}

function interviewWhen(interview: InterviewItem): string {
  if (!interview.scheduled_at) return 'Time not set';
  const start = new Date(interview.scheduled_at);
  if (Number.isNaN(start.getTime())) return 'Time not set';
  const end = new Date(start.getTime() + (interview.duration_min || 0) * 60000);
  const day = start.toLocaleDateString('en-IN', { weekday: 'short', month: 'short', day: 'numeric' });
  const time = (d: Date) => d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  return interview.duration_min ? `${day} · ${time(start)} – ${time(end)}` : `${day} · ${time(start)}`;
}

function equityLabel(job: MarketplaceJob): string | null {
  const lo = job.equity_min_pct;
  const hi = job.equity_max_pct;
  if (lo == null && hi == null) return null;
  if (lo != null && hi != null && Number(lo) !== Number(hi)) return `${Number(lo)}–${Number(hi)}%`;
  return `${Number(lo ?? hi)}%`;
}

function SectionError({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  return (
    <Banner
      action={
        <Button variant="light" className="fm-btn--sm" onClick={onRetry}>
          Retry
        </Button>
      }
    >
      <strong>Could not load section:</strong> {errorLabel(error)}
    </Banner>
  );
}

function JobSeekerDashboardContent() {
  const { user } = useAuth() as { user: UserMeRead | null };
  const { toast: notify } = useToast();
  const [prepOpen, setPrepOpen] = useState(false);
  const [prepTarget, setPrepTarget] = useState<InterviewItem | null>(null);
  const [checkedPrep, setCheckedPrep] = useState<Record<string, boolean>>({});
  const [savingId, setSavingId] = useState('');

  const upcoming = useCareerResource('dash:interviews:upcoming', (signal) =>
    api.interviews.mine({ window: 'upcoming', limit: 5 }, signal)
  );
  // One count per active stage (limit 1) so the total is exact, not a page sum.
  const activeCounts = useCareerResource('dash:applications:counts', (signal) =>
    Promise.all(
      ACTIVE_STAGES.map((stage) => api.careers.applications({ stage, limit: 1 }, signal).then((p) => p.total))
    ).then((totals) => totals.reduce((a, b) => a + b, 0))
  );
  const recentApps = useCareerResource('dash:applications:recent', (signal) =>
    api.careers.applications({ limit: 20 }, signal)
  );
  const saved = useCareerResource('dash:saved', (signal) => api.savedJobs.list({ limit: 100 }, signal));
  const openRoles = useCareerResource('dash:open-roles', (signal) =>
    api.careers.jobs({ sort: 'newest', limit: 3 }, true, signal)
  );
  const readiness = useCareerResource('dash:readiness', (signal) => api.users.readiness(signal));
  const resumes = useCareerResource('dash:resumes', (signal) =>
    api.resumes.list({ sort: 'updated_at', order: 'desc', limit: 20 }, signal)
  );

  const nextInterview = (upcoming.data?.items?.[0] as InterviewItem | undefined) || null;
  const upcomingTotal = upcoming.data?.total ?? 0;
  const savedIds = new Set((saved.data?.items || []).map((s) => s.job_id));
  const activeApps = (recentApps.data?.items || [])
    .filter((a) => (ACTIVE_STAGES as readonly string[]).includes(a.stage))
    .slice(0, 3)
    .map(applicationView);
  const roles = (openRoles.data?.items || []).map((j) => ({ raw: j, view: jobView(j) }));
  const resumeItems = resumes.data?.items || [];
  const primaryResume = resumeItems.find((r) => r.is_default) || resumeItems[0] || null;
  const firstName = (user?.display_name || '').trim().split(/\s+/)[0];

  const subtitle = upcoming.loading
    ? 'Here is where your job search stands today.'
    : upcomingTotal > 0
      ? `You have ${upcomingTotal} upcoming interview${upcomingTotal === 1 ? '' : 's'}.`
      : 'No interviews scheduled yet — keep applying to open roles.';

  const toggleSave = async (jobId: string) => {
    if (savingId) return;
    setSavingId(jobId);
    const wasSaved = savedIds.has(jobId);
    try {
      if (wasSaved) await api.savedJobs.delete(jobId);
      else await api.savedJobs.create({ job_id: jobId });
      notify({
        title: wasSaved ? 'Removed from saved roles.' : 'Saved to your bookmarks.',
      });
      saved.reload();
    } catch (error) {
      notify({ title: errorLabel(error), variant: 'warn' });
    } finally {
      setSavingId('');
    }
  };

  const prepItems = prepTarget
    ? [
        `Review ${prepTarget.company_name}'s product and the ${prepTarget.job_title} job description`,
        'Prepare 2 deep-dive examples explaining your decisions and tradeoffs',
        'Prepare STAR stories for cross-functional collaboration and conflict',
        'Check your camera, audio and screen sharing before the call',
      ]
    : [];

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      <div className="space-y-6">
        <PageHeader
          title={firstName ? `Welcome back, ${firstName}` : 'Welcome back'}
          subtitle={subtitle}
          actions={
            <>
              <Link href="/jobseeker/practice" className="fm-btn fm-btn--light">
                <Icon name="practice" size={16} />
                Practice interview
              </Link>
              <Link href="/jobseeker/jobs" className="fm-btn fm-btn--primary" style={{ color: '#fff' }}>
                <Icon name="search" size={16} />
                Explore jobs
              </Link>
            </>
          }
        />

        {/* Top KPI StatCard row */}
        <section aria-label="Job search summary" className="fm-row">
          <div style={{ flex: '1 1 220px', minWidth: 0 }}>
            {activeCounts.loading ? (
              <SkeletonStat />
            ) : (
              <StatCard
                icon="hiring"
                label="Active applications"
                value={activeCounts.error ? '—' : activeCounts.data ?? 0}
                hint={
                  activeCounts.error
                    ? 'Could not load'
                    : upcoming.data
                      ? `${upcomingTotal} interview${upcomingTotal === 1 ? '' : 's'} scheduled`
                      : undefined
                }
                actionLabel={activeCounts.error ? 'Retry' : 'View all'}
                actionHref={activeCounts.error ? undefined : '/jobseeker/applications'}
                onAction={activeCounts.error ? activeCounts.reload : undefined}
              />
            )}
          </div>

          <div style={{ flex: '1 1 220px', minWidth: 0 }}>
            {upcoming.loading ? (
              <SkeletonStat />
            ) : (
              <StatCard
                icon="calendar"
                label="Upcoming interviews"
                value={upcoming.error ? '—' : upcomingTotal}
                hint={
                  upcoming.error
                    ? 'Could not load'
                    : nextInterview
                      ? interviewWhen(nextInterview)
                      : upcoming.data
                        ? 'None scheduled'
                        : undefined
                }
                actionLabel={upcoming.error ? 'Retry' : 'Schedule'}
                actionHref={upcoming.error ? undefined : '/jobseeker/interviews'}
                onAction={upcoming.error ? upcoming.reload : undefined}
              />
            )}
          </div>

          <div style={{ flex: '1 1 220px', minWidth: 0 }}>
            {saved.loading ? (
              <SkeletonStat />
            ) : (
              <StatCard
                icon="shortlist"
                label="Saved job roles"
                value={saved.error ? '—' : saved.data?.total ?? 0}
                hint={saved.error ? 'Could not load' : 'Bookmarked roles'}
                actionLabel={saved.error ? 'Retry' : 'Saved jobs'}
                actionHref={saved.error ? undefined : '/jobseeker/saved'}
                onAction={saved.error ? saved.reload : undefined}
              />
            )}
          </div>
        </section>

        {/* Main 2-column Bento layout */}
        <div className="fm-row" style={{ alignItems: 'flex-start' }}>
          <div style={{ flex: '2 1 540px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
            {/* Next upcoming interview */}
            <Card variant={nextInterview ? 'hero' : 'default'}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Icon name="calendar" size={18} />
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                    Next upcoming interview
                  </h2>
                </div>
                {nextInterview?.status && INTERVIEW_STATUS[nextInterview.status] && (
                  <Badge variant={INTERVIEW_STATUS[nextInterview.status].variant}>
                    {INTERVIEW_STATUS[nextInterview.status].label}
                  </Badge>
                )}
              </div>

              {upcoming.loading ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <Skeleton height={20} width="60%" />
                  <Skeleton height={14} width="45%" />
                  <div style={{ display: 'flex', gap: 8, marginTop: 6 }}>
                    <Skeleton height={34} width={140} style={{ borderRadius: 10 }} />
                    <Skeleton height={34} width={115} style={{ borderRadius: 10 }} />
                  </div>
                </div>
              ) : upcoming.error ? (
                <SectionError error={upcoming.error} onRetry={upcoming.reload} />
              ) : !nextInterview ? (
                <EmptyState
                  icon="calendar"
                  title="No upcoming interviews"
                  description="When an employer schedules an interview on one of your applications, it appears here."
                  actionLabel="Explore open roles"
                  actionHref="/jobseeker/jobs"
                />
              ) : (
                <div
                  style={{
                    borderRadius: 'var(--fm-r-md)',
                    background: 'var(--fm-surface)',
                    border: '1px solid var(--fm-border)',
                    padding: 16,
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                  }}
                >
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 15, color: 'var(--fm-ink)' }}>
                      {nextInterview.company_name} · {nextInterview.job_title}
                    </div>
                    {nextInterview.round_name && (
                      <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                        {nextInterview.round_name}
                      </p>
                    )}
                    <div
                      style={{
                        marginTop: 10,
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        gap: 10,
                        fontSize: 12,
                        color: 'var(--fm-ink)',
                      }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, color: 'var(--fm-green-deep)' }}>
                        <Icon name="calendar" size={14} />
                        {interviewWhen(nextInterview)}
                      </span>
                      <span>·</span>
                      <span>
                        {(nextInterview.format && FORMAT_LABELS[nextInterview.format]) || nextInterview.format || 'Interview'}
                        {nextInterview.location ? ` (${nextInterview.location})` : ''}
                      </span>
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <Link href="/jobseeker/practice/new" className="fm-btn fm-btn--light fm-btn--sm" style={{ color: 'var(--fm-green-deep)' }}>
                      <Icon name="practice" size={14} />
                      AI Mock Practice
                    </Link>
                    <Button
                      variant="light"
                      className="fm-btn--sm"
                      onClick={() => {
                        setPrepTarget(nextInterview);
                        setCheckedPrep({});
                        setPrepOpen(true);
                      }}
                    >
                      Prep checklist
                    </Button>
                  </div>
                </div>
              )}
            </Card>

            {/* Open roles */}
            <Card>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Icon name="hiring" size={18} />
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                    Open roles
                  </h2>
                </div>
                <Link href="/jobseeker/jobs" className="fm-btn fm-btn--ghost fm-btn--sm">
                  Browse all roles
                  <Icon name="next" size={14} />
                </Link>
              </div>

              {openRoles.loading ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <SkeletonCard />
                  <SkeletonCard />
                </div>
              ) : openRoles.error ? (
                <SectionError error={openRoles.error} onRetry={openRoles.reload} />
              ) : roles.length === 0 ? (
                <EmptyState
                  icon="search"
                  title="No open roles right now"
                  description="New postings from startups and employers will show up here."
                  actionLabel="Explore startups"
                  actionHref="/jobseeker/startups"
                />
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {roles.map(({ raw, view: j }) => {
                    const equity = equityLabel(raw);
                    const isSaved = savedIds.has(j.id);
                    return (
                      <article
                        key={j.id}
                        style={{
                          borderRadius: 'var(--fm-r-md)',
                          border: '1px solid var(--fm-border)',
                          background: 'var(--fm-surface)',
                          padding: 16,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                          <span
                            aria-hidden="true"
                            style={{
                              width: 44,
                              height: 44,
                              borderRadius: 12,
                              background: 'var(--fm-track)',
                              border: '1px solid var(--fm-border)',
                              display: 'grid',
                              placeItems: 'center',
                              fontWeight: 700,
                              fontSize: 16,
                              color: 'var(--fm-ink)',
                              flexShrink: 0,
                            }}
                          >
                            {j.logo}
                          </span>
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <Link
                              href={`/jobseeker/jobs/${j.id}`}
                              style={{
                                fontSize: 15,
                                fontWeight: 700,
                                color: 'var(--fm-ink)',
                                textDecoration: 'none',
                              }}
                            >
                              {j.title}
                            </Link>
                            <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                              {[j.company.name, j.loc, j.stage].filter(Boolean).join(' · ')}
                            </p>

                            <div
                              style={{
                                marginTop: 12,
                                paddingTop: 10,
                                borderTop: '1px solid var(--fm-border)',
                                display: 'flex',
                                flexWrap: 'wrap',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 10,
                              }}
                            >
                              <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-ink)' }}>
                                {j.salary}
                                {equity && (
                                  <span style={{ fontWeight: 400, color: 'var(--fm-muted)' }}>
                                    {' '}
                                    · Equity {equity}
                                  </span>
                                )}
                              </span>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <Button
                                  variant="light"
                                  className="fm-btn--sm"
                                  onClick={() => toggleSave(j.id)}
                                  disabled={savingId === j.id || saved.loading}
                                >
                                  <Icon name="shortlist" size={14} />
                                  {isSaved ? 'Saved' : 'Save'}
                                </Button>
                                {raw.own_application_id ? (
                                  <Link
                                    href={`/jobseeker/applications/${raw.own_application_id}`}
                                    className="fm-btn fm-btn--light fm-btn--sm"
                                  >
                                    View application
                                  </Link>
                                ) : raw.can_apply ? (
                                  <Link
                                    href={`/jobseeker/jobs/${j.id}/apply`}
                                    className="fm-btn fm-btn--primary fm-btn--sm"
                                  >
                                    Apply now
                                  </Link>
                                ) : (
                                  <Badge variant="neutral">Not accepting applications</Badge>
                                )}
                              </div>
                            </div>
                          </div>
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </Card>

            {/* Active applications */}
            <Card>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <Icon name="hiring" size={18} />
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                    Active applications
                  </h2>
                </div>
                <Link href="/jobseeker/applications" className="fm-btn fm-btn--ghost fm-btn--sm">
                  View all applications
                  <Icon name="next" size={14} />
                </Link>
              </div>

              {recentApps.loading ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <SkeletonRow />
                  <SkeletonRow />
                </div>
              ) : recentApps.error ? (
                <SectionError error={recentApps.error} onRetry={recentApps.reload} />
              ) : activeApps.length === 0 ? (
                <EmptyState
                  icon="hiring"
                  title="No active applications"
                  description="Applications you submit and that are still in progress appear here."
                  actionLabel="Browse open roles"
                  actionHref="/jobseeker/jobs"
                />
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {activeApps.map((app) => {
                    const badgeVariant =
                      app.stageKey === 'interview' || app.stageKey === 'offered'
                        ? 'soft'
                        : app.stageKey === 'shortlisted'
                          ? 'warn'
                          : 'neutral';
                    return (
                      <div
                        key={app.id}
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 12,
                          borderRadius: 'var(--fm-r-md)',
                          border: '1px solid var(--fm-border)',
                          padding: 12,
                          background: 'var(--fm-surface)',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                          <span
                            aria-hidden="true"
                            style={{
                              width: 36,
                              height: 36,
                              borderRadius: 10,
                              background: 'var(--fm-track)',
                              border: '1px solid var(--fm-border)',
                              display: 'grid',
                              placeItems: 'center',
                              fontWeight: 700,
                              fontSize: 13,
                              color: 'var(--fm-ink)',
                              flexShrink: 0,
                            }}
                          >
                            {app.logo}
                          </span>
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--fm-ink)' }}>
                              {app.title}
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                              {app.company} · {app.updated}
                            </div>
                          </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <Badge variant={badgeVariant}>{app.stage}</Badge>
                          <Link
                            href={`/jobseeker/applications/${app.id}`}
                            className="fm-btn fm-btn--ghost fm-btn--sm"
                          >
                            Details
                            <Icon name="chevronRight" size={14} />
                          </Link>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          </div>

          {/* Right Rail */}
          <aside style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
            {/* Candidate readiness */}
            <Card>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12 }}>
                <h2 className="fm-display" style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>
                  Candidate readiness
                </h2>
                <Icon name="readiness" size={18} />
              </div>

              {readiness.loading ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', justifyContent: 'center', padding: 10 }}>
                    <Skeleton height={136} width={136} style={{ borderRadius: '50%' }} />
                  </div>
                  <SkeletonRow />
                  <SkeletonRow />
                </div>
              ) : readiness.error ? (
                <SectionError error={readiness.error} onRetry={readiness.reload} />
              ) : readiness.data ? (
                <>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '6px 0 12px' }}>
                    <ProgressRing
                      value={readiness.data.overall_score}
                      label={`${readiness.data.overall_score}`}
                      sublabel="out of 100"
                      size={136}
                      strokeWidth={12}
                    />
                    <p style={{ margin: '10px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                      Profile {readiness.data.profile_complete}% complete
                    </p>
                  </div>
                  <div
                    style={{
                      borderTop: '1px solid var(--fm-border)',
                      paddingTop: 12,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                      fontSize: 13,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ color: 'var(--fm-muted)' }}>Resume ATS Optimization</span>
                      <strong style={{ color: 'var(--fm-ink)' }}>{readiness.data.resume_score}%</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ color: 'var(--fm-muted)' }}>Mock Interview Score</span>
                      <strong style={{ color: 'var(--fm-ink)' }}>{readiness.data.practice_score}%</strong>
                    </div>
                  </div>
                </>
              ) : null}

              <div style={{ marginTop: 14 }}>
                <Link href="/jobseeker/readiness" className="fm-btn fm-btn--ghost fm-btn--sm">
                  View detailed rubric report
                  <Icon name="next" size={14} />
                </Link>
              </div>
            </Card>

            {/* Primary resume */}
            <Card>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12 }}>
                <h2 className="fm-display" style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>
                  Primary resume
                </h2>
                <Icon name="documents" size={18} />
              </div>

              {resumes.loading ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <SkeletonRow />
                  <div style={{ display: 'flex', gap: 8 }}>
                    <Skeleton height={34} width={96} style={{ borderRadius: 10 }} />
                    <Skeleton height={34} width={110} style={{ borderRadius: 10 }} />
                  </div>
                </div>
              ) : resumes.error ? (
                <SectionError error={resumes.error} onRetry={resumes.reload} />
              ) : !primaryResume ? (
                <EmptyState
                  icon="documents"
                  title="No resume yet"
                  description="Build a resume to apply faster and run an ATS check."
                  actionLabel="Create resume"
                  actionHref="/jobseeker/resumes/new"
                />
              ) : (
                <>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 13, color: 'var(--fm-ink)' }}>
                      {primaryResume.title}
                      {primaryResume.is_default && !/\(primary\)/i.test(primaryResume.title) ? ' (Primary)' : ''}
                    </div>
                    <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                      Updated {dateLabel(primaryResume.updated_at)}
                      {primaryResume.ats_score != null ? ` · ATS Score ${primaryResume.ats_score}` : ' · No ATS scan yet'}
                    </p>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
                    <Link
                      href={`/jobseeker/resumes/${primaryResume.id}`}
                      className="fm-btn fm-btn--light fm-btn--sm"
                    >
                      <Icon name="edit" size={14} />
                      Edit resume
                    </Link>
                    <Link
                      href={`/jobseeker/resumes/${primaryResume.id}/ats`}
                      className="fm-btn fm-btn--light fm-btn--sm"
                    >
                      <Icon name="analytics" size={14} />
                      Run ATS scan
                    </Link>
                  </div>
                </>
              )}
            </Card>

            {/* AI Interview trainer */}
            <Card variant="soft">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                <Icon name="practice" size={18} />
                <h2 className="fm-display" style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>
                  AI Interview trainer
                </h2>
              </div>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)', lineHeight: 1.55 }}>
                Practice realistic behavioral and system design interview prompts with real-time feedback.
              </p>
              <div style={{ marginTop: 14 }}>
                <Link href="/jobseeker/practice/new" className="fm-btn fm-btn--primary fm-btn--sm">
                  Start 15-min practice session
                  <Icon name="next" size={14} />
                </Link>
              </div>
            </Card>
          </aside>
        </div>

        <Banner
          action={
            <Button
              variant="ghost"
              className="fm-btn--sm"
              onClick={() => notify({ title: 'Platform guidelines opened.' })}
            >
              Learn more
            </Button>
          }
        >
          Application status, interview schedules, and compensation details are provided directly by verified hiring teams.
        </Banner>

        {/* Preparation Modal */}
        <Modal
          open={prepOpen && Boolean(prepTarget)}
          onOpenChange={(open) => {
            setPrepOpen(open);
            if (!open) setPrepTarget(null);
          }}
          title="Interview prep checklist"
          description={prepTarget ? `Target: ${prepTarget.company_name} · ${prepTarget.job_title}` : undefined}
          footer={
            <>
              <Button variant="light" onClick={() => setPrepOpen(false)}>
                Close
              </Button>
              <Link href="/jobseeker/practice/new" className="fm-btn fm-btn--primary">
                Practice AI Mock
              </Link>
            </>
          }
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {prepItems.map((item) => (
              <ChecklistRow
                key={item}
                label={item}
                done={Boolean(checkedPrep[item])}
                onToggle={() => setCheckedPrep((prev) => ({ ...prev, [item]: !prev[item] }))}
              />
            ))}
          </div>
        </Modal>
      </div>
    </AppShell>
  );
}

export default function JobSeekerDashboardPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><DashboardSkeletonContent /></AppShell>}>
        <JobSeekerDashboardContent />
      </Suspense>
    </ToastProvider>
  );
}
