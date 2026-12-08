'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Calendar,
  HelpCircle,
  Sparkles,
  ChevronRight,
} from 'lucide-react';
import { api, ApiError } from '@/lib/api/client';

function amaWhen(iso) {
  return new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Client-side calendar link (the backend stores no calendar state). */
function calendarUrl(ama) {
  const fmt = (iso) =>
    new Date(iso).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
  const end = ama.endsAt || ama.startsAt;
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: `AMA: ${ama.title}`,
    dates: `${fmt(ama.startsAt)}/${fmt(end)}`,
    details: ama.topic || 'Forma community AMA',
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/** Step 10i: upcoming AMAs with live RSVP state, from the real API. */
function ScheduledAmasCard() {
  const [amas, setAmas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async (signal) => {
    try {
      const page = await api.amas.listUpcoming({ limit: 4 }, signal);
      setAmas(
        page.items.map((a) => ({
          id: a.id,
          title: a.title,
          topic: a.topic,
          hostName: a.host?.display_name || 'Community host',
          hostVerified: Boolean(a.host?.verified),
          startsAt: a.starts_at,
          endsAt: a.ends_at,
          attendeeCount: a.attendee_count,
          myRsvp: a.my_rsvp,
          isHost: a.is_host,
        })),
      );
      setError('');
    } catch (err) {
      if (err?.name === 'AbortError') return;
      setError(err instanceof ApiError ? err.message : 'Could not load AMAs.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const toggleRsvp = async (ama) => {
    setBusyId(ama.id);
    try {
      const updated = ama.myRsvp
        ? await api.amas.cancelRsvp(ama.id)
        : await api.amas.rsvp(ama.id);
      setAmas((prev) =>
        prev.map((x) =>
          x.id === ama.id
            ? { ...x, myRsvp: updated.my_rsvp, attendeeCount: updated.attendee_count }
            : x,
        ),
      );
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'RSVP failed. Please retry.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="rounded-xl border border-[#E5E1D8] bg-white p-4 shadow-sm">
      <div className="mb-3 flex items-center justify-between">
        <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F1B2D] flex items-center gap-1.5">
          <Calendar size={14} className="text-[#B8955A]" />
          Scheduled AMAs
        </h3>
      </div>

      {loading ? (
        <p className="rounded-lg border border-dashed border-[#E5E1D8] bg-[#FAF8F4] p-3 text-[11px] text-[#7B8CA3]">
          Loading upcoming AMAs…
        </p>
      ) : error ? (
        <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-[11px] text-red-700">
          {error}
        </p>
      ) : amas.length === 0 ? (
        <p className="rounded-lg border border-dashed border-[#E5E1D8] bg-[#FAF8F4] p-3 text-[11px] leading-relaxed text-[#7B8CA3]">
          No AMA sessions are scheduled right now. Check back soon.
        </p>
      ) : (
        <div className="space-y-2.5">
          {amas.map((ama) => (
            <div
              key={ama.id}
              className="rounded-lg border border-[#F2EFE9] p-2.5 text-xs"
            >
              <p className="font-semibold text-[#0F1B2D] leading-snug">{ama.title}</p>
              <p className="mt-1 text-[10px] text-[#7B8CA3]">
                {ama.hostName}
                {ama.hostVerified && <span className="ml-1 text-[#B8955A]">✓</span>}
                {' · '}
                {amaWhen(ama.startsAt)}
              </p>
              <div className="mt-2 flex items-center justify-between">
                <span className="text-[10px] text-[#7B8CA3]">
                  {ama.attendeeCount} attending
                </span>
                <div className="flex items-center gap-2">
                  {ama.myRsvp && (
                    <a
                      href={calendarUrl(ama)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[10px] font-semibold text-[#9A7A45] hover:underline"
                    >
                      Add to calendar
                    </a>
                  )}
                  {ama.isHost ? (
                    <span className="rounded bg-[#F3EBDD] px-2 py-0.5 text-[10px] font-semibold text-[#806236]">
                      You host
                    </span>
                  ) : (
                    <button
                      onClick={() => toggleRsvp(ama)}
                      disabled={busyId === ama.id}
                      className={`rounded border px-2 py-0.5 text-[10px] font-semibold transition disabled:opacity-50 ${
                        ama.myRsvp
                          ? 'border-[#E5E1D8] text-[#7B8CA3] hover:border-red-300 hover:text-red-600'
                          : 'border-[#0F1B2D] text-[#0F1B2D] hover:bg-[#0F1B2D] hover:text-white'
                      }`}
                    >
                      {busyId === ama.id ? '…' : ama.myRsvp ? 'Cancel RSVP' : 'RSVP'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function CommunityRightRail({
  activePersona,
  roleHelpQuestions,
  spaces,
  onToggleJoinSpace,
  onOpenThread,
}) {
  return (
    <aside className="space-y-5">
      {/* Scheduled AMAs Card (Step 10i): real sessions and RSVPs. */}
      <ScheduledAmasCard />

      {/* Role-Aware Questions to Help With */}
      <div className="rounded-xl border border-[#E5E1D8] bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-[#0F1B2D] flex items-center gap-1.5">
            <HelpCircle size={14} className="text-[#B8955A]" />
            Questions to Help With
          </h3>
          <span className="text-[10px] font-semibold text-[#B8955A]">
            {activePersona.role?.split(' ')[0]} Match
          </span>
        </div>

        <div className="space-y-2.5">
          {roleHelpQuestions.length === 0 ? (
            <p className="text-xs text-[#7B8CA3] italic py-2 text-center">
              All relevant questions have accepted solutions!
            </p>
          ) : (
            roleHelpQuestions.map((q) => (
              <div
                key={q.id}
                onClick={() => onOpenThread(q)}
                className="cursor-pointer rounded-lg border border-[#F2EFE9] p-2.5 text-xs hover:border-[#B8955A] hover:bg-[#FAF8F4] transition"
              >
                <p className="font-medium text-[#0F1B2D] line-clamp-2 leading-snug">
                  {q.title}
                </p>
                <div className="mt-1.5 flex items-center justify-between text-[10px] text-[#7B8CA3]">
                  <span>#{q.spaceName}</span>
                  <span className="font-semibold text-amber-700">Needs Answer</span>
                </div>
              </div>
            ))
          )}
        </div>
      </div>

      {/* Suggested Spaces to Join */}
      <div className="rounded-xl border border-[#E5E1D8] bg-white p-4 shadow-sm">
        <h3 className="mb-3 text-xs font-bold uppercase tracking-wider text-[#0F1B2D]">
          Suggested Spaces for You
        </h3>
        <div className="space-y-2.5">
          {spaces
            .filter((s) => !s.isJoined && s.categoryKey === 'open')
            .slice(0, 3)
            .map((space) => (
              <div
                key={space.id}
                className="flex items-center justify-between text-xs rounded-lg border border-[#F2EFE9] p-2"
              >
                <div>
                  <p className="font-semibold text-[#0F1B2D]">#{space.name}</p>
                  <p className="text-[10px] text-[#7B8CA3]">{space.memberCount} members</p>
                </div>
                <button
                  onClick={() => onToggleJoinSpace(space.id)}
                  className="rounded border border-[#0F1B2D] px-2.5 py-1 text-[11px] font-semibold text-[#0F1B2D] hover:bg-[#0F1B2D] hover:text-white transition"
                >
                  Join
                </button>
              </div>
            ))}
        </div>
      </div>
    </aside>
  );
}
