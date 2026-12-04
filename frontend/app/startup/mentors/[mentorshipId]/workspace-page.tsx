'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { StartupAgreementPanel } from '@/components/agreement-ui';
import {
  formatDate,
  formatInstant,
  MENTORSHIP_STATUS_LABEL,
  SESSION_STATUS_LABEL,
} from '@/lib/mentorship-labels';
import {
  AppShell,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { MentorshipWorkspaceSkeleton } from './loading';

type WorkspaceMentorship = {
  id: string;
  status: string;
  startup_org_id?: string | null;
  started_on?: string | null;
  cadence?: string | null;
  goal?: string | null;
  needs?: string[] | null;
  fee_amount?: number | string | null;
  currency?: string | null;
  equity_pct?: number | string | null;
  terms?: string | null;
  created_at: string;
  updated_at: string;
  last_session_at?: string | null;
  startup?: { display_name?: string | null } | null;
  mentor?: {
    display_name?: string | null;
    avatar_url?: string | null;
    avatar_initials?: string | null;
    headline?: string | null;
  } | null;
};

type WorkspaceSession = {
  id: string;
  topic?: string | null;
  status: string;
  scheduled_at: string;
  duration_min: number;
};

type WorkspaceTask = {
  id: string;
  title: string;
  status: string;
  due_on?: string | null;
};

type ReadinessBoard = {
  summary?: {
    criteria_signed_off?: number | null;
    criteria_total?: number | null;
  } | null;
} | null;

function mentorshipStatusLabel(status: string): string {
  return (MENTORSHIP_STATUS_LABEL as Record<string, string>)[status] || status;
}

function sessionStatusLabel(status: string): string {
  return (SESSION_STATUS_LABEL as Record<string, string>)[status] || status;
}

function mentorshipBadgeVariant(status: string): 'soft' | 'warn' | 'neutral' {
  if (status === 'active' || status === 'completed') return 'soft';
  if (status === 'requested' || status === 'declined' || status === 'cancelled') return 'warn';
  return 'neutral';
}

function sessionBadgeVariant(status: string): 'soft' | 'warn' | 'neutral' {
  if (status === 'confirmed' || status === 'completed') return 'soft';
  if (status === 'cancelled' || status === 'no_show') return 'warn';
  return 'neutral';
}

function WorkspaceContent({ mentorshipId }: { mentorshipId: string }) {
  const { user } = useAuth() as { user: { display_name?: string; avatar_url?: string } | null };
  const { toast } = useToast();

  const [mentorship, setMentorship] = useState<WorkspaceMentorship | null>(null);
  const [sessions, setSessions] = useState<WorkspaceSession[]>([]);
  const [tasks, setTasks] = useState<WorkspaceTask[]>([]);
  const [readiness, setReadiness] = useState<ReadinessBoard>(null);
  const [agreement, setAgreement] = useState<unknown>(null);
  const [role, setRole] = useState<string | null>(null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error' | 'notfound'>('loading');
  const [errorMsg, setErrorMsg] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [actionBusy, setActionBusy] = useState(false);

  useEffect(() => {
    if (!mentorshipId) {
      setPhase('notfound');
      return undefined;
    }
    let alive = true;
    setPhase('loading');
    setErrorMsg('');

    (async () => {
      try {
        const [ws, orgs] = await Promise.all([
          api.mentorWorkspace.get(mentorshipId),
          api.organizations.mine(),
        ]);
        if (!alive) return;
        const m = ws.mentorship as WorkspaceMentorship;
        setMentorship(m);
        setAgreement(ws.agreement || null);
        setRole(orgs.find((o) => o.id === m.startup_org_id)?.my_role || null);

        const [sessionsRes, tasksRes, readinessRes] = await Promise.allSettled([
          api.sessions.forMentorship(mentorshipId, { limit: 50 }),
          m.startup_org_id
            ? api.tasks.list(m.startup_org_id, { limit: 50 })
            : Promise.resolve({ items: [] }),
          m.startup_org_id ? api.readiness.board(m.startup_org_id) : Promise.resolve(null),
        ]);

        if (!alive) return;

        if (sessionsRes.status === 'fulfilled') {
          setSessions((sessionsRes.value.items || []) as WorkspaceSession[]);
        } else {
          throw sessionsRes.reason;
        }
        if (tasksRes.status === 'fulfilled') {
          setTasks((tasksRes.value.items || []) as WorkspaceTask[]);
        } else {
          throw tasksRes.reason;
        }
        if (readinessRes.status === 'fulfilled') {
          setReadiness((readinessRes.value as ReadinessBoard) ?? null);
        } else {
          throw readinessRes.reason;
        }

        setPhase('ready');
      } catch (err) {
        if (!alive) return;
        if (err instanceof ApiError && err.status === 404) {
          setPhase('notfound');
          setErrorMsg('Mentorship engagement not found.');
        } else {
          setPhase('error');
          setErrorMsg(err instanceof ApiError ? err.message : 'Could not load mentorship workspace.');
        }
      }
    })();

    return () => {
      alive = false;
    };
  }, [mentorshipId, reloadKey]);

  const handlePause = async () => {
    if (!mentorship || actionBusy) return;
    setActionBusy(true);
    try {
      await api.mentorships.pause(mentorship.id);
      toast({ title: 'Mentorship paused.' });
      setReloadKey((n) => n + 1);
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not pause mentorship.',
        variant: 'warn',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleResume = async () => {
    if (!mentorship || actionBusy) return;
    setActionBusy(true);
    try {
      await api.mentorships.resume(mentorship.id);
      toast({ title: 'Mentorship resumed.' });
      setReloadKey((n) => n + 1);
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not resume mentorship.',
        variant: 'warn',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const upcomingSessions = useMemo(
    () =>
      sessions
        .filter((s) => s.status === 'scheduled' && new Date(s.scheduled_at) > new Date())
        .sort((a, b) => new Date(a.scheduled_at).getTime() - new Date(b.scheduled_at).getTime()),
    [sessions]
  );

  const nextSession = upcomingSessions[0] ?? null;

  return (
    <AppShell
      role="startup"
      userName={user?.display_name || undefined}
      userAvatarUrl={user?.avatar_url || undefined}
    >
      {phase === 'loading' ? (
        <MentorshipWorkspaceSkeleton />
      ) : phase === 'notfound' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Startup', href: '/startup/dashboard' },
              { label: 'Mentorship', href: '/startup/mentors' },
              { label: 'Not found' },
            ]}
            title="Mentorship not found"
            subtitle="This engagement does not exist or you do not have access to it."
          />
          <Card variant="lg">
            <EmptyState
              icon="mentor"
              title="Mentorship not found"
              description="Return to your mentors overview to open an active engagement or request a new mentor."
              actionLabel="Back to mentors"
              actionHref="/startup/mentors"
            />
          </Card>
        </div>
      ) : phase === 'error' || !mentorship ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Startup', href: '/startup/dashboard' },
              { label: 'Mentorship', href: '/startup/mentors' },
              { label: 'Workspace' },
            ]}
            title="Mentorship workspace"
            actions={
              <Link href="/startup/mentors" className="fm-btn fm-btn--ghost">
                Back to mentors
              </Link>
            }
          />
          <Card variant="warn">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Icon name="warning" size={18} />
                <div>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>Could not load mentorship</div>
                  <div style={{ fontSize: 13, color: 'var(--fm-amber-ink)', marginTop: 2 }}>
                    {errorMsg || 'An unexpected error occurred.'}
                  </div>
                </div>
              </div>
              <Button variant="dark" onClick={() => setReloadKey((n) => n + 1)}>
                Retry
              </Button>
            </div>
          </Card>
        </div>
      ) : (
        (() => {
          const m = mentorship;
          const mentorName = m.mentor?.display_name || 'Mentor';
          const statusText = mentorshipStatusLabel(m.status);
          const subtitleParts = [statusText];
          if (m.started_on) subtitleParts.push(`Started ${formatDate(m.started_on)}`);
          if (m.cadence) subtitleParts.push(m.cadence);
          const readinessSignedOff = readiness?.summary?.criteria_signed_off;
          const readinessTotal = readiness?.summary?.criteria_total;
          const hasReadiness =
            typeof readinessSignedOff === 'number' && typeof readinessTotal === 'number' && readinessTotal > 0;

          const tabItems = [
            {
              value: 'overview',
              label: 'Overview',
              content: (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                  <div>
                    <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 8 }}>
                      Shared goals & focus areas
                    </div>
                    {m.goal ? (
                      <div
                        style={{
                          padding: 14,
                          borderRadius: 'var(--fm-r-sm)',
                          border: '1px solid var(--fm-border)',
                          background: 'var(--fm-bg)',
                        }}
                      >
                        <div className="fm-muted" style={{ fontSize: 12, fontWeight: 600 }}>
                          Primary goal
                        </div>
                        <div style={{ fontSize: 14, fontWeight: 600, marginTop: 4 }}>{m.goal}</div>
                      </div>
                    ) : null}

                    {m.needs && m.needs.length > 0 ? (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
                        {m.needs.map((need) => (
                          <Badge key={need} variant="neutral">
                            {need}
                          </Badge>
                        ))}
                      </div>
                    ) : null}

                    {!m.goal && (!m.needs || m.needs.length === 0) && (
                      <p className="fm-muted" style={{ fontSize: 13, margin: 0 }}>
                        No goals or focus areas listed for this mentorship yet.
                      </p>
                    )}
                  </div>
                </div>
              ),
            },
            {
              value: 'plan',
              label: 'Plan',
              content: (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div
                    style={{
                      padding: 14,
                      borderRadius: 'var(--fm-r-sm)',
                      border: '1px solid var(--fm-border)',
                    }}
                  >
                    <div className="fm-muted" style={{ fontSize: 12, fontWeight: 600 }}>
                      Cadence & meeting format
                    </div>
                    <div style={{ fontSize: 15, fontWeight: 700, marginTop: 4 }}>
                      {m.cadence || 'Flexible'}
                    </div>
                    <div className="fm-muted" style={{ fontSize: 13, marginTop: 6 }}>
                      Session fee:{' '}
                      {m.fee_amount ? `${m.currency || 'INR'} ${m.fee_amount} per session` : 'Unpaid / standard terms'}
                    </div>
                    {m.equity_pct ? (
                      <div className="fm-muted" style={{ fontSize: 13, marginTop: 4 }}>
                        Equity advisory: {m.equity_pct}%
                      </div>
                    ) : null}
                  </div>

                  {m.terms && (
                    <div
                      style={{
                        padding: 14,
                        borderRadius: 'var(--fm-r-sm)',
                        border: '1px solid var(--fm-border)',
                      }}
                    >
                      <div className="fm-muted" style={{ fontSize: 12, fontWeight: 600 }}>
                        Engagement terms
                      </div>
                      <p className="fm-muted" style={{ fontSize: 13, margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>
                        {m.terms}
                      </p>
                    </div>
                  )}

                  {m.needs && m.needs.length > 0 && (
                    <div
                      style={{
                        padding: 14,
                        borderRadius: 'var(--fm-r-sm)',
                        border: '1px solid var(--fm-border)',
                      }}
                    >
                      <div className="fm-muted" style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}>
                        Focus areas
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        {m.needs.map((n) => (
                          <Badge key={n} variant="neutral">
                            {n}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              ),
            },
            {
              value: 'sessions',
              label: `Sessions (${sessions.length})`,
              content: (
                <div>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      marginBottom: 12,
                    }}
                  >
                    <span className="fm-muted" style={{ fontSize: 13 }}>
                      {sessions.length} total session{sessions.length === 1 ? '' : 's'}
                    </span>
                    <Link
                      href={`/startup/sessions?mentorship_id=${m.id}`}
                      className="fm-btn fm-btn--sm-outline"
                    >
                      <span>Manage all sessions</span>
                      <Icon name="next" size={14} />
                    </Link>
                  </div>

                  {sessions.length === 0 ? (
                    <EmptyState
                      icon="calendar"
                      title="No sessions recorded yet"
                      description="Schedule or manage your mentoring sessions from the sessions hub."
                      actionLabel="Schedule first session"
                      actionHref={`/startup/sessions?mentorship_id=${m.id}`}
                    />
                  ) : (
                    <div className="fm-list">
                      {sessions.map((s) => (
                        <div key={s.id} className="fm-list-row" style={{ padding: '12px 0' }}>
                          <div className="fm-list-row__left">
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 600, fontSize: 14 }}>
                                {s.topic || 'Mentoring session'}
                              </div>
                              <div className="fm-muted" style={{ fontSize: 12, marginTop: 2 }}>
                                {formatDate(s.scheduled_at)} · {s.duration_min} mins
                              </div>
                            </div>
                          </div>
                          <div className="fm-list-row__right">
                            <Badge variant={sessionBadgeVariant(s.status)}>
                              {sessionStatusLabel(s.status)}
                            </Badge>
                            <Link
                              href={`/startup/sessions/${s.id}`}
                              className="fm-btn fm-btn--sm-outline"
                            >
                              Details
                            </Link>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ),
            },
            {
              value: 'deliverables',
              label: 'Deliverables',
              content: (
                <div>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      marginBottom: 12,
                    }}
                  >
                    <span className="fm-muted" style={{ fontSize: 13 }}>
                      Deliverables & tasks
                    </span>
                    <Link href="/startup/tasks" className="fm-btn fm-btn--sm-outline">
                      <span>Open task board</span>
                      <Icon name="next" size={14} />
                    </Link>
                  </div>

                  {tasks.length === 0 ? (
                    <EmptyState
                      icon="deliverables"
                      title="No tasks created yet"
                      description="Tasks and deliverables for your startup will show up here once added."
                      actionLabel="Open task board"
                      actionHref="/startup/tasks"
                    />
                  ) : (
                    <div className="fm-list">
                      {tasks.slice(0, 8).map((t) => (
                        <div key={t.id} className="fm-list-row" style={{ padding: '12px 0' }}>
                          <div className="fm-list-row__left">
                            <Icon name="deliverables" size={16} />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontWeight: 600, fontSize: 14 }}>{t.title}</div>
                              {t.due_on ? (
                                <div className="fm-muted" style={{ fontSize: 12, marginTop: 2 }}>
                                  Due {t.due_on}
                                </div>
                              ) : null}
                            </div>
                          </div>
                          <div className="fm-list-row__right">
                            <Badge variant="neutral">{t.status.replace('_', ' ')}</Badge>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ),
            },
            {
              value: 'notes',
              label: 'Notes',
              content: (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <p className="fm-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
                    Session summaries, notes, and action items are captured directly on each session.
                  </p>
                  <div
                    style={{
                      padding: 16,
                      borderRadius: 'var(--fm-r-sm)',
                      background: 'var(--fm-bg)',
                      border: '1px solid var(--fm-border)',
                    }}
                  >
                    <div style={{ fontWeight: 700, fontSize: 14 }}>Access session notes</div>
                    <p className="fm-muted" style={{ fontSize: 13, margin: '6px 0 14px', lineHeight: 1.5 }}>
                      Open any completed or past session to view notes, agreed action items, and attendance records.
                    </p>
                    <Link
                      href={`/startup/sessions?mentorship_id=${m.id}`}
                      className="fm-btn fm-btn--sm-outline"
                    >
                      <span>View session notes</span>
                      <Icon name="next" size={14} />
                    </Link>
                  </div>
                </div>
              ),
            },
            {
              value: 'files',
              label: 'Files',
              content: (
                <EmptyState
                  icon="documents"
                  title="Shared documents"
                  description="Access decks, pitch materials, and documents in your Startup Profile and Data Room."
                  actionLabel="Open Startup Profile"
                  actionHref="/startup/profile"
                />
              ),
            },
          ];

          return (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
              <PageHeader
                breadcrumbs={[
                  { label: 'Startup', href: '/startup/dashboard' },
                  { label: 'Mentorship', href: '/startup/mentors' },
                  { label: mentorName },
                ]}
                title={`Mentorship with ${mentorName}`}
                subtitle={`${m.startup?.display_name || 'Your startup'} · ${subtitleParts.join(' · ')}`}
                actions={
                  <>
                    <Link href="/startup/mentors" className="fm-btn fm-btn--ghost">
                      Back to mentors
                    </Link>
                    <Link
                      href={`/startup/sessions?mentorship_id=${m.id}`}
                      className="fm-btn fm-btn--ghost"
                    >
                      <Icon name="calendar" size={16} />
                      <span>Book session</span>
                    </Link>
                    <Link href="/startup/messages" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
                      <Icon name="message" size={16} />
                      <span>Message</span>
                    </Link>
                  </>
                }
              />

              {/* Hero row (2:1) */}
              <div className="fm-row">
                <Card variant="hero" style={{ flex: '2 1 520px', minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                    <Avatar
                      name={mentorName}
                      src={m.mentor?.avatar_url || undefined}
                      size={48}
                    />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                        <span className="fm-display" style={{ fontSize: 20, fontWeight: 700 }}>
                          {mentorName}
                        </span>
                        <Badge variant={mentorshipBadgeVariant(m.status)}>{statusText}</Badge>
                      </div>
                      {m.mentor?.headline ? (
                        <div style={{ fontSize: 13, opacity: 0.85, marginTop: 2 }}>
                          {m.mentor.headline}
                        </div>
                      ) : null}
                    </div>
                  </div>

                  <p style={{ fontSize: 14, opacity: 0.92, margin: '14px 0 0', lineHeight: 1.5 }}>
                    {m.goal || 'Coordinate sessions, readiness sign-off, and deliverables with your mentor.'}
                  </p>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 18 }}>
                    <Link
                      href={`/startup/sessions?mentorship_id=${m.id}`}
                      className="fm-btn fm-btn--light"
                      style={{ color: 'var(--fm-green-deep)' }}
                    >
                      <Icon name="calendar" size={16} />
                      <span>Manage sessions</span>
                    </Link>
                    <Link
                      href={`/startup/mentors/${m.id}/billing`}
                      className="fm-btn"
                      style={{
                        border: '1px solid rgba(246,241,231,0.32)',
                        color: 'var(--fm-cream)',
                        background: 'transparent',
                      }}
                    >
                      Agreement & billing
                    </Link>
                  </div>
                </Card>

                <Card
                  variant="lg"
                  style={{
                    flex: '1 1 300px',
                    minWidth: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: 16,
                  }}
                >
                  <div>
                    <div className="fm-eyebrow">Readiness sign-off</div>
                    <div className="fm-display" style={{ fontSize: 28, fontWeight: 700, marginTop: 4 }}>
                      {hasReadiness ? `${readinessSignedOff} of ${readinessTotal}` : '—'}
                    </div>
                    <Link
                      href="/startup/readiness"
                      style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: 4,
                        fontSize: 13,
                        fontWeight: 600,
                        color: 'var(--fm-green)',
                        marginTop: 4,
                        textDecoration: 'none',
                      }}
                    >
                      <span>View checklist</span>
                      <Icon name="next" size={14} />
                    </Link>
                  </div>

                  <div style={{ borderTop: '1px solid var(--fm-border)', paddingTop: 14 }}>
                    <div className="fm-eyebrow">Next session</div>
                    {nextSession ? (
                      <>
                        <div style={{ fontWeight: 700, fontSize: 14, marginTop: 4 }}>
                          {formatInstant(nextSession.scheduled_at)}
                        </div>
                        <div className="fm-muted" style={{ fontSize: 12, marginTop: 2 }}>
                          {nextSession.topic || 'Mentoring session'}
                        </div>
                      </>
                    ) : (
                      <>
                        <div style={{ fontWeight: 600, fontSize: 14, marginTop: 4 }}>
                          No session scheduled
                        </div>
                        <Link
                          href={`/startup/sessions?mentorship_id=${m.id}`}
                          style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 4,
                            fontSize: 13,
                            fontWeight: 600,
                            color: 'var(--fm-green)',
                            marginTop: 4,
                            textDecoration: 'none',
                          }}
                        >
                          <span>Schedule session</span>
                          <Icon name="next" size={14} />
                        </Link>
                      </>
                    )}
                  </div>
                </Card>
              </div>

              {/* Content row (1.5:1) */}
              <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                <Card variant="lg" style={{ flex: '1.5 1 520px', minWidth: 0 }}>
                  <Tabs items={tabItems} defaultValue="overview" />
                </Card>

                <aside
                  style={{
                    flex: '1 1 300px',
                    minWidth: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 'var(--fm-gap)',
                  }}
                >
                  <Card>
                    <div className="fm-eyebrow" style={{ marginBottom: 10 }}>
                      Engagement controls
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                      <Avatar
                        name={mentorName}
                        src={m.mentor?.avatar_url || undefined}
                        size={42}
                      />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 700, fontSize: 14 }}>{mentorName}</div>
                        <div style={{ marginTop: 4 }}>
                          <Badge variant={mentorshipBadgeVariant(m.status)}>{statusText}</Badge>
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
                      <Link
                        href={`/startup/mentors/${m.id}/billing`}
                        className="fm-btn fm-btn--sm-outline"
                      >
                        Agreement & billing
                      </Link>
                      {role === 'viewer' ? (
                        <Badge variant="neutral">{statusText}</Badge>
                      ) : m.status === 'active' ? (
                        <Button
                          variant="ghost"
                          loading={actionBusy}
                          onClick={handlePause}
                          style={{ minHeight: 36, padding: '0 14px', fontSize: 13 }}
                        >
                          Pause mentorship
                        </Button>
                      ) : m.status === 'paused' ? (
                        <Button
                          variant="primary"
                          loading={actionBusy}
                          onClick={handleResume}
                          style={{ minHeight: 36, padding: '0 14px', fontSize: 13 }}
                        >
                          Resume mentorship
                        </Button>
                      ) : null}
                    </div>
                  </Card>

                  <Card>
                    <div className="fm-eyebrow" style={{ marginBottom: 10 }}>
                      Agreement
                    </div>
                    <StartupAgreementPanel
                      summary={agreement}
                      mentorship={m}
                      role={role}
                      onChanged={(msg: string) => {
                        toast({ title: msg });
                        setReloadKey((n) => n + 1);
                      }}
                    />
                  </Card>

                  <Card>
                    <div className="fm-eyebrow" style={{ marginBottom: 10 }}>
                      Recent activity
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }} className="fm-muted">
                      <div>Created on {formatDate(m.created_at)}</div>
                      <div>
                        Last session: {m.last_session_at ? formatInstant(m.last_session_at) : 'None held yet'}
                      </div>
                      <div>Updated: {formatDate(m.updated_at)}</div>
                    </div>
                  </Card>
                </aside>
              </div>
            </div>
          );
        })()
      )}
    </AppShell>
  );
}

export default function MentorshipWorkspacePage({ mentorshipId }: { mentorshipId: string }) {
  return (
    <ToastProvider>
      <WorkspaceContent mentorshipId={mentorshipId} />
    </ToastProvider>
  );
}
