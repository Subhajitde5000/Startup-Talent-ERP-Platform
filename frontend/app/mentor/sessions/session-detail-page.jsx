'use client';

import { Suspense, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  Modal,
  PageHeader,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, ApiError } from '@/lib/api/client';
import { FieldError, fieldErrorsFrom } from '@/components/async-state';
import {
  SESSION_STATUS_LABEL,
  formatDate,
  formatInstant,
  formatMoney,
} from '@/lib/mentorship-labels';
import { MentorSessionDetailSkeleton } from './[sessionId]/loading';

/** `2026-11-25T14:01:00Z` -> `2026-11-25` (IST), for a date input default. */
function istDateInput(value) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
}

function sessionBadgeVariant(status) {
  if (status === 'completed' || status === 'confirmed' || status === 'live') return 'green';
  if (status === 'scheduled' || status === 'rescheduled') return 'warn';
  return 'neutral';
}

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

function MentorSessionDetailContent() {
  const params = useParams();
  const { toast } = useToast();
  const sessionId = params?.sessionId;

  const [meetingTab, setMeetingTab] = useState('Notes');
  const [sharedNotes, setSharedNotes] = useState('');
  const [privateNotes, setPrivateNotes] = useState('');
  const [isPrivate, setIsPrivate] = useState(false);

  const [session, setSession] = useState(null);
  const [mentorship, setMentorship] = useState(null);
  const [phase, setPhase] = useState('loading'); // loading|ready|error|notfound
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);

  // --- summary (complete) form -------------------------------------------
  const [summary, setSummary] = useState('');
  const [actionItems, setActionItems] = useState('');
  const [summaryErrs, setSummaryErrs] = useState({});
  const [summaryError, setSummaryError] = useState('');
  const [savingSummary, setSavingSummary] = useState(false);

  // --- reschedule dialog --------------------------------------------------
  const [reschedule, setReschedule] = useState(false);
  const [newDate, setNewDate] = useState('');
  const [newTime, setNewTime] = useState('16:00');
  const [rescheduleErr, setRescheduleErr] = useState('');
  const [slots, setSlots] = useState([]);
  const [slotsPhase, setSlotsPhase] = useState('idle');
  const [savingReschedule, setSavingReschedule] = useState(false);

  const [busy, setBusy] = useState(false);

  const notify = (s, variant = 'success') => {
    toast({ title: s, variant });
  };

  useEffect(() => {
    if (!sessionId) return undefined;
    let alive = true;
    (async () => {
      setPhase('loading');
      setLoadError('');
      try {
        const data = await api.sessions.get(sessionId);
        if (!alive) return;
        setSession(data);
        setSummary(data.summary || '');
        setActionItems((data.action_items || []).join('\n'));
        setNewDate(istDateInput(data.scheduled_at));
        try {
          const m = await api.mentorships.get(data.mentorship_id);
          if (alive) setMentorship(m);
        } catch {
          if (alive) setMentorship(null);
        }
        if (alive) setPhase('ready');
      } catch (err) {
        if (!alive) return;
        if (err instanceof ApiError && err.status === 404) {
          setPhase('notfound');
          return;
        }
        setLoadError(
          err instanceof ApiError ? err.message : 'Could not load this session.',
        );
        setPhase('error');
      }
    })();
    return () => {
      alive = false;
    };
  }, [sessionId, reload]);

  useEffect(() => {
    if (!reschedule) return undefined;
    const controller = new AbortController();
    setSlotsPhase('loading');
    api.availability
      .mySlots({ days: 28 }, controller.signal)
      .then((data) => {
        if (controller.signal.aborted) return;
        setSlots(data.items || []);
        setSlotsPhase('ready');
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setSlotsPhase('error');
      });
    return () => {
      controller.abort();
    };
  }, [reschedule]);

  const submitSummary = async () => {
    setSummaryErrs({});
    setSummaryError('');
    const items = actionItems
      .split('\n')
      .map((x) => x.trim())
      .filter(Boolean);
    setSavingSummary(true);
    try {
      const updated = await api.sessions.complete(session.id, {
        summary: summary.trim(),
        action_items: items,
      });
      setSession(updated);
      notify('Summary submitted. Session marked completed.');
    } catch (err) {
      const fieldErrs = fieldErrorsFrom(err);
      if (Object.keys(fieldErrs).length) setSummaryErrs(fieldErrs);
      else
        setSummaryError(
          err instanceof ApiError ? err.message : 'Could not save the summary.',
        );
    } finally {
      setSavingSummary(false);
    }
  };

  const doConfirm = async () => {
    setBusy(true);
    try {
      const updated = await api.sessions.confirm(session.id);
      setSession(updated);
      notify('Session confirmed.');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not confirm the session.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const doCancel = async () => {
    const reason = window.prompt('Why is this session being cancelled?');
    if (!reason || reason.trim().length < 3) {
      notify('A cancellation reason of at least 3 characters is required.', 'warn');
      return;
    }
    setBusy(true);
    try {
      const updated = await api.sessions.cancel(session.id, { reason: reason.trim() });
      setSession(updated);
      notify('Session cancelled.');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not cancel the session.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const submitReschedule = async () => {
    setRescheduleErr('');
    const iso = newDate && newTime ? new Date(`${newDate}T${newTime}:00+05:30`).toISOString() : null;
    if (!iso) {
      setRescheduleErr('Pick a date and time.');
      return;
    }
    setSavingReschedule(true);
    try {
      const updated = await api.sessions.reschedule(session.id, { scheduled_at: iso });
      setSession(updated);
      setReschedule(false);
      notify('Session moved to the new time.');
    } catch (err) {
      setRescheduleErr(
        err instanceof ApiError ? err.message : 'Could not reschedule the session.',
      );
    } finally {
      setSavingReschedule(false);
    }
  };

  const doNoShow = async () => {
    setBusy(true);
    try {
      const updated = await api.sessions.noShow(session.id, {});
      setSession(updated);
      notify('Session marked as a no-show.');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not update the session.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const startup = mentorship?.startup;
  const isCompleted = session?.status === 'completed';
  const isCancelled = session?.status === 'cancelled';
  const isMentor = session?.viewer_side === 'mentor';
  const fee = session ? formatMoney(session.fee_amount, session.currency) : '';

  return (
    <AppShell role="mentor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Mentor workspace', href: '/mentor/dashboard' },
            { label: 'Sessions', href: '/mentor/sessions' },
            { label: session?.topic || 'Session' },
          ]}
          title={session?.topic || 'Session'}
          subtitle={
            phase === 'ready' && session
              ? `${startup?.display_name || 'Startup'} · ${formatInstant(session.scheduled_at)} IST · ${session.duration_min} min · ${session.session_type || 'Session'}`
              : undefined
          }
          actions={
            phase === 'ready' && session ? (
              <>
                <Link href="/mentor/sessions" className="fm-btn fm-btn--ghost">
                  Sessions
                </Link>
                {session.status === 'scheduled' && (
                  <Badge variant="warn">Awaiting startup acceptance</Badge>
                )}
                {session.status === 'confirmed' && (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      if (!session.meeting_url) {
                        notify('No meeting link was added to this session.', 'warn');
                        return;
                      }
                      if (!session.can_join) {
                        notify('The meeting room opens 10 minutes before the start time.', 'info');
                        return;
                      }
                      window.open(session.meeting_url, '_blank', 'noopener,noreferrer');
                    }}
                  >
                    <Icon name="practice" size={16} />
                    <span>Join session</span>
                  </Button>
                )}
                {isMentor && !isCompleted && !isCancelled && (
                  <Button variant="dark" onClick={() => setMeetingTab('Summary and feedback')}>
                    <Icon name="documents" size={16} />
                    <span>Add summary</span>
                  </Button>
                )}
              </>
            ) : (
              <Link href="/mentor/sessions" className="fm-btn fm-btn--ghost">
                Back to sessions
              </Link>
            )
          }
        />

        {phase === 'loading' && <MentorSessionDetailSkeleton />}

        {phase === 'notfound' && (
          <Card variant="lg">
            <EmptyState
              icon="calendar"
              title="Session not found"
              description="It may have been removed, or it belongs to a mentorship you are not part of."
              action={
                <Link href="/mentor/sessions" className="fm-btn fm-btn--primary">
                  Back to sessions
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
                <span>{loadError}</span>
              </div>
              <Button variant="sm" onClick={() => setReload((n) => n + 1)}>
                Retry
              </Button>
            </div>
          </Card>
        )}

        {phase === 'ready' && session && (
          <>
            {isCancelled && (
              <Banner>
                This session was cancelled{session.cancelled_reason ? `: ${session.cancelled_reason}` : '.'}
              </Banner>
            )}

            {/* Tabs */}
            <Card>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <FilterChips
                  value={meetingTab}
                  onChange={setMeetingTab}
                  options={(isMentor ? ['Notes', 'Summary and feedback'] : ['Notes', 'Summary']).map(
                    (x) => ({ value: x, label: x }),
                  )}
                />
                <Badge variant={sessionBadgeVariant(session.status)}>
                  {SESSION_STATUS_LABEL[session.status] || session.status}
                </Badge>
              </div>
            </Card>

            {/* Content Row (1.5 : 1) */}
            <div className="fm-row">
              <div style={{ flex: '1.5 1 400px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <Card variant="lg">
                  <h2 className="fm-section-title" style={{ marginBottom: 14 }}>{meetingTab}</h2>

                  {meetingTab === 'Notes' ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <FilterChips
                        value={isPrivate ? 'private' : 'shared'}
                        onChange={(v) => setIsPrivate(v === 'private')}
                        options={[
                          { value: 'shared', label: 'Shared notes' },
                          { value: 'private', label: 'Private notes' },
                        ]}
                      />
                      <textarea
                        value={isPrivate ? privateNotes : sharedNotes}
                        onChange={(e) =>
                          isPrivate ? setPrivateNotes(e.target.value) : setSharedNotes(e.target.value)
                        }
                        rows={8}
                        placeholder={
                          isPrivate
                            ? 'Private notes · visible only to you'
                            : 'Collaborative notes visible to the startup'
                        }
                        style={{ ...INPUT_STYLE, minHeight: 170, lineHeight: 1.5 }}
                      />
                      <p className="fm-muted" style={{ fontSize: 12, margin: 0 }}>
                        Session notes are not stored yet — the notes API lands in a later step, so these stay on this page only.
                      </p>

                      {session.action_items.length > 0 && (
                        <div style={{ marginTop: 6, padding: 14, borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)' }}>
                          <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 8 }}>Action items</div>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            {session.action_items.map((item) => (
                              <div key={item} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                                <Icon name="done" size={15} />
                                <span>{item}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                      {session.summary && (
                        <div style={{ padding: 14, borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-bg)' }}>
                          <div style={{ fontWeight: 700, fontSize: 13 }}>Summary already recorded</div>
                          <p className="fm-muted" style={{ margin: '6px 0 0', fontSize: 13, whiteSpace: 'pre-line', lineHeight: 1.5 }}>
                            {session.summary}
                          </p>
                          {session.completed_at && (
                            <p className="fm-muted" style={{ margin: '6px 0 0', fontSize: 12 }}>
                              Completed {formatDate(session.completed_at)}
                            </p>
                          )}
                        </div>
                      )}

                      {!isMentor ? (
                        <p className="fm-muted" style={{ fontSize: 13, margin: 0 }}>
                          Your mentor records the summary after the session. It will appear here.
                        </p>
                      ) : isCancelled ? (
                        <p className="fm-muted" style={{ fontSize: 13, margin: 0 }}>
                          A cancelled session cannot be completed.
                        </p>
                      ) : (
                        <>
                          <Banner>
                            Complete a short summary within 24 hours. The startup sees the decisions and action items you share.
                          </Banner>
                          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                            <span>What we covered (required, 10–2,000 characters)</span>
                            <textarea
                              minLength={10}
                              maxLength={2000}
                              value={summary}
                              onChange={(e) => setSummary(e.target.value)}
                              rows={5}
                              placeholder="Summarize the key topics and discussion…"
                              style={{ ...INPUT_STYLE, minHeight: 120, lineHeight: 1.5 }}
                            />
                            <FieldError>{summaryErrs.summary}</FieldError>
                          </label>
                          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                            <span>Action items (one per line)</span>
                            <textarea
                              rows={3}
                              value={actionItems}
                              onChange={(e) => setActionItems(e.target.value)}
                              placeholder="Upload revised pricing assumptions"
                              style={{ ...INPUT_STYLE, minHeight: 90, lineHeight: 1.5 }}
                            />
                            <FieldError>{summaryErrs.action_items}</FieldError>
                          </label>
                          {summaryError && <FieldError>{summaryError}</FieldError>}
                          <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                            <Button
                              variant="dark"
                              loading={savingSummary}
                              disabled={summary.trim().length < 10 || savingSummary}
                              onClick={submitSummary}
                            >
                              {savingSummary ? 'Submitting…' : 'Submit summary'}
                            </Button>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </Card>

                {isMentor && !isCompleted && !isCancelled && (
                  <Card variant="lg">
                    <h2 className="fm-section-title" style={{ fontSize: 16, marginBottom: 12 }}>Session controls</h2>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {session.status === 'scheduled' && (
                        <Button variant="primary" disabled={busy} onClick={doConfirm}>
                          Confirm session
                        </Button>
                      )}
                      <Button variant="ghost" disabled={busy} onClick={() => setReschedule(true)}>
                        Reschedule
                      </Button>
                      <Button variant="ghost" disabled={busy} onClick={doNoShow}>
                        Mark no-show
                      </Button>
                      <Button
                        variant="ghost"
                        disabled={busy}
                        onClick={doCancel}
                        style={{ color: 'var(--fm-amber-ink)', borderColor: 'var(--fm-amber-border)' }}
                      >
                        Cancel session
                      </Button>
                    </div>
                  </Card>
                )}
              </div>

              {/* Right Sidebar */}
              <aside style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <Card variant="hero">
                  <div className="fm-eyebrow" style={{ color: 'var(--fm-gold)', marginBottom: 10 }}>
                    Session information
                  </div>
                  <div className="fm-display" style={{ fontSize: 18, fontWeight: 700, color: 'var(--fm-cream)' }}>
                    {formatInstant(session.scheduled_at)} IST
                  </div>
                  <div style={{ marginTop: 8, fontSize: 13, color: 'rgba(246, 241, 231, 0.85)' }}>
                    {session.duration_min} minutes · {session.session_type || 'Session'}
                  </div>
                  <div style={{ marginTop: 6, fontSize: 13, color: 'rgba(246, 241, 231, 0.85)' }}>
                    Fee: {fee || 'none set'}
                  </div>
                  <div style={{ marginTop: 10, fontSize: 12, color: 'rgba(246, 241, 231, 0.78)', lineHeight: 1.5 }}>
                    Attendees:{' '}
                    {session.attendees.map((a) => `${a.display_name} (${a.role})`).join(', ') || 'none yet'}
                  </div>
                  {session.meeting_url && (
                    <div style={{ marginTop: 14 }}>
                      <a
                        href={session.meeting_url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="fm-btn fm-btn--light"
                      >
                        <span>Meeting link</span>
                        <Icon name="openElsewhere" size={14} />
                      </a>
                    </div>
                  )}
                </Card>

                {startup && (
                  <Card variant="lg">
                    <h2 className="fm-section-title" style={{ fontSize: 16, marginBottom: 8 }}>Startup</h2>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>{startup.display_name}</div>
                    <div className="fm-muted" style={{ fontSize: 13, marginTop: 4 }}>
                      {startup.stage ? startup.stage.replace(/_/g, ' ') : 'Stage not set'}
                      {startup.sector ? ` · ${startup.sector}` : ''}
                      {startup.city ? ` · ${startup.city}` : ''}
                    </div>
                    <div style={{ marginTop: 12 }}>
                      <Link href={`/mentor/startups/${session.mentorship_id}`} className="fm-link" style={{ fontSize: 13 }}>
                        Open mentorship
                      </Link>
                    </div>
                  </Card>
                )}
              </aside>
            </div>

            {/* Reschedule Modal */}
            <Modal
              open={reschedule}
              onOpenChange={setReschedule}
              title="Reschedule"
              footer={
                <>
                  <Button variant="ghost" onClick={() => setReschedule(false)}>
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    loading={savingReschedule}
                    disabled={savingReschedule}
                    onClick={submitReschedule}
                  >
                    {savingReschedule ? 'Moving…' : 'Move session'}
                  </Button>
                </>
              }
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {slotsPhase === 'ready' && slots.length > 0 ? (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 8, maxHeight: 180, overflowY: 'auto' }}>
                    {slots.map((slot) => {
                      const dateStr =
                        slot.local_date ||
                        new Date(slot.start).toLocaleDateString('en-CA', {
                          timeZone: 'Asia/Kolkata',
                        });
                      const timeStr = String(slot.local_start || '').slice(0, 5);
                      const checked = newDate === dateStr && newTime === timeStr;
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
                            name="rslot"
                            style={{ marginRight: 8 }}
                            checked={checked}
                            onChange={() => {
                              setNewDate(dateStr);
                              setNewTime(timeStr);
                            }}
                          />
                          {formatDate(slot.local_date)} · {String(slot.local_start).slice(0, 5)}
                        </label>
                      );
                    })}
                  </div>
                ) : slotsPhase === 'loading' ? (
                  <p className="fm-muted" style={{ fontSize: 12, margin: 0 }}>Loading your open slots…</p>
                ) : slotsPhase === 'error' ? (
                  <p style={{ fontSize: 12, margin: 0, color: 'var(--fm-amber-ink)' }}>
                    Could not load your open slots. Enter a time manually.
                  </p>
                ) : (
                  <p className="fm-muted" style={{ fontSize: 12, margin: 0 }}>
                    No open slots in the next 28 days. Enter a time manually below.
                  </p>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 12 }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                    <span>Date</span>
                    <input
                      type="date"
                      value={newDate}
                      onChange={(e) => setNewDate(e.target.value)}
                      style={INPUT_STYLE}
                    />
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                    <span>Time (IST)</span>
                    <input
                      type="time"
                      value={newTime}
                      onChange={(e) => setNewTime(e.target.value)}
                      style={INPUT_STYLE}
                    />
                  </label>
                </div>
                {rescheduleErr && <FieldError>{rescheduleErr}</FieldError>}
              </div>
            </Modal>
          </>
        )}
      </div>
    </AppShell>
  );
}

export default function MentorSessionDetailPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<MentorSessionDetailSkeleton />}>
        <MentorSessionDetailContent />
      </Suspense>
    </ToastProvider>
  );
}
