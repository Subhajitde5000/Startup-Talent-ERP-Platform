'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHeader,
  StatCard,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api } from '@/lib/api/client';
import { InvestorDisclaimer } from '../investor-data';
import InvestorMeetingsLoading, { MeetingsSkeleton } from './loading';

const MEETING_TYPES = [
  { value: 'intro_call', label: 'Introductory screening', minutes: 30 },
  { value: 'pitch', label: 'Full partner pitch', minutes: 45 },
  { value: 'diligence', label: 'Technical / diligence deep dive', minutes: 60 },
  { value: 'follow_up', label: 'Follow-up call', minutes: 30 },
  { value: 'other', label: 'Other', minutes: 30 },
];

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

const TAB_ITEMS = ['Upcoming', 'Requests', 'Needs notes', 'Past', 'Calendar'];

function fmtDate(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return d.toLocaleDateString('en-IN', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

function fmtTime(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleTimeString(undefined, {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function statusBadgeVariant(status) {
  if (status === 'confirmed' || status === 'completed') return 'green';
  if (status === 'cancelled' || status === 'declined') return 'warn';
  return 'neutral';
}

function MeetingsContent() {
  const { toast } = useToast();
  const [meetingTab, setMeetingTab] = useState('Upcoming');
  const [modalOpen, setModalOpen] = useState(false);

  const [meetings, setMeetings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pendingCount, setPendingCount] = useState(0);

  const [startups, setStartups] = useState([]);
  const [form, setForm] = useState({
    startup_org_id: '',
    meeting_type: 'intro_call',
    scheduled_at: '',
    agenda: '',
    location: '',
  });
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [meetingPage, pendingPage] = await Promise.all([
        api.engagement.listMeetings({ limit: 100 }),
        api.engagement.listRequests({ status: 'pending', limit: 1 }),
      ]);
      setMeetings(meetingPage.items);
      setPendingCount(pendingPage.total);
    } catch (err) {
      setError(err?.message || 'Could not load your meetings.');
      setMeetings([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Startups available to schedule a meeting with (discovery module).
  useEffect(() => {
    let active = true;
    api.investorDiscovery
      .list({ limit: 50 })
      .then((page) => {
        if (active) setStartups(page.items);
      })
      .catch(() => {
        if (active) setStartups([]);
      });
    return () => {
      active = false;
    };
  }, []);

  const now = useMemo(() => Date.now(), []);
  const weekEnd = useMemo(() => now + 7 * 24 * 60 * 60 * 1000, [now]);

  const upcoming = useMemo(
    () =>
      meetings
        .filter(
          (m) =>
            (m.status === 'proposed' || m.status === 'confirmed') &&
            new Date(m.scheduled_at).getTime() >= now
        )
        .sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at)),
    [meetings, now]
  );

  const completed = useMemo(
    () =>
      meetings
        .filter((m) => m.status === 'completed')
        .sort((a, b) => new Date(b.scheduled_at) - new Date(a.scheduled_at)),
    [meetings]
  );

  const meetingsThisWeek = useMemo(
    () =>
      meetings.filter((m) => {
        const t = new Date(m.scheduled_at).getTime();
        return t >= now && t <= weekEnd;
      }).length,
    [meetings, now, weekEnd]
  );

  // Calendar: group every meeting by its day.
  const calendar = useMemo(() => {
    const byDay = new Map();
    for (const m of meetings) {
      const key = new Date(m.scheduled_at).toISOString().slice(0, 10);
      if (!byDay.has(key)) byDay.set(key, []);
      byDay.get(key).push(m);
    }
    return byDay;
  }, [meetings]);

  const onSchedule = async (e) => {
    e.preventDefault();
    setFormError('');
    if (!form.startup_org_id) {
      setFormError('Choose a startup to meet.');
      return;
    }
    if (!form.scheduled_at) {
      setFormError('Pick a proposed time.');
      return;
    }
    const type = MEETING_TYPES.find((t) => t.value === form.meeting_type);
    setSaving(true);
    try {
      await api.engagement.createMeeting({
        startup_org_id: form.startup_org_id,
        meeting_type: form.meeting_type,
        scheduled_at: form.scheduled_at,
        duration_minutes: type?.minutes ?? 30,
        agenda: form.agenda || null,
        location: form.location || null,
      });
      toast({ title: 'Meeting invitation sent.', variant: 'success' });
      setModalOpen(false);
      setForm({
        startup_org_id: '',
        meeting_type: 'intro_call',
        scheduled_at: '',
        agenda: '',
        location: '',
      });
      await load();
    } catch (err) {
      setFormError(err?.message || 'Could not schedule the meeting.');
    } finally {
      setSaving(false);
    }
  };

  const nextMeeting = upcoming[0] || null;

  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Deal flow', href: '/investor/dashboard' },
            { label: 'Meetings' },
          ]}
          title="Pitch meetings & calls"
          subtitle="Schedule, prepare and record decisions for founder pitch discussions."
          actions={
            <Button variant="primary" onClick={() => setModalOpen(true)}>
              <Icon name="add" size={16} />
              Schedule meeting
            </Button>
          }
        />

        {loading && <MeetingsSkeleton />}

        {!loading && error && (
          <Card variant="warn">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 16,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <Icon name="warning" size={20} />
                <div>
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                    Could not load your meetings
                  </h2>
                  <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                    {error}
                  </p>
                </div>
              </div>
              <Button variant="primary" onClick={load}>
                Retry
              </Button>
            </div>
          </Card>
        )}

        {!loading && !error && (
          <>
            {/* Row 1: 4 Stat Cards */}
            <div className="fm-row">
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <StatCard
                  label="Meetings this week"
                  icon="calendar"
                  value={meetings.length > 0 ? meetingsThisWeek : undefined}
                  actionLabel={meetings.length === 0 ? 'Schedule meeting' : undefined}
                  onAction={meetings.length === 0 ? () => setModalOpen(true) : undefined}
                  hint={meetings.length > 0 ? 'Next 7 days' : undefined}
                />
              </div>
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <StatCard
                  label="Requests waiting"
                  icon="requests"
                  value={pendingCount > 0 ? pendingCount : undefined}
                  actionLabel={pendingCount === 0 ? 'View intro requests' : undefined}
                  actionHref={pendingCount === 0 ? '/investor/requests' : undefined}
                  hint={pendingCount > 0 ? 'Pending founder response' : undefined}
                />
              </div>
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <StatCard
                  label="Meetings without notes"
                  icon="edit"
                  value={completed.length > 0 ? completed.length : undefined}
                  hint="Ready for debrief"
                />
              </div>
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <StatCard
                  label="Avg. days to decision"
                  icon="analytics"
                  hint="Calculated from closed deals"
                />
              </div>
            </div>

            {/* Tabs */}
            <Tabs
              value={meetingTab}
              onValueChange={setMeetingTab}
              items={TAB_ITEMS.map((t) => ({
                value: t,
                label: t,
                content:
                  t !== meetingTab ? null : (
                    <div key={meetingTab} style={{ animation: 'fmTabIn 150ms var(--fm-ease-out)' }}>
                      <style>{'@keyframes fmTabIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }'}</style>

                      <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                        {/* Left Column */}
                        <div style={{ flex: '1.6 1 420px', minWidth: 0 }}>
                          {meetingTab === 'Upcoming' && (
                            <Card>
                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: 12,
                                  marginBottom: 14,
                                  flexWrap: 'wrap',
                                }}
                              >
                                <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                                  Upcoming sessions
                                </h2>
                                {upcoming.length > 0 && (
                                  <span className="fm-muted" style={{ fontSize: 13 }}>
                                    {upcoming.length} scheduled
                                  </span>
                                )}
                              </div>

                              {upcoming.length === 0 ? (
                                <EmptyState
                                  icon="calendar"
                                  title="No upcoming meetings"
                                  description="Schedule a meeting from a startup profile, or send an intro request to start the conversation."
                                  actionLabel="Schedule meeting"
                                  onAction={() => setModalOpen(true)}
                                />
                              ) : (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                                  {upcoming.map((m) => (
                                    <div
                                      key={m.id}
                                      style={{
                                        border: '1px solid var(--fm-border)',
                                        borderRadius: 'var(--fm-r-md)',
                                        padding: 16,
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: 10,
                                      }}
                                    >
                                      <div
                                        style={{
                                          display: 'flex',
                                          justifyContent: 'space-between',
                                          alignItems: 'flex-start',
                                          gap: 12,
                                          flexWrap: 'wrap',
                                        }}
                                      >
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                                          <Avatar name={m.startup_name || 'Startup'} size={40} />
                                          <div style={{ minWidth: 0 }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                              <span className="fm-display" style={{ fontSize: 16, fontWeight: 700 }}>
                                                {m.startup_name || 'Unknown startup'}
                                              </span>
                                              <Badge variant={statusBadgeVariant(m.status)}>
                                                {m.status}
                                              </Badge>
                                            </div>
                                            <p style={{ margin: '4px 0 0', fontSize: 13, fontWeight: 600 }}>
                                              {fmtDate(m.scheduled_at)} · {fmtTime(m.scheduled_at)}
                                            </p>
                                            <p className="fm-muted" style={{ margin: '2px 0 0', fontSize: 12.5 }}>
                                              {m.meeting_type} · {m.duration_minutes} min
                                            </p>
                                          </div>
                                        </div>
                                      </div>

                                      {m.agenda && (
                                        <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>
                                          Agenda: {m.agenda}
                                        </p>
                                      )}

                                      <div
                                        style={{
                                          display: 'flex',
                                          flexWrap: 'wrap',
                                          alignItems: 'center',
                                          gap: 8,
                                          paddingTop: 12,
                                          borderTop: '1px solid var(--fm-border)',
                                        }}
                                      >
                                        <Link
                                          href={`/investor/startups/${m.startup_slug || m.startup_org_id}`}
                                          className="fm-btn fm-btn--ghost fm-btn--sm"
                                        >
                                          Prepare profile &amp; deck
                                        </Link>
                                        <Button
                                          type="button"
                                          variant="ghost"
                                          size="sm"
                                          onClick={() =>
                                            toast({
                                              title: 'Calendar invite (.ics) downloaded.',
                                              variant: 'success',
                                            })
                                          }
                                        >
                                          <Icon name="calendar" size={16} />
                                          Add to calendar
                                        </Button>
                                        <Button
                                          type="button"
                                          variant="primary"
                                          size="sm"
                                          onClick={() =>
                                            toast({
                                              title: 'Meeting join room opens 10 minutes prior to session.',
                                              variant: 'info',
                                            })
                                          }
                                        >
                                          Join video room
                                        </Button>
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </Card>
                          )}

                          {meetingTab === 'Requests' && (
                            <Card>
                              <EmptyState
                                icon="requests"
                                title="No incoming meeting invitations"
                                description="Meetings are proposed by investors. Confirmations and reschedule requests from founders appear on the meetings you proposed."
                                actionLabel="View upcoming meetings"
                                onAction={() => setMeetingTab('Upcoming')}
                              />
                            </Card>
                          )}

                          {meetingTab === 'Needs notes' && (
                            <Card>
                              <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 700 }}>
                                Completed meetings awaiting debrief notes
                              </h2>
                              {completed.length === 0 ? (
                                <EmptyState
                                  icon="edit"
                                  title="No completed meetings yet"
                                  description="Completed meetings will appear here for debrief notes."
                                  actionLabel="Schedule meeting"
                                  onAction={() => setModalOpen(true)}
                                />
                              ) : (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                                  {completed.map((m) => (
                                    <div
                                      key={m.id}
                                      style={{
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        gap: 12,
                                        flexWrap: 'wrap',
                                        padding: '10px 0',
                                        borderBottom: '1px solid var(--fm-border)',
                                      }}
                                    >
                                      <div>
                                        <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                                          {m.startup_name || 'Unknown startup'} · {m.meeting_type}
                                        </div>
                                        <div className="fm-muted" style={{ fontSize: 12.5 }}>
                                          Held {fmtDate(m.scheduled_at)}
                                        </div>
                                      </div>
                                      <Link
                                        href={`/investor/startups/${m.startup_slug || m.startup_org_id}/diligence`}
                                        className="fm-btn fm-btn--ghost fm-btn--sm"
                                      >
                                        Add diligence notes
                                        <Icon name="next" size={16} />
                                      </Link>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </Card>
                          )}

                          {meetingTab === 'Past' && (
                            <Card>
                              <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 700 }}>
                                Past meetings archive
                              </h2>
                              {completed.length === 0 ? (
                                <EmptyState
                                  icon="calendar"
                                  title="No past meetings"
                                  description="Completed meetings will be archived here."
                                  actionLabel="Schedule meeting"
                                  onAction={() => setModalOpen(true)}
                                />
                              ) : (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13.5 }}>
                                  {completed.map((m) => (
                                    <div
                                      key={m.id}
                                      style={{
                                        padding: '8px 0',
                                        borderBottom: '1px solid var(--fm-border)',
                                      }}
                                    >
                                      {fmtDate(m.scheduled_at)} ·{' '}
                                      <strong>{m.startup_name || 'Unknown startup'}</strong> ·{' '}
                                      {m.meeting_type} · {m.status}
                                    </div>
                                  ))}
                                </div>
                              )}
                            </Card>
                          )}

                          {meetingTab === 'Calendar' && (
                            <Card>
                              <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 700 }}>
                                Meeting calendar ·{' '}
                                {new Date().toLocaleDateString(undefined, {
                                  month: 'long',
                                  year: 'numeric',
                                })}
                              </h2>
                              <div
                                style={{
                                  display: 'grid',
                                  gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
                                  gap: 6,
                                  textAlign: 'center',
                                  fontSize: 12.5,
                                }}
                              >
                                {WEEKDAYS.map((d) => (
                                  <span key={d} className="fm-muted" style={{ fontWeight: 600, padding: 6 }}>
                                    {d}
                                  </span>
                                ))}
                                {Array.from({ length: 30 }, (_, i) => String(i + 1)).map((day) => {
                                  const key = `${new Date().getFullYear()}-${String(
                                    new Date().getMonth() + 1
                                  ).padStart(2, '0')}-${day.padStart(2, '0')}`;
                                  const dayMeetings = calendar.get(key) || [];
                                  const hasMeet = dayMeetings.length > 0;
                                  return (
                                    <div
                                      key={day}
                                      style={{
                                        borderRadius: 'var(--fm-r-sm)',
                                        padding: '10px 6px',
                                        border: `1px solid ${hasMeet ? 'var(--fm-green)' : 'var(--fm-border)'}`,
                                        background: hasMeet ? 'var(--fm-green-soft)' : 'var(--fm-surface)',
                                        fontWeight: hasMeet ? 700 : 400,
                                      }}
                                    >
                                      {day}
                                      {hasMeet && (
                                        <span
                                          style={{
                                            display: 'block',
                                            marginTop: 4,
                                            fontSize: 10.5,
                                            color: 'var(--fm-green)',
                                          }}
                                        >
                                          {dayMeetings.length} meet
                                        </span>
                                      )}
                                    </div>
                                  );
                                })}
                              </div>
                              {meetings.length === 0 && (
                                <p className="fm-muted" style={{ margin: '12px 0 0', fontSize: 13 }}>
                                  No meetings scheduled this month.
                                </p>
                              )}
                            </Card>
                          )}
                        </div>

                        {/* Right Column: Hero + Summary */}
                        <div
                          style={{
                            flex: '1 1 280px',
                            minWidth: 0,
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 'var(--fm-gap)',
                          }}
                        >
                          <Card variant="hero">
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                              <span className="fm-eyebrow" style={{ color: 'var(--fm-gold)' }}>
                                Next pitch session
                              </span>
                              {nextMeeting ? (
                                <>
                                  <h2
                                    className="fm-display"
                                    style={{ margin: 0, fontSize: 22, fontWeight: 700, color: 'var(--fm-cream)' }}
                                  >
                                    {nextMeeting.startup_name || 'Upcoming pitch'}
                                  </h2>
                                  <p style={{ margin: 0, fontSize: 13.5, opacity: 0.9, lineHeight: 1.55 }}>
                                    {fmtDate(nextMeeting.scheduled_at)} at {fmtTime(nextMeeting.scheduled_at)} ·{' '}
                                    {nextMeeting.duration_minutes} min
                                  </p>
                                  <div style={{ marginTop: 4 }}>
                                    <Link
                                      href={`/investor/startups/${nextMeeting.startup_slug || nextMeeting.startup_org_id}`}
                                      className="fm-btn fm-btn--light fm-btn--sm"
                                    >
                                      Prepare dossier
                                      <Icon name="next" size={16} />
                                    </Link>
                                  </div>
                                </>
                              ) : (
                                <>
                                  <h2
                                    className="fm-display"
                                    style={{ margin: 0, fontSize: 22, fontWeight: 700, color: 'var(--fm-cream)' }}
                                  >
                                    No upcoming calls
                                  </h2>
                                  <p style={{ margin: 0, fontSize: 13.5, opacity: 0.9, lineHeight: 1.55 }}>
                                    Propose an introductory screening or full partner pitch with any discoverable startup.
                                  </p>
                                  <div style={{ marginTop: 4 }}>
                                    <Button variant="light" size="sm" onClick={() => setModalOpen(true)}>
                                      <Icon name="add" size={16} />
                                      Schedule meeting
                                    </Button>
                                  </div>
                                </>
                              )}
                            </div>
                          </Card>

                          <Card>
                            <h3 className="fm-display" style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 700 }}>
                              Meeting workflow
                            </h3>
                            <p className="fm-muted" style={{ margin: '0 0 12px', fontSize: 13, lineHeight: 1.55 }}>
                              After each pitch call, log IC notes in the startup’s diligence workspace and update its pipeline stage.
                            </p>
                            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                              <Link href="/investor/requests" className="fm-btn fm-btn--ghost fm-btn--sm">
                                <Icon name="requests" size={16} />
                                Intro requests
                              </Link>
                              <Link href="/investor/pipeline" className="fm-btn fm-btn--ghost fm-btn--sm">
                                <Icon name="pipeline" size={16} />
                                Pipeline
                              </Link>
                            </div>
                          </Card>
                        </div>
                      </div>
                    </div>
                  ),
              }))}
            />
          </>
        )}

        <InvestorDisclaimer
          onLearnMore={() => toast({ title: 'Platform disclaimer opened.', variant: 'info' })}
        />

        <Modal
          open={modalOpen}
          onOpenChange={setModalOpen}
          title="Schedule pitch meeting"
          description="Propose a pitch or diligence call with a founder team."
        >
          <form
            onSubmit={onSchedule}
            style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 12 }}
          >
            <label
              htmlFor="sched-startup"
              style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
            >
              Startup
              <select
                id="sched-startup"
                className="fm-select"
                value={form.startup_org_id}
                onChange={(e) => setForm({ ...form, startup_org_id: e.target.value })}
              >
                <option value="">Select a startup…</option>
                {startups.map((s) => (
                  <option key={s.org_id} value={s.org_id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>

            <label
              htmlFor="sched-type"
              style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
            >
              Meeting type
              <select
                id="sched-type"
                className="fm-select"
                value={form.meeting_type}
                onChange={(e) => setForm({ ...form, meeting_type: e.target.value })}
              >
                {MEETING_TYPES.map((t) => (
                  <option key={t.value} value={t.value}>
                    {t.label} ({t.minutes} min)
                  </option>
                ))}
              </select>
            </label>

            <label
              htmlFor="sched-time"
              style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
            >
              Proposed time
              <input
                id="sched-time"
                type="datetime-local"
                required
                className="fm-input"
                value={form.scheduled_at}
                onChange={(e) => setForm({ ...form, scheduled_at: e.target.value })}
              />
            </label>

            <label
              htmlFor="sched-agenda"
              style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
            >
              Agenda (optional)
              <textarea
                id="sched-agenda"
                rows={2}
                className="fm-textarea"
                value={form.agenda}
                onChange={(e) => setForm({ ...form, agenda: e.target.value })}
                placeholder="Topics you want to cover during the call..."
              />
            </label>

            {formError && (
              <p role="alert" style={{ margin: 0, fontSize: 13, fontWeight: 600, color: 'var(--fm-amber-ink)' }}>
                {formError}
              </p>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
              <Button type="button" variant="ghost" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={saving}>
                {saving ? 'Sending…' : 'Send invitation'}
              </Button>
            </div>
          </form>
        </Modal>
      </div>
    </AppShell>
  );
}

export default function InvestorMeetingsPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<InvestorMeetingsLoading />}>
        <MeetingsContent />
      </Suspense>
    </ToastProvider>
  );
}
