'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Avatar,
  Badge,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  StatCard,
  ToastProvider,
} from '@/components/ui/index';
import { api, ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import {
  STAGE_LABEL,
  SESSION_STATUS_LABEL,
  MENTORSHIP_STATUS_LABEL,
  formatInstant,
  formatMoney,
} from '@/lib/mentorship-labels';
import { MentorDashboardSkeleton } from './loading';

function statusBadgeVariant(status) {
  if (status === 'active' || status === 'completed' || status === 'confirmed' || status === 'live') {
    return 'green';
  }
  if (status === 'requested' || status === 'paused' || status === 'rescheduled') {
    return 'warn';
  }
  return 'neutral';
}

function MentorDashboardContent() {
  const { user } = useAuth();

  const [data, setData] = useState(null);
  const [sessions, setSessions] = useState(null);
  const [pendingRequests, setPendingRequests] = useState([]);
  const [error, setError] = useState('');
  const [phase, setPhase] = useState('loading'); // 'loading' | 'ready' | 'error'
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setPhase('loading');
    setError('');

    Promise.all([
      api.mentorWorkspace.dashboard({ limit: 50 }, controller.signal),
      api.sessions.list({ upcoming: true, limit: 10 }, controller.signal),
      api.mentorships
        .list({ side: 'mentor', status: 'requested', limit: 5 }, controller.signal)
        .catch(() => ({ items: [], total: 0, limit: 5, offset: 0 })),
    ])
      .then(([dashboardRes, sessionsRes, requestsRes]) => {
        if (!controller.signal.aborted) {
          setData(dashboardRes);
          setSessions(sessionsRes);
          setPendingRequests(requestsRes?.items || []);
          setPhase('ready');
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setError(
            err instanceof ApiError
              ? err.message
              : 'Could not load your mentor dashboard.',
          );
          setPhase('error');
        }
      });

    return () => controller.abort();
  }, [revision]);

  const nextSession = useMemo(() => {
    if (!sessions?.items?.length) return null;
    return sessions.items[0];
  }, [sessions]);

  const activeMentorships = useMemo(() => {
    if (!data?.mentorships?.items) return [];
    return data.mentorships.items;
  }, [data]);

  return (
    <AppShell role="mentor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Mentor workspace' },
            { label: 'Dashboard' },
          ]}
          title={`Welcome back${user?.display_name ? `, ${user.display_name}` : ''}`}
          subtitle="Overview of your active startup engagements, upcoming sessions, and earnings."
          actions={
            <>
              <Link href="/mentor/discover" className="fm-btn fm-btn--ghost" style={{ color: 'var(--fm-ink)' }}>
                <Icon name="search" size={16} />
                <span>Discover Startups</span>
              </Link>
              <Link href="/mentor/profile/edit" className="fm-btn fm-btn--ghost">
                <Icon name="filter" size={16} />
                <span>Availability</span>
              </Link>
              <Link href="/mentor/sessions" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
                <Icon name="calendar" size={16} />
                <span>View Schedule</span>
              </Link>
            </>
          }
        />

        {phase === 'loading' && <MentorDashboardSkeleton />}

        {phase === 'error' && (
          <Card variant="warn">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Icon name="warning" size={18} />
                <span>{error}</span>
              </div>
              <button
                type="button"
                className="fm-btn fm-btn--sm"
                onClick={() => setRevision((n) => n + 1)}
              >
                Retry
              </button>
            </div>
          </Card>
        )}

        {phase === 'ready' && data && (
          <>
            {/* Hero Row (2:1): Next Scheduled Session + Earnings Snapshot */}
            <div className="fm-row">
              <Card variant="hero" style={{ flex: '2 1 360px', minWidth: 0 }}>
                {nextSession ? (
                  <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', height: '100%', gap: 16 }}>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                        <span className="fm-eyebrow" style={{ color: 'var(--fm-gold)' }}>
                          Next scheduled session
                        </span>
                        <Link
                          href={`/mentor/sessions/${nextSession.id}`}
                          className="fm-link"
                          style={{ color: 'var(--fm-cream)', fontSize: 12 }}
                        >
                          Session page
                        </Link>
                      </div>
                      <h2 className="fm-display" style={{ margin: '10px 0 0', fontSize: 28, fontWeight: 800, color: 'var(--fm-cream)', letterSpacing: '-0.025em' }}>
                        {nextSession.topic || 'Mentoring Session'}
                      </h2>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginTop: 12, fontSize: 13, color: 'rgba(246, 241, 231, 0.85)' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <Icon name="runway" size={14} />
                          <span>{formatInstant(nextSession.scheduled_at)}</span>
                        </span>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                          <Icon name="team" size={14} />
                          <span>{nextSession.duration_min} minutes</span>
                        </span>
                        {nextSession.session_type && (
                          <span style={{ textTransform: 'capitalize' }}>{nextSession.session_type}</span>
                        )}
                      </div>
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                      {nextSession.can_join && nextSession.meeting_url ? (
                        <a
                          href={nextSession.meeting_url}
                          target="_blank"
                          rel="noreferrer"
                          className="fm-btn fm-btn--light"
                        >
                          <Icon name="practice" size={16} />
                          <span>Join Meeting Link</span>
                          <Icon name="openElsewhere" size={14} />
                        </a>
                      ) : (
                        <Link
                          href={`/mentor/sessions/${nextSession.id}`}
                          className="fm-btn fm-btn--light"
                        >
                          <span>View Details &amp; Agenda</span>
                          <Icon name="next" size={16} />
                        </Link>
                      )}
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', height: '100%', gap: 16 }}>
                    <div>
                      <span className="fm-eyebrow" style={{ color: 'var(--fm-gold)' }}>
                        Schedule
                      </span>
                      <h2 className="fm-display" style={{ margin: '10px 0 0', fontSize: 28, fontWeight: 800, color: 'var(--fm-cream)', letterSpacing: '-0.025em' }}>
                        No upcoming session booked
                      </h2>
                      <p style={{ margin: '8px 0 0', fontSize: 14, color: 'rgba(246, 241, 231, 0.82)', maxWidth: 460 }}>
                        Keep your recurring availability updated so founders can book time and join links appear here.
                      </p>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                      <Link href="/mentor/profile/edit" className="fm-btn fm-btn--light" style={{ color: 'var(--fm-green-deep)' }}>
                        <Icon name="calendar" size={16} />
                        <span>Set Available Slots</span>
                      </Link>
                      <Link
                        href="/mentor/sessions"
                        className="fm-btn fm-btn--sm"
                        style={{ color: 'var(--fm-cream)', borderColor: 'rgba(246,241,231,0.35)', background: 'transparent' }}
                      >
                        <span>Manage Sessions</span>
                      </Link>
                    </div>
                  </div>
                )}
              </Card>

              <Card variant="lg" style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 14 }}>
                    <h2 className="fm-section-title">Earnings Snapshot</h2>
                    <Link href="/mentor/earnings" className="fm-link" style={{ fontSize: 12 }}>
                      Details
                    </Link>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid var(--fm-border)', fontSize: 13 }}>
                      <span className="fm-muted">Pending payout</span>
                      <strong>
                        {formatMoney(data.earnings?.pending_amount, data.earnings?.currency) || '₹0'}
                      </strong>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid var(--fm-border)', fontSize: 13 }}>
                      <span className="fm-muted">Paid out</span>
                      <strong style={{ color: 'var(--fm-green)' }}>
                        {formatMoney(data.earnings?.paid_amount, data.earnings?.currency) || '₹0'}
                      </strong>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 0', fontSize: 13 }}>
                      <span className="fm-muted">Total lifetime</span>
                      <strong className="fm-display" style={{ fontSize: 16 }}>
                        {formatMoney(data.earnings?.lifetime_amount, data.earnings?.currency) || '₹0'}
                      </strong>
                    </div>
                  </div>
                </div>
                <Link
                  href="/mentor/earnings"
                  className="fm-btn fm-btn--ghost"
                  style={{ width: '100%', marginTop: 14 }}
                >
                  <span>Open Earnings &amp; Ledger</span>
                  <Icon name="next" size={16} />
                </Link>
              </Card>
            </div>

            {/* KPI Stat Row */}
            <div className="fm-row">
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <StatCard
                  label="Active Startups"
                  icon="team"
                  value={data.impact?.active_startups ?? 0}
                  actionLabel={`View all (${data.impact?.startups_mentored ?? 0} mentored)`}
                  actionHref="/mentor/startups"
                />
              </div>
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <StatCard
                  label="Sessions Delivered"
                  icon="calendar"
                  value={data.impact?.sessions_delivered ?? 0}
                  actionLabel={`Upcoming: ${sessions?.total ?? 0}`}
                  actionHref="/mentor/sessions"
                />
              </div>
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <StatCard
                  label="Sign-offs & Audits"
                  icon="deliverables"
                  value={data.impact?.current_signoffs ?? 0}
                  hint="Verified readiness milestones"
                />
              </div>
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <StatCard
                  label="Pending Earnings"
                  icon="commitments"
                  value={formatMoney(data.earnings?.pending_amount, data.earnings?.currency) || '₹0'}
                  actionLabel={`Paid: ${formatMoney(data.earnings?.paid_amount, data.earnings?.currency) || '₹0'}`}
                  actionHref="/mentor/earnings"
                />
              </div>
            </div>

            {/* Needs Attention / Pending Requests Queue */}
            {pendingRequests.length > 0 ? (
              <Card variant="warn">
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 14 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 14 }}>
                    <Icon name="warning" size={18} />
                    <span>
                      {pendingRequests.length} Mentorship Request{pendingRequests.length === 1 ? '' : 's'} Waiting for Response
                    </span>
                  </div>
                  <Link href="/mentor/requests" className="fm-link" style={{ fontSize: 12 }}>
                    View all requests
                  </Link>
                </div>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 12 }}>
                  {pendingRequests.map((req) => (
                    <Card key={req.id} style={{ padding: 16, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12 }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <Avatar name={req.startup?.display_name || 'Startup'} size={36} />
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--fm-ink)' }}>
                              {req.startup?.display_name || 'Startup'}
                            </div>
                            <div className="fm-muted" style={{ fontSize: 11 }}>
                              {[STAGE_LABEL[req.startup?.stage], req.startup?.city]
                                .filter(Boolean)
                                .join(' · ') || 'Startup request'}
                            </div>
                          </div>
                        </div>
                        {req.goal && (
                          <p className="fm-muted" style={{ fontSize: 12, margin: '10px 0 0', lineHeight: 1.5 }}>
                            &ldquo;{req.goal}&rdquo;
                          </p>
                        )}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderTop: '1px solid var(--fm-border)', paddingTop: 10 }}>
                        <Badge variant="warn">Pending response</Badge>
                        <Link href={`/mentor/startups/${req.id}`} className="fm-btn fm-btn--sm">
                          <span>Review</span>
                          <Icon name="next" size={14} />
                        </Link>
                      </div>
                    </Card>
                  ))}
                </div>
              </Card>
            ) : (
              <Card variant="soft">
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <span
                      style={{
                        width: 34,
                        height: 34,
                        borderRadius: '50%',
                        background: 'var(--fm-green)',
                        color: '#fff',
                        display: 'grid',
                        placeItems: 'center',
                        flexShrink: 0,
                      }}
                      aria-hidden="true"
                    >
                      <Icon name="done" size={16} />
                    </span>
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 14 }}>Priority Queue: You&apos;re all caught up</div>
                      <div className="fm-muted" style={{ fontSize: 12 }}>
                        No pending mentorship requests waiting for your response.
                      </div>
                    </div>
                  </div>
                  <Link href="/mentor/discover" className="fm-btn fm-btn--sm" style={{ color: 'var(--fm-green)' }}>
                    <span>Browse startups</span>
                    <Icon name="search" size={14} />
                  </Link>
                </div>
              </Card>
            )}

            {/* Main Content Row (1.5 : 1) */}
            <div className="fm-row">
              {/* Left column: Upcoming Sessions + My Startups */}
              <div style={{ flex: '1.5 1 380px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <Card variant="lg">
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 14 }}>
                    <h2 className="fm-section-title">Upcoming Sessions</h2>
                    <Link href="/mentor/sessions" className="fm-link" style={{ fontSize: 12 }}>
                      View calendar &amp; all sessions ({sessions?.total || 0})
                    </Link>
                  </div>

                  {!sessions?.items?.length ? (
                    <EmptyState
                      icon="calendar"
                      title="No upcoming sessions scheduled"
                      description="When startups book time or you schedule meetings, they will appear here with live join links."
                      action={
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
                          <Link href="/mentor/profile/edit" className="fm-btn fm-btn--ghost">
                            Set Available Slots
                          </Link>
                          <Link href="/mentor/sessions" className="fm-btn fm-btn--primary">
                            Manage Sessions
                          </Link>
                        </div>
                      }
                    />
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      {sessions.items.slice(0, 5).map((s, idx) => (
                        <div
                          key={s.id}
                          style={{
                            padding: '12px 0',
                            borderBottom: idx < Math.min(sessions.items.length, 5) - 1 ? '1px solid var(--fm-border)' : 'none',
                            display: 'flex',
                            flexWrap: 'wrap',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: 12,
                          }}
                        >
                          <div style={{ minWidth: 0, flex: '1 1 220px' }}>
                            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                              <Link
                                href={`/mentor/sessions/${s.id}`}
                                style={{ fontWeight: 700, fontSize: 14, color: 'var(--fm-ink)', textDecoration: 'none' }}
                              >
                                {s.topic || 'Mentoring Session'}
                              </Link>
                              <Badge variant={statusBadgeVariant(s.status)}>
                                {SESSION_STATUS_LABEL[s.status] || s.status}
                              </Badge>
                            </div>
                            <div className="fm-muted" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 12, marginTop: 4 }}>
                              <span>{formatInstant(s.scheduled_at) || 'TBD'}</span>
                              <span>·</span>
                              <span>{s.duration_min} mins</span>
                              {s.session_type && (
                                <>
                                  <span>·</span>
                                  <span style={{ textTransform: 'capitalize' }}>{s.session_type}</span>
                                </>
                              )}
                            </div>
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            {s.can_join && s.meeting_url && (
                              <a
                                href={s.meeting_url}
                                target="_blank"
                                rel="noreferrer"
                                className="fm-btn fm-btn--primary"
                                style={{ minHeight: 36, padding: '0 14px', fontSize: 12 }}
                              >
                                <Icon name="practice" size={14} />
                                <span>Join Call</span>
                              </a>
                            )}
                            <Link href={`/mentor/sessions/${s.id}`} className="fm-btn fm-btn--sm">
                              <span>Details</span>
                              <Icon name="next" size={14} />
                            </Link>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>

                <Card variant="lg">
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 14 }}>
                    <h2 className="fm-section-title">My Startups ({data.mentorships?.total || 0})</h2>
                    <Link href="/mentor/startups" className="fm-link" style={{ fontSize: 12 }}>
                      View directory ({data.mentorships?.total || 0})
                    </Link>
                  </div>

                  {!activeMentorships.length ? (
                    <EmptyState
                      icon="team"
                      title="No active mentorship engagements"
                      description="Explore early-stage startups that have opted in to mentor discovery on Forma."
                      action={
                        <Link href="/mentor/discover" className="fm-btn fm-btn--primary">
                          <Icon name="stageToolkit" size={16} />
                          <span>Explore Startups</span>
                        </Link>
                      }
                    />
                  ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 12 }}>
                      {activeMentorships.map((m) => (
                        <Card key={m.id} style={{ padding: 16, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12 }}>
                          <div>
                            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
                              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, minWidth: 0 }}>
                                <Avatar name={m.startup?.display_name || 'Startup'} size={38} />
                                <div style={{ minWidth: 0 }}>
                                  <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--fm-ink)' }}>
                                    {m.startup?.display_name || 'Startup'}
                                  </div>
                                  <div className="fm-muted" style={{ fontSize: 11, marginTop: 2 }}>
                                    {[STAGE_LABEL[m.startup?.stage], m.startup?.sector, m.startup?.city]
                                      .filter(Boolean)
                                      .join(' · ') || 'Active startup'}
                                  </div>
                                </div>
                              </div>
                              <Badge variant={statusBadgeVariant(m.status)}>
                                {MENTORSHIP_STATUS_LABEL[m.status] || m.status}
                              </Badge>
                            </div>

                            {m.goal && (
                              <p className="fm-muted" style={{ fontSize: 12, margin: '10px 0 0', lineHeight: 1.5 }}>
                                {m.goal}
                              </p>
                            )}

                            {m.needs && m.needs.length > 0 && (
                              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                                {m.needs.slice(0, 3).map((need, idx) => (
                                  <Badge key={idx} variant="neutral">{need}</Badge>
                                ))}
                                {m.needs.length > 3 && (
                                  <span className="fm-muted" style={{ fontSize: 11, alignSelf: 'center' }}>
                                    +{m.needs.length - 3} more
                                  </span>
                                )}
                              </div>
                            )}
                          </div>

                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderTop: '1px solid var(--fm-border)', paddingTop: 10, fontSize: 12 }}>
                            <span className="fm-muted">{m.cadence || 'Regular advisory'}</span>
                            <Link href={`/mentor/startups/${m.id}`} className="fm-link">
                              Workspace
                            </Link>
                          </div>
                        </Card>
                      ))}
                    </div>
                  )}
                </Card>
              </div>

              {/* Right sidebar: Availability & Guidelines */}
              <aside style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <Card variant="lg">
                  <h2 className="fm-section-title">Availability &amp; Profile</h2>
                  <p className="fm-muted" style={{ fontSize: 13, margin: '6px 0 14px', lineHeight: 1.5 }}>
                    Keep your recurring slots and advisory preferences updated so startups can discover and book time.
                  </p>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <Link
                      href="/mentor/profile/edit"
                      className="fm-btn fm-btn--ghost"
                      style={{ justifyContent: 'space-between', width: '100%' }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <Icon name="filter" size={15} />
                        <span>Manage Booking Slots</span>
                      </span>
                      <Icon name="next" size={14} />
                    </Link>
                    <Link
                      href="/mentor/profile/edit"
                      className="fm-btn fm-btn--ghost"
                      style={{ justifyContent: 'space-between', width: '100%' }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <Icon name="team" size={15} />
                        <span>Edit Bio &amp; Expertise</span>
                      </span>
                      <Icon name="next" size={14} />
                    </Link>
                  </div>
                </Card>

                <Card variant="warn">
                  <div className="fm-eyebrow" style={{ marginBottom: 6 }}>Mentor guidelines</div>
                  <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>
                    Deliver sessions promptly, log summaries to help founders track milestone progression, and maintain audit integrity.
                  </p>
                </Card>
              </aside>
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}

export default function MentorDashboardPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<MentorDashboardSkeleton />}>
        <MentorDashboardContent />
      </Suspense>
    </ToastProvider>
  );
}
