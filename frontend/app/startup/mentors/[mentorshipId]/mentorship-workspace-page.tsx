'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { StartupAgreementPanel } from '@/components/agreement-ui';
import {
  AppShell,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  ProgressRing,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { MentorshipWorkspaceSkeleton } from './loading';

const MENTORSHIP_STATUS_LABEL: Record<string, string> = {
  requested: 'Requested',
  active: 'Active',
  paused: 'Paused',
  completed: 'Completed',
  declined: 'Declined',
  cancelled: 'Withdrawn',
};

const SESSION_STATUS_LABEL: Record<string, string> = {
  scheduled: 'Scheduled',
  confirmed: 'Confirmed',
  completed: 'Completed',
  cancelled: 'Cancelled',
  no_show: 'No show',
};

function statusBadgeVariant(status: string) {
  if (status === 'active' || status === 'completed' || status === 'confirmed') return 'soft';
  if (status === 'requested' || status === 'paused' || status === 'scheduled') return 'warn';
  return 'neutral';
}

function formatDate(iso?: string | null) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  } catch {
    return '—';
  }
}

function formatInstant(iso?: string | null) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return '—';
  }
}

function MentorshipWorkspaceInner({ mentorshipId }: { mentorshipId: string }) {
  const { user } = useAuth() as { user: { display_name?: string; avatar_url?: string } | null };
  const { toast } = useToast();

  const [mentorship, setMentorship] = useState<any>(null);
  const [agreement, setAgreement] = useState<any>(null);
  const [role, setRole] = useState<string | null>(null);
  const [sessions, setSessions] = useState<any[]>([]);
  const [tasks, setTasks] = useState<any[]>([]);
  const [readiness, setReadiness] = useState<any>(null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error' | 'notfound'>('loading');
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [actionBusy, setActionBusy] = useState(false);

  useEffect(() => {
    if (!mentorshipId) {
      setPhase('notfound');
      return;
    }
    let alive = true;
    setPhase('loading');
    setError('');

    (async () => {
      try {
        const [ws, orgs] = await Promise.all([
          api.mentorWorkspace.get(mentorshipId),
          api.organizations.mine(),
        ]);
        const m = ws.mentorship;
        if (!alive) return;
        setAgreement(ws.agreement || null);
        setRole(orgs.find((o) => o.id === m.startup_org_id)?.my_role || null);
        setMentorship(m);

        const [sessionsRes, tasksRes, readinessRes] = await Promise.allSettled([
          api.sessions.forMentorship(mentorshipId, { limit: 50 }),
          m.startup_org_id ? api.tasks.list(m.startup_org_id, { limit: 50 }) : Promise.resolve({ items: [] }),
          m.startup_org_id ? api.readiness.board(m.startup_org_id) : Promise.resolve(null),
        ]);

        if (!alive) return;

        if (sessionsRes.status === 'fulfilled') setSessions(sessionsRes.value.items || []);
        else throw sessionsRes.reason;

        if (tasksRes.status === 'fulfilled') setTasks(tasksRes.value.items || []);
        else throw tasksRes.reason;

        if (readinessRes.status === 'fulfilled' && readinessRes.value) setReadiness(readinessRes.value);
        else if (readinessRes.status === 'rejected') throw readinessRes.reason;

        setPhase('ready');
      } catch (err) {
        if (!alive) return;
        if (err instanceof ApiError && err.status === 404) {
          setPhase('notfound');
          setError('Mentorship engagement not found.');
        } else {
          setPhase('error');
          setError(err instanceof ApiError ? err.message : 'Could not load mentorship workspace.');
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
      toast({ title: err instanceof ApiError ? err.message : 'Could not pause mentorship.', variant: 'warn' });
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
      toast({ title: err instanceof ApiError ? err.message : 'Could not resume mentorship.', variant: 'warn' });
    } finally {
      setActionBusy(false);
    }
  };

  if (phase === 'loading') {
    return (
      <AppShell role="startup" userName={user?.display_name} userAvatarUrl={user?.avatar_url}>
        <MentorshipWorkspaceSkeleton />
      </AppShell>
    );
  }

  if (phase === 'notfound') {
    return (
      <AppShell role="startup" userName={user?.display_name} userAvatarUrl={user?.avatar_url}>
        <EmptyState
          icon="mentor"
          title="Mentorship not found"
          description="This mentorship engagement does not exist or you do not have permission to access it."
          actionLabel="Back to mentors overview"
          actionHref="/startup/mentors"
        />
      </AppShell>
    );
  }

  if (phase === 'error' || !mentorship) {
    return (
      <AppShell role="startup" userName={user?.display_name} userAvatarUrl={user?.avatar_url}>
        <Card variant="warn" role="alert">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
            <div>
              <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                Could not load mentorship
              </h2>
              <p style={{ margin: '4px 0 0', fontSize: 14 }}>{error || 'An unexpected error occurred.'}</p>
            </div>
            <Button variant="dark" onClick={() => setReloadKey((n) => n + 1)}>Retry</Button>
          </div>
        </Card>
      </AppShell>
    );
  }

  const m = mentorship;
  const mentorName = m.mentor?.display_name || 'Mentor';
  const startedLabel = m.started_on ? ` · Started ${formatDate(m.started_on)}` : '';
  const cadenceLabel = m.cadence ? ` · ${m.cadence}` : '';
  const statusText = MENTORSHIP_STATUS_LABEL[m.status] || m.status;

  const upcoming = sessions
    .filter((s) => s.status === 'scheduled' && new Date(s.scheduled_at) > new Date())
    .sort((a, b) => new Date(a.scheduled_at).getTime() - new Date(b.scheduled_at).getTime());
  const nextSession = upcoming[0] || null;

  const readinessSignedOff = readiness?.summary?.criteria_signed_off ?? null;
  const readinessTotal = readiness?.summary?.criteria_total ?? null;
  const readinessPct = readiness?.summary?.readiness_pct ?? 0;

  return (
    <AppShell role="startup" userName={user?.display_name} userAvatarUrl={user?.avatar_url}>
      <PageHeader
        breadcrumbs={[
          { label: m.startup?.display_name || 'Mentors', href: '/startup/mentors' },
          { label: mentorName },
        ]}
        title={`Mentorship with ${mentorName}`}
        subtitle={`${statusText}${startedLabel}${cadenceLabel}`}
        actions={
          <>
            <Link href={`/startup/sessions?mentorship_id=${m.id}`} className="fm-btn fm-btn--ghost">
              <Icon name="calendar" size={16} />
              Book session
            </Link>
            <Link href="/startup/messages" className="fm-btn fm-btn--dark">
              <Icon name="message" size={16} />
              Message
            </Link>
          </>
        }
      />

      {/* Hero Row (2:1) */}
      <div className="fm-row">
        <Card variant="hero" style={{ flex: '2 1 520px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 16 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#BFD8CB' }}>
                Mentorship workspace
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 6, flexWrap: 'wrap' }}>
                <h2 className="fm-display" style={{ margin: 0, fontSize: 28, lineHeight: 1.15 }}>
                  {mentorName}
                </h2>
                <Badge variant={statusBadgeVariant(m.status)}>{statusText}</Badge>
              </div>
              {m.goal && (
                <p style={{ margin: '8px 0 0', fontSize: 14, color: '#DCEBE3' }}>{m.goal}</p>
              )}
            </div>
            <Link href={`/startup/sessions?mentorship_id=${m.id}`} className="fm-btn fm-btn--light">
              {nextSession ? 'Manage sessions' : 'Schedule session'}
              <Icon name="next" size={16} />
            </Link>
          </div>

          <div style={{ borderTop: '1px solid rgba(246, 241, 231, 0.16)', paddingTop: 12, fontSize: 13, color: '#BFD8CB' }}>
            {nextSession ? (
              <span>
                Next session:{' '}
                <strong style={{ color: 'var(--fm-cream)' }}>
                  {new Date(nextSession.scheduled_at).toLocaleDateString('en-US', {
                    weekday: 'short',
                    month: 'short',
                    day: 'numeric',
                  })}{' '}
                  ·{' '}
                  {new Date(nextSession.scheduled_at).toLocaleTimeString('en-US', {
                    hour: 'numeric',
                    minute: '2-digit',
                  })}
                </strong>{' '}
                ({nextSession.topic || 'Mentoring Session'})
              </span>
            ) : (
              <span>No upcoming session scheduled yet.</span>
            )}
          </div>
        </Card>

        <Card variant="lg" style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}>
          <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
            Readiness sign-off
          </h2>
          <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
            <ProgressRing
              value={readinessPct}
              label={readiness?.summary ? `${readinessPct}%` : '—'}
              sublabel="ready"
              size={120}
              strokeWidth={12}
            />
            <div style={{ fontSize: 13, color: 'var(--fm-muted)' }}>
              {readinessTotal != null ? (
                <span>
                  <strong style={{ color: 'var(--fm-ink)' }}>
                    {readinessSignedOff} of {readinessTotal}
                  </strong>{' '}
                  items signed off
                </span>
              ) : (
                <span>No readiness items yet.</span>
              )}
              <div style={{ marginTop: 8 }}>
                <Link href="/startup/readiness" className="fm-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                  View checklist
                  <Icon name="next" size={14} />
                </Link>
              </div>
            </div>
          </div>
        </Card>
      </div>

      {/* Content Row (1.5:1) */}
      <div className="fm-row" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '1.5 1 520px' }}>
          <Card>
            <Tabs
              items={[
                {
                  value: 'Overview',
                  label: 'Overview',
                  content: (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                      <h3 className="fm-display" style={{ margin: 0, fontSize: 15, fontWeight: 700 }}>
                        Shared goals &amp; focus areas
                      </h3>
                      {m.goal && (
                        <Card style={{ padding: 14 }}>
                          <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Primary Goal</div>
                          <div style={{ fontWeight: 600, marginTop: 4 }}>{m.goal}</div>
                        </Card>
                      )}
                      {m.needs && m.needs.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                          {m.needs.map((need: string) => (
                            <Badge key={need} variant="neutral">{need}</Badge>
                          ))}
                        </div>
                      )}
                      {!m.goal && (!m.needs || m.needs.length === 0) && (
                        <EmptyState
                          icon="mentor"
                          title="No goals or needs listed yet"
                          description="Goals and focus areas agreed with your mentor appear here."
                        />
                      )}
                    </div>
                  ),
                },
                {
                  value: 'Plan',
                  label: 'Plan',
                  content: (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <Card style={{ padding: 14 }}>
                        <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Cadence &amp; Meeting Format</div>
                        <div style={{ fontWeight: 600, marginTop: 4 }}>{m.cadence || 'Flexible'}</div>
                        <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 6 }}>
                          Session fee: {m.fee_amount ? `${m.currency} ${m.fee_amount} per session` : 'Unpaid / standard terms'}
                        </div>
                        {m.equity_pct ? (
                          <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                            Equity advisory: {m.equity_pct}%
                          </div>
                        ) : null}
                      </Card>
                      {m.terms && (
                        <Card style={{ padding: 14 }}>
                          <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Engagement Terms</div>
                          <p style={{ margin: '4px 0 0', fontSize: 13, whiteSpace: 'pre-wrap' }}>{m.terms}</p>
                        </Card>
                      )}
                    </div>
                  ),
                },
                {
                  value: 'Sessions',
                  label: `Sessions (${sessions.length})`,
                  content: (
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                        <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                          {sessions.length} total session{sessions.length === 1 ? '' : 's'}
                        </span>
                        <Link href={`/startup/sessions?mentorship_id=${m.id}`} className="fm-link" style={{ fontSize: 13 }}>
                          Manage all sessions
                        </Link>
                      </div>
                      {sessions.length === 0 ? (
                        <EmptyState
                          icon="calendar"
                          title="No sessions recorded yet"
                          description="Schedule your first mentoring session to get started."
                          actionLabel="Schedule first session"
                          actionHref={`/startup/sessions?mentorship_id=${m.id}`}
                        />
                      ) : (
                        <div>
                          {sessions.map((s) => (
                            <div key={s.id} className="fm-check" style={{ justifyContent: 'space-between' }}>
                              <div>
                                <div style={{ fontWeight: 600, fontSize: 13 }}>{s.topic || 'Mentoring Session'}</div>
                                <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                                  {formatDate(s.scheduled_at)} · {s.duration_min} mins
                                </div>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <Badge variant={statusBadgeVariant(s.status)}>
                                  {SESSION_STATUS_LABEL[s.status] || s.status}
                                </Badge>
                                <Link href={`/startup/sessions/${s.id}`} className="fm-btn fm-btn--sm">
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
                  value: 'Deliverables',
                  label: 'Deliverables',
                  content: (
                    <div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                        <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Deliverables &amp; Tasks</span>
                        <Link href="/startup/tasks" className="fm-link" style={{ fontSize: 13 }}>
                          Open task board
                        </Link>
                      </div>
                      {tasks.length === 0 ? (
                        <EmptyState
                          icon="tasks"
                          title="No tasks created yet"
                          description="Tasks for your startup appear here once added."
                          actionLabel="Open task board"
                          actionHref="/startup/tasks"
                        />
                      ) : (
                        <div>
                          {tasks.slice(0, 8).map((t) => (
                            <div key={t.id} className="fm-check" style={{ justifyContent: 'space-between' }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
                                <Icon name="tasks" size={16} />
                                <span style={{ fontWeight: 500, fontSize: 13 }}>{t.title}</span>
                                {t.due_on && <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Due {t.due_on}</span>}
                              </div>
                              <Badge variant="neutral" style={{ textTransform: 'capitalize' }}>
                                {t.status.replace('_', ' ')}
                              </Badge>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ),
                },
                {
                  value: 'Notes',
                  label: 'Notes',
                  content: (
                    <EmptyState
                      icon="documents"
                      title="Access session notes"
                      description="Open any completed or past session to view notes, agreed action items, and attendance records."
                      actionLabel="View session notes"
                      actionHref={`/startup/sessions?mentorship_id=${m.id}`}
                    />
                  ),
                },
                {
                  value: 'Files',
                  label: 'Files',
                  content: (
                    <EmptyState
                      icon="documents"
                      title="Shared Documents"
                      description="Access decks, pitch materials, and documents in your Startup Profile and Data Room."
                      actionLabel="Open Startup Profile"
                      actionHref="/startup/profile"
                    />
                  ),
                },
              ]}
            />
          </Card>
        </div>

        {/* Right Column */}
        <div style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <Card>
            <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>
              Mentor
            </h2>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
              <Avatar name={mentorName} size={46} />
              <div>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{mentorName}</div>
                <Badge variant={statusBadgeVariant(m.status)}>{statusText}</Badge>
              </div>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <Link href={`/startup/mentors/${m.id}/billing`} className="fm-btn fm-btn--ghost" style={{ flex: '1 1 120px' }}>
                Agreement &amp; billing
              </Link>
              {role !== 'viewer' && m.status === 'active' && (
                <Button variant="ghost" loading={actionBusy} onClick={handlePause} style={{ flex: '1 1 120px' }}>
                  Pause
                </Button>
              )}
              {role !== 'viewer' && m.status === 'paused' && (
                <Button variant="primary" loading={actionBusy} onClick={handleResume} style={{ flex: '1 1 120px' }}>
                  Resume
                </Button>
              )}
            </div>
          </Card>

          <Card>
            <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>
              Agreement
            </h2>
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
            <h2 className="fm-display" style={{ margin: '0 0 10px', fontSize: 16, fontWeight: 700 }}>
              Recent activity
            </h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: 'var(--fm-muted)' }}>
              <span>Created on {formatDate(m.created_at)}</span>
              <span>Last session: {m.last_session_at ? formatInstant(m.last_session_at) : 'None held yet'}</span>
              <span>Updated: {formatDate(m.updated_at)}</span>
            </div>
          </Card>
        </div>
      </div>
    </AppShell>
  );
}

export default function MentorshipWorkspacePage({ mentorshipId }: { mentorshipId: string }) {
  return (
    <ToastProvider>
      <MentorshipWorkspaceInner mentorshipId={mentorshipId} />
    </ToastProvider>
  );
}
