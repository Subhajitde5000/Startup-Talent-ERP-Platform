'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import {
  AppShell,
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  ProgressBar,
  ProgressRing,
  StatCard,
} from '@/components/ui/index';
import { MentorsOverviewSkeleton } from './loading';

const STAGE_LABEL: Record<string, string> = {
  idea: 'Idea',
  prototype: 'Prototype',
  early_revenue: 'Early revenue',
  growth: 'Growth',
  mature: 'Mature',
};

const READINESS_LABEL: Record<string, string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  submitted: 'Submitted',
  signed_off: 'Signed off',
  rejected: 'Needs work',
};

export default function MentorsOverviewPage() {
  const { user } = useAuth() as { user: { display_name?: string; avatar_url?: string } | null };

  const [org, setOrg] = useState<any>(null);
  const [mentorships, setMentorships] = useState<any[]>([]);
  const [sessions, setSessions] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [readiness, setReadiness] = useState<any>(null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    setPhase('loading');
    setError('');
    (async () => {
      try {
        const orgs = await api.organizations.mine();
        const startup = orgs.find((o) => o.type === 'startup') || null;
        if (!alive) return;
        if (!startup) {
          setOrg(null);
          setMentorships([]);
          setSessions([]);
          setTasks([]);
          setReadiness(null);
          setPhase('ready');
          return;
        }
        setOrg(startup);
        const allPages = async <T,>(load: (offset: number) => Promise<{ items: T[]; total: number }>) => {
          const items: T[] = [];
          for (let offset = 0; ; ) {
            const page = await load(offset);
            items.push(...page.items);
            offset += page.items.length;
            if (!page.items.length || offset >= page.total) return items;
          }
        };
        const [ms, sess, tks, board] = await Promise.all([
          allPages((offset) => api.mentorWorkspace.overview(startup.id, { limit: 50, offset }).then((r) => r.mentorships)),
          allPages((offset) => api.sessions.list({ limit: 50, offset })),
          api.tasks.listAll(startup.id),
          api.readiness.board(startup.id),
        ]);
        if (!alive) return;
        const ids = new Set(ms.map((m) => m.id));
        setMentorships(ms);
        setSessions(sess.filter((s) => ids.has(s.mentorship_id)));
        setTasks(tks);
        setReadiness(board);
        setPhase('ready');
      } catch (err) {
        if (!alive) return;
        setError(err instanceof ApiError ? err.message : 'Could not load overview data.');
        setPhase('error');
      }
    })();
    return () => {
      alive = false;
    };
  }, [reloadKey]);

  const activeMentorships = mentorships.filter((m) => m.status === 'active');
  const pendingRequests = mentorships.filter((m) => m.status === 'requested');
  const completedSessionsCount = sessions.filter((s) => s.status === 'completed').length;
  const dueTasks = tasks.filter((t) => t.status === 'todo' || t.status === 'in_progress');

  const readinessSummary = readiness?.summary;
  const readinessSignedOff = readinessSummary ? readinessSummary.criteria_signed_off : null;
  const readinessTotal = readinessSummary ? readinessSummary.criteria_total : null;
  const readinessPct = readinessSummary ? readinessSummary.readiness_pct : 0;
  const readinessItems = readiness?.items || [];

  const upcomingSessions = sessions
    .filter((s) => s.status === 'scheduled' && new Date(s.scheduled_at) > new Date())
    .sort((a, b) => new Date(a.scheduled_at).getTime() - new Date(b.scheduled_at).getTime());
  const nextSession = upcomingSessions[0] || null;
  const stageName = org?.stage ? STAGE_LABEL[org.stage] || org.stage : 'your startup';

  return (
    <AppShell role="startup" userName={user?.display_name} userAvatarUrl={user?.avatar_url}>
      {phase === 'loading' ? (
        <MentorsOverviewSkeleton />
      ) : phase === 'error' ? (
        <>
          <PageHeader
            breadcrumbs={[{ label: `${org?.name || 'Your startup'} · Mentors` }]}
            title="Mentors"
            subtitle="Find the right guidance and make meaningful progress toward readiness."
            actions={
              <Link href="/startup/mentors/find" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
                <Icon name="search" size={16} />
                Find a mentor
              </Link>
            }
          />
          <Card variant="warn" role="alert">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
              <div>
                <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                  Could not load overview
                </h2>
                <p style={{ margin: '4px 0 0', fontSize: 14 }}>{error || 'An unexpected error occurred.'}</p>
              </div>
              <Button variant="dark" onClick={() => setReloadKey((k) => k + 1)}>Retry</Button>
            </div>
          </Card>
        </>
      ) : !org ? (
        <EmptyState
          icon="startupProfile"
          title="No startup organization yet"
          description="Create your startup organization to find mentors and track readiness."
          actionLabel="Go to profile"
          actionHref="/startup/profile"
        />
      ) : (
        <>
          <PageHeader
            breadcrumbs={[{ label: `${org.name} · Mentors` }]}
            title="Mentors"
            subtitle="Find the right guidance and make meaningful progress toward readiness."
            actions={
              <>
                <Link href="/startup/mentors/requests" className="fm-btn fm-btn--ghost">
                  Requests
                </Link>
                <Link href="/startup/sessions" className="fm-btn fm-btn--ghost">
                  Sessions
                </Link>
                <Link href="/startup/mentors/find" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
                  <Icon name="search" size={16} />
                  Find a mentor
                </Link>
              </>
            }
          />

          {/* Hero Row (2:1) */}
          <div className="fm-row">
            <Card variant="hero" style={{ flex: '2 1 520px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 16 }}>
              {nextSession ? (
                <>
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#BFD8CB' }}>
                      Next session
                    </div>
                    <h2 className="fm-display" style={{ margin: '6px 0 0', fontSize: 30, lineHeight: 1.15 }}>
                      {nextSession.topic || 'Mentoring Session'}
                    </h2>
                    <p style={{ margin: '8px 0 0', fontSize: 14, color: '#DCEBE3' }}>
                      {new Date(nextSession.scheduled_at).toLocaleDateString('en-US', {
                        weekday: 'long',
                        month: 'long',
                        day: 'numeric',
                      })}{' '}
                      ·{' '}
                      {new Date(nextSession.scheduled_at).toLocaleTimeString('en-US', {
                        hour: 'numeric',
                        minute: '2-digit',
                      })}{' '}
                      · {nextSession.duration_min} min
                      {nextSession.attendees?.length
                        ? ` · ${nextSession.attendees.map((a: any) => a.display_name).join(', ')}`
                        : ''}
                    </p>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                    {nextSession.meeting_url ? (
                      <a
                        href={nextSession.meeting_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="fm-btn fm-btn--light"
                      >
                        Join session
                        <Icon name="openElsewhere" size={16} />
                      </a>
                    ) : (
                      <Link href="/startup/sessions" className="fm-btn fm-btn--light">
                        View session
                        <Icon name="next" size={16} />
                      </Link>
                    )}
                    <Link href="/startup/sessions" className="fm-btn fm-btn--ghost">
                      All sessions
                    </Link>
                  </div>
                </>
              ) : (
                <>
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#BFD8CB' }}>
                      Mentor workspace
                    </div>
                    <h2 className="fm-display" style={{ margin: '6px 0 0', fontSize: 30, lineHeight: 1.15 }}>
                      No upcoming sessions scheduled
                    </h2>
                    <p style={{ margin: '8px 0 0', fontSize: 14, color: '#DCEBE3' }}>
                      Book a session with your mentor or browse verified advisors for {stageName}.
                    </p>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                    <Link href="/startup/mentors/find" className="fm-btn fm-btn--light" style={{ color: 'var(--fm-green-deep)' }}>
                      <Icon name="search" size={16} />
                      Find a mentor
                    </Link>
                    <Link href="/startup/sessions" className="fm-btn fm-btn--ghost" style={{ color: 'var(--fm-ink)' }}>
                      Manage sessions
                    </Link>
                  </div>
                </>
              )}
            </Card>

            <Card variant="lg" style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                  Readiness sign-off
                </h2>
                {readinessSummary?.is_ready && <Badge variant="soft">Investment Ready</Badge>}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
                <ProgressRing
                  value={readinessPct}
                  label={readinessSummary ? `${readinessPct}%` : '—'}
                  sublabel="ready"
                  size={126}
                  strokeWidth={12}
                />
                <div style={{ fontSize: 13, color: 'var(--fm-muted)' }}>
                  {readinessTotal ? (
                    <span>
                      <strong style={{ color: 'var(--fm-ink)' }}>
                        {readinessSignedOff} of {readinessTotal}
                      </strong>{' '}
                      criteria signed off
                    </span>
                  ) : (
                    <span>No readiness criteria configured yet.</span>
                  )}
                  <div style={{ marginTop: 8 }}>
                    <Link href="/startup/readiness" className="fm-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      Open readiness
                      <Icon name="next" size={14} />
                    </Link>
                  </div>
                </div>
              </div>
            </Card>
          </div>

          {/* 3 Stat Cards */}
          <div className="fm-row">
            <div style={{ flex: '1 1 220px' }}>
              <StatCard
                label="Active mentors"
                icon="mentor"
                value={activeMentorships.length}
                actionLabel={activeMentorships.length === 0 ? 'Find a mentor' : undefined}
                actionHref={activeMentorships.length === 0 ? '/startup/mentors/find' : undefined}
                hint={activeMentorships.length > 0 ? 'Ongoing mentorships' : undefined}
              />
            </div>
            <div style={{ flex: '1 1 220px' }}>
              <StatCard
                label="Sessions held"
                icon="calendar"
                value={completedSessionsCount}
                actionLabel="View sessions"
                actionHref="/startup/sessions"
              />
            </div>
            <div style={{ flex: '1 1 220px' }}>
              <StatCard
                label="Open tasks"
                icon="tasks"
                value={dueTasks.length}
                actionLabel="Open tasks"
                actionHref="/startup/tasks"
              />
            </div>
          </div>

          {/* Content Row (1.5:1) */}
          <div className="fm-row" style={{ alignItems: 'flex-start' }}>
            <div style={{ flex: '1.5 1 520px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
              {/* My Mentors */}
              <Card>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                    My mentors
                  </h2>
                  <Link href="/startup/mentors/find" className="fm-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13 }}>
                    Find another
                    <Icon name="next" size={14} />
                  </Link>
                </div>

                {activeMentorships.length === 0 ? (
                  <EmptyState
                    icon="mentor"
                    title="No active mentors yet"
                    description="Browse our directory of verified advisors to request mentorship."
                    actionLabel="Find a mentor"
                    actionHref="/startup/mentors/find"
                  />
                ) : (
                  <div>
                    {activeMentorships.map((m) => (
                      <div key={m.id} className="fm-check" style={{ justifyContent: 'space-between', gap: 14 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flex: '1 1 240px', minWidth: 0 }}>
                          <Avatar name={m.mentor?.display_name || 'Mentor'} size={44} />
                          <div style={{ minWidth: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                              <strong style={{ fontSize: 14 }}>{m.mentor?.display_name || 'Mentor'}</strong>
                              <Badge variant="soft">Active</Badge>
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                              {m.cadence || 'Flexible cadence'}
                              {m.goal ? ` · ${m.goal}` : ''}
                            </div>
                            {m.next_session_at && (
                              <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                                Next session:{' '}
                                {new Date(m.next_session_at).toLocaleString('en-US', {
                                  month: 'short',
                                  day: 'numeric',
                                  hour: 'numeric',
                                  minute: '2-digit',
                                })}
                              </div>
                            )}
                          </div>
                        </div>
                        <Link
                          href={`/startup/mentors/${m.id}`}
                          className="fm-btn fm-btn--dark"
                          style={{ color: 'var(--fm-cream)' }}
                        >
                          <Icon name="dashboard" size={16} />
                          Open workspace
                        </Link>
                      </div>
                    ))}
                  </div>
                )}
              </Card>

              {/* Readiness Sign-off Progress */}
              <Card>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                    Readiness sign-off progress
                  </h2>
                  <Link href="/startup/readiness" className="fm-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13 }}>
                    Open readiness
                    <Icon name="next" size={14} />
                  </Link>
                </div>

                {readinessItems.length === 0 ? (
                  <EmptyState
                    icon="readiness"
                    title="No readiness criteria configured yet"
                    description="Check your stage criteria in the readiness workspace."
                    actionLabel="Open readiness"
                    actionHref="/startup/readiness"
                  />
                ) : (
                  <>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--fm-muted)', marginBottom: 8 }}>
                      <span>{readinessSignedOff} of {readinessTotal} items signed off</span>
                      <strong style={{ color: 'var(--fm-ink)' }}>{readinessPct}%</strong>
                    </div>
                    <ProgressBar value={readinessPct} label="Readiness sign-off progress" />
                    <div style={{ marginTop: 14 }}>
                      {readinessItems.map((c: any) => {
                        const signed = c.status === 'signed_off';
                        return (
                          <div key={c.id || c.title} className={`fm-check ${signed ? 'fm-check--done' : ''}`.trim()}>
                            <span className="fm-check__box" aria-hidden="true">
                              {signed && <Icon name="done" size={13} />}
                            </span>
                            <span className="fm-check__label">{c.title}</span>
                            <Badge variant={signed ? 'soft' : c.status === 'submitted' || c.status === 'rejected' ? 'warn' : 'neutral'}>
                              {READINESS_LABEL[c.status] || c.status}
                            </Badge>
                          </div>
                        );
                      })}
                    </div>
                    {readinessSummary?.is_ready && (
                      <div style={{ marginTop: 14 }}>
                        <Banner>Investment Ready · Make your profile visible to investors</Banner>
                      </div>
                    )}
                  </>
                )}
              </Card>

              {/* Open Tasks */}
              <Card>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                    Open tasks
                  </h2>
                  <Link href="/startup/tasks" className="fm-link" style={{ fontSize: 13 }}>
                    Open tasks
                  </Link>
                </div>

                {dueTasks.length === 0 ? (
                  <EmptyState
                    icon="tasks"
                    title="No open tasks"
                    description="Action items from your mentorship sessions will appear here."
                    actionLabel="Open tasks"
                    actionHref="/startup/tasks"
                  />
                ) : (
                  <div>
                    {dueTasks.slice(0, 5).map((t) => (
                      <div key={t.id} className="fm-check" style={{ justifyContent: 'space-between' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: '1 1 200px', minWidth: 0 }}>
                          <Icon name="tasks" size={16} />
                          <span style={{ fontWeight: 500, fontSize: 13 }}>{t.title}</span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          {t.due_on && <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Due {t.due_on}</span>}
                          <Badge variant="neutral" style={{ textTransform: 'capitalize' }}>
                            {t.status.replace('_', ' ')}
                          </Badge>
                          <Link href="/startup/tasks" className="fm-btn fm-btn--sm">
                            View
                          </Link>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>

            {/* Right Column */}
            <div style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
              <Card>
                <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>
                  Open requests
                </h2>
                {pendingRequests.length > 0 ? (
                  <>
                    <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--fm-muted)' }}>
                      You have {pendingRequests.length} pending request{pendingRequests.length > 1 ? 's' : ''} awaiting mentor response.
                    </p>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 14 }}>
                      {pendingRequests.slice(0, 2).map((r) => (
                        <div key={r.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', fontSize: 13 }}>
                          <strong>{r.mentor?.display_name || 'Mentor'}</strong>
                          <Badge variant="warn">Requested</Badge>
                        </div>
                      ))}
                    </div>
                    <Link href="/startup/mentors/requests" className="fm-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13 }}>
                      View requests
                      <Icon name="next" size={14} />
                    </Link>
                  </>
                ) : (
                  <EmptyState
                    icon="requests"
                    title="No pending requests"
                    description="Send a mentorship request to connect with an advisor."
                    actionLabel="Find mentors"
                    actionHref="/startup/mentors/find"
                  />
                )}
              </Card>

              <Card variant="soft">
                <h2 className="fm-display" style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 700 }}>
                  A tip for {stageName}
                </h2>
                <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--fm-muted)' }}>
                  Mentors at this stage often focus on user feedback, defining the first repeatable use case and preparing a revenue plan.
                </p>
                <Link href="/startup/stage" className="fm-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13 }}>
                  Review stage goals
                  <Icon name="next" size={14} />
                </Link>
              </Card>
            </div>
          </div>
        </>
      )}
    </AppShell>
  );
}
