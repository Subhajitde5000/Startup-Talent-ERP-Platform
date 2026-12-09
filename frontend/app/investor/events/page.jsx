'use client';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { X } from 'lucide-react';
import { InvestorShell, Card, Button } from '@/components';
import { InvestorDisclaimer } from '../investor-data';
import { api, ApiError } from '@/lib/api/client';
import {
  formatEventWhen,
  formatLabel,
  accessLabel,
  registrationBadge,
} from '@/lib/events-ui';

const FORMAT_FILTERS = [
  ['All formats', undefined],
  ['Hybrid', 'hybrid'],
  ['Online', 'virtual'],
  ['In person', 'in_person'],
];

export default function InvestorEventsPage() {
  const [eventTab, setEventTab] = useState('Upcoming');
  const [query, setQuery] = useState('');
  const [format, setFormat] = useState('All formats');
  const [focus, setFocus] = useState('');

  const [events, setEvents] = useState([]);
  const [eventsCursor, setEventsCursor] = useState(null);
  const [eventsLoading, setEventsLoading] = useState(true);
  const [eventsError, setEventsError] = useState('');

  const [regs, setRegs] = useState([]);
  const [regsLoading, setRegsLoading] = useState(true);
  const [regsError, setRegsError] = useState('');

  const [modalEvent, setModalEvent] = useState(null);
  const [modalError, setModalError] = useState('');
  const [modalBusy, setModalBusy] = useState(false);

  const loadEvents = useCallback(
    async (cursor, signal) => {
      const formatValue = FORMAT_FILTERS.find(([label]) => label === format)?.[1];
      try {
        const page = await api.events.list(
          {
            limit: 10,
            cursor: cursor || undefined,
            q: query.trim() || undefined,
            focus: focus.trim() || undefined,
            format: formatValue,
          },
          signal,
        );
        setEvents((prev) => (cursor ? [...prev, ...page.items] : page.items));
        setEventsCursor(page.has_more ? page.next_cursor : null);
        setEventsError('');
      } catch (err) {
        if (err?.name === 'AbortError') return;
        setEventsError(err instanceof ApiError ? err.message : 'Could not load events.');
      } finally {
        setEventsLoading(false);
      }
    },
    [format, query, focus],
  );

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
    setEventsLoading(true);
    const t = setTimeout(() => loadEvents(null, controller.signal), 250);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [loadEvents]);

  useEffect(() => {
    const controller = new AbortController();
    loadRegs(controller.signal);
    return () => controller.abort();
  }, [loadRegs]);

  const now = Date.now();
  const activeRegs = regs.filter(
    (r) =>
      ['registered', 'waitlisted'].includes(r.status) &&
      new Date(r.event.starts_at).getTime() >= now,
  );
  const pastRegs = regs.filter(
    (r) => r.status !== 'cancelled' && new Date(r.event.starts_at).getTime() < now,
  );

  const confirmRegistration = async (notify) => {
    if (!modalEvent) return;
    setModalBusy(true);
    setModalError('');
    try {
      const updated = await api.events.register(modalEvent.id);
      setEvents((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
      setRegsLoading(true);
      loadRegs();
      notify(
        updated.my_registration === 'waitlisted'
          ? 'Event is full — you are on the waitlist.'
          : `Seat confirmed for ${updated.name}.`,
      );
      setModalEvent(null);
    } catch (err) {
      setModalError(err instanceof ApiError ? err.message : 'Registration failed.');
    } finally {
      setModalBusy(false);
    }
  };

  const cancelRegistration = async (eventId, eventName, notify) => {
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
    }
  };

  const registerControl = (e) => {
    const badge = registrationBadge(e);
    if (badge) {
      return (
        <span className="rounded-lg bg-[#E7F3EC] px-3 py-1.5 text-xs font-semibold text-[#286749]">
          {badge}
        </span>
      );
    }
    if (!e.bookable) {
      return (
        <span
          className="rounded-lg border border-[#E5E1D8] px-3 py-1.5 text-xs font-semibold text-[#7B8CA3]"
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
        className="rounded-lg bg-ink px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1C2B42]"
      >
        Register
      </button>
    );
  };

  return (
    <InvestorShell
      active="Events"
      module="Deal flow"
      title="Investor events & demo days"
      description="Connect directly with curated founder cohorts and co-investors at exclusive showcases."
    >
      {({ notify }) => (
        <>
          {/* Sub Navigation Tabs */}
          <div className="mb-6 flex gap-2 overflow-x-auto no-scrollbar pb-1">
            {['Upcoming', 'My registrations', 'Past'].map((x) => (
              <button
                key={x}
                type="button"
                onClick={() => setEventTab(x)}
                className={`min-h-10 shrink-0 rounded-lg px-4 text-xs font-semibold transition ${
                  eventTab === x
                    ? 'bg-ink text-white'
                    : 'border border-[#E5E1D8] bg-white text-[#4A5568] hover:bg-[#FAF8F4] hover:text-ink'
                }`}
              >
                {x}
                {x === 'My registrations' && activeRegs.length > 0 && (
                  <span className="ml-2 rounded-full bg-[#B8955A] px-2 py-0.5 text-xs font-bold text-ink">
                    {activeRegs.length}
                  </span>
                )}
              </button>
            ))}
          </div>

          {eventTab === 'Upcoming' && (
            <>
              {/* Filter Bar */}
              <div className="mb-6 flex flex-wrap gap-3">
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search event names..."
                  className="h-10 w-64 rounded-lg border border-[#E5E1D8] bg-white px-3 text-xs focus:border-ink focus:outline-none"
                />
                <select
                  value={format}
                  onChange={(e) => setFormat(e.target.value)}
                  className="h-10 rounded-lg border border-[#E5E1D8] bg-white px-3 text-xs focus:border-ink focus:outline-none"
                >
                  {FORMAT_FILTERS.map(([label]) => (
                    <option key={label}>{label}</option>
                  ))}
                </select>
                <input
                  value={focus}
                  onChange={(e) => setFocus(e.target.value)}
                  placeholder="Focus (e.g. Fintech)"
                  className="h-10 w-44 rounded-lg border border-[#E5E1D8] bg-white px-3 text-xs focus:border-ink focus:outline-none"
                />
              </div>

              {eventsLoading ? (
                <Card title="Upcoming events">
                  <p className="text-xs text-[#4A5568]">Loading events…</p>
                </Card>
              ) : eventsError ? (
                <Card title="Upcoming events">
                  <p className="text-xs text-red-700">{eventsError}</p>
                </Card>
              ) : events.length === 0 ? (
                <Card title="Upcoming events">
                  <p className="text-xs text-[#4A5568]">
                    No upcoming events match your filters.
                  </p>
                </Card>
              ) : (
                <div className="space-y-6">
                  <div className="grid gap-6 md:grid-cols-2">
                    {events.map((e) => (
                      <Card key={e.id} title={e.name}>
                        <p className="text-xs text-[#4A5568]">
                          {formatEventWhen(e.starts_at)} · {formatLabel(e.format)}
                        </p>
                        <p className="mt-1.5 text-xs font-medium text-ink">
                          {e.host?.display_name || 'Community host'}
                          {e.focus ? ` · ${e.focus}` : ''}
                        </p>
                        {e.capacity != null && (
                          <p className="mt-1 text-xs text-[#4A5568]">
                            {Math.max(0, e.capacity - e.attendee_count)} of {e.capacity}{' '}
                            seats left
                          </p>
                        )}
                        <div className="mt-3 flex items-center justify-between border-t border-[#E5E1D8] pt-3">
                          <span className="rounded-full bg-[#F3EBDD] px-2.5 py-0.5 text-xs font-semibold text-[#806236]">
                            {accessLabel(e.access).tag}
                          </span>
                          <div className="flex items-center gap-2">
                            <Link
                              href={`/investor/events/${e.id}`}
                              className="text-xs font-semibold text-[#9A7A45] hover:underline"
                            >
                              View →
                            </Link>
                            {registerControl(e)}
                          </div>
                        </div>
                      </Card>
                    ))}
                  </div>
                  {eventsCursor && (
                    <div className="flex justify-center">
                      <button
                        type="button"
                        onClick={() => loadEvents(eventsCursor)}
                        className="rounded-lg border border-[#E5E1D8] bg-white px-4 py-2 text-xs font-semibold text-ink hover:bg-[#FAF8F4]"
                      >
                        Load more events
                      </button>
                    </div>
                  )}
                </div>
              )}
            </>
          )}

          {eventTab === 'My registrations' && (
            <Card title="Your confirmed event seats">
              {regsLoading ? (
                <p className="text-xs text-[#4A5568]">Loading registrations…</p>
              ) : regsError ? (
                <p className="text-xs text-red-700">{regsError}</p>
              ) : activeRegs.length === 0 ? (
                <p className="text-xs text-[#4A5568]">
                  No upcoming registrations. Browse Upcoming events to reserve your seat.
                </p>
              ) : (
                <div className="space-y-3 text-xs">
                  {activeRegs.map((r) => (
                    <div
                      key={r.id}
                      className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E1D8] pb-3"
                    >
                      <div>
                        <Link
                          href={`/investor/events/${r.event.id}`}
                          className="font-bold text-ink hover:underline"
                        >
                          {r.event.name}
                        </Link>
                        <span className="block text-[#4A5568]">
                          {formatEventWhen(r.event.starts_at)}
                          {r.status === 'waitlisted' ? ' · Waitlisted' : ' · Registered'}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={() => cancelRegistration(r.event.id, r.event.name, notify)}
                        className="text-xs font-medium text-red-600 hover:underline"
                      >
                        Cancel registration
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}

          {eventTab === 'Past' && (
            <Card title="Past events">
              {regsLoading ? (
                <p className="text-xs text-[#4A5568]">Loading…</p>
              ) : pastRegs.length === 0 ? (
                <p className="text-xs text-[#4A5568]">
                  Events you attended will appear here once they are over.
                </p>
              ) : (
                <div className="space-y-3 text-xs">
                  {pastRegs.map((r) => (
                    <div
                      key={r.id}
                      className="flex items-center justify-between border-b border-[#E5E1D8] pb-3"
                    >
                      <b className="text-ink">{r.event.name}</b>
                      <span className="text-[#4A5568]">
                        {formatEventWhen(r.event.starts_at)} ·{' '}
                        {r.status === 'attended'
                          ? 'Attended'
                          : r.status === 'no_show'
                            ? 'Missed'
                            : 'Registered'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          )}

          <InvestorDisclaimer onLearnMore={() => notify('Platform disclaimer opened.')} />

          {/* Registration confirm modal */}
          {modalEvent && (
            <div className="fixed inset-0 z-50 grid place-items-center bg-ink/50 p-4 backdrop-blur-sm">
              <section
                role="dialog"
                aria-modal="true"
                className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
              >
                <div className="mb-4 flex items-center justify-between">
                  <h2 className="serif text-xl font-bold text-ink">Confirm registration</h2>
                  <button type="button" onClick={() => setModalEvent(null)} aria-label="Close">
                    <X size={18} />
                  </button>
                </div>
                <p className="text-xs text-[#4A5568]">
                  Event: <b className="text-ink">{modalEvent.name}</b>
                </p>
                <p className="mt-1 text-xs text-[#4A5568]">
                  {formatEventWhen(modalEvent.starts_at)} · {formatLabel(modalEvent.format)}
                </p>
                {modalEvent.capacity != null &&
                  modalEvent.capacity - modalEvent.attendee_count <= 0 && (
                    <p className="mt-3 rounded-lg bg-[#F3EBDD] p-2 text-xs text-[#806236]">
                      This event is full — you will join the waitlist and be promoted
                      automatically when a seat frees up.
                    </p>
                  )}
                <p className="mt-3 text-xs text-[#4A5568]">
                  By registering you agree to the event code of conduct.
                </p>
                {modalError && (
                  <p className="mt-3 rounded-lg border border-red-200 bg-red-50 p-2 text-xs text-red-700">
                    {modalError}
                  </p>
                )}
                <div className="mt-6 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setModalEvent(null)}
                    className="rounded-lg border px-3 py-2 text-xs font-medium text-[#4A5568]"
                  >
                    Cancel
                  </button>
                  <Button disabled={modalBusy} onClick={() => confirmRegistration(notify)}>
                    {modalBusy ? 'Registering…' : 'Confirm seat'}
                  </Button>
                </div>
              </section>
            </div>
          )}
        </>
      )}
    </InvestorShell>
  );
}
