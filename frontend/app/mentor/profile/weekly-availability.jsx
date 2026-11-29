'use client';

import React, { useEffect, useState } from 'react';
import { Calendar, Clock, Save } from 'lucide-react';
import { api, ApiError } from '@/lib/api/client';

const DEFAULT_TIMEZONE = 'Asia/Kolkata';
const DAY_NAMES = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
];

function buildDraft(slots) {
  return DAY_NAMES.map((name, weekday) => {
    const existing = (slots || []).find((s) => s.weekday === weekday);
    return {
      weekday,
      name,
      enabled: Boolean(existing && existing.is_active !== false),
      start_time: existing ? existing.start_time.slice(0, 5) : '10:00',
      end_time: existing ? existing.end_time.slice(0, 5) : '17:00',
    };
  });
}

export default function WeeklyAvailabilitySection({ notify }) {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [timezone, setTimezone] = useState(DEFAULT_TIMEZONE);
  const [draft, setDraft] = useState(() => buildDraft([]));

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const data = await api.availability.mine();
      setDraft(buildDraft(data?.slots));
      if (data?.timezone) setTimezone(data.timezone);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load weekly availability.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const updateDay = (weekday, patch) => {
    setDraft((prev) =>
      prev.map((item) => (item.weekday === weekday ? { ...item, ...patch } : item))
    );
  };

  const applyMonFriPreset = () => {
    setDraft((prev) =>
      prev.map((d) => ({
        ...d,
        enabled: d.weekday >= 0 && d.weekday <= 4,
        start_time: '10:00',
        end_time: '17:00',
      }))
    );
  };

  const clearAll = () => {
    setDraft((prev) => prev.map((d) => ({ ...d, enabled: false })));
  };

  const handleSave = async (e) => {
    e.preventDefault();
    if (saving) return;
    setError('');

    const slotsToSave = [];
    for (const d of draft) {
      if (!d.enabled) continue;
      if (!d.start_time || !d.end_time) {
        setError(`Please provide both start and end times for ${d.name}.`);
        return;
      }
      if (d.end_time <= d.start_time) {
        setError(`End time must be after start time for ${d.name}.`);
        return;
      }
      slotsToSave.push({
        weekday: d.weekday,
        start_time: d.start_time.length === 5 ? `${d.start_time}:00` : d.start_time,
        end_time: d.end_time.length === 5 ? `${d.end_time}:00` : d.end_time,
        timezone: timezone || DEFAULT_TIMEZONE,
        is_active: true,
      });
    }

    setSaving(true);
    try {
      const updated = await api.availability.replaceWeek({ slots: slotsToSave });
      setDraft(buildDraft(updated?.slots));
      if (updated?.timezone) setTimezone(updated.timezone);
      notify?.('Weekly availability slots updated.');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save availability slots.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      id="availability"
      onSubmit={handleSave}
      className="mt-6 rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-sm space-y-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#F2EFE9] pb-4">
        <div>
          <h3 className="font-serif text-base font-bold text-[#0F1B2D] flex items-center gap-2">
            <Calendar size={16} className="text-[#B8955A]" />
            Manage Availability Slots
          </h3>
          <p className="mt-1 text-xs text-[#5A6E85]">
            Configure your recurring weekly windows. Bookable 28-day session slots are generated automatically from this schedule.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1 rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] px-2.5 py-1 text-[11px] font-medium text-[#5A6E85]">
            <Clock size={12} className="text-[#B8955A]" />
            {timezone}
          </span>
          <button
            type="button"
            onClick={applyMonFriPreset}
            className="rounded-lg border border-[#E5E1D8] px-2.5 py-1 text-[11px] font-semibold text-[#9A7A45] hover:bg-[#FAF8F4] transition"
          >
            Mon–Fri Preset
          </button>
          <button
            type="button"
            onClick={clearAll}
            className="rounded-lg border border-[#E5E1D8] px-2.5 py-1 text-[11px] font-medium text-[#7B8CA3] hover:bg-[#FAF8F4] transition"
          >
            Clear All
          </button>
        </div>
      </div>

      {loading ? (
        <p className="text-xs text-[#5A6E85]">Loading weekly availability…</p>
      ) : (
        <div className="space-y-2.5">
          {draft.map((day) => (
            <div
              key={day.weekday}
              className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border p-3 transition ${
                day.enabled
                  ? 'border-[#0F1B2D]/20 bg-white'
                  : 'border-[#E5E1D8] bg-[#FAF8F4] opacity-75'
              }`}
            >
              <label className="flex items-center gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={day.enabled}
                  onChange={(e) => updateDay(day.weekday, { enabled: e.target.checked })}
                  className="h-4 w-4 rounded border-[#E5E1D8] accent-[#0F1B2D]"
                />
                <span
                  className={`text-xs font-semibold ${
                    day.enabled ? 'text-[#0F1B2D]' : 'text-[#7B8CA3]'
                  }`}
                >
                  {day.name}
                </span>
              </label>

              {day.enabled ? (
                <div className="flex items-center gap-2 text-xs">
                  <input
                    type="time"
                    value={day.start_time}
                    onChange={(e) => updateDay(day.weekday, { start_time: e.target.value })}
                    className="h-8 rounded-lg border border-[#E5E1D8] bg-white px-2 text-xs font-medium text-[#0F1B2D] focus:border-[#0F1B2D] focus:outline-none"
                  />
                  <span className="text-[#7B8CA3]">to</span>
                  <input
                    type="time"
                    value={day.end_time}
                    onChange={(e) => updateDay(day.weekday, { end_time: e.target.value })}
                    className="h-8 rounded-lg border border-[#E5E1D8] bg-white px-2 text-xs font-medium text-[#0F1B2D] focus:border-[#0F1B2D] focus:outline-none"
                  />
                </div>
              ) : (
                <span className="text-[11px] font-medium text-[#7B8CA3] italic">Unavailable</span>
              )}
            </div>
          ))}
        </div>
      )}

      {error && (
        <div className="rounded-lg bg-[#FEE4E2] p-2.5 text-xs text-[#B42318]">{error}</div>
      )}

      <div className="flex items-center justify-end border-t border-[#F2EFE9] pt-4">
        <button
          type="submit"
          disabled={loading || saving}
          className="inline-flex items-center gap-1.5 rounded-lg bg-[#0F1B2D] px-5 py-2 text-xs font-bold text-white hover:bg-[#1C2B42] disabled:opacity-60 transition shadow-xs"
        >
          <Save size={14} className="text-[#B8955A]" />
          {saving ? 'Saving slots…' : 'Save Availability Slots'}
        </button>
      </div>
    </form>
  );
}
