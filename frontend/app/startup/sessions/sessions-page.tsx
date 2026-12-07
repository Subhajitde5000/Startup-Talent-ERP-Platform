'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { api, ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { formatInstant, SESSION_STATUS_LABEL } from '@/lib/mentorship-labels';
import {
  AppShell,
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  Modal,
  PageHeader,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { SessionsPageSkeleton } from './loading';

type SessionItem = {
  id: string;
  mentorship_id: string;
  topic?: string | null;
  status: string;
  scheduled_at: string;
  duration_min: number;
  can_join?: boolean;
  meeting_url?: string | null;
  summary?: string | null;
};

type MentorshipItem = {
  id: string;
  status?: string;
  mentor?: {
    id?: string;
    display_name?: string | null;
    avatar_url?: string | null;
    headline?: string | null;
  } | null;
};

function sessionStatusLabel(status: string): string {
  return (SESSION_STATUS_LABEL as Record<string, string>)[status] || status;
}

function statusBadgeVariant(status: string): 'soft' | 'warn' | 'neutral' {
  if (status === 'confirmed' || status === 'completed') return 'soft';
  if (status === 'cancelled' || status === 'no_show') return 'warn';
  return 'neutral';
}

function isUpcomingSession(s: SessionItem): boolean {
  return (
    s.status !== 'completed' &&
    s.status !== 'cancelled' &&
    s.status !== 'no_show' &&
    new Date(s.scheduled_at).getTime() >= Date.now() - 60 * 60 * 1000
  );
}

function SessionsContent() {
  const { user } = useAuth() as { user: { display_name?: string; avatar_url?: string } | null };
  const searchParams = useSearchParams();
  const mentorshipFilterId = searchParams.get('mentorship_id');
  const { toast } = useToast();

  const [tab, setTab] = useState<'upcoming' | 'past'>('upcoming');
  const [sessions, setSessions] = useState<SessionItem[]>([]);
  const [mentorships, setMentorships] = useState<MentorshipItem[]>([]);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  const [rescheduleSession, setRescheduleSession] = useState<SessionItem | null>(null);
  const [rescheduleDate, setRescheduleDate] = useState('');
  const [rescheduleTime, setRescheduleTime] = useState('16:00');
  const [rescheduleErr, setRescheduleErr] = useState('');
  const [savingReschedule, setSavingReschedule] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      setPhase('loading');
      setLoadError('');
      try {
        const [sessionPage, mentorshipPage] = await Promise.all([
          api.sessions.list({ limit: 50 }),
          api.mentorships.list({ side: 'startup', limit: 50 }),
        ]);
        if (!alive) return;
        setSessions((sessionPage.items || []) as SessionItem[]);
        setMentorships((mentorshipPage.items || []) as MentorshipItem[]);
        setPhase('ready');
      } catch (err) {
        if (!alive) return;
        setLoadError(err instanceof ApiError ? err.message : 'Could not load your sessions.');
        setPhase('error');
      }
    })();
    return () => {
      alive = false;
    };
  }, [reloadKey]);

  const mentorshipById = useMemo(
    () => new Map(mentorships.map((m) => [m.id, m])),
    [mentorships]
  );

  const mentorOf = (s: SessionItem) => mentorshipById.get(s.mentorship_id)?.mentor;

  const filteredSessions = useMemo(() => {
    if (!mentorshipFilterId) return sessions;
    return sessions.filter((s) => s.mentorship_id === mentorshipFilterId);
  }, [sessions, mentorshipFilterId]);

  const upcoming = useMemo(
    () =>
      filteredSessions
        .filter(isUpcomingSession)
        .sort((a, b) => new Date(a.scheduled_at).getTime() - new Date(b.scheduled_at).getTime()),
    [filteredSessions]
  );

  const past = useMemo(
    () =>
      filteredSessions
        .filter((s) => !isUpcomingSession(s))
        .sort((a, b) => new Date(b.scheduled_at).getTime() - new Date(a.scheduled_at).getTime()),
    [filteredSessions]
  );

  const scheduledCount = upcoming.filter((s) => s.status === 'scheduled').length;
  const notesCount = past.filter((s) => Boolean(s.summary)).length;
  const activeMentorships = mentorships.filter((m) => m.status === 'active');
  const nextSession = upcoming[0] ?? null;

  const handleConfirm = async (s: SessionItem) => {
    setConfirmingId(s.id);
    try {
      const updated = (await api.sessions.confirm(s.id)) as SessionItem;
      setSessions((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      toast({ title: 'Session confirmed.' });
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not confirm the session.',
        variant: 'warn',
      });
    } finally {
      setConfirmingId(null);
    }
  };

  const handleJoin = (s: SessionItem) => {
    if (s.status !== 'confirmed') {
      toast({ title: 'This session must be accepted before joining.', variant: 'warn' });
      return;
    }
    if (!s.can_join) {
      toast({ title: 'Join opens 10 minutes before the session.', variant: 'warn' });
      return;
    }
    if (!s.meeting_url) {
      toast({ title: 'No meeting link was added to this session.', variant: 'warn' });
      return;
    }
    window.open(s.meeting_url, '_blank', 'noopener,noreferrer');
  };

  const openReschedule = (s: SessionItem) => {
    setRescheduleSession(s);
    setRescheduleErr('');
    if (s.scheduled_at) {
      const dt = new Date(s.scheduled_at);
      setRescheduleDate(dt.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }));
      setRescheduleTime(
        dt.toLocaleTimeString('en-GB', {
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
        })
      );
    } else {
      setRescheduleDate('');
      setRescheduleTime('16:00');
    }
  };

  const submitReschedule = async () => {
    if (!rescheduleSession) return;
    setRescheduleErr('');
    if (!rescheduleDate || !rescheduleTime) {
      setRescheduleErr('Please pick a date and time.');
      return;
    }
    const iso = new Date(`${rescheduleDate}T${rescheduleTime}:00+05:30`).toISOString();
    setSavingReschedule(true);
    try {
      const updated = (await api.sessions.reschedule(rescheduleSession.id, {
        scheduled_at: iso,
      })) as SessionItem;
      setSessions((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      setRescheduleSession(null);
      toast({ title: 'Change request submitted. Session moved to the new time.' });
    } catch (err) {
      setRescheduleErr(err instanceof ApiError ? err.message : 'Could not change session time.');
    } finally {
      setSavingReschedule(false);
    }
  };

  const filteredMentorName = mentorshipFilterId
    ? mentorshipById.get(mentorshipFilterId)?.mentor?.display_name
    : null;

  return (
    <AppShell
      role="startup"
      userName={user?.display_name || undefined}
      userAvatarUrl={user?.avatar_url || undefined}
    >
      {phase === 'loading' ? (
        <SessionsPageSkeleton />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Startup', href: '/startup/dashboard' },
              { label: 'Mentorship', href: '/startup/mentors' },
              { label: 'Sessions' },
            ]}
            title="Sessions"
            subtitle="Book, join and review your mentor conversations."
            actions={
              <>
                <Link href="/startup/mentors" className="fm-btn fm-btn--ghost">
                  <Icon name="mentor" size={16} />
                  <span>My mentors</span>
                </Link>
                <Link href="/startup/mentors/find" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
                  <Icon name="add" size={16} />
                  <span>Find a mentor</span>
                </Link>
              </>
            }
          />

          {phase === 'error' ? (
            <Card variant="warn">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Icon name="warning" size={18} />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>Could not load your sessions</div>
                    <div style={{ fontSize: 13, color: 'var(--fm-amber-ink)', marginTop: 2 }}>{loadError}</div>
                  </div>
                </div>
                <Button variant="dark" onClick={() => setReloadKey((n) => n + 1)}>
                  Retry
                </Button>
              </div>
            </Card>
          ) : (
            <>
              {mentorshipFilterId && (
                <Banner
                  action={
                    <Link href="/startup/sessions" className="fm-btn fm-btn--sm-outline">
                      Show all sessions
                    </Link>
                  }
                >
                  Showing sessions for{' '}
                  <strong>{filteredMentorName || 'selected mentorship'}</strong>.
                </Banner>
              )}

              {/* Stat row */}
              <div className="fm-row">
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <StatCard
                    icon="calendar"
                    label="Upcoming sessions"
                    value={upcoming.length > 0 ? upcoming.length : undefined}
                    hint={
                      upcoming.length > 0
                        ? scheduledCount > 0
                          ? `${scheduledCount} awaiting confirmation`
                          : 'All confirmed'
                        : undefined
                    }
                    actionLabel={upcoming.length === 0 ? 'Open mentorships' : undefined}
                    actionHref={upcoming.length === 0 ? '/startup/mentors' : undefined}
                  />
                </div>
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <StatCard
                    icon="runway"
                    label="Needs confirmation"
                    value={scheduledCount > 0 ? scheduledCount : '—'}
                    hint={
                      scheduledCount > 0
                        ? 'Accept or propose a new time'
                        : 'No pending invites'
                    }
                  />
                </div>
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <StatCard
                    icon="documents"
                    label="Past sessions"
                    value={past.length > 0 ? past.length : '—'}
                    hint={
                      past.length > 0
                        ? `${notesCount} with session notes`
                        : 'Notes appear after sessions'
                    }
                  />
                </div>
              </div>

              {/* Content row (1.5 : 1) */}
              <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                {/* Main list card */}
                <Card variant="lg" style={{ flex: '1.5 1 520px', minWidth: 0 }}>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      marginBottom: 16,
                    }}
                  >
                    <FilterChips
                      ariaLabel="Session timeframe"
                      value={tab}
                      onChange={(v) => setTab(v as 'upcoming' | 'past')}
                      options={[
                        { value: 'upcoming', label: 'Upcoming', count: upcoming.length },
                        { value: 'past', label: 'Past', count: past.length },
                      ]}
                    />
                  </div>

                  {tab === 'upcoming' ? (
                    upcoming.length === 0 ? (
                      <EmptyState
                        icon="calendar"
                        title="No upcoming sessions"
                        description="When your mentor schedules a session, it appears here with a join link and time."
                        actionLabel={activeMentorships.length > 0 ? 'View my mentors' : 'Find a mentor'}
                        actionHref={activeMentorships.length > 0 ? '/startup/mentors' : '/startup/mentors/find'}
                      />
                    ) : (
                      <div className="fm-list">
                        {upcoming.map((s) => {
                          const mentor = mentorOf(s);
                          const mentorName = mentor?.display_name || 'Mentor';
                          return (
                            <div
                              key={s.id}
                              className="fm-list-row"
                              style={{ padding: '16px 0' }}
                            >
                              <div className="fm-list-row__left" style={{ alignItems: 'flex-start' }}>
                                <Avatar
                                  name={mentorName}
                                  src={mentor?.avatar_url || undefined}
                                  size={42}
                                />
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                                    <span style={{ fontWeight: 700, fontSize: 15 }}>
                                      {s.topic || 'Mentoring session'}
                                    </span>
                                    <Badge variant={statusBadgeVariant(s.status)}>
                                      {sessionStatusLabel(s.status)}
                                    </Badge>
                                  </div>
                                  <div className="fm-muted" style={{ fontSize: 13, marginTop: 4 }}>
                                    {mentorName} · {s.duration_min} min
                                  </div>
                                  <div
                                    className="fm-muted"
                                    style={{
                                      fontSize: 12,
                                      marginTop: 4,
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: 6,
                                    }}
                                  >
                                    <Icon name="calendar" size={14} />
                                    <span>{formatInstant(s.scheduled_at)} (Asia/Kolkata)</span>
                                  </div>
                                </div>
                              </div>

                              <div className="fm-list-row__right">
                                <Link
                                  href={`/startup/sessions/${s.id}`}
                                  className="fm-btn fm-btn--sm-outline"
                                >
                                  Details
                                </Link>
                                {s.status === 'scheduled' ? (
                                  <>
                                    <Button
                                      variant="primary"
                                      loading={confirmingId === s.id}
                                      onClick={() => handleConfirm(s)}
                                      style={{ minHeight: 36, padding: '0 14px', fontSize: 13 }}
                                    >
                                      Accept session
                                    </Button>
                                    <Button
                                      variant="ghost"
                                      onClick={() => openReschedule(s)}
                                      style={{ minHeight: 36, padding: '0 14px', fontSize: 13 }}
                                    >
                                      Request change
                                    </Button>
                                  </>
                                ) : s.status === 'confirmed' ? (
                                  <Button
                                    variant="dark"
                                    onClick={() => handleJoin(s)}
                                    style={{ minHeight: 36, padding: '0 14px', fontSize: 13 }}
                                  >
                                    <span>Join session</span>
                                    <Icon name="openElsewhere" size={14} />
                                  </Button>
                                ) : null}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )
                  ) : past.length === 0 ? (
                    <EmptyState
                      icon="documents"
                      title="No past sessions yet"
                      description="Completed, cancelled and missed sessions will appear here with notes."
                      actionLabel="View upcoming sessions"
                      onAction={() => setTab('upcoming')}
                    />
                  ) : (
                    <div className="fm-list">
                      {past.map((s) => {
                        const mentor = mentorOf(s);
                        const mentorName = mentor?.display_name || 'Mentor';
                        return (
                          <div
                            key={s.id}
                            className="fm-list-row"
                            style={{ padding: '14px 0' }}
                          >
                            <div className="fm-list-row__left">
                              <Avatar
                                name={mentorName}
                                src={mentor?.avatar_url || undefined}
                                size={38}
                              />
                              <div style={{ minWidth: 0 }}>
                                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                                  <span style={{ fontWeight: 600, fontSize: 14 }}>
                                    {s.topic || 'Mentoring session'}
                                  </span>
                                  <Badge variant={statusBadgeVariant(s.status)}>
                                    {sessionStatusLabel(s.status)}
                                  </Badge>
                                </div>
                                <div className="fm-muted" style={{ fontSize: 12, marginTop: 3 }}>
                                  {mentorName} · {formatInstant(s.scheduled_at)} · {s.duration_min} min
                                </div>
                              </div>
                            </div>
                            <div className="fm-list-row__right">
                              {s.summary ? (
                                <Link
                                  href={`/startup/sessions/${s.id}`}
                                  className="fm-btn fm-btn--sm-outline"
                                >
                                  <Icon name="documents" size={14} />
                                  <span>View notes</span>
                                </Link>
                              ) : (
                                <Link
                                  href={`/startup/sessions/${s.id}`}
                                  className="fm-btn fm-btn--sm-outline"
                                >
                                  Details
                                </Link>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Card>

                {/* Right column: Hero + Summary */}
                <div
                  style={{
                    flex: '1 1 300px',
                    minWidth: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 'var(--fm-gap)',
                  }}
                >
                  <Card variant="hero">
                    <div className="fm-eyebrow" style={{ color: 'rgba(246,241,231,0.72)' }}>
                      Next up
                    </div>
                    {nextSession ? (
                      <>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 12 }}>
                          <Avatar
                            name={mentorOf(nextSession)?.display_name || 'Mentor'}
                            src={mentorOf(nextSession)?.avatar_url || undefined}
                            size={44}
                          />
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 700, fontSize: 17, lineHeight: 1.3 }}>
                              {nextSession.topic || 'Mentoring session'}
                            </div>
                            <div style={{ fontSize: 13, opacity: 0.85, marginTop: 2 }}>
                              {mentorOf(nextSession)?.display_name || 'Mentor'} · {nextSession.duration_min} min
                            </div>
                          </div>
                        </div>

                        <div
                          style={{
                            marginTop: 14,
                            fontSize: 13,
                            opacity: 0.9,
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                          }}
                        >
                          <Icon name="calendar" size={16} />
                          <span>{formatInstant(nextSession.scheduled_at)} (Asia/Kolkata)</span>
                        </div>

                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 18 }}>
                          {nextSession.status === 'scheduled' ? (
                            <Button
                              variant="light"
                              loading={confirmingId === nextSession.id}
                              onClick={() => handleConfirm(nextSession)}
                            >
                              Accept session
                            </Button>
                          ) : (
                            <Button variant="light" onClick={() => handleJoin(nextSession)}>
                              <span>Join session</span>
                              <Icon name="openElsewhere" size={16} />
                            </Button>
                          )}
                          <Link
                            href={`/startup/sessions/${nextSession.id}`}
                            className="fm-btn"
                            style={{
                              border: '1px solid rgba(246,241,231,0.32)',
                              color: 'var(--fm-cream)',
                              background: 'transparent',
                            }}
                          >
                            Details
                          </Link>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="fm-display" style={{ fontSize: 22, fontWeight: 700, marginTop: 10 }}>
                          No session scheduled
                        </div>
                        <p style={{ fontSize: 13, opacity: 0.85, margin: '8px 0 18px', lineHeight: 1.5 }}>
                          {activeMentorships.length > 0
                            ? 'Coordinate a slot with one of your active mentors or review past notes.'
                            : 'Connect with a mentor to start booking advisory sessions.'}
                        </p>
                        <Link
                          href={activeMentorships.length > 0 ? '/startup/mentors' : '/startup/mentors/find'}
                          className="fm-btn fm-btn--light"
                          style={{ color: 'var(--fm-green-deep)' }}
                        >
                          <span>{activeMentorships.length > 0 ? 'Go to mentors' : 'Find a mentor'}</span>
                          <Icon name="next" size={16} />
                        </Link>
                      </>
                    )}
                  </Card>

                  <Card>
                    <div className="fm-eyebrow">Mentorships</div>
                    <div className="fm-display" style={{ fontSize: 20, fontWeight: 700, marginTop: 6 }}>
                      {activeMentorships.length > 0
                        ? `${activeMentorships.length} active mentor${activeMentorships.length === 1 ? '' : 's'}`
                        : 'No active mentors'}
                    </div>
                    <p className="fm-muted" style={{ fontSize: 13, margin: '6px 0 14px', lineHeight: 1.5 }}>
                      Join links unlock 10 minutes before confirmed sessions. You can propose a time change on any scheduled invite.
                    </p>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      <Link href="/startup/mentors" className="fm-btn fm-btn--sm-outline">
                        My mentors
                      </Link>
                      <Link href="/startup/mentors/requests" className="fm-btn fm-btn--sm-outline">
                        Requests
                      </Link>
                    </div>
                  </Card>
                </div>
              </div>
            </>
          )}

          {/* Reschedule modal */}
          <Modal
            open={Boolean(rescheduleSession)}
            onOpenChange={(open) => {
              if (!open) {
                setRescheduleSession(null);
                setRescheduleErr('');
              }
            }}
            title="Request change to session"
            description="Cannot make the scheduled time? Propose a new date and time. Your mentor will see the updated schedule and can accept or adjust."
            footer={
              <>
                <Button
                  variant="ghost"
                  onClick={() => {
                    setRescheduleSession(null);
                    setRescheduleErr('');
                  }}
                >
                  Cancel
                </Button>
                <Button
                  variant="dark"
                  loading={savingReschedule}
                  onClick={submitReschedule}
                >
                  {savingReschedule ? 'Sending request…' : 'Send change request'}
                </Button>
              </>
            }
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label
                  htmlFor="fm-reschedule-date"
                  style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}
                >
                  New date (Asia/Kolkata)
                </label>
                <input
                  id="fm-reschedule-date"
                  type="date"
                  value={rescheduleDate}
                  onChange={(e) => setRescheduleDate(e.target.value)}
                  style={{
                    width: '100%',
                    minHeight: 44,
                    padding: '0 12px',
                    borderRadius: 'var(--fm-r-sm)',
                    border: '1px solid var(--fm-border)',
                    background: 'var(--fm-surface)',
                    color: 'var(--fm-ink)',
                    fontSize: 14,
                  }}
                />
              </div>
              <div>
                <label
                  htmlFor="fm-reschedule-time"
                  style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}
                >
                  New time
                </label>
                <input
                  id="fm-reschedule-time"
                  type="time"
                  value={rescheduleTime}
                  onChange={(e) => setRescheduleTime(e.target.value)}
                  style={{
                    width: '100%',
                    minHeight: 44,
                    padding: '0 12px',
                    borderRadius: 'var(--fm-r-sm)',
                    border: '1px solid var(--fm-border)',
                    background: 'var(--fm-surface)',
                    color: 'var(--fm-ink)',
                    fontSize: 14,
                  }}
                />
              </div>
              {rescheduleErr && (
                <div
                  role="alert"
                  style={{
                    padding: '10px 12px',
                    borderRadius: 'var(--fm-r-sm)',
                    background: 'var(--fm-amber-bg)',
                    border: '1px solid var(--fm-amber-border)',
                    color: 'var(--fm-amber-ink)',
                    fontSize: 13,
                  }}
                >
                  {rescheduleErr}
                </div>
              )}
            </div>
          </Modal>
        </div>
      )}
    </AppShell>
  );
}

export default function StartupSessionsPage() {
  return (
    <ToastProvider>
      <SessionsContent />
    </ToastProvider>
  );
}
