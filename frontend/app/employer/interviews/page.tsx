'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHeader,
  SkeletonRow,
  StatCard,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, ApiError, type OrganizationRead, type UserMeRead } from '@/lib/api/client';
import type { components } from '@/lib/api/schema';
import { useAuth } from '@/lib/auth-context';
import { jobError } from '@/components/employer-jobs-workspace';
import { FieldError, fieldErrorsFrom } from '@/components/async-state';
import { useCareerResource } from '@/components/career-data';
import { EmployerInterviewsSkeletonContent } from './loading';

type JobRead = components['schemas']['JobRead'];
type InterviewItem = Awaited<ReturnType<typeof api.interviews.list>>['items'][number];
type ApplicantItem = Awaited<ReturnType<typeof api.applicants.list>>['items'][number];
type MemberItem = Awaited<ReturnType<typeof api.organizations.members>>['items'][number];
type AuthUser = UserMeRead & {
  organizations?: Array<{ type?: string; membership_type?: string }>;
};

const LIVE = ['scheduled', 'confirmed'];

function formatLabel(format: string): string {
  return ({ video: 'Video', phone: 'Phone', onsite: 'On-site', async: 'Async' } as Record<string, string>)[format] || format;
}

function statusChip(status: string): string {
  return (
    (
      {
        scheduled: 'Scheduled',
        confirmed: 'Confirmed',
        completed: 'Completed',
        cancelled: 'Cancelled',
        no_show: 'No show',
        rescheduled: 'Rescheduled',
      } as Record<string, string>
    )[status] || status
  );
}

function statusBadgeVariant(status: string): 'soft' | 'warn' | 'neutral' {
  if (status === 'confirmed' || status === 'completed') return 'soft';
  if (status === 'scheduled' || status === 'rescheduled' || status === 'no_show') return 'warn';
  return 'neutral';
}

function whenLabel(iso: string) {
  const d = new Date(iso);
  return {
    date: d.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }),
    time: d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
  };
}

function toLocalInput(iso: string): string {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function tomorrow(): string {
  const d = new Date(Date.now() + 24 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function InterviewsInner({
  org,
  orgs,
  user,
  onSwitchOrg,
}: {
  org: OrganizationRead;
  orgs: OrganizationRead[];
  user: AuthUser | null;
  onSwitchOrg: (orgId: string) => void;
}) {
  const { toast } = useToast();
  const isViewer = org.my_role === 'viewer';
  const searchParams = useSearchParams();
  const qJobId = searchParams?.get('jobId') || '';
  const qAppId = searchParams?.get('applicationId') || '';

  const [activeTab, setActiveTab] = useState('Upcoming');

  const upcomingRes = useCareerResource(`interviews-upcoming:${org.id}`, (signal: AbortSignal) =>
    isViewer ? Promise.resolve(null) : api.interviews.list(org.id, { window: 'upcoming', limit: 50 }, signal),
  );
  const needsRes = useCareerResource(`interviews-needs:${org.id}`, (signal: AbortSignal) =>
    isViewer ? Promise.resolve(null) : api.interviews.list(org.id, { needs_feedback: true, limit: 50 }, signal),
  );
  const pastRes = useCareerResource(`interviews-past:${org.id}`, (signal: AbortSignal) =>
    isViewer ? Promise.resolve(null) : api.interviews.list(org.id, { window: 'past', limit: 50 }, signal),
  );
  const jobsRes = useCareerResource(`interview-schedule-jobs:${org.id}`, (signal: AbortSignal) =>
    isViewer ? Promise.resolve(null) : api.jobs.list(org.id, { limit: 100 }, signal),
  );
  const membersRes = useCareerResource(`interview-schedule-members:${org.id}`, (signal: AbortSignal) =>
    isViewer ? Promise.resolve(null) : api.organizations.members(org.id, { limit: 100, status: 'active' }, signal),
  );

  const reloadAll = () => {
    upcomingRes.reload();
    needsRes.reload();
    pastRes.reload();
  };

  const canLifecycle = (item: InterviewItem) => {
    if (['owner', 'admin'].includes(org.my_role ?? '')) return true;
    const job = ((jobsRes.data?.items || []) as JobRead[]).find((j) => j.id === item.job_id);
    return Boolean(job && user && (job as JobRead & { owner_id?: string }).owner_id === user.id);
  };

  // Schedule modal state
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [schedJob, setSchedJob] = useState('');
  const [schedApplication, setSchedApplication] = useState('');
  const [schedRound, setSchedRound] = useState('Technical Panel');
  const [schedFormat, setSchedFormat] = useState('video');
  const [schedDate, setSchedDate] = useState(tomorrow);
  const [schedTime, setSchedTime] = useState('14:30');
  const [schedPanelists, setSchedPanelists] = useState<string[]>([]);
  const [schedErrors, setSchedErrors] = useState<Record<string, string>>({});
  const [schedError, setSchedError] = useState('');
  const [schedBusy, setSchedBusy] = useState(false);
  const [applicants, setApplicants] = useState<{
    items: ApplicantItem[];
    loading: boolean;
    error: string;
  }>({ items: [], loading: false, error: '' });

  const openJobs = ((jobsRes.data?.items || []) as JobRead[]).filter((j) => j.status === 'open');

  useEffect(() => {
    if (qJobId) {
      setSchedJob(qJobId);
      if (qAppId) setSchedApplication(qAppId);
      setShowScheduleModal(true);
    }
  }, [qJobId, qAppId]);

  useEffect(() => {
    if (!showScheduleModal || !schedJob) {
      setApplicants({ items: [], loading: false, error: '' });
      setSchedApplication('');
      return undefined;
    }
    const controller = new AbortController();
    setApplicants({ items: [], loading: true, error: '' });
    api.applicants
      .list(org.id, schedJob, { limit: 100 }, controller.signal)
      .then((page) => {
        if (!controller.signal.aborted) {
          setApplicants({ items: page.items, loading: false, error: '' });
          setSchedApplication((prev) => {
            if (prev && page.items.some((a) => a.id === prev)) return prev;
            if (qAppId && page.items.some((a) => a.id === qAppId)) return qAppId;
            return page.items[0]?.id || '';
          });
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setApplicants({
            items: [],
            loading: false,
            error: error instanceof ApiError ? error.message : 'Could not load applicants.',
          });
        }
      });
    return () => controller.abort();
  }, [showScheduleModal, schedJob, org.id, qAppId]);

  // Feedback modal state
  const [feedbackItem, setFeedbackItem] = useState<InterviewItem | null>(null);
  const [fbRecommendation, setFbRecommendation] = useState('yes');
  const [fbSummary, setFbSummary] = useState('');
  const [fbErrors, setFbErrors] = useState<Record<string, string>>({});
  const [fbError, setFbError] = useState('');
  const [fbBusy, setFbBusy] = useState(false);

  // Reschedule modal state
  const [rescheduleItem, setRescheduleItem] = useState<InterviewItem | null>(null);
  const [rescheduleWhen, setRescheduleWhen] = useState('');
  const [rescheduleError, setRescheduleError] = useState('');
  const [rescheduleErrors, setRescheduleErrors] = useState<Record<string, string>>({});
  const [rescheduleBusy, setRescheduleBusy] = useState(false);

  const openSchedule = () => {
    setSchedErrors({});
    setSchedError('');
    setShowScheduleModal(true);
  };

  const handleCreateInterview = async (e: React.FormEvent) => {
    e.preventDefault();
    setSchedErrors({});
    setSchedError('');
    if (!schedApplication) {
      setSchedError('Pick a job with at least one applicant to schedule against.');
      return;
    }
    if (schedPanelists.length === 0) {
      setSchedErrors({ interviewer_ids: 'Select at least one panelist.' });
      return;
    }
    setSchedBusy(true);
    try {
      const when = new Date(`${schedDate}T${schedTime}`);
      await api.interviews.schedule(org.id, schedJob, schedApplication, {
        round_name: schedRound,
        format: schedFormat as Parameters<typeof api.interviews.schedule>[3]['format'],
        scheduled_at: when.toISOString(),
        duration_min: 45,
        interviewer_ids: schedPanelists,
      });
      setShowScheduleModal(false);
      setSchedPanelists([]);
      toast({ title: 'Interview scheduled.' });
      reloadAll();
    } catch (error) {
      if (error instanceof ApiError && error.status === 422) {
        setSchedErrors(fieldErrorsFrom(error) as Record<string, string>);
      }
      setSchedError(
        error instanceof ApiError ? error.message : 'Could not schedule the interview. Please try again.',
      );
    } finally {
      setSchedBusy(false);
    }
  };

  const handleScorecardSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!feedbackItem) return;
    setFbErrors({});
    setFbError('');
    setFbBusy(true);
    try {
      await api.interviews.putFeedback(org.id, feedbackItem.id, {
        recommendation: fbRecommendation as Parameters<typeof api.interviews.putFeedback>[2]['recommendation'],
        summary: fbSummary,
      });
      setFeedbackItem(null);
      setFbSummary('');
      toast({ title: 'Scorecard submitted.' });
      reloadAll();
    } catch (error) {
      if (error instanceof ApiError && error.status === 422) setFbErrors(fieldErrorsFrom(error) as Record<string, string>);
      setFbError(
        error instanceof ApiError ? error.message : 'Could not submit the scorecard. Please try again.',
      );
    } finally {
      setFbBusy(false);
    }
  };

  const handleConfirmReschedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rescheduleItem) return;
    setRescheduleErrors({});
    setRescheduleError('');
    setRescheduleBusy(true);
    try {
      await api.interviews.patch(org.id, rescheduleItem.id, {
        scheduled_at: new Date(rescheduleWhen).toISOString(),
      });
      setRescheduleItem(null);
      toast({ title: 'Interview rescheduled. Panel responses were reset.' });
      reloadAll();
    } catch (error) {
      if (error instanceof ApiError && error.status === 422) setRescheduleErrors(fieldErrorsFrom(error) as Record<string, string>);
      setRescheduleError(
        error instanceof ApiError ? error.message : 'Could not reschedule. Please try again.',
      );
    } finally {
      setRescheduleBusy(false);
    }
  };

  const runLifecycle = async (item: InterviewItem, action: 'cancel' | 'complete', successMsg: string) => {
    try {
      if (action === 'cancel') await api.interviews.cancel(org.id, item.id, {});
      else await api.interviews.complete(org.id, item.id);
      toast({ title: successMsg });
      reloadAll();
    } catch (error) {
      toast({
        title: error instanceof ApiError ? error.message : 'The action failed. Please try again.',
        variant: 'warn',
      });
    }
  };

  const togglePanelist = (userId: string) =>
    setSchedPanelists((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId],
    );

  const upcoming: InterviewItem[] = upcomingRes.data?.items || [];
  const needs: InterviewItem[] = needsRes.data?.items || [];
  const past: InterviewItem[] = pastRes.data?.items || [];

  const weekStart = (() => {
    const d = new Date();
    const day = (d.getDay() + 6) % 7;
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - day);
    return d;
  })();
  const weekEnd = new Date(weekStart);
  weekEnd.setDate(weekEnd.getDate() + 7);
  const thisWeek = upcoming.filter((i) => {
    const t = new Date(i.scheduled_at);
    return t >= weekStart && t < weekEnd;
  });
  const awaitingConfirmation = upcoming.filter((i) => {
    const candidate = i.participants.find((p) => p.side === 'candidate');
    return candidate && candidate.response === null;
  }).length;

  const renderCard = (
    item: InterviewItem,
    { showFeedbackButton = false, showLifecycle = false }: { showFeedbackButton?: boolean; showLifecycle?: boolean },
  ) => {
    const { date, time } = whenLabel(item.scheduled_at);
    const panelists = item.participants
      .filter((p) => p.side === 'interviewer')
      .map((p) => p.display_name);

    return (
      <Card key={item.id}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, borderBottom: '1px solid var(--fm-border)', paddingBottom: 10 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 14, fontWeight: 700, color: 'var(--fm-ink)' }}>
                {date} · {time}
              </span>
              <Badge variant={statusBadgeVariant(item.status)}>{statusChip(item.status)}</Badge>
            </div>

            {item.meeting_url && LIVE.includes(item.status) && (
              <Button
                variant="primary"
                onClick={() => window.open(item.meeting_url!, '_blank', 'noopener,noreferrer')}
              >
                <Icon name="openElsewhere" size={16} />
                Join Room
              </Button>
            )}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <div>
              <h3 className="fm-card-title" style={{ margin: 0 }}>
                {item.candidate_label}
              </h3>
              <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                {item.job_title} · <strong style={{ color: 'var(--fm-ink)' }}>{item.round_name || 'Interview'}</strong>
              </p>
            </div>
            <Badge variant="neutral">
              {formatLabel(item.format)} · {item.duration_min} min
            </Badge>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, borderTop: '1px solid var(--fm-border)', paddingTop: 10, fontSize: 12, color: 'var(--fm-muted)' }}>
            <span>Panelists: {panelists.length > 0 ? panelists.join(', ') : 'None assigned'}</span>

            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              {showFeedbackButton && (
                <Button
                  variant="primary"
                  onClick={() => {
                    setFbErrors({});
                    setFbError('');
                    setFbSummary('');
                    setFeedbackItem(item);
                  }}
                >
                  Submit Scorecard
                </Button>
              )}
              {showLifecycle && LIVE.includes(item.status) && canLifecycle(item) && (
                <>
                  <Button
                    variant="sm"
                    onClick={() => {
                      setRescheduleErrors({});
                      setRescheduleError('');
                      setRescheduleWhen(toLocalInput(item.scheduled_at));
                      setRescheduleItem(item);
                    }}
                  >
                    Reschedule
                  </Button>
                  <Button
                    variant="sm"
                    onClick={() => runLifecycle(item, 'complete', 'Interview marked completed.')}
                  >
                    Mark completed
                  </Button>
                  <Button
                    variant="sm"
                    onClick={() => {
                      if (window.confirm('Cancel this interview? The panel and candidate will see it as cancelled.')) {
                        runLifecycle(item, 'cancel', 'Interview cancelled.');
                      }
                    }}
                  >
                    Cancel
                  </Button>
                </>
              )}
            </div>
          </div>
        </div>
      </Card>
    );
  };

  const renderList = (
    res: typeof upcomingRes,
    list: InterviewItem[],
    tabKey: 'Upcoming' | 'Needs feedback' | 'Past',
    opts: { showFeedbackButton?: boolean; showLifecycle?: boolean },
  ) => {
    if (res.loading && !res.data) {
      return (
        <Card>
          <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <span className="fm-sr-only" role="status">
              Loading…
            </span>
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </Card>
      );
    }
    if (res.error) {
      return (
        <Banner
          action={
            <Button variant="sm" onClick={res.reload}>
              Retry
            </Button>
          }
        >
          <strong>Could not load interviews.</strong>{' '}
          {res.error instanceof ApiError ? res.error.message : 'Could not load interviews.'}
        </Banner>
      );
    }
    if (list.length === 0) {
      return (
        <Card>
          <EmptyState
            icon="calendar"
            title={
              tabKey === 'Upcoming'
                ? 'No upcoming interviews'
                : tabKey === 'Needs feedback'
                  ? 'No scorecards pending'
                  : 'No past interviews'
            }
            description={
              tabKey === 'Upcoming'
                ? 'Scheduled and confirmed interviews for your open pipelines will appear here.'
                : tabKey === 'Needs feedback'
                  ? 'When a panel interview you sat on is completed, your scorecard will appear here.'
                  : 'Completed and cancelled interviews will appear here.'
            }
            actionLabel="Schedule Interview"
            onAction={openSchedule}
          />
        </Card>
      );
    }
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {list.map((item) => renderCard(item, opts))}
      </div>
    );
  };

  if (isViewer) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[{ label: 'Employer', href: '/employer/dashboard' }, { label: 'Interviews' }]}
          title="Interview Management"
          subtitle={`${org.name} · Interview schedules`}
        />
        <Banner>Viewers cannot access interview schedules.</Banner>
      </div>
    );
  }

  return (
    <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Employer', href: '/employer/dashboard' },
          { label: 'Interviews' },
        ]}
        title="Interview Management"
        subtitle={`${org.name} · Track interview schedules, submit scorecards, and keep hiring panels synchronized.`}
        actions={
          <>
            {orgs.length > 1 && (
              <select
                aria-label="Switch organization"
                value={org.id}
                onChange={(e) => onSwitchOrg(e.target.value)}
                className="fm-input"
                style={{ width: 'auto', minHeight: 44 }}
              >
                {orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            )}
            <Button variant="primary" onClick={openSchedule}>
              <Icon name="add" size={16} />
              Schedule interview
            </Button>
          </>
        }
      />

      {/* 3 Weekly Metrics Stat Cards */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <StatCard
          className="fm-stat-flex"
          label="Interviews This Week"
          value={thisWeek.length}
          icon="calendar"
          hint="Scheduled in the current week"
        />
        <StatCard
          className="fm-stat-flex"
          label="Awaiting Confirmation"
          value={awaitingConfirmation}
          icon="runway"
          hint="Candidate response pending"
        />
        <StatCard
          className="fm-stat-flex"
          label="Scorecards Pending"
          value={needsRes.data ? needsRes.data.total : null}
          icon="deliverables"
          hint="Submit within 24 hours of completion"
        />
      </div>

      {/* Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={setActiveTab}
        items={[
          {
            value: 'Upcoming',
            label: 'Upcoming',
            content: (
              <div style={{ marginTop: 12 }}>
                {renderList(upcomingRes, upcoming, 'Upcoming', { showLifecycle: true })}
              </div>
            ),
          },
          {
            value: 'Needs feedback',
            label: `Needs Feedback (${needsRes.data?.total ?? '…'})`,
            content: (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 12 }}>
                <Banner>
                  <strong>Prompt Feedback Policy.</strong> Please submit your scorecard within 24 hours of completing the interview to ensure fair and timely communication with candidates.
                </Banner>
                {renderList(needsRes, needs, 'Needs feedback', { showFeedbackButton: true })}
              </div>
            ),
          },
          {
            value: 'Past',
            label: 'Past',
            content: (
              <div style={{ marginTop: 12 }}>
                {renderList(pastRes, past, 'Past', {})}
              </div>
            ),
          },
          {
            value: 'Calendar View',
            label: 'Calendar View',
            content: (
              <Card style={{ marginTop: 12 }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, borderBottom: '1px solid var(--fm-border)', paddingBottom: 10, fontSize: 13 }}>
                    <strong style={{ color: 'var(--fm-ink)' }}>
                      Week of {weekStart.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })} –{' '}
                      {new Date(weekEnd.getTime() - 1).toLocaleDateString('en-IN', {
                        day: '2-digit',
                        month: 'short',
                        year: 'numeric',
                      })}
                    </strong>
                    <span style={{ color: 'var(--fm-muted)' }}>Local timezone</span>
                  </div>

                  {upcomingRes.loading && !upcomingRes.data ? (
                    <SkeletonRow />
                  ) : upcomingRes.error ? (
                    <Banner
                      action={
                        <Button variant="sm" onClick={upcomingRes.reload}>
                          Retry
                        </Button>
                      }
                    >
                      {upcomingRes.error instanceof ApiError
                        ? upcomingRes.error.message
                        : 'Could not load interviews.'}
                    </Banner>
                  ) : (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                      {Array.from({ length: 5 }, (_, idx) => {
                        const day = new Date(weekStart);
                        day.setDate(weekStart.getDate() + idx);
                        const dayEnd = new Date(day);
                        dayEnd.setDate(day.getDate() + 1);
                        const dayItems = upcoming.filter((i) => {
                          const t = new Date(i.scheduled_at);
                          return t >= day && t < dayEnd;
                        });
                        return (
                          <div
                            key={idx}
                            style={{
                              flex: '1 1 160px',
                              minWidth: 0,
                              borderRadius: 'var(--fm-r-sm)',
                              border: '1px solid var(--fm-border)',
                              background: 'var(--fm-bg)',
                              padding: 12,
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 8,
                              minHeight: 110,
                            }}
                          >
                            <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--fm-ink)', textAlign: 'center' }}>
                              {day.toLocaleDateString('en-IN', { weekday: 'short', day: '2-digit' })}
                            </span>
                            {dayItems.length === 0 ? (
                              <span style={{ fontSize: 12, color: 'var(--fm-muted)', textAlign: 'center', marginTop: 8 }}>
                                —
                              </span>
                            ) : (
                              dayItems.map((i) => (
                                <div
                                  key={i.id}
                                  style={{
                                    borderRadius: 'var(--fm-r-sm)',
                                    background: 'var(--fm-green-soft)',
                                    color: 'var(--fm-green-deep)',
                                    padding: '8px 10px',
                                    fontSize: 12,
                                  }}
                                >
                                  <div style={{ fontWeight: 700 }}>{whenLabel(i.scheduled_at).time}</div>
                                  <div style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                    {i.candidate_label}
                                  </div>
                                </div>
                              ))
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </Card>
            ),
          },
        ]}
      />

      {/* Safety strip */}
      <Card variant="soft">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, fontSize: 13, color: 'var(--fm-muted)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Icon name="trust" size={18} />
            <span>
              Structured interviews and prompt scorecards help keep hiring fair and transparent.
            </span>
          </div>
          <Link href="/employer/trust" className="fm-link" style={{ fontSize: 13 }}>
            Trust & Safety Guidelines
          </Link>
        </div>
      </Card>

      {/* Schedule Interview Modal */}
      <Modal
        open={showScheduleModal}
        onOpenChange={setShowScheduleModal}
        title="Schedule Candidate Interview"
      >
        <form onSubmit={handleCreateInterview} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {schedError && <Banner>{schedError}</Banner>}

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            <div style={{ flex: '1 1 200px', minWidth: 0 }}>
              <label htmlFor="sched-job" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Job Position
              </label>
              <select
                id="sched-job"
                value={schedJob}
                onChange={(e) => setSchedJob(e.target.value)}
                required
                className="fm-input"
              >
                <option value="">Select a job…</option>
                {openJobs.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.title}
                  </option>
                ))}
              </select>
              {Boolean(jobsRes.error) && <FieldError>Could not load jobs.</FieldError>}
            </div>

            <div style={{ flex: '1 1 200px', minWidth: 0 }}>
              <label htmlFor="sched-app" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Applicant
              </label>
              <select
                id="sched-app"
                value={schedApplication}
                onChange={(e) => setSchedApplication(e.target.value)}
                required
                disabled={!schedJob || applicants.loading}
                className="fm-input"
              >
                <option value="">
                  {applicants.loading ? 'Loading applicants…' : 'Select an applicant…'}
                </option>
                {applicants.items.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
              {applicants.error && <FieldError>{applicants.error}</FieldError>}
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            <div style={{ flex: '1 1 200px', minWidth: 0 }}>
              <label htmlFor="sched-round" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Interview Round
              </label>
              <select
                id="sched-round"
                value={schedRound}
                onChange={(e) => setSchedRound(e.target.value)}
                className="fm-input"
              >
                <option value="Initial Recruiter Screen">Recruiter Screen (30 min)</option>
                <option value="Technical Panel">Technical Panel (60 min)</option>
                <option value="Portfolio Walkthrough">Portfolio Walkthrough (45 min)</option>
                <option value="Executive / Founder Fit">Executive / Founder Fit (45 min)</option>
              </select>
              <FieldError>{schedErrors.round_name}</FieldError>
            </div>

            <div style={{ flex: '1 1 200px', minWidth: 0 }}>
              <label htmlFor="sched-format" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Interview Format
              </label>
              <select
                id="sched-format"
                value={schedFormat}
                onChange={(e) => setSchedFormat(e.target.value)}
                className="fm-input"
              >
                <option value="video">Video call</option>
                <option value="phone">Phone / audio only</option>
                <option value="onsite">On-site</option>
                <option value="async">Async (take-home)</option>
              </select>
              <FieldError>{schedErrors.format}</FieldError>
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            <div style={{ flex: '1 1 200px', minWidth: 0 }}>
              <label htmlFor="sched-date" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Date
              </label>
              <input
                id="sched-date"
                type="date"
                required
                value={schedDate}
                onChange={(e) => setSchedDate(e.target.value)}
                className="fm-input"
              />
              <FieldError>{schedErrors.scheduled_at}</FieldError>
            </div>

            <div style={{ flex: '1 1 200px', minWidth: 0 }}>
              <label htmlFor="sched-time" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Time
              </label>
              <input
                id="sched-time"
                type="time"
                required
                value={schedTime}
                onChange={(e) => setSchedTime(e.target.value)}
                className="fm-input"
              />
            </div>
          </div>

          <div>
            <span style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
              Panelists
            </span>
            <div
              style={{
                maxHeight: 140,
                overflowY: 'auto',
                borderRadius: 'var(--fm-r-sm)',
                border: '1px solid var(--fm-border)',
                padding: 10,
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
              }}
            >
              {((membersRes.data?.items || []) as MemberItem[])
                .filter((m) => m.role !== 'viewer')
                .map((m) => (
                  <label key={m.user_id} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--fm-ink)' }}>
                    <input
                      type="checkbox"
                      checked={schedPanelists.includes(m.user_id)}
                      onChange={() => togglePanelist(m.user_id)}
                    />
                    {m.display_name} ({m.role})
                  </label>
                ))}
              {Boolean(membersRes.error) && <FieldError>Could not load team members.</FieldError>}
            </div>
            <FieldError>{schedErrors.interviewer_ids}</FieldError>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button variant="ghost" onClick={() => setShowScheduleModal(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={schedBusy}>
              {schedBusy ? 'Sending…' : 'Send Calendar Invite'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Reschedule Modal */}
      <Modal
        open={Boolean(rescheduleItem)}
        onOpenChange={(open) => {
          if (!open) setRescheduleItem(null);
        }}
        title="Reschedule Interview"
      >
        <form onSubmit={handleConfirmReschedule} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {rescheduleError && <Banner>{rescheduleError}</Banner>}
          {rescheduleItem && (
            <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
              Rescheduling interview with <strong>{rescheduleItem.candidate_label}</strong> for{' '}
              <strong>{rescheduleItem.round_name || 'Interview'}</strong>. Panel responses reset when the slot moves.
            </p>
          )}
          <div>
            <label htmlFor="new-when" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
              New Date & Time
            </label>
            <input
              id="new-when"
              type="datetime-local"
              required
              value={rescheduleWhen}
              onChange={(e) => setRescheduleWhen(e.target.value)}
              className="fm-input"
            />
            <FieldError>{rescheduleErrors.scheduled_at}</FieldError>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button variant="ghost" onClick={() => setRescheduleItem(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={rescheduleBusy}>
              Confirm Reschedule
            </Button>
          </div>
        </form>
      </Modal>

      {/* Scorecard Modal */}
      <Modal
        open={Boolean(feedbackItem)}
        onOpenChange={(open) => {
          if (!open) setFeedbackItem(null);
        }}
        title="Submit Interview Scorecard"
        description={
          feedbackItem ? `${feedbackItem.candidate_label} · ${feedbackItem.round_name || 'Interview'}` : undefined
        }
      >
        <form onSubmit={handleScorecardSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {fbError && <Banner>{fbError}</Banner>}
          <div>
            <label htmlFor="sc-recommendation" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
              Overall Panel Recommendation
            </label>
            <select
              id="sc-recommendation"
              value={fbRecommendation}
              onChange={(e) => setFbRecommendation(e.target.value)}
              className="fm-input"
            >
              <option value="strong_yes">Strong Yes (Advance to next round)</option>
              <option value="yes">Yes, with reservations</option>
              <option value="no">No (Decline candidate)</option>
              <option value="strong_no">Strong No (Decline)</option>
            </select>
            <FieldError>{fbErrors.recommendation}</FieldError>
          </div>

          <div>
            <label htmlFor="sc-comments" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
              Detailed Notes & Observations
            </label>
            <textarea
              id="sc-comments"
              rows={4}
              required
              value={fbSummary}
              onChange={(e) => setFbSummary(e.target.value)}
              placeholder="Summarize candidate answers, problem solving approach, and strengths..."
              className="fm-input"
              style={{ minHeight: 100, paddingTop: 10, paddingBottom: 10 }}
            />
            <FieldError>{fbErrors.summary}</FieldError>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button variant="ghost" onClick={() => setFeedbackItem(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={fbBusy}>
              Submit Scorecard
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function EmployerInterviewsContent() {
  const { user, loading: authLoading, hasRole } = useAuth() as {
    user: AuthUser | null;
    loading: boolean;
    hasRole: (role: string) => boolean;
  };
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const selectedOrgId = params.get('org_id');

  const allowed =
    hasRole('employer') ||
    Boolean(
      user?.organizations?.some((o) =>
        ['employer'].includes(String(o.type || o.membership_type || '')),
      ),
    );

  const [orgState, setOrgState] = useState<{
    loading: boolean;
    orgs: OrganizationRead[];
    error: string;
  }>({ loading: true, orgs: [], error: '' });
  const [orgRetry, setOrgRetry] = useState(0);

  useEffect(() => {
    if (authLoading) return;
    if (!user || !allowed) {
      setOrgState({ loading: false, orgs: [], error: '' });
      return;
    }
    const controller = new AbortController();
    setOrgState({ loading: true, orgs: [], error: '' });
    api.organizations
      .mine(controller.signal)
      .then((orgs) => {
        if (!controller.signal.aborted) {
          setOrgState({
            loading: false,
            orgs: orgs.filter((o) => o.type === 'employer' && o.status === 'active'),
            error: '',
          });
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setOrgState({ loading: false, orgs: [], error: jobError(err) });
        }
      });
    return () => controller.abort();
  }, [authLoading, user, allowed, orgRetry]);

  const org = useMemo(() => {
    if (selectedOrgId) {
      return orgState.orgs.find((o) => o.id === selectedOrgId) ?? null;
    }
    return orgState.orgs.length === 1 ? orgState.orgs[0] : null;
  }, [orgState.orgs, selectedOrgId]);

  if (authLoading || orgState.loading) {
    return <EmployerInterviewsSkeletonContent />;
  }

  if (orgState.error) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[{ label: 'Employer', href: '/employer/dashboard' }, { label: 'Interviews' }]}
          title="Interview Management"
          subtitle="Track interview schedules, submit scorecards, and keep hiring panels synchronized."
        />
        <Banner
          action={
            <Button variant="sm" onClick={() => setOrgRetry((n) => n + 1)}>
              Retry
            </Button>
          }
        >
          <strong>Could not load your organizations.</strong> {orgState.error}
        </Banner>
      </div>
    );
  }

  if (!orgState.orgs.length) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[{ label: 'Employer', href: '/employer/dashboard' }, { label: 'Interviews' }]}
          title="Interview Management"
          subtitle="Track interview schedules, submit scorecards, and keep hiring panels synchronized."
        />
        <Card variant="lg">
          <EmptyState
            icon="calendar"
            title="No active employer organization"
            description="Create or activate an employer organization before managing interviews."
            actionLabel="View Organization Profile"
            actionHref="/employer/profile"
          />
        </Card>
      </div>
    );
  }

  if (!org) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[{ label: 'Employer', href: '/employer/dashboard' }, { label: 'Interviews' }]}
          title="Interview Management"
          subtitle="Select an organization to manage interviews."
        />
        <Card variant="lg">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 420 }}>
            <label htmlFor="interviews-org-select" style={{ fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)' }}>
              Organization
            </label>
            <select
              id="interviews-org-select"
              value=""
              onChange={(e) => router.push(`${pathname}?org_id=${encodeURIComponent(e.target.value)}`)}
              className="fm-input"
            >
              <option value="" disabled>
                Select an organization
              </option>
              {orgState.orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <InterviewsInner
      key={org.id}
      org={org}
      orgs={orgState.orgs}
      user={user}
      onSwitchOrg={(id) => router.push(`${pathname}?org_id=${encodeURIComponent(id)}`)}
    />
  );
}

export default function EmployerInterviewsPage() {
  return (
    <ToastProvider>
      <AppShell role="employer">
        <Suspense fallback={<EmployerInterviewsSkeletonContent />}>
          <EmployerInterviewsContent />
        </Suspense>
      </AppShell>
    </ToastProvider>
  );
}
