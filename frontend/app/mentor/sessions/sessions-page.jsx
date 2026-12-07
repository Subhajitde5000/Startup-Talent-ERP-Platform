'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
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
  SearchPill,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { FieldError, fieldErrorsFrom } from '@/components/async-state';
import {
  SESSION_STATUS_LABEL,
  formatDate,
  formatInstant,
  formatMoney,
} from '@/lib/mentorship-labels';
import { MentorSessionsSkeleton } from './loading';

const IST = 'Asia/Kolkata';

/** `2026-11-25T14:01:00Z` -> `2026-11-25` in IST, for the date input. */
function istDateInput(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-CA', { timeZone: IST });
}

/** `2026-11-25` + "4:00 PM" wall clock -> an ISO instant with +05:30. */
function istWallClockToIso(dateStr, timeStr) {
  if (!dateStr || !timeStr) return null;
  const d = new Date(`${dateStr}T${timeStr}:00+05:30`);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString();
}

function isUpcoming(session) {
  if (session.status === 'completed' || session.status === 'cancelled') return false;
  if (session.status === 'no_show') return false;
  return new Date(session.scheduled_at).getTime() >= Date.now() - 60 * 60 * 1000;
}

function sessionBadgeVariant(status) {
  if (status === 'completed' || status === 'confirmed' || status === 'live') return 'green';
  if (status === 'scheduled' || status === 'rescheduled') return 'warn';
  return 'neutral';
}

const WEEKDAYS = [
  { id: 0, name: 'Monday', short: 'Mon' },
  { id: 1, name: 'Tuesday', short: 'Tue' },
  { id: 2, name: 'Wednesday', short: 'Wed' },
  { id: 3, name: 'Thursday', short: 'Thu' },
  { id: 4, name: 'Friday', short: 'Fri' },
  { id: 5, name: 'Saturday', short: 'Sat' },
  { id: 6, name: 'Sunday', short: 'Sun' },
];

const INPUT_STYLE = {
  width: '100%',
  minHeight: 42,
  padding: '8px 12px',
  borderRadius: 'var(--fm-r-sm)',
  border: '1px solid var(--fm-border)',
  background: 'var(--fm-surface)',
  color: 'var(--fm-ink)',
  fontSize: 13,
};

function MentorSessionsContent() {
  const { toast } = useToast();
  const [tab, setTab] = useState('Upcoming');
  const [schedule, setSchedule] = useState(false);
  const [search, setSearch] = useState('');

  const { user } = useAuth();

  const [sessions, setSessions] = useState([]);
  const [mentorships, setMentorships] = useState([]);
  const [slots, setSlots] = useState([]);
  const [slotsPhase, setSlotsPhase] = useState('loading'); // loading|ready|error
  const [slotsError, setSlotsError] = useState('');
  const [slotsReload, setSlotsReload] = useState(0);
  const [phase, setPhase] = useState('loading'); // loading|ready|error
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);

  // --- weekly availability template (Step 8c, read-only summary) ----------
  const [weekSlots, setWeekSlots] = useState([]);
  const [weekTimezone, setWeekTimezone] = useState(IST);
  const [weekPhase, setWeekPhase] = useState('loading'); // loading|ready|error
  const [weekError, setWeekError] = useState('');

  // --- schedule form -----------------------------------------------------
  const [form, setForm] = useState({
    mentorship_id: '',
    topic: '',
    session_type: 'advisory',
    date: '',
    time: '',
    slotStart: '',
    duration: '45',
  });
  const [formErrs, setFormErrs] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const notify = (s, variant = 'success') => {
    toast({ title: s, variant });
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      setPhase('loading');
      setWeekPhase('loading');
      setLoadError('');
      setWeekError('');
      try {
        const [sessionsRes, mentorshipRes, weekRes] = await Promise.allSettled([
          api.sessions.list({ limit: 50 }),
          api.mentorships.list({ side: 'mentor', limit: 50 }),
          api.availability.mine(),
        ]);
        if (!alive) return;

        if (sessionsRes.status === 'fulfilled') {
          setSessions(sessionsRes.value.items || []);
        }
        if (mentorshipRes.status === 'fulfilled') {
          setMentorships(mentorshipRes.value.items || []);
        }
        if (weekRes.status === 'fulfilled') {
          const w = weekRes.value;
          setWeekSlots(w.slots || []);
          if (w.timezone) setWeekTimezone(w.timezone);
          setWeekPhase('ready');
        } else {
          setWeekPhase('error');
          setWeekError('Could not load weekly availability.');
        }

        setPhase('ready');
      } catch (err) {
        if (!alive) return;
        setLoadError(
          err instanceof ApiError ? err.message : 'Could not load your sessions.',
        );
        setPhase('error');
      }
    })();
    return () => {
      alive = false;
    };
  }, [reload]);

  useEffect(() => {
    if (!user) return undefined;
    const controller = new AbortController();
    setSlotsPhase('loading');
    setSlotsError('');
    api.availability
      .mySlots({ days: 28 }, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setSlots(data.items || []);
        setSlotsPhase('ready');
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        setSlotsError(
          err instanceof ApiError ? err.message : 'Could not load your open slots.',
        );
        setSlotsPhase('error');
      });
    return () => {
      controller.abort();
    };
  }, [reload, slotsReload, user]);

  const mentorshipById = useMemo(() => {
    const map = new Map();
    for (const m of mentorships) map.set(m.id, m);
    return map;
  }, [mentorships]);

  const activeMentorships = useMemo(
    () => mentorships.filter((m) => m.status === 'active'),
    [mentorships],
  );

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return sessions;
    return sessions.filter((s) => {
      const m = mentorshipById.get(s.mentorship_id);
      const startup = m?.startup.display_name || '';
      return `${startup} ${s.topic || ''}`.toLowerCase().includes(term);
    });
  }, [sessions, search, mentorshipById]);

  const upcoming = filtered.filter(isUpcoming);
  const needingSummary = filtered.filter(
    (s) => s.status === 'completed' && !s.summary,
  );
  const past = filtered.filter(
    (s) => s.status === 'completed' || s.status === 'no_show',
  );

  const weekStart = useMemo(() => {
    const now = new Date();
    const d = new Date(now);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d;
  }, []);
  const thisWeek = sessions.filter(
    (s) => new Date(s.scheduled_at).getTime() >= weekStart.getTime(),
  ).length;

  const openSlotCount = slots.length;

  const openSchedule = () => {
    setFormErrs({});
    setFormError('');
    setForm({
      mentorship_id: activeMentorships[0]?.id || '',
      topic: '',
      session_type: 'advisory',
      date: '',
      time: '',
      slotStart: '',
      duration: '45',
    });
    setSchedule(true);
  };

  const submitSchedule = async () => {
    setFormErrs({});
    setFormError('');
    if (!form.mentorship_id) {
      setFormErrs({ mentorship_id: 'Choose a startup.' });
      return;
    }
    if (!form.slotStart && (!form.date || !form.time)) {
      setFormErrs({ scheduled_at: 'Pick an open slot or enter a date and time.' });
      return;
    }
    const scheduledAt = form.slotStart || istWallClockToIso(form.date, form.time);
    if (!scheduledAt) {
      setFormErrs({ scheduled_at: 'That date and time could not be read.' });
      return;
    }
    setSaving(true);
    try {
      await api.sessions.create(form.mentorship_id, {
        scheduled_at: scheduledAt,
        duration_min: Number(form.duration),
        topic: form.topic.trim() || null,
        session_type: form.session_type || null,
      });
      setSchedule(false);
      notify('Session scheduled. The startup has been notified.');
      setReload((n) => n + 1);
    } catch (err) {
      const fieldErrs = fieldErrorsFrom(err);
      if (Object.keys(fieldErrs).length) {
        setFormErrs(fieldErrs);
      } else if (err instanceof ApiError && err.status === 409) {
        setFormErrs({ scheduled_at: err.message });
        setSlotsReload((n) => n + 1);
      } else {
        setFormError(
          err instanceof ApiError ? err.message : 'Could not schedule the session.',
        );
      }
    } finally {
      setSaving(false);
    }
  };

  const handleJoin = async (session) => {
    if (session.status === 'completed') {
      notify('Session completed. Review the summary below.', 'info');
      return;
    }
    if (session.status !== 'confirmed') {
      notify('This session must be confirmed before joining.', 'warn');
      return;
    }
    if (!session.can_join) {
      notify('The meeting room opens 10 minutes before the start time.', 'info');
      return;
    }
    if (session.meeting_url) {
      window.open(session.meeting_url, '_blank', 'noopener,noreferrer');
      return;
    }
    notify('No meeting link was added to this session.', 'warn');
  };

  const exportCsv = () => {
    const rows = [
      ['Date', 'Startup', 'Topic', 'Status'],
      ...past.map((s) => [
        formatDate(s.scheduled_at) || '',
        mentorshipById.get(s.mentorship_id)?.startup.display_name || '',
        s.topic || '',
        SESSION_STATUS_LABEL[s.status] || s.status,
      ]),
    ];
    const csv = rows
      .map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(','))
      .join('\n');
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    a.download = 'mentor-sessions.csv';
    a.click();
    URL.revokeObjectURL(a.href);
    notify('Your session history exported.');
  };

  const sessionCard = (s) => {
    const mentorship = mentorshipById.get(s.mentorship_id);
    const startup = mentorship?.startup;
    const fee = formatMoney(s.fee_amount, s.currency) || 'No fee set';
    const needsSummary = s.status === 'completed' && !s.summary;
    return (
      <Card key={s.id}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14 }}>
          <div
            style={{
              minWidth: 126,
              padding: '10px 12px',
              borderRadius: 'var(--fm-r-sm)',
              background: 'var(--fm-bg)',
              textAlign: 'center',
            }}
          >
            <div style={{ fontWeight: 700, fontSize: 12 }}>{formatInstant(s.scheduled_at)}</div>
            <div className="fm-muted" style={{ fontSize: 11, marginTop: 2 }}>{s.duration_min} min</div>
          </div>

          <Avatar name={startup?.display_name || 'Startup'} size={40} />

          <div style={{ flex: '1 1 200px', minWidth: 0 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <Link
                href={`/mentor/sessions/${s.id}`}
                style={{ fontWeight: 700, fontSize: 15, color: 'var(--fm-ink)', textDecoration: 'none' }}
              >
                {startup?.display_name || 'Startup'}
              </Link>
              <Badge variant={sessionBadgeVariant(s.status)}>
                {SESSION_STATUS_LABEL[s.status] || s.status}
              </Badge>
            </div>
            <div className="fm-muted" style={{ fontSize: 12, marginTop: 4 }}>
              {s.topic || 'No topic added'} · {s.session_type || 'Session'}
            </div>
            <div className="fm-muted" style={{ fontSize: 12, marginTop: 2 }}>
              Attendees: {s.attendees.map((a) => a.display_name).join(', ') || 'None yet'} · {fee}
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, justifyContent: 'flex-end' }}>
            {needsSummary ? (
              <Link
                href={`/mentor/sessions/${s.id}`}
                className="fm-btn fm-btn--dark"
                style={{ minHeight: 36, padding: '0 14px', fontSize: 12 }}
              >
                Add summary
              </Link>
            ) : s.status === 'confirmed' ? (
              <>
                <Link href={`/mentor/sessions/${s.id}`} className="fm-btn fm-btn--sm">
                  Prepare
                </Link>
                <Button
                  variant="dark"
                  onClick={() => handleJoin(s)}
                  style={{ minHeight: 36, padding: '0 14px', fontSize: 12 }}
                >
                  Join
                </Button>
              </>
            ) : s.status === 'scheduled' ? (
              <Link href={`/mentor/sessions/${s.id}`} className="fm-btn fm-btn--sm">
                Change time / Details
              </Link>
            ) : (
              <Link href={`/mentor/sessions/${s.id}`} className="fm-btn fm-btn--sm">
                Details
              </Link>
            )}
          </div>
        </div>
      </Card>
    );
  };

  const body = () => {
    if (phase === 'loading') {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {[0, 1, 2].map((i) => (
            <Card key={i} style={{ minHeight: 96 }}>
              <div className="fm-skeleton" style={{ width: '55%', height: 18 }} />
              <div className="fm-skeleton" style={{ width: '80%', height: 14, marginTop: 10 }} />
            </Card>
          ))}
        </div>
      );
    }
    if (phase === 'error') {
      return (
        <Card variant="warn">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Icon name="warning" size={18} />
              <span>{loadError}</span>
            </div>
            <Button variant="sm" onClick={() => setReload((n) => n + 1)}>
              Retry
            </Button>
          </div>
        </Card>
      );
    }

    const list =
      tab === 'Upcoming' ? upcoming : tab === 'Needs summary' ? needingSummary : past;

    if (tab === 'Past') {
      return (
        <Card variant="lg">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 12 }}>
            <h2 className="fm-section-title">Past sessions</h2>
            {past.length > 0 && (
              <Button variant="sm" onClick={exportCsv}>
                <Icon name="download" size={14} />
                <span>Export CSV</span>
              </Button>
            )}
          </div>
          {past.length === 0 ? (
            <EmptyState
              icon="calendar"
              title="No past sessions yet"
              description="Completed and missed sessions will be listed here."
            />
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', minWidth: 680, borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--fm-border)', color: 'var(--fm-muted)', fontSize: 12 }}>
                    <th style={{ padding: '10px 8px', fontWeight: 600 }}>Date</th>
                    <th style={{ padding: '10px 8px', fontWeight: 600 }}>Startup</th>
                    <th style={{ padding: '10px 8px', fontWeight: 600 }}>Topic</th>
                    <th style={{ padding: '10px 8px', fontWeight: 600 }}>Duration</th>
                    <th style={{ padding: '10px 8px', fontWeight: 600 }}>Type</th>
                    <th style={{ padding: '10px 8px', fontWeight: 600 }}>Summary</th>
                    <th style={{ padding: '10px 8px', fontWeight: 600, textAlign: 'right' }}>Action</th>
                  </tr>
                </thead>
                <tbody>
                  {past.map((s) => {
                    const m = mentorshipById.get(s.mentorship_id);
                    return (
                      <tr key={s.id} style={{ borderBottom: '1px solid var(--fm-border)' }}>
                        <td style={{ padding: '12px 8px' }}>{formatInstant(s.scheduled_at)}</td>
                        <td style={{ padding: '12px 8px', fontWeight: 700 }}>{m?.startup.display_name || 'Startup'}</td>
                        <td style={{ padding: '12px 8px' }} className="fm-muted">{s.topic || '—'}</td>
                        <td style={{ padding: '12px 8px' }} className="fm-muted">{s.duration_min} min</td>
                        <td style={{ padding: '12px 8px' }} className="fm-muted">{s.session_type || '—'}</td>
                        <td style={{ padding: '12px 8px' }}>
                          <Badge variant={s.summary ? 'green' : 'warn'}>
                            {s.status === 'no_show' ? 'No-show' : s.summary ? 'Added' : 'Missing'}
                          </Badge>
                        </td>
                        <td style={{ padding: '12px 8px', textAlign: 'right' }}>
                          <Link href={`/mentor/sessions/${s.id}`} className="fm-link">
                            View
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      );
    }

    if (list.length === 0) {
      return (
        <Card variant="lg">
          <EmptyState
            icon={search ? 'search' : 'calendar'}
            title={
              search
                ? 'No sessions match that search'
                : tab === 'Needs summary'
                  ? 'Nothing is waiting on a summary'
                  : 'No upcoming sessions'
            }
            description={
              search
                ? 'Clear the search to see every session.'
                : tab === 'Needs summary'
                  ? 'Completed sessions without a summary will appear here.'
                  : 'Schedule a session with one of your active startups to get started.'
            }
            action={
              search ? (
                <Button variant="ghost" onClick={() => setSearch('')}>
                  Clear search
                </Button>
              ) : tab === 'Upcoming' ? (
                <Button variant="primary" onClick={openSchedule}>
                  <Icon name="add" size={16} />
                  <span>Schedule session</span>
                </Button>
              ) : undefined
            }
          />
        </Card>
      );
    }

    return <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>{list.map(sessionCard)}</div>;
  };

  const nextSession = upcoming
    .slice()
    .sort((a, b) => new Date(a.scheduled_at) - new Date(b.scheduled_at))[0];

  return (
    <AppShell role="mentor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Mentor workspace', href: '/mentor/dashboard' },
            { label: 'Sessions' },
          ]}
          title="Sessions"
          subtitle="See what’s coming up, what needs a summary and what has happened."
          actions={
            <Button variant="dark" onClick={openSchedule}>
              <Icon name="add" size={16} />
              <span>Schedule session</span>
            </Button>
          }
        />

        {/* KPI Stat Row */}
        <div className="fm-row">
          <div style={{ flex: '1 1 180px', minWidth: 0 }}>
            <StatCard
              label="Sessions this week"
              icon="calendar"
              value={phase === 'ready' ? thisWeek : undefined}
              hint="Scheduled this week"
            />
          </div>
          <div style={{ flex: '1 1 180px', minWidth: 0 }}>
            <StatCard
              label="Needs summary"
              icon="deliverables"
              value={phase === 'ready' ? needingSummary.length : undefined}
              hint="Awaiting your notes"
            />
          </div>
          <div style={{ flex: '1 1 180px', minWidth: 0 }}>
            <StatCard
              label="Active mentorships"
              icon="team"
              value={phase === 'ready' ? activeMentorships.length : undefined}
              actionLabel="My startups"
              actionHref="/mentor/startups"
            />
          </div>
          <div style={{ flex: '1 1 180px', minWidth: 0 }}>
            <StatCard
              label="Open slots (28 days)"
              icon="runway"
              value={
                slotsPhase === 'ready'
                  ? openSlotCount
                  : weekSlots.filter((s) => s.is_active !== false).length > 0
                    ? `${weekSlots.filter((s) => s.is_active !== false).length} d/wk`
                    : 0
              }
              actionLabel="Manage slots"
              actionHref="/mentor/profile?tab=availability"
            />
          </div>
        </div>

        {/* Tabs + Search */}
        <Card>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <FilterChips
              value={tab}
              onChange={setTab}
              options={[
                { value: 'Upcoming', label: 'Upcoming' },
                { value: 'Needs summary', label: 'Needs summary' },
                { value: 'Past', label: 'Past' },
              ]}
            />
            {tab !== 'Past' && (
              <div style={{ minWidth: 220, flex: '1 1 240px', maxWidth: 340 }}>
                <SearchPill
                  value={search}
                  onChange={setSearch}
                  placeholder="Search startup or topic"
                />
              </div>
            )}
          </div>
        </Card>

        {/* Main Content Row (1.5 : 1) */}
        <div className="fm-row">
          <div style={{ flex: '1.5 1 400px', minWidth: 0 }}>{body()}</div>

          <aside style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <Card variant="hero">
              <div className="fm-eyebrow" style={{ color: 'var(--fm-gold)', marginBottom: 8 }}>
                Next session
              </div>
              {phase === 'ready' && nextSession ? (
                <>
                  <div className="fm-display" style={{ fontSize: 20, fontWeight: 800, color: 'var(--fm-cream)' }}>
                    {mentorshipById.get(nextSession.mentorship_id)?.startup.display_name || 'Startup'}
                  </div>
                  <p style={{ margin: '6px 0 14px', fontSize: 13, color: 'rgba(246, 241, 231, 0.85)' }}>
                    {formatInstant(nextSession.scheduled_at)} IST
                  </p>
                  <Link
                    href={`/mentor/sessions/${nextSession.id}`}
                    className="fm-btn fm-btn--light"
                    style={{ color: 'var(--fm-green-deep)' }}
                  >
                    <Icon name="calendar" size={15} />
                    <span>Prepare session</span>
                  </Link>
                </>
              ) : (
                <p style={{ margin: 0, fontSize: 13, color: 'rgba(246, 241, 231, 0.82)' }}>
                  {phase === 'loading' ? 'Loading…' : 'No upcoming session.'}
                </p>
              )}
            </Card>

            <Card variant="lg">
              <h2 className="fm-section-title" style={{ fontSize: 16, marginBottom: 10 }}>Availability</h2>
              {weekPhase === 'loading' ? (
                <p className="fm-muted" style={{ fontSize: 12, margin: 0 }}>Loading schedule…</p>
              ) : weekPhase === 'error' ? (
                <p style={{ fontSize: 12, margin: 0, color: 'var(--fm-amber-ink)' }}>{weekError}</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {weekSlots.filter((s) => s.is_active !== false).length > 0 ? (
                    <div>
                      <div className="fm-eyebrow" style={{ marginBottom: 6 }}>
                        Recurring Windows ({weekTimezone || IST})
                      </div>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                        {weekSlots
                          .filter((s) => s.is_active !== false)
                          .map((s) => (
                            <div key={s.weekday} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12 }}>
                              <strong>{WEEKDAYS[s.weekday]?.name || `Day ${s.weekday}`}</strong>
                              <span className="fm-muted">
                                {s.start_time.slice(0, 5)} – {s.end_time.slice(0, 5)}
                              </span>
                            </div>
                          ))}
                      </div>
                    </div>
                  ) : (
                    <p className="fm-muted" style={{ fontSize: 12, margin: 0 }}>
                      No recurring availability windows set yet.
                    </p>
                  )}

                  <div style={{ borderTop: '1px solid var(--fm-border)', paddingTop: 10 }}>
                    <div className="fm-eyebrow" style={{ marginBottom: 4 }}>Bookable Slots (28 Days)</div>
                    {slotsPhase === 'ready' ? (
                      slots.length > 0 ? (
                        <p className="fm-muted" style={{ fontSize: 12, margin: 0 }}>
                          <strong style={{ color: 'var(--fm-ink)' }}>{slots.length}</strong> open{' '}
                          {slots.length === 1 ? 'slot' : 'slots'} · Next:{' '}
                          {formatDate(slots[0].local_date)} ({slots[0].local_start.slice(0, 5)})
                        </p>
                      ) : (
                        <p className="fm-muted" style={{ fontSize: 12, margin: 0 }}>
                          No open slots in the next 28 days.
                        </p>
                      )
                    ) : slotsPhase === 'loading' ? (
                      <p className="fm-muted" style={{ fontSize: 12, margin: 0 }}>Calculating bookable slots…</p>
                    ) : slotsPhase === 'nohandle' ? (
                      <p className="fm-muted" style={{ fontSize: 12, margin: 0 }}>
                        Set up your mentor handle to publish bookable slots.
                      </p>
                    ) : slotsPhase === 'error' ? (
                      <p style={{ fontSize: 12, margin: 0, color: 'var(--fm-amber-ink)' }}>{slotsError}</p>
                    ) : (
                      <p className="fm-muted" style={{ fontSize: 12, margin: 0 }}>
                        Weekly windows generate open slots automatically.
                      </p>
                    )}
                  </div>
                </div>
              )}
              <div style={{ marginTop: 14 }}>
                <Link href="/mentor/profile?tab=availability" className="fm-link" style={{ fontSize: 12 }}>
                  Manage availability slots
                </Link>
              </div>
            </Card>
          </aside>
        </div>

        {/* Schedule Session Modal */}
        <Modal
          open={schedule}
          onOpenChange={setSchedule}
          title="Schedule session"
          footer={
            <>
              <Button variant="ghost" onClick={() => setSchedule(false)}>
                Cancel
              </Button>
              <Button variant="primary" loading={saving} disabled={saving} onClick={submitSchedule}>
                {saving ? 'Scheduling…' : 'Schedule session'}
              </Button>
            </>
          }
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
              <span>Startup</span>
              <select
                value={form.mentorship_id}
                onChange={(e) => setForm({ ...form, mentorship_id: e.target.value })}
                style={INPUT_STYLE}
              >
                <option value="">Choose a startup</option>
                {activeMentorships.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.startup.display_name}
                  </option>
                ))}
              </select>
              <FieldError>{formErrs.mentorship_id}</FieldError>
              {activeMentorships.length === 0 && (
                <span className="fm-muted" style={{ fontSize: 12, fontWeight: 400 }}>
                  You have no active mentorship to schedule into yet.
                </span>
              )}
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
              <span>Session type</span>
              <select
                value={form.session_type}
                onChange={(e) => setForm({ ...form, session_type: e.target.value })}
                style={INPUT_STYLE}
              >
                <option value="advisory">Regular</option>
                <option value="intro">Intro call</option>
                <option value="review">Review</option>
                <option value="pitch_practice">Pitch practice</option>
              </select>
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
              <span>Topic</span>
              <input
                aria-label="Session topic"
                value={form.topic}
                onChange={(e) => setForm({ ...form, topic: e.target.value })}
                placeholder="Session topic"
                style={INPUT_STYLE}
              />
              <FieldError>{formErrs.topic}</FieldError>
            </label>

            <div>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>Open slot</div>
              {slotsPhase === 'loading' ? (
                <p className="fm-muted" style={{ fontSize: 12, margin: 0 }}>Loading your open slots…</p>
              ) : slotsPhase === 'error' ? (
                <Card variant="warn">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, fontSize: 12 }}>
                    <span>{slotsError}</span>
                    <Button variant="sm" onClick={() => setSlotsReload((n) => n + 1)}>Retry</Button>
                  </div>
                </Card>
              ) : slots.length === 0 ? (
                <div style={{ padding: 12, borderRadius: 'var(--fm-r-sm)', border: '1px dashed var(--fm-border)', background: 'var(--fm-bg)', textAlign: 'center' }}>
                  <p className="fm-muted" style={{ fontSize: 12, margin: 0 }}>No open slots in the next 28 days. Enter a date and time below, or set weekly windows.</p>
                  <Link href="/mentor/profile?tab=availability" className="fm-link" style={{ display: 'inline-block', marginTop: 6, fontSize: 12 }}>
                    Set weekly availability now
                  </Link>
                </div>
              ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, maxHeight: 180, overflowY: 'auto' }}>
                  {slots.map((slot) => {
                    const checked = form.slotStart === slot.start;
                    const localDate = slot.local_date || istDateInput(slot.start);
                    const localTime = String(slot.local_start || '').slice(0, 5);
                    return (
                      <label
                        key={slot.start}
                        style={{
                          cursor: 'pointer',
                          padding: '8px 10px',
                          borderRadius: 'var(--fm-r-sm)',
                          border: checked ? '1px solid var(--fm-green)' : '1px solid var(--fm-border)',
                          background: checked ? 'var(--fm-green-soft)' : 'var(--fm-surface)',
                          fontSize: 12,
                          fontWeight: checked ? 600 : 400,
                        }}
                      >
                        <input
                          type="radio"
                          name="slot"
                          style={{ marginRight: 8 }}
                          checked={checked}
                          onChange={() =>
                            setForm({
                              ...form,
                              slotStart: slot.start,
                              date: localDate,
                              time: localTime,
                            })
                          }
                        />
                        {formatDate(slot.local_date)} · {localTime}
                      </label>
                    );
                  })}
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12, marginTop: 10 }}>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                  <span>Date</span>
                  <input
                    type="date"
                    value={form.date}
                    onChange={(e) => setForm({ ...form, date: e.target.value, slotStart: '' })}
                    style={INPUT_STYLE}
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                  <span>Time (IST)</span>
                  <input
                    type="time"
                    value={form.time}
                    onChange={(e) => setForm({ ...form, time: e.target.value, slotStart: '' })}
                    style={INPUT_STYLE}
                  />
                </label>
              </div>
              <FieldError>{formErrs.scheduled_at}</FieldError>
            </div>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
              <span>Duration</span>
              <select
                value={form.duration}
                onChange={(e) => setForm({ ...form, duration: e.target.value })}
                style={INPUT_STYLE}
              >
                <option value="30">30 minutes</option>
                <option value="45">45 minutes</option>
                <option value="60">60 minutes</option>
              </select>
            </label>

            <p className="fm-muted" style={{ fontSize: 12, margin: 0 }}>
              Fee per mentorship agreement · No terms can be changed here. Startup confirms or proposes another time.
            </p>
            {formError && <FieldError>{formError}</FieldError>}
          </div>
        </Modal>
      </div>
    </AppShell>
  );
}

export default function MentorSessionsPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<MentorSessionsSkeleton />}>
        <MentorSessionsContent />
      </Suspense>
    </ToastProvider>
  );
}
