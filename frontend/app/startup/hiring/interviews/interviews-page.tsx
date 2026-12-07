'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import {
  INTERVIEW_FORMAT_OPTIONS,
  RECOMMENDATION_OPTIONS,
  errorMessage,
  extractFieldErrors,
  formatDateTime,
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
  SkeletonRow,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { InterviewsSkeleton } from './loading';

function statusBadgeVariant(status: string): 'soft' | 'warn' | 'neutral' {
  if (status === 'confirmed' || status === 'completed') return 'soft';
  if (status === 'cancelled' || status === 'no_show') return 'warn';
  return 'neutral';
}

function InterviewsContent() {
  const { user } = useAuth() as { user: { id?: string; display_name?: string; avatar_url?: string } | null };
  const { toast } = useToast();

  const [org, setOrg] = useState<any>(null);
  const [orgState, setOrgState] = useState<'loading' | 'ready' | 'error' | 'empty'>('loading');
  const [orgError, setOrgError] = useState('');
  const [orgReloadKey, setOrgReloadKey] = useState(0);

  const [eventTab, setEventTab] = useState<'Upcoming' | 'Needs feedback' | 'Past'>('Upcoming');
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [err, setErr] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [items, setItems] = useState<any[]>([]);
  const [busyId, setBusyId] = useState('');

  // Schedule modal state
  const [showSchedule, setShowSchedule] = useState(false);
  const [schedJobs, setSchedJobs] = useState<any[]>([]);
  const [schedJobId, setSchedJobId] = useState('');
  const [schedApplicants, setSchedApplicants] = useState<any[]>([]);
  const [schedAppId, setSchedAppId] = useState('');
  const [schedMembers, setSchedMembers] = useState<any[]>([]);
  const [schedPanelists, setSchedPanelists] = useState<string[]>([]);
  const [schedDate, setSchedDate] = useState('');
  const [schedTime, setSchedTime] = useState('11:00');
  const [schedDuration, setSchedDuration] = useState(45);
  const [schedRound, setSchedRound] = useState('Technical interview');
  const [schedFormat, setSchedFormat] = useState('video');
  const [schedUrl, setSchedUrl] = useState('');
  const [schedSaving, setSchedSaving] = useState(false);
  const [schedErr, setSchedErr] = useState('');
  const [schedFieldErrors, setSchedFieldErrors] = useState<Record<string, string>>({});

  // Reschedule modal state
  const [rescheduleTarget, setRescheduleTarget] = useState<any>(null);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleTime, setRescheduleTime] = useState('11:00');
  const [rescheduleSaving, setRescheduleSaving] = useState(false);

  // Feedback modal state
  const [feedbackTarget, setFeedbackTarget] = useState<any>(null);
  const [recommendation, setRecommendation] = useState('yes');
  const [summary, setSummary] = useState('');
  const [feedbackSaving, setFeedbackSaving] = useState(false);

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
  const isReviewer = myRole === 'owner' || myRole === 'admin' || myRole === 'member';

  const listQuery = useMemo(() => {
    if (eventTab === 'Needs feedback') return { needs_feedback: true, limit: 50 };
    if (eventTab === 'Past') return { window: 'past' as const, limit: 50 };
    return { window: 'upcoming' as const, limit: 50 };
  }, [eventTab]);

  const loadList = useCallback(
    async (signal: AbortSignal) => {
      if (!org?.id) return;
      const res = await api.interviews.list(org.id, listQuery, signal);
      if (!signal.aborted) setItems(res.items || []);
    },
    [org?.id, listQuery]
  );

  useEffect(() => {
    if (!org?.id || !isReviewer) {
      setState('ready');
      return undefined;
    }
    const controller = new AbortController();
    setState('loading');
    setErr('');
    loadList(controller.signal)
      .then(() => {
        if (!controller.signal.aborted) setState('ready');
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setErr(errorMessage(e, 'Could not load interviews.'));
        setState('error');
      });
    return () => controller.abort();
  }, [org?.id, isReviewer, loadList, reloadKey]);

  // Load jobs & members when schedule modal opens
  useEffect(() => {
    if (!showSchedule || !org?.id) return undefined;
    const controller = new AbortController();
    Promise.all([
      api.jobs.list(org.id, { limit: 100 }, controller.signal),
      api.organizations.members(org.id, { limit: 100, status: 'active' }),
    ])
      .then(([jobsRes, membersRes]) => {
        if (controller.signal.aborted) return;
        const jobItems = (jobsRes.items || []).filter((j) => j.status === 'open');
        setSchedJobs(jobItems);
        if (jobItems.length > 0 && !schedJobId) setSchedJobId(jobItems[0].id);
        const eligible = (membersRes.items || []).filter((m) => m.role !== 'viewer');
        setSchedMembers(eligible);
        if (eligible.length > 0 && schedPanelists.length === 0) setSchedPanelists([eligible[0].user_id]);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [showSchedule, org?.id, schedJobId, schedPanelists.length]);

  useEffect(() => {
    if (!showSchedule || !org?.id || !schedJobId) return undefined;
    const controller = new AbortController();
    api.applicants
      .list(org.id, schedJobId, { limit: 100 }, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        const appItems = res.items || [];
        setSchedApplicants(appItems);
        if (appItems.length > 0) setSchedAppId(appItems[0].id);
        else setSchedAppId('');
      })
      .catch(() => {});
    return () => controller.abort();
  }, [showSchedule, org?.id, schedJobId]);

  const handleScheduleSubmit = async () => {
    if (!org?.id || !schedJobId || !schedAppId || !schedDate || !schedTime) {
      setSchedErr('Select a job, candidate, date, and time.');
      return;
    }
    setSchedSaving(true);
    setSchedErr('');
    setSchedFieldErrors({});
    try {
      const scheduledAt = new Date(`${schedDate}T${schedTime}:00`).toISOString();
      await api.interviews.schedule(org.id, schedJobId, schedAppId, {
        scheduled_at: scheduledAt,
        duration_min: Number(schedDuration) || 45,
        round_name: schedRound.trim() || null,
        format: schedFormat as any,
        meeting_url: schedUrl.trim() || null,
        interviewer_ids: schedPanelists,
      });
      setShowSchedule(false);
      toast({ title: 'Interview scheduled.' });
      setReloadKey((k) => k + 1);
    } catch (e) {
      setSchedFieldErrors(extractFieldErrors(e) as Record<string, string>);
      setSchedErr(errorMessage(e, 'Could not schedule interview.'));
    } finally {
      setSchedSaving(false);
    }
  };

  const handleComplete = async (iv: any) => {
    if (!org?.id) return;
    setBusyId(iv.id);
    try {
      await api.interviews.complete(org.id, iv.id);
      toast({ title: 'Interview marked completed.' });
      setReloadKey((k) => k + 1);
    } catch (e) {
      toast({ title: errorMessage(e, 'Could not complete interview.'), variant: 'warn' });
    } finally {
      setBusyId('');
    }
  };

  const handleCancel = async (iv: any) => {
    if (!org?.id) return;
    setBusyId(iv.id);
    try {
      await api.interviews.cancel(org.id, iv.id, { reason: 'Cancelled by startup team' });
      toast({ title: 'Interview cancelled.' });
      setReloadKey((k) => k + 1);
    } catch (e) {
      toast({ title: errorMessage(e, 'Could not cancel interview.'), variant: 'warn' });
    } finally {
      setBusyId('');
    }
  };

  const handleReschedule = async () => {
    if (!org?.id || !rescheduleTarget || !rescheduleDate || !rescheduleTime) return;
    setRescheduleSaving(true);
    try {
      const scheduledAt = new Date(`${rescheduleDate}T${rescheduleTime}:00`).toISOString();
      await api.interviews.patch(org.id, rescheduleTarget.id, { scheduled_at: scheduledAt });
      setRescheduleTarget(null);
      toast({ title: 'Interview rescheduled.' });
      setReloadKey((k) => k + 1);
    } catch (e) {
      toast({ title: errorMessage(e, 'Could not reschedule interview.'), variant: 'warn' });
    } finally {
      setRescheduleSaving(false);
    }
  };

  const handleFeedback = async () => {
    if (!org?.id || !feedbackTarget || !summary.trim()) return;
    setFeedbackSaving(true);
    try {
      await api.interviews.putFeedback(org.id, feedbackTarget.id, {
        recommendation: recommendation as any,
        summary: summary.trim(),
      });
      setFeedbackTarget(null);
      setSummary('');
      toast({ title: 'Feedback submitted.' });
      setReloadKey((k) => k + 1);
    } catch (e) {
      toast({ title: errorMessage(e, 'Could not submit feedback.'), variant: 'warn' });
    } finally {
      setFeedbackSaving(false);
    }
  };

  const needsFeedbackCount = items.filter((i) => i.needs_my_feedback).length;
  const withLinkCount = items.filter((i) => Boolean(i.meeting_url)).length;
  const nextInterview = eventTab === 'Upcoming' ? items[0] ?? null : null;

  const inputStyle: React.CSSProperties = {
    width: '100%',
    minHeight: 40,
    padding: '0 12px',
    borderRadius: 'var(--fm-r-sm)',
    border: '1px solid var(--fm-border)',
    background: 'var(--fm-surface)',
    color: 'var(--fm-ink)',
    fontSize: 13,
    marginTop: 6,
  };

  return (
    <AppShell
      role="startup"
      userName={user?.display_name || undefined}
      userAvatarUrl={user?.avatar_url || undefined}
    >
      {orgState === 'loading' ? (
        <InterviewsSkeleton />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Startup', href: '/startup/dashboard' },
              { label: 'Hiring', href: '/startup/hiring' },
              { label: 'Interviews' },
            ]}
            title="Interviews"
            subtitle="Plan conversations, keep the team aligned and close the feedback loop."
            actions={
              <>
                <Link href="/startup/hiring" className="fm-btn fm-btn--ghost">
                  Back to hiring
                </Link>
                {orgState === 'ready' && isReviewer && (
                  <Button variant="dark" onClick={() => setShowSchedule(true)}>
                    <Icon name="add" size={16} />
                    <span>Schedule interview</span>
                  </Button>
                )}
              </>
            }
          />

          {orgState === 'error' ? (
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
          ) : orgState === 'empty' || !org ? (
            <Card variant="lg">
              <EmptyState
                icon="hiring"
                title="No startup workspace yet"
                description="Create or join a startup organization to schedule interviews."
                actionLabel="Set up your startup"
                actionHref="/onboarding"
              />
            </Card>
          ) : !isReviewer ? (
            <Card variant="lg">
              <EmptyState
                icon="calendar"
                title="Restricted"
                description="Viewers cannot access interview schedules."
                actionLabel="Back to hiring"
                actionHref="/startup/hiring"
              />
            </Card>
          ) : (
            <>
              <div className="fm-row">
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <StatCard icon="calendar" label={eventTab} value={items.length > 0 ? items.length : undefined} />
                </div>
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <StatCard
                    icon="deliverables"
                    label="Needs my feedback"
                    value={needsFeedbackCount > 0 ? needsFeedbackCount : undefined}
                  />
                </div>
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <StatCard
                    icon="openElsewhere"
                    label="With meeting link"
                    value={withLinkCount > 0 ? withLinkCount : undefined}
                  />
                </div>
              </div>

              <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                <Card variant="lg" style={{ flex: '1.5 1 520px', minWidth: 0 }}>
                  <div style={{ marginBottom: 16 }}>
                    <FilterChips
                      ariaLabel="Interview timeframe"
                      value={eventTab}
                      onChange={(v) => setEventTab(v as typeof eventTab)}
                      options={[
                        { value: 'Upcoming', label: 'Upcoming' },
                        { value: 'Needs feedback', label: 'Needs feedback' },
                        { value: 'Past', label: 'Past' },
                      ]}
                    />
                  </div>

                  {state === 'loading' ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <SkeletonRow />
                      <SkeletonRow />
                      <SkeletonRow />
                    </div>
                  ) : state === 'error' ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                      <span className="fm-muted" style={{ fontSize: 13 }}>{err}</span>
                      <Button variant="dark" onClick={() => setReloadKey((k) => k + 1)}>
                        Retry
                      </Button>
                    </div>
                  ) : items.length === 0 ? (
                    <EmptyState
                      icon="calendar"
                      title={`No ${eventTab.toLowerCase()} interviews`}
                      description="Schedule an interview from here or from a candidate's detail page."
                      actionLabel="Schedule interview"
                      onAction={() => setShowSchedule(true)}
                    />
                  ) : (
                    <div className="fm-list">
                      {items.map((iv) => {
                        const interviewers = (iv.participants || [])
                          .filter((p: any) => p.side === 'interviewer')
                          .map((p: any) => p.display_name)
                          .join(', ');
                        const activeStatus = iv.status === 'scheduled' || iv.status === 'confirmed';

                        return (
                          <div key={iv.id} className="fm-list-row" style={{ padding: '16px 0' }}>
                            <div className="fm-list-row__left" style={{ alignItems: 'flex-start' }}>
                              <Avatar name={iv.candidate_label || 'Candidate'} size={42} />
                              <div style={{ minWidth: 0 }}>
                                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                                  <Link
                                    href={`/startup/hiring/${iv.job_id}/applicants/${iv.application_id}`}
                                    style={{ fontWeight: 700, fontSize: 15, color: 'inherit', textDecoration: 'none' }}
                                  >
                                    {iv.candidate_label}
                                  </Link>
                                  <Badge variant={statusBadgeVariant(iv.status)}>{iv.status}</Badge>
                                </div>
                                <div className="fm-muted" style={{ fontSize: 13, marginTop: 3 }}>
                                  {iv.round_name || 'Interview'} · {iv.job_title}
                                </div>
                                <div className="fm-muted" style={{ fontSize: 12, marginTop: 3 }}>
                                  {formatDateTime(iv.scheduled_at)} · {iv.duration_min} min · {iv.format}
                                </div>
                                <div className="fm-muted" style={{ fontSize: 12, marginTop: 2 }}>
                                  Interviewers: {interviewers || '—'}
                                </div>
                              </div>
                            </div>

                            <div className="fm-list-row__right">
                              {activeStatus && (
                                <>
                                  <Button
                                    variant="ghost"
                                    onClick={() => {
                                      setRescheduleTarget(iv);
                                      setRescheduleDate(iv.scheduled_at.slice(0, 10));
                                    }}
                                    style={{ minHeight: 34, padding: '0 12px', fontSize: 12 }}
                                  >
                                    Reschedule
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    loading={busyId === iv.id}
                                    onClick={() => handleComplete(iv)}
                                    style={{ minHeight: 34, padding: '0 12px', fontSize: 12 }}
                                  >
                                    Complete
                                  </Button>
                                  <Button
                                    variant="sm"
                                    loading={busyId === iv.id}
                                    onClick={() => handleCancel(iv)}
                                  >
                                    Cancel
                                  </Button>
                                </>
                              )}
                              {iv.needs_my_feedback && (
                                <Button
                                  variant="primary"
                                  onClick={() => setFeedbackTarget(iv)}
                                  style={{ minHeight: 34, padding: '0 12px', fontSize: 12 }}
                                >
                                  Submit feedback
                                </Button>
                              )}
                              {iv.meeting_url && activeStatus && (
                                <a
                                  href={iv.meeting_url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="fm-btn fm-btn--dark"
                                  style={{ minHeight: 34, padding: '0 14px', fontSize: 12 }}
                                >
                                  <span>Join</span>
                                  <Icon name="openElsewhere" size={13} />
                                </a>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Card>

                <aside style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
                  <Card variant={nextInterview ? 'hero' : 'lg'}>
                    <div
                      className="fm-eyebrow"
                      style={nextInterview ? { color: 'rgba(246,241,231,0.72)' } : undefined}
                    >
                      Next interview
                    </div>
                    {nextInterview ? (
                      <>
                        <div className="fm-display" style={{ fontSize: 20, fontWeight: 700, marginTop: 8 }}>
                          {nextInterview.candidate_label}
                        </div>
                        <div style={{ fontSize: 13, opacity: 0.9, marginTop: 4 }}>
                          {nextInterview.round_name || 'Interview'} · {nextInterview.job_title}
                        </div>
                        <div style={{ fontSize: 13, opacity: 0.85, marginTop: 10 }}>
                          {formatDateTime(nextInterview.scheduled_at)} ({nextInterview.duration_min} min)
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 16 }}>
                          {nextInterview.meeting_url ? (
                            <a
                              href={nextInterview.meeting_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="fm-btn fm-btn--light"
                            >
                              <span>Join</span>
                              <Icon name="openElsewhere" size={16} />
                            </a>
                          ) : (
                            <Link
                              href={`/startup/hiring/${nextInterview.job_id}/applicants/${nextInterview.application_id}`}
                              className="fm-btn fm-btn--light"
                              style={{ color: 'var(--fm-green-deep)' }}
                            >
                              View applicant
                            </Link>
                          )}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="fm-display" style={{ fontSize: 18, fontWeight: 700, marginTop: 8 }}>
                          No interview up next
                        </div>
                        <p className="fm-muted" style={{ fontSize: 13, margin: '6px 0 14px', lineHeight: 1.5 }}>
                          Schedule an interview with an active applicant to align your hiring panel.
                        </p>
                        <Button variant="dark" onClick={() => setShowSchedule(true)}>
                          Schedule interview
                        </Button>
                      </>
                    )}
                  </Card>

                  <Card>
                    <div className="fm-eyebrow">Quick links</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                      <Link href="/startup/hiring" className="fm-btn fm-btn--sm-outline">
                        Hiring overview
                      </Link>
                      <Link href="/startup/hiring/offers" className="fm-btn fm-btn--sm-outline">
                        Offers
                      </Link>
                    </div>
                  </Card>
                </aside>
              </div>
            </>
          )}

          {/* Schedule interview modal */}
          <Modal
            open={showSchedule}
            onOpenChange={(open) => {
              setShowSchedule(open);
              if (!open) {
                setSchedErr('');
                setSchedFieldErrors({});
              }
            }}
            title="Schedule interview"
            description="Pick an open role, candidate, and time slot."
            footer={
              <>
                <Button variant="ghost" onClick={() => setShowSchedule(false)}>
                  Cancel
                </Button>
                <Button variant="dark" loading={schedSaving} onClick={handleScheduleSubmit}>
                  {schedSaving ? 'Scheduling…' : 'Schedule'}
                </Button>
              </>
            }
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label htmlFor="fm-sched-job" style={{ fontSize: 13, fontWeight: 600 }}>Open job</label>
                <select
                  id="fm-sched-job"
                  value={schedJobId}
                  onChange={(e) => setSchedJobId(e.target.value)}
                  style={inputStyle}
                >
                  {schedJobs.map((j) => (
                    <option key={j.id} value={j.id}>{j.title}</option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="fm-sched-app" style={{ fontSize: 13, fontWeight: 600 }}>Candidate</label>
                <select
                  id="fm-sched-app"
                  value={schedAppId}
                  onChange={(e) => setSchedAppId(e.target.value)}
                  style={inputStyle}
                >
                  {schedApplicants.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.is_blind ? a.label : a.profile?.full_name || a.label}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label htmlFor="fm-sched-date" style={{ fontSize: 13, fontWeight: 600 }}>Date</label>
                  <input id="fm-sched-date" type="date" value={schedDate} onChange={(e) => setSchedDate(e.target.value)} style={inputStyle} />
                </div>
                <div>
                  <label htmlFor="fm-sched-time" style={{ fontSize: 13, fontWeight: 600 }}>Time</label>
                  <input id="fm-sched-time" type="time" value={schedTime} onChange={(e) => setSchedTime(e.target.value)} style={inputStyle} />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label htmlFor="fm-sched-round" style={{ fontSize: 13, fontWeight: 600 }}>Round name</label>
                  <input id="fm-sched-round" value={schedRound} onChange={(e) => setSchedRound(e.target.value)} style={inputStyle} />
                </div>
                <div>
                  <label htmlFor="fm-sched-format" style={{ fontSize: 13, fontWeight: 600 }}>Format</label>
                  <select id="fm-sched-format" value={schedFormat} onChange={(e) => setSchedFormat(e.target.value)} style={inputStyle}>
                    {INTERVIEW_FORMAT_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label htmlFor="fm-sched-dur" style={{ fontSize: 13, fontWeight: 600 }}>Duration (min)</label>
                  <input id="fm-sched-dur" type="number" min={15} max={240} value={schedDuration} onChange={(e) => setSchedDuration(Number(e.target.value))} style={inputStyle} />
                </div>
                <div>
                  <label htmlFor="fm-sched-url" style={{ fontSize: 13, fontWeight: 600 }}>Meeting link</label>
                  <input id="fm-sched-url" value={schedUrl} onChange={(e) => setSchedUrl(e.target.value)} placeholder="https://…" style={inputStyle} />
                </div>
              </div>

              {schedMembers.length > 0 && (
                <div>
                  <span style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>Interviewer</span>
                  <select
                    value={schedPanelists[0] || ''}
                    onChange={(e) => setSchedPanelists(e.target.value ? [e.target.value] : [])}
                    style={inputStyle}
                  >
                    {schedMembers.map((m) => (
                      <option key={m.user_id} value={m.user_id}>
                        {m.display_name || m.email}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {(schedErr || schedFieldErrors.scheduled_at) && (
                <div role="alert" style={{ padding: '10px 12px', borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-amber-bg)', color: 'var(--fm-amber-ink)', fontSize: 12 }}>
                  {schedFieldErrors.scheduled_at || schedErr}
                </div>
              )}
            </div>
          </Modal>

          {/* Reschedule modal */}
          <Modal
            open={Boolean(rescheduleTarget)}
            onOpenChange={(open) => {
              if (!open) setRescheduleTarget(null);
            }}
            title="Reschedule interview"
            footer={
              <>
                <Button variant="ghost" onClick={() => setRescheduleTarget(null)}>
                  Cancel
                </Button>
                <Button variant="dark" loading={rescheduleSaving} onClick={handleReschedule}>
                  {rescheduleSaving ? 'Saving…' : 'Save'}
                </Button>
              </>
            }
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label htmlFor="fm-resched-date" style={{ fontSize: 13, fontWeight: 600 }}>New date</label>
                <input
                  id="fm-resched-date"
                  type="date"
                  value={rescheduleDate}
                  onChange={(e) => setRescheduleDate(e.target.value)}
                  style={inputStyle}
                />
              </div>
              <div>
                <label htmlFor="fm-resched-time" style={{ fontSize: 13, fontWeight: 600 }}>New time</label>
                <input
                  id="fm-resched-time"
                  type="time"
                  value={rescheduleTime}
                  onChange={(e) => setRescheduleTime(e.target.value)}
                  style={inputStyle}
                />
              </div>
            </div>
          </Modal>

          {/* Feedback modal */}
          <Modal
            open={Boolean(feedbackTarget)}
            onOpenChange={(open) => {
              if (!open) setFeedbackTarget(null);
            }}
            title="Submit interview feedback"
            footer={
              <>
                <Button variant="ghost" onClick={() => setFeedbackTarget(null)}>
                  Cancel
                </Button>
                <Button variant="dark" loading={feedbackSaving} disabled={!summary.trim()} onClick={handleFeedback}>
                  {feedbackSaving ? 'Submitting…' : 'Submit feedback'}
                </Button>
              </>
            }
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label htmlFor="fm-fb-rec" style={{ fontSize: 13, fontWeight: 600 }}>Recommendation</label>
                <select
                  id="fm-fb-rec"
                  value={recommendation}
                  onChange={(e) => setRecommendation(e.target.value)}
                  style={inputStyle}
                >
                  {RECOMMENDATION_OPTIONS.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="fm-fb-sum" style={{ fontSize: 13, fontWeight: 600 }}>Summary</label>
                <textarea
                  id="fm-fb-sum"
                  rows={4}
                  value={summary}
                  onChange={(e) => setSummary(e.target.value)}
                  placeholder="Share structured observations…"
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: 'var(--fm-r-sm)',
                    border: '1px solid var(--fm-border)',
                    fontSize: 13,
                    marginTop: 6,
                  }}
                />
              </div>
            </div>
          </Modal>
        </div>
      )}
    </AppShell>
  );
}

export default function StartupInterviewsPage() {
  return (
    <ToastProvider>
      <InterviewsContent />
    </ToastProvider>
  );
}
