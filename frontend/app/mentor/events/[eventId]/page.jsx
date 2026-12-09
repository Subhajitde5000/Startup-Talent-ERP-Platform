'use client';

import { useCallback, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import { X } from 'lucide-react';
import MentorPageShell from '../../mentor-page-shell';
import { Btn, Card } from '../../mentor-data';
import { api, ApiError } from '@/lib/api/client';
import {
  formatEventWhen,
  formatLabel,
  accessLabel,
  registrationBadge,
} from '@/lib/events-ui';

export default function MentorEventDetailPage() {
  const params = useParams();
  const eventId = params?.eventId;

  const [toast, setToast] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [modalError, setModalError] = useState('');
  const [modalBusy, setModalBusy] = useState(false);

  const [event, setEvent] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const notify = (x) => {
    setToast(x);
    setTimeout(() => setToast(''), 2700);
  };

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

  const confirmRegistration = async () => {
    setModalBusy(true);
    setModalError('');
    try {
      const updated = await api.events.register(event.id);
      setEvent(updated);
      notify(
        updated.my_registration === 'waitlisted'
          ? 'Event is full — you are on the waitlist.'
          : 'Registration confirmed.',
      );
      setModalOpen(false);
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : 'Registration failed.');
    } finally {
      setModalBusy(false);
    }
  };

  const cancelRegistration = async () => {
    try {
      const updated = await api.events.cancelRegistration(event.id);
      setEvent(updated);
      notify('Registration cancelled.');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not cancel the registration.');
    }
  };

  const badge = event ? registrationBadge(event) : null;
  const seatsLeft =
    event && event.capacity != null
      ? Math.max(0, event.capacity - event.attendee_count)
      : null;

  return (
    <MentorPageShell
      active="Investor events"
      backHref="/mentor/events"
      backLabel="← Investor events"
      toast={toast}
      notify={notify}
    >
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-[#4A5568]">
            Mentor workspace <span className="mx-2 text-[#B8955A]">·</span> Investor events
          </p>
          <h1 className="serif mt-1 text-[30px] font-semibold text-[#0F1B2D]">
            {loading ? 'Loading…' : event ? event.name : 'Event unavailable'}
          </h1>
          {event && (
            <p className="mt-1 text-sm text-[#4A5568]">
              {formatEventWhen(event.starts_at)} · {formatLabel(event.format)}
              {event.host?.display_name ? ` · ${event.host.display_name}` : ''}
            </p>
          )}
        </div>
        <Link
          href="/mentor/events"
          className="inline-flex min-h-10 items-center rounded-lg border border-[#E5E1D8] bg-white px-3 text-xs font-semibold text-[#0F1B2D] hover:bg-[#FAF8F4]"
        >
          ← Events
        </Link>
      </div>

      {loading ? (
        <Card title="Event">
          <p className="text-sm text-[#4A5568]">Loading event…</p>
        </Card>
      ) : error ? (
        <Card title="Event">
          <p className="text-sm text-red-700">{error}</p>
        </Card>
      ) : (
        <div className="grid items-start gap-5 xl:grid-cols-3">
          <div className="space-y-5 xl:col-span-2">
            <Card title="About this event">
              <div className="h-32 rounded-lg bg-[#0F1B2D]">
                <div className="h-[2px] bg-[#B8955A]" />
              </div>
              <p className="mt-4 text-sm leading-6 text-[#0F1B2D]">
                {event.description || 'The host has not added a description yet.'}
              </p>
              <p className="mt-3 text-xs text-[#4A5568]">
                {event.focus ? `Focus: ${event.focus} · ` : ''}Format:{' '}
                {formatLabel(event.format)}
                {event.ends_at ? ` · Ends ${formatEventWhen(event.ends_at)}` : ''}
              </p>
            </Card>

            <Card title="Attendance">
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg bg-[#FAF8F4] p-3 text-center">
                  <b className="serif text-xl text-[#0F1B2D]">{event.attendee_count}</b>
                  <small className="block text-xs text-[#4A5568]">Registered</small>
                </div>
                <div className="rounded-lg bg-[#FAF8F4] p-3 text-center">
                  <b className="serif text-xl text-[#0F1B2D]">
                    {event.capacity != null ? event.capacity : '—'}
                  </b>
                  <small className="block text-xs text-[#4A5568]">
                    {event.capacity != null ? 'Capacity' : 'No capacity limit'}
                  </small>
                </div>
              </div>
            </Card>

            <Card title="Logistics">
              <p className="text-xs leading-5 text-[#4A5568]">
                {event.location ? `Venue: ${event.location}.` : 'Online event.'}{' '}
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
                )}{' '}
                Code of conduct applies.
              </p>
            </Card>
          </div>

          <aside className="space-y-5 xl:sticky xl:top-24">
            <Card title="Registration">
              <span
                className={`rounded-full px-2 py-1 text-xs font-semibold ${
                  event.status === 'scheduled' && event.bookable
                    ? 'bg-[#E7F3EC] text-[#286749]'
                    : 'bg-[#F3EBDD] text-[#806236]'
                }`}
              >
                {event.status === 'cancelled'
                  ? 'Cancelled'
                  : badge
                    ? badge
                    : event.bookable
                      ? 'Open'
                      : accessLabel(event.access).disabled || 'Closed'}
              </span>
              {seatsLeft != null && (
                <p className="mt-3 text-xs text-[#0F1B2D]">
                  {seatsLeft > 0 ? `${seatsLeft} seats left` : 'Full — waitlist open'}
                </p>
              )}
              {!event.bookable && !badge && event.status === 'scheduled' && (
                <p className="mt-2 text-xs text-[#4A5568]">{accessLabel(event.access).hint}</p>
              )}
              <div className="mt-4 space-y-2">
                {event.is_host ? null : badge ? (
                  <button
                    type="button"
                    onClick={cancelRegistration}
                    className="w-full rounded-lg border border-red-200 py-2 text-xs font-semibold text-red-600 hover:bg-red-50"
                  >
                    Cancel registration
                  </button>
                ) : event.bookable ? (
                  <Btn
                    onClick={() => {
                      setModalError('');
                      setModalOpen(true);
                    }}
                  >
                    {seatsLeft === 0 ? 'Join waitlist' : 'Register now'}
                  </Btn>
                ) : null}
              </div>
            </Card>
          </aside>
        </div>
      )}

      {modalOpen && event && (
        <div className="fixed inset-0 z-40 grid place-items-center bg-[#0F1B2D]/45 p-4">
          <section
            role="dialog"
            aria-modal="true"
            className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl"
          >
            <div className="mb-5 flex items-center justify-between">
              <h2 className="serif text-2xl font-semibold text-[#0F1B2D]">Register for event</h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                aria-label="Close"
                className="text-[#4A5568] hover:text-[#0F1B2D]"
              >
                <X size={18} />
              </button>
            </div>
            <div className="space-y-3 text-sm">
              <p className="font-semibold text-[#0F1B2D]">{event.name}</p>
              <p className="text-xs text-[#4A5568]">
                {formatEventWhen(event.starts_at)} · {formatLabel(event.format)}
                {event.location ? ` · ${event.location}` : ''}
              </p>
              {seatsLeft === 0 && (
                <p className="rounded-lg bg-[#F3EBDD] p-2 text-xs text-[#806236]">
                  This event is full — you will join the waitlist and be promoted
                  automatically when a seat frees up.
                </p>
              )}
              <p className="text-xs text-[#4A5568]">
                By registering you agree to the event code of conduct. Repeated no-shows may
                affect priority access.
              </p>
              {modalError && (
                <p className="rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-700">
                  {modalError}
                </p>
              )}
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="min-h-10 px-4 text-sm font-medium text-[#4A5568] hover:text-[#0F1B2D]"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={modalBusy}
                onClick={confirmRegistration}
                className="min-h-10 rounded-lg bg-[#0F1B2D] px-4 text-sm font-semibold text-white hover:bg-[#1C2B42] disabled:opacity-50"
              >
                {modalBusy ? 'Registering…' : 'Confirm registration'}
              </button>
            </div>
          </section>
        </div>
      )}
    </MentorPageShell>
  );
}
