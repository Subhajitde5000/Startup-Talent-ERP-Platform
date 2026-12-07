'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { api, ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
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
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { MeetingsSkeleton } from './loading';

type MeetingTab = 'Upcoming' | 'Requests' | 'Past' | 'Calendar';
type RequestsSubTab = 'Pending' | 'Accepted' | 'Declined & expired' | 'Proposed meetings';

function requestStatusVariant(status: string): 'soft' | 'warn' | 'neutral' {
  if (status === 'accepted') return 'soft';
  if (status === 'pending' || status === 'declined') return 'warn';
  return 'neutral';
}

function meetingStatusVariant(status: string): 'soft' | 'warn' | 'neutral' {
  if (status === 'confirmed' || status === 'completed') return 'soft';
  if (status === 'proposed' || status === 'cancelled') return 'warn';
  return 'neutral';
}

function MeetingsContent() {
  const { user } = useAuth() as {
    user: { id?: string; display_name?: string; avatar_url?: string; roles?: string[] } | null;
  };
  const searchParams = useSearchParams();
  const { toast } = useToast();

  const initialTab = searchParams?.get('tab') === 'requests' ? 'Requests' : 'Upcoming';
  const [meetingTab, setMeetingTab] = useState<MeetingTab>(initialTab);
  const [requestsSubTab, setRequestsSubTab] = useState<RequestsSubTab>('Pending');

  const [orgId, setOrgId] = useState<string | null>(null);
  const [meetings, setMeetings] = useState<any[]>([]);
  const [startupRequests, setStartupRequests] = useState<any[]>([]);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error' | 'none'>('loading');
  const [errorMsg, setErrorMsg] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [meetingBusyId, setMeetingBusyId] = useState('');

  const [selectedRequest, setSelectedRequest] = useState<any>(null);
  const [responseAction, setResponseAction] = useState<'accept' | 'decline'>('accept');
  const [responseNote, setResponseNote] = useState('');
  const [declineReason, setDeclineReason] = useState('Not actively raising at this time');
  const [respondingBusy, setRespondingBusy] = useState(false);
  const [respondError, setRespondError] = useState('');

  const cancelledRef = useRef(false);

  const loadMeetings = useCallback(async (startupId: string) => {
    setPhase('loading');
    setErrorMsg('');
    try {
      const [meetingsResult, requestsResult] = await Promise.all([
        api.engagement.listStartupMeetings(startupId, { limit: 100 }),
        api.engagement.listStartupRequests(startupId, { limit: 100 }),
      ]);
      if (cancelledRef.current) return;
      setMeetings(meetingsResult.items || []);
      setStartupRequests(requestsResult.items || []);
      setPhase('ready');
    } catch (err) {
      if (cancelledRef.current) return;
      setPhase('error');
      setErrorMsg(err instanceof ApiError ? err.message : 'Could not load your meetings and requests.');
    }
  }, []);

  useEffect(() => {
    cancelledRef.current = false;
    (async () => {
      try {
        const orgs = await api.organizations.mine();
        const startup = orgs.find((o) => o.type === 'startup') || null;
        if (cancelledRef.current) return;
        if (!startup) {
          setOrgId(null);
          setPhase('none');
          return;
        }
        setOrgId(startup.id);
        await loadMeetings(startup.id);
      } catch (err) {
        if (cancelledRef.current) return;
        setPhase('error');
        setErrorMsg(err instanceof ApiError ? err.message : 'Could not load your meetings.');
      }
    })();

    return () => {
      cancelledRef.current = true;
    };
  }, [user?.id, reloadKey, loadMeetings]);

  useEffect(() => {
    if (searchParams?.get('tab') === 'requests') {
      setMeetingTab('Requests');
    }
    const reqId = searchParams?.get('requestId');
    if (!reqId || startupRequests.length === 0) return;
    const target = startupRequests.find((r) => r.id === reqId);
    if (target) {
      setSelectedRequest(target);
      setResponseAction('accept');
      setResponseNote(target.response_note || '');
      setRespondError('');
    }
  }, [searchParams, startupRequests]);

  const handleRespondRequest = async () => {
    if (!orgId || !selectedRequest || respondingBusy) return;
    setRespondingBusy(true);
    setRespondError('');
    try {
      await api.engagement.respondStartupRequest(orgId, selectedRequest.id, {
        decision: responseAction,
        response_note: responseNote.trim() || null,
        decline_reason: responseAction === 'decline' ? declineReason.trim() || null : null,
      });
      toast({ title: responseAction === 'accept' ? 'Request accepted.' : 'Request declined.' });
      setSelectedRequest(null);
      setResponseNote('');
      await loadMeetings(orgId);
    } catch (err: any) {
      setRespondError(err instanceof ApiError ? err.message : err?.message || 'Could not update request.');
    } finally {
      setRespondingBusy(false);
    }
  };

  const handleMeetingTransition = async (m: any, nextStatus: 'confirmed' | 'cancelled') => {
    if (!orgId) return;
    setMeetingBusyId(m.id);
    try {
      await api.engagement.transitionStartupMeeting(orgId, m.id, nextStatus);
      toast({ title: nextStatus === 'confirmed' ? 'Meeting time accepted.' : 'Meeting time declined.' });
      await loadMeetings(orgId);
    } catch (err) {
      toast({
        title:
          err instanceof ApiError
            ? err.message
            : nextStatus === 'confirmed'
              ? 'Could not accept this meeting.'
              : 'Could not decline this meeting.',
        variant: 'warn',
      });
    } finally {
      setMeetingBusyId('');
    }
  };

  const pendingReqCount = startupRequests.filter((r) => r.status === 'pending').length;
  const acceptedReqCount = startupRequests.filter((r) => r.status === 'accepted').length;
  const declinedReqCount = startupRequests.filter((r) => r.status === 'declined' || r.status === 'expired').length;
  const proposedMeetings = meetings.filter((m) => m.status === 'proposed');
  const totalPendingRequests = pendingReqCount + proposedMeetings.length;

  const upcomingMeetings = useMemo(
    () =>
      meetings
        .filter((m) => (m.status === 'proposed' || m.status === 'confirmed') && new Date(m.scheduled_at).getTime() >= Date.now())
        .sort((a, b) => new Date(a.scheduled_at).getTime() - new Date(b.scheduled_at).getTime()),
    [meetings]
  );

  const pastMeetings = useMemo(
    () => meetings.filter((m) => m.status === 'completed'),
    [meetings]
  );

  const filteredRequests = useMemo(
    () =>
      startupRequests.filter((r) => {
        if (requestsSubTab === 'Pending') return r.status === 'pending';
        if (requestsSubTab === 'Accepted') return r.status === 'accepted';
        return r.status === 'declined' || r.status === 'expired';
      }),
    [startupRequests, requestsSubTab]
  );

  const nextMeeting = upcomingMeetings[0] ?? null;
  const isInvestorRole = Boolean(user?.roles?.includes('investor'));

  return (
    <AppShell
      role="startup"
      userName={user?.display_name || undefined}
      userAvatarUrl={user?.avatar_url || undefined}
    >
      {phase === 'loading' ? (
        <MeetingsSkeleton />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Startup', href: '/startup/dashboard' },
              { label: 'Investors', href: '/startup/investors' },
              { label: 'Meetings' },
            ]}
            title="Meetings"
            subtitle="Coordinate investor calls, respond to inbound requests, and review proposed times."
            actions={
              <>
                <Link href="/startup/investors" className="fm-btn fm-btn--ghost">
                  Investor hub
                </Link>
                <Button
                  variant="dark"
                  onClick={() =>
                    toast({ title: 'Scheduling is done from the investor side; meetings proposed to you appear here.' })
                  }
                >
                  <Icon name="add" size={16} />
                  <span>Schedule meeting</span>
                </Button>
              </>
            }
          />

          {phase === 'error' ? (
            <Card variant="warn">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Icon name="warning" size={18} />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>Could not load your meetings</div>
                    <div style={{ fontSize: 13, color: 'var(--fm-amber-ink)', marginTop: 2 }}>{errorMsg}</div>
                  </div>
                </div>
                <Button variant="dark" onClick={() => setReloadKey((k) => k + 1)}>
                  Retry
                </Button>
              </div>
            </Card>
          ) : phase === 'none' ? (
            <Card variant="lg">
              <EmptyState
                icon="calendar"
                title={isInvestorRole ? 'Investor Meetings' : 'No startup workspace yet'}
                description={
                  isInvestorRole
                    ? 'You are logged in as an investor. Meetings with startups are managed from your investor dashboard.'
                    : 'Create or join a startup to see investor meetings.'
                }
                actionLabel={isInvestorRole ? 'Go to Investor Meetings' : 'Set up your startup'}
                actionHref={isInvestorRole ? '/investor/meetings' : '/onboarding'}
              />
            </Card>
          ) : (
            <>
              <div className="fm-row">
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <StatCard
                    icon="calendar"
                    label="Upcoming meetings"
                    value={upcomingMeetings.length > 0 ? upcomingMeetings.length : undefined}
                  />
                </div>
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <StatCard
                    icon="requests"
                    label="Pending requests"
                    value={totalPendingRequests > 0 ? totalPendingRequests : undefined}
                  />
                </div>
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <StatCard
                    icon="done"
                    label="Completed"
                    value={pastMeetings.length > 0 ? pastMeetings.length : undefined}
                  />
                </div>
              </div>

              <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                <Card variant="lg" style={{ flex: '1.5 1 520px', minWidth: 0 }}>
                  <div style={{ marginBottom: 16 }}>
                    <FilterChips
                      ariaLabel="Meetings view"
                      value={meetingTab}
                      onChange={(v) => setMeetingTab(v as MeetingTab)}
                      options={[
                        { value: 'Upcoming', label: 'Upcoming', count: upcomingMeetings.length },
                        { value: 'Requests', label: 'Requests', count: totalPendingRequests || undefined },
                        { value: 'Past', label: 'Past', count: pastMeetings.length },
                        { value: 'Calendar', label: 'Calendar' },
                      ]}
                    />
                  </div>

                  {meetingTab === 'Calendar' ? (
                    <div>
                      <h2 className="fm-section-title" style={{ marginBottom: 12 }}>
                        Meetings · {new Date().toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
                      </h2>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
                          gap: 1,
                          background: 'var(--fm-border)',
                          borderRadius: 'var(--fm-r-sm)',
                          overflow: 'hidden',
                        }}
                      >
                        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun', ...Array.from({ length: 35 }, (_, i) => String(i + 1))].map(
                          (x, i) => {
                            const dayNum = i >= 7 ? Number(x) : null;
                            const key = dayNum
                              ? `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(
                                  dayNum
                                ).padStart(2, '0')}`
                              : null;
                            const dayMeetings = key
                              ? meetings.filter((m) => new Date(m.scheduled_at).toISOString().slice(0, 10) === key)
                              : [];
                            return (
                              <div
                                key={i}
                                style={{
                                  minHeight: i < 7 ? 34 : 58,
                                  background: 'var(--fm-surface)',
                                  padding: 6,
                                  fontSize: 12,
                                  fontWeight: i < 7 ? 600 : 400,
                                  color: i < 7 ? 'var(--fm-muted)' : 'var(--fm-ink)',
                                }}
                              >
                                {x}
                                {dayMeetings.length > 0 && (
                                  <div
                                    style={{
                                      marginTop: 4,
                                      padding: '2px 5px',
                                      borderRadius: 6,
                                      background: 'var(--fm-green-soft)',
                                      color: 'var(--fm-green-deep)',
                                      fontSize: 10,
                                      fontWeight: 600,
                                    }}
                                  >
                                    {dayMeetings.length} meet
                                  </div>
                                )}
                              </div>
                            );
                          }
                        )}
                      </div>
                      {meetings.length === 0 && (
                        <p className="fm-muted" style={{ fontSize: 12, marginTop: 10 }}>
                          No meetings scheduled this month.
                        </p>
                      )}
                    </div>
                  ) : meetingTab === 'Requests' ? (
                    <div>
                      <div style={{ marginBottom: 16 }}>
                        <FilterChips
                          ariaLabel="Request status"
                          value={requestsSubTab}
                          onChange={(v) => setRequestsSubTab(v as RequestsSubTab)}
                          options={[
                            { value: 'Pending', label: 'Pending', count: pendingReqCount || undefined },
                            { value: 'Accepted', label: 'Accepted', count: acceptedReqCount || undefined },
                            { value: 'Declined & expired', label: 'Declined & expired', count: declinedReqCount || undefined },
                            { value: 'Proposed meetings', label: 'Proposed meetings', count: proposedMeetings.length || undefined },
                          ]}
                        />
                      </div>

                      {requestsSubTab === 'Proposed meetings' ? (
                        proposedMeetings.length === 0 ? (
                          <EmptyState
                            icon="calendar"
                            title="No proposed meetings"
                            description="Proposed meeting slots from investors will appear here for you to accept or decline."
                          />
                        ) : (
                          <div className="fm-list">
                            {proposedMeetings.map((m) => (
                              <div key={m.id} className="fm-list-row" style={{ padding: '14px 0' }}>
                                <div className="fm-list-row__left">
                                  <Avatar name={m.investor_name || 'Investor'} size={40} />
                                  <div>
                                    <div style={{ fontWeight: 700, fontSize: 14 }}>
                                      {m.investor_name || 'Investor'} · {m.meeting_type}
                                    </div>
                                    <div className="fm-muted" style={{ fontSize: 12, marginTop: 2 }}>
                                      Proposed: {new Date(m.scheduled_at).toLocaleString()} · {m.duration_minutes} min
                                    </div>
                                  </div>
                                </div>
                                <div className="fm-list-row__right">
                                  <Button
                                    variant="primary"
                                    loading={meetingBusyId === m.id}
                                    onClick={() => handleMeetingTransition(m, 'confirmed')}
                                    style={{ minHeight: 36, padding: '0 14px', fontSize: 12 }}
                                  >
                                    Accept time
                                  </Button>
                                  <Button
                                    variant="ghost"
                                    loading={meetingBusyId === m.id}
                                    onClick={() => handleMeetingTransition(m, 'cancelled')}
                                    style={{ minHeight: 36, padding: '0 14px', fontSize: 12 }}
                                  >
                                    Decline
                                  </Button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )
                      ) : filteredRequests.length === 0 ? (
                        <EmptyState
                          icon="requests"
                          title={
                            requestsSubTab === 'Pending'
                              ? 'No pending investor requests'
                              : requestsSubTab === 'Accepted'
                                ? 'No accepted requests yet'
                                : 'No declined or expired requests'
                          }
                          description={
                            requestsSubTab === 'Pending'
                              ? 'When investors discover your startup and submit introduction, meeting, or info requests, they will appear here.'
                              : 'Requests you review and accept will be tracked here.'
                          }
                        />
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                          {filteredRequests.map((req) => (
                            <Card key={req.id} style={{ padding: 16 }}>
                              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                                  <span style={{ fontWeight: 700, fontSize: 15 }}>{req.investor_name}</span>
                                  <Badge variant="neutral">
                                    {req.kind === 'intro' ? 'Intro request' : req.kind}
                                  </Badge>
                                  <Badge variant={requestStatusVariant(req.status)}>{req.status}</Badge>
                                </div>
                                <span className="fm-muted" style={{ fontSize: 12 }}>
                                  Received: {new Date(req.created_at).toLocaleDateString()}
                                  {req.expires_on && req.status === 'pending' && (
                                    <span> · Expires {new Date(req.expires_on).toLocaleDateString()}</span>
                                  )}
                                </span>
                              </div>

                              <div style={{ fontWeight: 600, fontSize: 14, marginTop: 10 }}>{req.ask}</div>
                              {req.message && (
                                <p
                                  className="fm-muted"
                                  style={{
                                    fontSize: 13,
                                    margin: '8px 0 0',
                                    padding: 10,
                                    borderRadius: 'var(--fm-r-sm)',
                                    background: 'var(--fm-bg)',
                                  }}
                                >
                                  &ldquo;{req.message}&rdquo;
                                </p>
                              )}
                              {req.response_note && (
                                <p style={{ fontSize: 12, color: 'var(--fm-green)', margin: '8px 0 0' }}>
                                  <strong>Your response:</strong> &ldquo;{req.response_note}&rdquo;
                                </p>
                              )}

                              <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8, marginTop: 12 }}>
                                <Button
                                  variant="sm"
                                  onClick={() => {
                                    setSelectedRequest(req);
                                    setResponseAction('accept');
                                    setResponseNote(req.response_note || '');
                                    setRespondError('');
                                  }}
                                >
                                  View request
                                </Button>
                                {req.status === 'pending' && (
                                  <>
                                    <Button
                                      variant="ghost"
                                      onClick={() => {
                                        setSelectedRequest(req);
                                        setResponseAction('decline');
                                        setResponseNote('');
                                        setRespondError('');
                                      }}
                                      style={{ minHeight: 34, padding: '0 12px', fontSize: 12 }}
                                    >
                                      Decline
                                    </Button>
                                    <Button
                                      variant="primary"
                                      onClick={() => {
                                        setSelectedRequest(req);
                                        setResponseAction('accept');
                                        setResponseNote('');
                                        setRespondError('');
                                      }}
                                      style={{ minHeight: 34, padding: '0 14px', fontSize: 12 }}
                                    >
                                      Accept
                                    </Button>
                                  </>
                                )}
                                {req.status === 'accepted' && (
                                  <Button
                                    variant="primary"
                                    onClick={() => setMeetingTab('Calendar')}
                                    style={{ minHeight: 34, padding: '0 14px', fontSize: 12 }}
                                  >
                                    Schedule meeting
                                  </Button>
                                )}
                              </div>
                            </Card>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : meetingTab === 'Past' ? (
                    pastMeetings.length === 0 ? (
                      <EmptyState
                        icon="calendar"
                        title="No past meetings"
                        description="Completed meetings will be archived here."
                      />
                    ) : (
                      <div className="fm-list">
                        {pastMeetings.map((m) => (
                          <div key={m.id} className="fm-list-row" style={{ padding: '14px 0' }}>
                            <div className="fm-list-row__left">
                              <Avatar name={m.investor_name || 'Investor'} size={40} />
                              <div>
                                <div style={{ fontWeight: 700, fontSize: 14 }}>{m.investor_name || 'Investor'}</div>
                                <div className="fm-muted" style={{ fontSize: 12, marginTop: 2 }}>
                                  {new Date(m.scheduled_at).toLocaleDateString()} · {m.meeting_type} · Completed ·{' '}
                                  {m.duration_minutes} min
                                </div>
                              </div>
                            </div>
                            <div className="fm-list-row__right">
                              <Button variant="sm" onClick={() => toast({ title: 'Meeting details opened.' })}>
                                Details
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )
                  ) : upcomingMeetings.length === 0 ? (
                    <EmptyState
                      icon="calendar"
                      title="No upcoming meetings"
                      description="Proposed and confirmed meetings with a future time appear here."
                      actionLabel={totalPendingRequests > 0 ? 'Review requests' : undefined}
                      onAction={totalPendingRequests > 0 ? () => setMeetingTab('Requests') : undefined}
                    />
                  ) : (
                    <div className="fm-list">
                      {upcomingMeetings.map((m) => (
                        <div key={m.id} className="fm-list-row" style={{ padding: '16px 0' }}>
                          <div className="fm-list-row__left">
                            <Avatar name={m.investor_name || 'Investor'} size={42} />
                            <div>
                              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                                <span style={{ fontWeight: 700, fontSize: 15 }}>{m.investor_name || 'Investor'}</span>
                                <Badge variant={meetingStatusVariant(m.status)}>{m.status}</Badge>
                              </div>
                              <div className="fm-muted" style={{ fontSize: 13, marginTop: 3 }}>
                                {m.meeting_type} · {m.duration_minutes} min
                              </div>
                              <div className="fm-muted" style={{ fontSize: 12, marginTop: 3 }}>
                                {new Date(m.scheduled_at).toLocaleDateString()} ·{' '}
                                {new Date(m.scheduled_at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}
                              </div>
                            </div>
                          </div>
                          <div className="fm-list-row__right">
                            <Button
                              variant="ghost"
                              onClick={() => toast({ title: 'Meeting prep opened.' })}
                              style={{ minHeight: 36, padding: '0 14px', fontSize: 13 }}
                            >
                              Prepare
                            </Button>
                            <Button
                              variant="dark"
                              onClick={() =>
                                toast({
                                  title: m.status === 'confirmed' ? 'Join opens 10 minutes before start.' : 'Meeting details opened.',
                                })
                              }
                              style={{ minHeight: 36, padding: '0 14px', fontSize: 13 }}
                            >
                              {m.status === 'confirmed' ? 'Join' : 'Details'}
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>

                <aside style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
                  <Card variant="hero">
                    <div className="fm-eyebrow" style={{ color: 'rgba(246,241,231,0.72)' }}>
                      {nextMeeting ? 'Next meeting' : 'Inbox'}
                    </div>
                    {nextMeeting ? (
                      <>
                        <div className="fm-display" style={{ fontSize: 20, fontWeight: 700, marginTop: 8 }}>
                          {nextMeeting.investor_name || 'Investor'}
                        </div>
                        <div style={{ fontSize: 13, opacity: 0.9, marginTop: 4 }}>
                          {nextMeeting.meeting_type} · {nextMeeting.duration_minutes} min
                        </div>
                        <div style={{ fontSize: 13, opacity: 0.85, marginTop: 10 }}>
                          {new Date(nextMeeting.scheduled_at).toLocaleString()}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="fm-display" style={{ fontSize: 20, fontWeight: 700, marginTop: 8 }}>
                          {totalPendingRequests > 0
                            ? `${totalPendingRequests} request${totalPendingRequests === 1 ? '' : 's'} waiting`
                            : 'All caught up'}
                        </div>
                        <p style={{ fontSize: 13, opacity: 0.88, margin: '8px 0 16px', lineHeight: 1.5 }}>
                          {totalPendingRequests > 0
                            ? 'Review inbound investor requests or proposed meeting slots.'
                            : 'No pending meeting requests right now.'}
                        </p>
                        <Button variant="light" onClick={() => setMeetingTab('Requests')}>
                          Open requests
                        </Button>
                      </>
                    )}
                  </Card>

                  <Card>
                    <div className="fm-eyebrow">Quick links</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                      <Link href="/startup/investors" className="fm-btn fm-btn--sm-outline">
                        Investor hub
                      </Link>
                      <Link href="/startup/investors/discover" className="fm-btn fm-btn--sm-outline">
                        Find investors
                      </Link>
                      <Link href="/startup/investors/pipeline" className="fm-btn fm-btn--sm-outline">
                        Pipeline
                      </Link>
                    </div>
                  </Card>
                </aside>
              </div>

              <div className="fm-muted" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                <Icon name="info" size={14} />
                <span>
                  The platform introduces startups and investors. It is not a broker or adviser unless licensed. Get your own legal and financial advice.
                </span>
              </div>
            </>
          )}

          {/* Request detail / respond Modal */}
          <Modal
            open={Boolean(selectedRequest)}
            onOpenChange={(open) => {
              if (!open) setSelectedRequest(null);
            }}
            title={selectedRequest ? selectedRequest.investor_name : 'Investor request'}
            description={selectedRequest ? selectedRequest.ask : undefined}
            footer={
              selectedRequest?.status === 'pending' ? (
                <>
                  <Button variant="ghost" onClick={() => setSelectedRequest(null)} disabled={respondingBusy}>
                    Cancel
                  </Button>
                  <Button variant="dark" loading={respondingBusy} onClick={handleRespondRequest}>
                    {responseAction === 'accept' ? 'Accept request' : 'Decline request'}
                  </Button>
                </>
              ) : (
                <Button variant="dark" onClick={() => setSelectedRequest(null)}>
                  Close
                </Button>
              )
            }
          >
            {selectedRequest && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div>
                  <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 4 }}>
                    Message from {selectedRequest.investor_name}
                  </div>
                  <div
                    style={{
                      padding: 12,
                      borderRadius: 'var(--fm-r-sm)',
                      border: '1px solid var(--fm-border)',
                      background: 'var(--fm-bg)',
                      fontSize: 13,
                      lineHeight: 1.5,
                      whiteSpace: 'pre-wrap',
                    }}
                  >
                    {selectedRequest.message || 'No additional message was provided.'}
                  </div>
                </div>

                {selectedRequest.status !== 'pending' ? (
                  <div
                    style={{
                      padding: 12,
                      borderRadius: 'var(--fm-r-sm)',
                      border: '1px solid var(--fm-border)',
                      fontSize: 13,
                    }}
                  >
                    <div style={{ fontWeight: 600 }}>Founder response</div>
                    <p className="fm-muted" style={{ margin: '4px 0 0' }}>
                      {selectedRequest.response_note ? `“${selectedRequest.response_note}”` : 'No note was included.'}
                    </p>
                    {selectedRequest.status === 'accepted' && (
                      <div style={{ marginTop: 10 }}>
                        <Button
                          variant="primary"
                          onClick={() => {
                            setSelectedRequest(null);
                            setMeetingTab('Calendar');
                          }}
                          style={{ minHeight: 36, padding: '0 14px', fontSize: 12 }}
                        >
                          Schedule follow-up meeting
                        </Button>
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    <div>
                      <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Your decision</div>
                      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                        <Button
                          variant={responseAction === 'accept' ? 'primary' : 'ghost'}
                          onClick={() => setResponseAction('accept')}
                        >
                          Accept request
                        </Button>
                        <Button
                          variant={responseAction === 'decline' ? 'dark' : 'ghost'}
                          onClick={() => setResponseAction('decline')}
                        >
                          Decline request
                        </Button>
                      </div>
                    </div>

                    {responseAction === 'decline' && (
                      <div>
                        <label htmlFor="fm-decline-reason" style={{ display: 'block', fontSize: 12, fontWeight: 600 }}>
                          Reason for declining
                        </label>
                        <select
                          id="fm-decline-reason"
                          value={declineReason}
                          onChange={(e) => setDeclineReason(e.target.value)}
                          disabled={respondingBusy}
                          style={{
                            width: '100%',
                            minHeight: 40,
                            padding: '0 12px',
                            borderRadius: 'var(--fm-r-sm)',
                            border: '1px solid var(--fm-border)',
                            background: 'var(--fm-surface)',
                            fontSize: 13,
                            marginTop: 6,
                          }}
                        >
                          <option value="Not actively raising at this time">Not actively raising at this time</option>
                          <option value="Thesis or sector mismatch">Thesis or sector mismatch</option>
                          <option value="Stage or check size mismatch">Stage or check size mismatch</option>
                          <option value="Geography or mandate mismatch">Geography or mandate mismatch</option>
                          <option value="Other">Other</option>
                        </select>
                      </div>
                    )}

                    <div>
                      <label htmlFor="fm-response-note" style={{ display: 'block', fontSize: 12, fontWeight: 600 }}>
                        {responseAction === 'accept' ? 'Note to investor (optional)' : 'Optional message to investor'}
                      </label>
                      <textarea
                        id="fm-response-note"
                        rows={3}
                        value={responseNote}
                        onChange={(e) => setResponseNote(e.target.value)}
                        disabled={respondingBusy}
                        maxLength={2000}
                        placeholder={
                          responseAction === 'accept'
                            ? "e.g. Thanks for reaching out! We're glad to connect."
                            : 'e.g. Thank you for your interest. We will keep you updated on future rounds.'
                        }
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

                    {respondError && (
                      <div
                        role="alert"
                        style={{
                          padding: '10px 12px',
                          borderRadius: 'var(--fm-r-sm)',
                          background: 'var(--fm-amber-bg)',
                          color: 'var(--fm-amber-ink)',
                          fontSize: 12,
                        }}
                      >
                        {respondError}
                      </div>
                    )}
                  </>
                )}
              </div>
            )}
          </Modal>
        </div>
      )}
    </AppShell>
  );
}

export default function StartupMeetingsPage() {
  return (
    <ToastProvider>
      <MeetingsContent />
    </ToastProvider>
  );
}
