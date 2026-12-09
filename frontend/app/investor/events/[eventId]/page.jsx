'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { InvestorShell, Card, Button } from '@/components';
import { InvestorDisclaimer } from '../../investor-data';
import { api, ApiError } from '@/lib/api/client';
import {
  formatEventWhen,
  formatLabel,
  accessLabel,
  registrationBadge,
} from '@/lib/events-ui';

export default function InvestorEventDetailPage({ params }) {
  const eventId = params?.eventId;

  const [event, setEvent] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    async (signal) => {
      if (!eventId) return;
      try {
        const data = await api.events.get(eventId, signal);
        setEvent(data);
        setError('');
      } catch (err) {
        if (err?.name === 'AbortError') return;
        if (err instanceof ApiError && err.status === 404) {
          setError('This event does not exist or is no longer available.');
        } else {
          setError(err instanceof ApiError ? err.message : 'Could not load the event.');
        }
      } finally {
        setLoading(false);
      }
    },
    [eventId],
  );

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const register = async (notify) => {
    setBusy(true);
    try {
      const updated = await api.events.register(event.id);
      setEvent(updated);
      notify(
        updated.my_registration === 'waitlisted'
          ? 'Event is full — you are on the waitlist.'
          : 'RSVP confirmed! The meeting link is now visible below.',
      );
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Registration failed.');
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (notify) => {
    setBusy(true);
    try {
      const updated = await api.events.cancelRegistration(event.id);
      setEvent(updated);
      notify('Registration cancelled.');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not cancel the registration.');
    } finally {
      setBusy(false);
    }
  };

  const badge = event ? registrationBadge(event) : null;
  const seatsLeft =
    event && event.capacity != null
      ? Math.max(0, event.capacity - event.attendee_count)
      : null;

  return (
    <InvestorShell
      active="Events"
      module="Deal flow"
      title={loading ? 'Loading…' : event ? event.name : 'Event unavailable'}
      description={
        event ? `${formatEventWhen(event.starts_at)} · ${formatLabel(event.format)}` : ''
      }
      backHref="/investor/events"
      backLabel="← Back to Events"
    >
      {({ notify }) => (
        <>
          {loading ? (
            <Card title="Event">
              <p className="text-xs text-[#4A5568]">Loading event…</p>
            </Card>
          ) : error ? (
            <Card title="Event">
              <p className="text-xs text-red-700">{error}</p>
            </Card>
          ) : (
            <>
              {/* Header Banner */}
              <div className="mb-6 h-28 rounded-2xl bg-ink p-6 text-white relative overflow-hidden flex flex-col justify-between">
                <div className="absolute top-0 left-0 right-0 h-1 bg-[#B8955A]" />
                <span className="self-start rounded-full bg-[#F3EBDD] px-2.5 py-0.5 text-xs font-semibold text-[#806236]">
                  {accessLabel(event.access).tag}
                </span>
                <p className="text-xs text-white/80">
                  {event.host?.display_name || 'Community host'}
                  {event.focus ? ` · ${event.focus}` : ''}
                </p>
              </div>

              <div className="grid items-start gap-6 xl:grid-cols-3">
                <div className="space-y-6 xl:col-span-2">
                  <Card title="About the event">
                    <p className="text-sm leading-relaxed text-ink">
                      {event.description || 'The host has not added a description yet.'}
                    </p>
                    <p className="mt-3 text-xs text-[#4A5568]">
                      {event.focus ? `Focus: ${event.focus} · ` : ''}
                      Format: {formatLabel(event.format)}
                      {event.ends_at ? ` · Ends ${formatEventWhen(event.ends_at)}` : ''}
                    </p>
                  </Card>

                  <Card title="Attendance">
                    <div className="grid grid-cols-2 gap-3 text-center text-xs">
                      <div className="rounded-lg bg-[#FAF8F4] p-3">
                        <b className="serif block text-xl text-ink">{event.attendee_count}</b>
                        Registered
                      </div>
                      <div className="rounded-lg bg-[#FAF8F4] p-3">
                        <b className="serif block text-xl text-ink">
                          {event.capacity != null ? event.capacity : '—'}
                        </b>
                        {event.capacity != null ? 'Capacity' : 'No capacity limit'}
                      </div>
                    </div>
                  </Card>
                </div>

                {/* Sidebar registration */}
                <aside className="space-y-6">
                  <Card title="Registration status">
                    <dl className="space-y-2 text-xs">
                      <div className="flex justify-between border-b border-[#E5E1D8] pb-2">
                        <dt className="text-[#4A5568]">Access tier</dt>
                        <dd className="font-semibold text-ink">
                          {accessLabel(event.access).tag}
                        </dd>
                      </div>
                      <div className="flex justify-between border-b border-[#E5E1D8] pb-2">
                        <dt className="text-[#4A5568]">Seats left</dt>
                        <dd className="font-semibold text-ink">
                          {seatsLeft != null ? seatsLeft : 'Unlimited'}
                        </dd>
                      </div>
                      <div className="flex justify-between">
                        <dt className="text-[#4A5568]">Your status</dt>
                        <dd className="font-semibold text-ink">{badge || 'Not registered'}</dd>
                      </div>
                    </dl>

                    {event.is_host ? null : badge ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => cancel(notify)}
                        className="mt-4 w-full rounded-lg border border-red-200 py-2 text-xs font-semibold text-red-600 hover:bg-red-50 disabled:opacity-50"
                      >
                        {busy ? 'Working…' : 'Cancel registration'}
                      </button>
                    ) : event.bookable ? (
                      <Button
                        className="mt-4 w-full"
                        disabled={busy}
                        onClick={() => register(notify)}
                      >
                        {busy
                          ? 'Working…'
                          : seatsLeft === 0
                            ? 'Join waitlist'
                            : 'Confirm RSVP'}
                      </Button>
                    ) : (
                      !badge && (
                        <p className="mt-4 rounded-lg bg-[#FAF8F4] p-2 text-xs text-[#4A5568]">
                          {event.status === 'cancelled'
                            ? 'This event was cancelled.'
                            : accessLabel(event.access).hint ||
                              'Registration is not open.'}
                        </p>
                      )
                    )}
                  </Card>

                  <Card title="Host & logistics">
                    <p className="text-xs text-[#4A5568] leading-relaxed">
                      {event.location ? (
                        <>
                          Venue: {event.location}.<br />
                        </>
                      ) : (
                        <>
                          Online event.
                          <br />
                        </>
                      )}
                      {event.meeting_url ? (
                        <>
                          Meeting link:{' '}
                          <a
                            href={event.meeting_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-semibold text-[#9A7A45] hover:underline"
                          >
                            join here
                          </a>
                          .
                        </>
                      ) : (
                        'The meeting link is shared with registered attendees.'
                      )}
                    </p>
                  </Card>
                </aside>
              </div>
            </>
          )}

          <InvestorDisclaimer onLearnMore={() => notify('Platform disclaimer opened.')} />
        </>
      )}
    </InvestorShell>
  );
}
