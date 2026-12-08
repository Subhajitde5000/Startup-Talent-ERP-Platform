'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowRight,
  CalendarDays,
  X,
} from 'lucide-react';
import MentorPageShell from '../mentor-page-shell';
import { Card } from '../mentor-data';
import { api, ApiError } from '@/lib/api/client';
import {
  formatEventWhen,
  formatLabel,
  accessLabel,
  registerButtonLabel,
  registrationBadge,
} from '@/lib/events-ui';

export default function MentorEventsPage() {
  const [toast, setToast] = useState('');
  const [eventTab, setEventTab] = useState('Upcoming');
  const [modalEvent, setModalEvent] = useState(null);
  const [modalError, setModalError] = useState('');
  const [modalBusy, setModalBusy] = useState(false);

  const [events, setEvents] = useState([]);
  const [eventsCursor, setEventsCursor] = useState(null);
  const [eventsLoading, setEventsLoading] = useState(true);
  const [eventsError, setEventsError] = useState('');

  const [regs, setRegs] = useState([]);
  const [regsLoading, setRegsLoading] = useState(true);
  const [regsError, setRegsError] = useState('');
  const [cancelBusy, setCancelBusy] = useState(null);

  const notify = (x) => {
    setToast(x);
    setTimeout(() => setToast(''), 2700);
  };

  const loadEvents = useCallback(async (cursor, signal) => {
    try {
      const page = await api.events.list({ limit: 10, cursor: cursor || undefined }, signal);
      setEvents((prev) => (cursor ? [...prev, ...page.items] : page.items));
      setEventsCursor(page.has_more ? page.next_cursor : null);
      setEventsError('');
    } catch (err) {
      if (err?.name === 'AbortError') return;
      setEventsError(err instanceof ApiError ? err.message : 'Could not load events.');
    } finally {
      setEventsLoading(false);
    }
  }, []);

  const loadRegs = useCallback(async (signal) => {
    try {
      const page = await api.events.myRegistrations({ limit: 50 }, signal);
      setRegs(page.items);
      setRegsError('');
    } catch (err) {
      if (err?.name === 'AbortError') return;
      setRegsError(err instanceof ApiError ? err.message : 'Could not load registrations.');
    } finally {
      setRegsLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadEvents(null, controller.signal);
    loadRegs(controller.signal);
    return () => controller.abort();
  }, [loadEvents, loadRegs]);

  const applyUpdated = (updated) => {
    setEvents((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
    setRegsLoading(true);
    loadRegs();
  };

  const confirmRegistration = async () => {
    if (!modalEvent) return;
    setModalBusy(true);
    setModalError('');
    try {
      const updated = await api.events.register(modalEvent.id);
      applyUpdated(updated);
      notify(
        updated.my_registration === 'waitlisted'
          ? 'Event is full — you are on the waitlist.'
          : 'Registration confirmed. Event added to My registrations.',
      );
      setModalEvent(null);
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : 'Registration failed.');
    } finally {
      setModalBusy(false);
    }
  };

  const cancelRegistration = async (eventId, eventName) => {
    setCancelBusy(eventId);
    try {
      const updated = await api.events.cancelRegistration(eventId);
      setEvents((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
      setRegs((prev) =>
        prev.map((r) =>
          r.event.id === eventId ? { ...r, status: 'cancelled', event: updated } : r,
        ),
      );
      notify(`Cancelled registration for ${eventName}.`);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not cancel the registration.');
    } finally {
      setCancelBusy(null);
    }
  };

  const now = Date.now();
  const activeRegs = regs.filter(
    (r) =>
      ['registered', 'waitlisted'].includes(r.status) &&
      new Date(r.event.starts_at).getTime() >= now,
  );
  const pastRegs = regs.filter(
    (r) => r.status !== 'cancelled' && new Date(r.event.starts_at).getTime() < now,
  );

  const featured = events[0];
  const rest = events.slice(1);

  const eventCardMeta = (e) => (
    <>
      <p className="mt-1 text-xs text-[#4A5568]">
        {formatEventWhen(e.starts_at)} · {formatLabel(e.format)}
      </p>
      <p className="mt-2 text-xs text-[#4A5568]">
        {e.host?.display_name || 'Community host'}
        {e.focus ? ` · ${e.focus}` : ''}
      </p>
    </>
  );

  const registerAction = (e) => {
    const badge = registrationBadge(e);
    if (badge) {
      return (
        <span className="rounded-lg bg-[#E7F3EC] px-3 py-2 text-xs font-semibold text-[#286749]">
          {badge}
        </span>
      );
    }
    if (!e.bookable) {
      return (
        <span
          className="rounded-lg border border-[#E5E1D8] px-3 py-2 text-xs font-semibold text-[#7B8CA3]"
          title={accessLabel(e.access).hint}
        >
          {accessLabel(e.access).disabled}
        </span>
      );
    }
    return (
      <button
        type="button"
        onClick={() => {
          setModalError('');
          setModalEvent(e);
        }}
        className="rounded-lg bg-[#0F1B2D] px-3 py-2 text-xs font-semibold text-white hover:bg-[#1C2B42]"
      >
        Register
      </button>
    );
  };

  return (
    <MentorPageShell active="Investor events" toast={toast} notify={notify}>
      <div className="mb-6 flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-sm text-[#4A5568]">
            Mentor workspace <span className="mx-2 text-[#B8955A]">·</span> Investor events
          </p>
          <h1 className="serif mt-1 text-[30px] font-semibold text-[#0F1B2D]">
            Investor events
          </h1>
          <p className="mt-1 text-sm text-[#4A5568]">
            Priority access to events where founders meet investors.
          </p>
        </div>
      </div>

      <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
        {['Upcoming', 'My registrations', 'Past'].map((x) => (
          <button
            type="button"
            key={x}
            onClick={() => setEventTab(x)}
            className={`min-h-10 shrink-0 rounded-lg px-3 text-xs font-medium transition-colors ${
              eventTab === x
                ? 'bg-[#0F1B2D] text-white'
                : 'border border-[#E5E1D8] bg-white text-[#4A5568] hover:bg-[#FAF8F4]'
            }`}
          >
            {x}
          </button>
        ))}
      </div>

      {eventTab === 'Upcoming' && (
        <>
          {eventsLoading ? (
            <Card title="Upcoming events">
              <p className="text-sm text-[#4A5568]">Loading events…</p>
            </Card>
          ) : eventsError ? (
            <Card title="Upcoming events">
              <p className="text-sm text-red-700">{eventsError}</p>
            </Card>
          ) : !featured ? (
            <Card title="Upcoming events">
              <p className="text-sm text-[#4A5568]">
                No upcoming events right now. Check back soon.
              </p>
            </Card>
          ) : (
            <>
              <Card title="Featured event">
                <div className="relative mb-4 h-28 rounded-lg bg-[#0F1B2D]">
                  <div className="absolute bottom-0 h-[2px] w-full bg-[#B8955A]" />
                  <span className="absolute left-4 top-4 rounded-full bg-[#F3EBDD] px-2 py-1 text-xs font-semibold text-[#806236]">
                    {accessLabel(featured.access).tag}
                  </span>
                </div>
                <h2 className="serif text-xl font-semibold text-[#0F1B2D]">{featured.name}</h2>
                {eventCardMeta(featured)}
                {featured.description && (
                  <p className="mt-3 text-sm leading-6 text-[#0F1B2D]">{featured.description}</p>
                )}
                {featured.capacity != null && (
                  <p className="mt-3 text-xs font-medium text-[#806236]">
                    {Math.max(0, featured.capacity - featured.attendee_count)} of{' '}
                    {featured.capacity} seats left
                  </p>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  <Link
                    href={`/mentor/events/${featured.id}`}
                    className="inline-flex min-h-10 items-center rounded-lg border border-[#E5E1D8] px-3 text-xs font-semibold text-[#0F1B2D] hover:bg-[#FAF8F4]"
                  >
                    View event <ArrowRight className="ml-2" size={13} />
                  </Link>
                  {registerAction(featured)}
                </div>
              </Card>

              <div className="mt-4 grid gap-4 lg:grid-cols-2">
                {rest.map((e) => (
                  <article key={e.id} className="rounded-xl border border-[#E5E1D8] bg-white p-5">
                    <div className="mb-4 h-20 rounded-lg bg-[#0F1B2D]">
                      <div className="h-[2px] bg-[#B8955A]" />
                    </div>
                    <h2 className="font-semibold text-[#0F1B2D]">{e.name}</h2>
                    {eventCardMeta(e)}
                    <span className="mt-3 inline-block rounded-full bg-[#F3EBDD] px-2 py-1 text-xs font-semibold text-[#806236]">
                      {accessLabel(e.access).tag}
                    </span>
                    <div className="mt-3 flex justify-end gap-2">
                      <Link
                        href={`/mentor/events/${e.id}`}
                        className="rounded-lg border border-[#E5E1D8] px-3 py-2 text-xs font-semibold text-[#0F1B2D] hover:bg-[#FAF8F4]"
                      >
                        View
                      </Link>
                      {registerAction(e)}
                    </div>
                  </article>
                ))}
              </div>

              {eventsCursor && (
                <div className="mt-4 flex justify-center">
                  <button
                    type="button"
                    onClick={() => loadEvents(eventsCursor)}
                    className="rounded-lg border border-[#E5E1D8] bg-white px-4 py-2 text-xs font-semibold text-[#0F1B2D] hover:bg-[#FAF8F4]"
                  >
                    Load more events
                  </button>
                </div>
              )}
            </>
          )}
        </>
      )}

      {eventTab === 'My registrations' && (
        <Card title="Your registrations">
          {regsLoading ? (
            <p className="text-sm text-[#4A5568]">Loading registrations…</p>
          ) : regsError ? (
            <p className="text-sm text-red-700">{regsError}</p>
          ) : activeRegs.length === 0 ? (
            <p className="text-sm text-[#4A5568]">No registrations yet. Browse upcoming events.</p>
          ) : (
            <div className="space-y-3">
              {activeRegs.map((r) => (
                <p
                  key={r.id}
                  className="flex flex-wrap items-center gap-3 rounded-lg border border-[#E5E1D8] p-3 text-xs"
                >
                  <CalendarDays size={16} className="text-[#9A7A45]" />
                  <Link
                    href={`/mentor/events/${r.event.id}`}
                    className="font-medium text-[#0F1B2D] hover:underline"
                  >
                    {r.event.name}
                  </Link>
                  <span className="ml-auto text-[#4A5568]">
                    {formatEventWhen(r.event.starts_at)}
                  </span>
                  <span
                    className={`rounded-full px-2 py-1 ${
                      r.status === 'waitlisted'
                        ? 'bg-[#F3EBDD] text-[#806236]'
                        : 'bg-[#0F1B2D] text-white'
                    }`}
                  >
                    {r.status === 'waitlisted' ? 'Waitlisted' : 'Registered'}
                  </span>
                  <button
                    type="button"
                    disabled={cancelBusy === r.event.id}
                    onClick={() => cancelRegistration(r.event.id, r.event.name)}
                    className="font-medium text-red-600 hover:underline disabled:opacity-50"
                  >
                    {cancelBusy === r.event.id ? 'Cancelling…' : 'Cancel'}
                  </button>
                </p>
              ))}
            </div>
          )}
        </Card>
      )}

      {eventTab === 'Past' && (
        <Card title="Past">
          {regsLoading ? (
            <p className="text-sm text-[#4A5568]">Loading…</p>
          ) : pastRegs.length === 0 ? (
            <p className="text-sm text-[#4A5568]">
              Events you attended will appear here once they are over.
            </p>
          ) : (
            <div className="space-y-3">
              {pastRegs.map((r) => (
                <p
                  key={r.id}
                  className="flex flex-wrap items-center gap-3 rounded-lg border border-[#E5E1D8] p-3 text-xs"
                >
                  <CalendarDays size={16} className="text-[#9A7A45]" />
                  <span className="font-medium text-[#0F1B2D]">{r.event.name}</span>
                  <span className="ml-auto text-[#4A5568]">
                    {formatEventWhen(r.event.starts_at)}
                  </span>
                  <span className="rounded-full bg-[#FAF8F4] px-2 py-1 text-[#4A5568]">
                    {r.status === 'attended'
                      ? 'Attended'
                      : r.status === 'no_show'
                        ? 'Missed'
                        : 'Registered'}
                  </span>
                </p>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Registration confirm modal */}
      {modalEvent && (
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
                onClick={() => setModalEvent(null)}
                aria-label="Close"
                className="text-[#4A5568] hover:text-[#0F1B2D]"
              >
                <X size={18} />
              </button>
            </div>
            <div className="space-y-3 text-sm">
              <p className="font-semibold text-[#0F1B2D]">{modalEvent.name}</p>
              <p className="text-xs text-[#4A5568]">
                {formatEventWhen(modalEvent.starts_at)} · {formatLabel(modalEvent.format)}
                {modalEvent.location ? ` · ${modalEvent.location}` : ''}
              </p>
              {modalEvent.capacity != null &&
                modalEvent.capacity - modalEvent.attendee_count <= 0 && (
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
                onClick={() => setModalEvent(null)}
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
