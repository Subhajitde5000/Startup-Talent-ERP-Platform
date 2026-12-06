'use client';

import React, { useEffect, useRef, useState } from 'react';
import { MoreHorizontal } from 'lucide-react';
import { FieldError, fieldErrorsFrom } from '@/components/async-state';
import { errorMessage } from '../community-config';

/**
 * The "⋯" moderator menu (Step 10h) for space moderators and admins.
 * `actions` is a list of `{key, label, reasonLabel?}`; an action with a
 * `reasonLabel` asks for a reason first (3-500 characters, checked by the
 * server). `onAction(key, reason)` returns a promise; its error shows here.
 */
export default function ModeratorMenu({ actions, onAction, align = 'right' }) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(null);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ref = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const close = (e) => {
      if (ref.current && !ref.current.contains(e.target)) reset();
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  if (!actions.length) return null;

  function reset() {
    setOpen(false);
    setPending(null);
    setReason('');
    setError('');
  }

  const run = async (action, text) => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await onAction(action.key, text);
      reset();
    } catch (err) {
      const fields = fieldErrorsFrom(err);
      setError(fields.reason || errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => (open ? reset() : setOpen(true))}
        title="Moderator actions"
        aria-haspopup="menu"
        aria-expanded={open}
        className="rounded p-1.5 text-[#7B8CA3] hover:text-[#0F1B2D] transition"
      >
        <MoreHorizontal size={14} />
      </button>
      {open && (
        <div
          role="menu"
          className={`absolute z-30 mt-1 w-60 rounded-lg border border-[#E5E1D8] bg-white p-1.5 text-xs shadow-xl ${
            align === 'right' ? 'right-0' : 'left-0'
          }`}
        >
          {pending ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                run(pending, reason.trim());
              }}
              className="space-y-2 p-1.5"
            >
              <label className="block text-[11px] font-semibold text-[#0F1B2D]">{pending.reasonLabel}</label>
              <textarea
                rows={2}
                autoFocus
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                className="w-full rounded-md border border-[#E5E1D8] p-2 text-xs text-[#0F1B2D] focus:border-[#0F1B2D] focus:outline-none"
              />
              <FieldError>{error}</FieldError>
              <div className="flex justify-end gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setPending(null);
                    setError('');
                  }}
                  className="rounded border border-[#E5E1D8] px-2.5 py-1 text-[11px] font-semibold text-[#5A6E85] hover:bg-[#FAF8F4]"
                >
                  Back
                </button>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded bg-[#0F1B2D] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#1C2B42] disabled:opacity-50"
                >
                  {busy ? 'Saving…' : pending.label}
                </button>
              </div>
            </form>
          ) : (
            <>
              {actions.map((action) => (
                <button
                  key={action.key}
                  type="button"
                  role="menuitem"
                  disabled={busy}
                  onClick={() => (action.reasonLabel ? setPending(action) : run(action, undefined))}
                  className="block w-full rounded-md px-2.5 py-1.5 text-left font-medium text-[#0F1B2D] hover:bg-[#FAF8F4] disabled:opacity-50"
                >
                  {action.label}
                </button>
              ))}
              {error && <p className="px-2.5 pt-1 text-[11px] text-[#B42318]" role="alert">{error}</p>}
            </>
          )}
        </div>
      )}
    </div>
  );
}
