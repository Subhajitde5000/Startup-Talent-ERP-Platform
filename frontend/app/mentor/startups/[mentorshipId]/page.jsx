'use client';

import { Suspense, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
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
  PageHeader,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, ApiError } from '@/lib/api/client';
import {
  AgreementTermsDialog,
  agreementEquityText,
  agreementStatusLabel,
  agreementTermsText,
} from '@/components/agreement-ui';
import {
  MENTORSHIP_STATUS_LABEL,
  SESSION_STATUS_LABEL,
  STAGE_LABEL,
  formatDate,
  formatInstant,
} from '@/lib/mentorship-labels';
import { MentorshipWorkspaceSkeleton } from './loading';

function sessionBadgeVariant(status) {
  if (status === 'completed' || status === 'confirmed' || status === 'live') return 'green';
  if (status === 'scheduled' || status === 'rescheduled') return 'warn';
  return 'neutral';
}

function MentorshipWorkspaceContent() {
  const params = useParams();
  const { toast } = useToast();
  const mentorshipId = params?.mentorshipId;

  const [workspaceTab, setWorkspaceTab] = useState('Overview');
  const [modal, setModal] = useState('');

  const [mentorship, setMentorship] = useState(null);
  const [agreement, setAgreement] = useState(null);
  const [sessions, setSessions] = useState([]);
  const [sessionTotal, setSessionTotal] = useState(0);
  const [tasks, setTasks] = useState([]);
  const [readiness, setReadiness] = useState(null);
  const [readinessError, setReadinessError] = useState('');
  const [phase, setPhase] = useState('loading'); // loading|ready|error|notfound
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [actionBusy, setActionBusy] = useState(false);

  const notify = (x, variant = 'success') => {
    toast({ title: x, variant });
  };

  useEffect(() => {
    if (!mentorshipId) {
      setPhase('notfound');
      return undefined;
    }
    let alive = true;
    setPhase('loading');
    setError('');

    (async () => {
      try {
        const { mentorship: m, agreement: ag } = await api.mentorWorkspace.get(mentorshipId);
        if (!alive) return;
        setMentorship(m);
        setAgreement(ag || null);

        const [sessionsRes, tasksRes, readinessRes] = await Promise.allSettled([
          api.sessions.forMentorship(mentorshipId, { limit: 50 }),
          api.deliverables.list(mentorshipId, { limit: 50 }),
          api.mentorWorkspace.readiness(mentorshipId),
        ]);

        if (!alive) return;

        if (sessionsRes.status === 'fulfilled') {
          setSessions(sessionsRes.value.items || []);
          setSessionTotal(sessionsRes.value.total);
        } else {
          throw sessionsRes.reason;
        }
        if (tasksRes.status === 'fulfilled') {
          setTasks(tasksRes.value.items || []);
        } else {
          throw tasksRes.reason;
        }
        if (readinessRes.status === 'fulfilled' && readinessRes.value) {
          setReadiness(readinessRes.value);
          setReadinessError('');
        } else {
          setReadiness(null);
          setReadinessError('Readiness is unavailable for this mentorship.');
        }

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
  }, [mentorshipId, reload]);

  const handlePause = async () => {
    if (!mentorship || actionBusy) return;
    setActionBusy(true);
    try {
      await api.mentorships.pause(mentorship.id);
      notify('Mentorship paused.');
      setReload((n) => n + 1);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not pause mentorship.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const handleResume = async () => {
    if (!mentorship || actionBusy) return;
    setActionBusy(true);
    try {
      await api.mentorships.resume(mentorship.id);
      notify('Mentorship resumed.');
      setReload((n) => n + 1);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not resume mentorship.', 'error');
    } finally {
      setActionBusy(false);
    }
  };

  const startup = mentorship?.startup;
  const startupName = startup?.display_name || 'Startup';
  const startupStage = startup?.stage ? STAGE_LABEL[startup.stage] || startup.stage : 'Stage not specified';
  const statusText = mentorship ? MENTORSHIP_STATUS_LABEL[mentorship.status] || mentorship.status : '';
  const startedText = mentorship?.started_on ? ` · Started ${formatDate(mentorship.started_on)}` : '';
  const cadenceText = mentorship?.cadence ? ` · ${mentorship.cadence}` : '';

  const upcoming = sessions
    .filter((s) => s.status === 'scheduled' && new Date(s.scheduled_at) > new Date())
    .sort((a, b) => new Date(a.scheduled_at).getTime() - new Date(b.scheduled_at).getTime());
  const nextSession = upcoming[0] || null;

  const readinessSigned = readiness?.summary?.criteria_signed_off ?? '—';
  const readinessTotal = readiness?.summary?.criteria_total ?? '—';

  return (
    <AppShell role="mentor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Mentor workspace', href: '/mentor/dashboard' },
            { label: 'My startups', href: '/mentor/startups' },
            { label: startupName },
          ]}
          title={phase === 'ready' ? `${startupName} mentorship` : 'Mentorship workspace'}
          subtitle={phase === 'ready' ? `${startupStage} · ${statusText}${startedText}${cadenceText}` : undefined}
          actions={
            phase === 'ready' && mentorship ? (
              <>
                <Link
                  href={`/mentor/startups/${mentorship.id}/startup`}
                  className="fm-btn fm-btn--ghost"
                >
                  View startup
                </Link>
                <Link
                  href={`/mentor/sessions?mentorship_id=${mentorship.id}`}
                  className="fm-btn fm-btn--ghost"
                >
                  <Icon name="calendar" size={16} />
                  <span>Sessions</span>
                </Link>
                <Link href="/messages" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
                  <Icon name="message" size={16} />
                  <span>Message</span>
                </Link>
              </>
            ) : (
              <Link href="/mentor/startups" className="fm-btn fm-btn--ghost">
                Back to my startups
              </Link>
            )
          }
        />

        {phase === 'loading' && <MentorshipWorkspaceSkeleton />}

        {phase === 'notfound' && (
          <Card variant="lg">
            <EmptyState
              icon="team"
              title="Mentorship not found"
              description="This mentorship engagement does not exist or you do not have permission to access it."
              action={
                <Link href="/mentor/startups" className="fm-btn fm-btn--primary">
                  Return to my startups
                </Link>
              }
            />
          </Card>
        )}

        {phase === 'error' && (
          <Card variant="warn">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Icon name="warning" size={18} />
                <span>{error || 'Could not load mentorship workspace.'}</span>
              </div>
              <Button variant="sm" onClick={() => setReload((n) => n + 1)}>
                Retry
              </Button>
            </div>
          </Card>
        )}

        {phase === 'ready' && mentorship && (
          <>
            {mentorship.status === 'paused' && (
              <Banner>
                This mentorship is currently paused. Workspace records remain visible.
              </Banner>
            )}

            {/* Tabs */}
            <Card>
              <FilterChips
                value={workspaceTab}
                onChange={setWorkspaceTab}
                options={['Overview', 'Plan', 'Sessions', 'Deliverables', 'Readiness', 'Notes', 'Files'].map(
                  (x) => ({ value: x, label: x }),
                )}
              />
            </Card>

            {/* Main workspace layout (1.5 : 1) */}
            <div className="fm-row">
              <div style={{ flex: '1.5 1 400px', minWidth: 0 }}>
                <Card variant="lg">
                  <h2 className="fm-section-title" style={{ marginBottom: 14 }}>{workspaceTab}</h2>

                  {workspaceTab === 'Overview' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                        <div style={{ padding: 16, borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-amber-bg)', border: '1px solid var(--fm-amber-border)' }}>
                          <div className="fm-eyebrow" style={{ color: 'var(--fm-amber-ink)' }}>Readiness sign-off</div>
                          <div className="fm-display" style={{ fontSize: 24, fontWeight: 800, marginTop: 6, color: 'var(--fm-amber-ink)' }}>
                            {readinessSigned !== '—' && readinessTotal !== '—'
                              ? `${readinessSigned} of ${readinessTotal} items`
                              : 'Pending review'}
                          </div>
                          <Link
                            href={`/mentor/startups/${mentorship.id}/readiness`}
                            className="fm-link"
                            style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginTop: 8, fontSize: 12 }}
                          >
                            <span>Review readiness sign-off</span>
                            <Icon name="next" size={14} />
                          </Link>
                        </div>

                        <div style={{ padding: 16, borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-bg)', border: '1px solid var(--fm-border)' }}>
                          <div className="fm-eyebrow">Next session</div>
                          {nextSession ? (
                            <>
                              <div style={{ fontWeight: 700, fontSize: 14, marginTop: 6 }}>
                                {formatInstant(nextSession.scheduled_at)}
                              </div>
                              <div className="fm-muted" style={{ fontSize: 12, marginTop: 4 }}>
                                {nextSession.topic || 'Mentoring Session'}
                              </div>
                            </>
                          ) : (
                            <>
                              <div style={{ fontWeight: 700, fontSize: 14, marginTop: 6 }}>No session scheduled</div>
                              <Link
                                href={`/mentor/sessions?mentorship_id=${mentorship.id}`}
                                className="fm-link"
                                style={{ display: 'inline-block', marginTop: 8, fontSize: 12 }}
                              >
                                Schedule session
                              </Link>
                            </>
                          )}
                        </div>
                      </div>

                      <div>
                        <h3 style={{ margin: '0 0 8px', fontSize: 15, fontWeight: 700 }}>Mentorship Goals &amp; Needs</h3>
                        {mentorship.goal && (
                          <div style={{ padding: 14, borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)', marginBottom: 10 }}>
                            <div className="fm-eyebrow">Primary Goal</div>
                            <p style={{ margin: '6px 0 0', fontSize: 14, fontWeight: 600 }}>{mentorship.goal}</p>
                          </div>
                        )}
                        {mentorship.needs && mentorship.needs.length > 0 && (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                            {mentorship.needs.map((need) => (
                              <Badge key={need} variant="neutral">{need}</Badge>
                            ))}
                          </div>
                        )}
                        {!mentorship.goal && (!mentorship.needs || mentorship.needs.length === 0) && (
                          <p className="fm-muted" style={{ fontSize: 13, margin: 0 }}>
                            No goals or needs listed for this mentorship yet.
                          </p>
                        )}
                      </div>

                      <div style={{ borderTop: '1px solid var(--fm-border)', paddingTop: 14 }}>
                        <h3 style={{ margin: '0 0 6px', fontSize: 15, fontWeight: 700 }}>Engagement Timeline</h3>
                        <p className="fm-muted" style={{ margin: 0, fontSize: 13 }}>
                          Created on {formatDate(mentorship.created_at)}
                          {mentorship.last_session_at
                            ? ` · Last session: ${formatInstant(mentorship.last_session_at)}`
                            : ' · No sessions held yet'}
                        </p>
                      </div>
                    </div>
                  )}

                  {workspaceTab === 'Plan' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                      <div style={{ padding: 14, borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)' }}>
                        <div className="fm-eyebrow">Cadence &amp; Meeting Format</div>
                        <div style={{ fontWeight: 700, fontSize: 14, marginTop: 6 }}>{mentorship.cadence || 'Flexible'}</div>
                        <p className="fm-muted" style={{ fontSize: 13, margin: '6px 0 0' }}>
                          Fee: {mentorship.fee_amount ? `${mentorship.currency} ${mentorship.fee_amount} per session` : 'Unpaid / standard terms'}
                        </p>
                        {mentorship.equity_pct ? (
                          <p className="fm-muted" style={{ fontSize: 13, margin: '4px 0 0' }}>
                            Equity advisory: {mentorship.equity_pct}%
                          </p>
                        ) : null}
                      </div>

                      {mentorship.terms && (
                        <div style={{ padding: 14, borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)' }}>
                          <div className="fm-eyebrow">Terms &amp; Details</div>
                          <p className="fm-muted" style={{ fontSize: 13, margin: '6px 0 0', whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>
                            {mentorship.terms}
                          </p>
                        </div>
                      )}

                      {mentorship.needs && mentorship.needs.length > 0 && (
                        <div style={{ padding: 14, borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)' }}>
                          <div className="fm-eyebrow" style={{ marginBottom: 8 }}>Focus Areas</div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                            {mentorship.needs.map((n) => (
                              <Badge key={n} variant="neutral">{n}</Badge>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {workspaceTab === 'Sessions' && (
                    <div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 14, fontSize: 13 }}>
                        <span className="fm-muted">
                          {sessionTotal} total session{sessionTotal === 1 ? '' : 's'} recorded.
                        </span>
                        <Link href={`/mentor/sessions?mentorship_id=${mentorship.id}`} className="fm-link">
                          View in session calendar
                        </Link>
                      </div>
                      {sessions.length === 0 ? (
                        <EmptyState
                          icon="calendar"
                          title="No sessions recorded yet"
                          description="Scheduled and completed sessions for this mentorship will appear here."
                          action={
                            <Link href={`/mentor/sessions?mentorship_id=${mentorship.id}`} className="fm-btn fm-btn--primary">
                              Schedule session
                            </Link>
                          }
                        />
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column' }}>
                          {sessions.map((s, idx) => (
                            <div
                              key={s.id}
                              style={{
                                display: 'flex',
                                flexWrap: 'wrap',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 12,
                                padding: '12px 0',
                                borderBottom: idx < sessions.length - 1 ? '1px solid var(--fm-border)' : 'none',
                                fontSize: 13,
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                <Icon name="calendar" size={16} />
                                <div>
                                  <strong>{s.topic || 'Mentoring Session'}</strong>
                                  <div className="fm-muted" style={{ fontSize: 12 }}>
                                    {formatInstant(s.scheduled_at)} · {s.duration_min} minutes
                                  </div>
                                </div>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <Badge variant={sessionBadgeVariant(s.status)}>
                                  {SESSION_STATUS_LABEL[s.status] || s.status}
                                </Badge>
                                <Link href={`/mentor/sessions/${s.id}`} className="fm-btn fm-btn--sm">
                                  Details
                                </Link>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {workspaceTab === 'Deliverables' && (
                    <div>
                      <p className="fm-muted" style={{ fontSize: 13, margin: '0 0 12px' }}>
                        Startup deliverables &amp; action items
                      </p>
                      {tasks.length === 0 ? (
                        <EmptyState
                          icon="tasks"
                          title="No deliverables yet"
                          description="No deliverables have been created for this startup yet."
                        />
                      ) : (
                        <div style={{ overflowX: 'auto' }}>
                          <table style={{ width: '100%', minWidth: 500, borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                            <thead>
                              <tr style={{ borderBottom: '1px solid var(--fm-border)', color: 'var(--fm-muted)', fontSize: 12 }}>
                                <th style={{ padding: '10px 8px', fontWeight: 600 }}>Deliverable</th>
                                <th style={{ padding: '10px 8px', fontWeight: 600 }}>Due</th>
                                <th style={{ padding: '10px 8px', fontWeight: 600 }}>Status</th>
                                <th style={{ padding: '10px 8px', fontWeight: 600 }}>Owner</th>
                              </tr>
                            </thead>
                            <tbody>
                              {tasks.slice(0, 10).map((t) => (
                                <tr key={t.id} style={{ borderBottom: '1px solid var(--fm-border)' }}>
                                  <td style={{ padding: '12px 8px', fontWeight: 600 }}>{t.title}</td>
                                  <td style={{ padding: '12px 8px' }} className="fm-muted">{t.due_on || '—'}</td>
                                  <td style={{ padding: '12px 8px' }}>
                                    <Badge variant="neutral">{t.status.replace('_', ' ')}</Badge>
                                  </td>
                                  <td style={{ padding: '12px 8px' }} className="fm-muted">
                                    {t.owner?.display_name || 'Unassigned'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}

                  {workspaceTab === 'Readiness' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 13 }}>
                        <span className="fm-muted">
                          {readinessSigned !== '—' && readinessTotal !== '—'
                            ? `${readinessSigned} of ${readinessTotal} criteria signed off`
                            : 'Readiness summary'}
                        </span>
                        <Link href={`/mentor/startups/${mentorship.id}/readiness`} className="fm-link">
                          Open sign-off workflow
                        </Link>
                      </div>
                      {readiness?.items && readiness.items.length > 0 ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                          {readiness.items.map((item) => {
                            const isSigned = item.status === 'signed_off';
                            return (
                              <div
                                key={item.criterion_id}
                                style={{
                                  display: 'flex',
                                  flexWrap: 'wrap',
                                  alignItems: 'center',
                                  gap: 10,
                                  padding: 12,
                                  borderRadius: 'var(--fm-r-sm)',
                                  border: '1px solid var(--fm-border)',
                                  fontSize: 13,
                                }}
                              >
                                <Icon name={isSigned ? 'done' : 'runway'} size={16} />
                                <span style={{ flex: 1, fontWeight: 600 }}>{item.title}</span>
                                <Badge variant={isSigned ? 'green' : 'warn'}>
                                  {item.status.replace('_', ' ')}
                                </Badge>
                              </div>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="fm-muted" style={{ fontSize: 13, margin: 0 }}>
                          {readinessError || 'No readiness criteria configured for this startup yet.'}
                        </p>
                      )}
                    </div>
                  )}

                  {workspaceTab === 'Notes' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <Banner>
                        Session summaries and action items are captured directly on each completed mentoring session.
                      </Banner>
                      <div style={{ padding: 16, borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-bg)', border: '1px solid var(--fm-border)' }}>
                        <div style={{ fontWeight: 700, fontSize: 14 }}>Session Notes</div>
                        <p className="fm-muted" style={{ fontSize: 13, margin: '6px 0 12px', lineHeight: 1.5 }}>
                          Open any scheduled or completed session to record agenda items, summaries, and action steps.
                        </p>
                        <Link href={`/mentor/sessions?mentorship_id=${mentorship.id}`} className="fm-btn fm-btn--sm">
                          View sessions
                        </Link>
                      </div>
                    </div>
                  )}

                  {workspaceTab === 'Files' && (
                    <EmptyState
                      icon="documents"
                      title="Startup documents"
                      description="Shared documents are not available here yet."
                    />
                  )}
                </Card>
              </div>

              {/* Right Sidebar */}
              <aside style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <Card variant="hero">
                  <div className="fm-eyebrow" style={{ color: 'var(--fm-gold)', marginBottom: 12 }}>
                    Startup snapshot
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <Avatar name={startupName} size={44} />
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 16, color: 'var(--fm-cream)' }}>{startupName}</div>
                      <div style={{ fontSize: 12, color: 'rgba(246, 241, 231, 0.78)' }}>{startupStage}</div>
                    </div>
                  </div>
                  {startup?.sector && (
                    <div style={{ marginTop: 12, fontSize: 12, color: 'rgba(246, 241, 231, 0.85)' }}>
                      Sector: {startup.sector}
                    </div>
                  )}
                  {startup?.city && (
                    <div style={{ marginTop: 4, fontSize: 12, color: 'rgba(246, 241, 231, 0.85)' }}>
                      Location: {startup.city}
                    </div>
                  )}
                  {startup?.tagline && (
                    <p style={{ margin: '12px 0 0', padding: 10, borderRadius: 'var(--fm-r-sm)', background: 'rgba(246, 241, 231, 0.1)', fontSize: 12, color: 'var(--fm-cream)', lineHeight: 1.5 }}>
                      {startup.tagline}
                    </p>
                  )}
                  <div style={{ marginTop: 14, borderTop: '1px solid rgba(246, 241, 231, 0.18)', paddingTop: 12, fontSize: 12, color: 'rgba(246, 241, 231, 0.9)' }}>
                    Readiness:{' '}
                    <strong>
                      {readinessSigned !== '—' && readinessTotal !== '—'
                        ? `${readinessSigned} / ${readinessTotal} items signed off`
                        : 'Pending'}
                    </strong>
                  </div>
                </Card>

                <Card variant="lg">
                  <h2 className="fm-section-title" style={{ fontSize: 16, marginBottom: 10 }}>Mentorship terms</h2>
                  {agreement?.current ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
                      <div style={{ fontWeight: 600 }}>
                        Agreement: {agreementStatusLabel(agreement.current)} · Version {agreement.current.version}
                      </div>
                      <div className="fm-muted">{agreementTermsText(agreement.current)}</div>
                      <div className="fm-muted">Equity: {agreementEquityText(agreement.current)}</div>
                      <Link href={`/mentor/agreements/${agreement.current.id}`} className="fm-link" style={{ marginTop: 4 }}>
                        Open agreement
                      </Link>
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
                      <div style={{ fontWeight: 600 }}>No agreement in force.</div>
                      <div className="fm-muted">
                        Requested terms: {mentorship.fee_amount ? `${mentorship.currency} ${mentorship.fee_amount} per session` : 'no fee'}
                        {' · '}{mentorship.cadence || 'flexible cadence'}
                        {mentorship.equity_pct ? ` · ${mentorship.equity_pct}% equity` : ''}
                      </div>
                    </div>
                  )}

                  {agreement?.pending && (
                    <div style={{ marginTop: 12, padding: 10, borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-amber-bg)', fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                      {agreement.pending.status === 'draft'
                        ? 'Your draft is not sent yet'
                        : `Version ${agreement.pending.version} is awaiting signature`}
                      {' · '}
                      <Link href={`/mentor/agreements/${agreement.pending.id}`} style={{ fontWeight: 700, textDecoration: 'underline' }}>
                        Review
                      </Link>
                    </div>
                  )}

                  {!agreement?.current && !agreement?.pending && (mentorship.status === 'active' || mentorship.status === 'paused') && (
                    <div style={{ marginTop: 12 }}>
                      <Button variant="sm" onClick={() => setModal('agreement')}>
                        Draft agreement
                      </Button>
                    </div>
                  )}

                  <div style={{ marginTop: 14 }}>
                    {mentorship.status === 'active' ? (
                      <Button
                        variant="ghost"
                        loading={actionBusy}
                        disabled={actionBusy}
                        onClick={handlePause}
                        style={{ width: '100%' }}
                      >
                        Pause mentorship
                      </Button>
                    ) : mentorship.status === 'paused' ? (
                      <Button
                        variant="primary"
                        loading={actionBusy}
                        disabled={actionBusy}
                        onClick={handleResume}
                        style={{ width: '100%' }}
                      >
                        Resume mentorship
                      </Button>
                    ) : (
                      <Badge variant="neutral">{statusText}</Badge>
                    )}
                  </div>
                </Card>
              </aside>
            </div>

            {modal === 'agreement' && (
              <AgreementTermsDialog
                title="Draft agreement"
                mentorshipId={mentorship.id}
                basis={{
                  agreement_type: mentorship.fee_amount ? 'per_session' : 'pro_bono',
                  fee_amount: mentorship.fee_amount,
                  currency: mentorship.currency,
                  equity_pct: mentorship.equity_pct,
                }}
                onClose={() => setModal('')}
                onDone={(_, msg) => {
                  setModal('');
                  notify(msg);
                  setReload((n) => n + 1);
                }}
              />
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}

export default function MentorshipWorkspacePage() {
  return (
    <ToastProvider>
      <Suspense fallback={<MentorshipWorkspaceSkeleton />}>
        <MentorshipWorkspaceContent />
      </Suspense>
    </ToastProvider>
  );
}
