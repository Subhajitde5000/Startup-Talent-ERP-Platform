'use client';

import React, { useEffect, useState } from 'react';
import { X, Flag } from 'lucide-react';
import { api } from '@/lib/api/client';
import { FieldError, fieldErrorsFrom } from '@/components/async-state';
import {
  REPORT_CATEGORIES,
  errorMessage,
  reportIsOpen,
  reportStatusLabel,
  timeAgo,
} from '../community-format';

/**
 * Report a post or a comment to Trust & Safety (10g). `target` is
 * `{ type: 'post' | 'comment', id }`. Opening it looks up my own earlier
 * report about the same item, so an open one shows its status instead of
 * a second form (the server refuses a duplicate with 409 anyway).
 */
export default function ReportModal({ target, onClose, onReported }) {
  const [reason, setReason] = useState(REPORT_CATEGORIES[0].value);
  const [notes, setNotes] = useState('');
  const [existing, setExisting] = useState(null);
  const [checking, setChecking] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');

  useEffect(() => {
    const ctrl = new AbortController();
    setChecking(true);
    api.reports
      .mine({ target_type: target.type, target_id: target.id, limit: 1 }, ctrl.signal)
      .then((page) => {
        const mine = page.items[0] || null;
        setExisting(mine);
        if (mine && REPORT_CATEGORIES.some((c) => c.value === mine.category)) setReason(mine.category);
      })
      .catch(() => {
        /* the form still works; the server rejects a duplicate */
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setChecking(false);
      });
    return () => ctrl.abort();
  }, [target.type, target.id]);

  const blocked = Boolean(existing && reportIsOpen(existing.status));
  const what = target.type === 'comment' ? 'comment' : 'post';

  const submit = async () => {
    if (submitting || blocked) return;
    setSubmitting(true);
    setFieldErrors({});
    setFormError('');
    try {
      const receipt = await api.reports.create({
        target_type: target.type,
        target_id: target.id,
        category: reason,
        description: notes,
      });
      onReported(receipt);
    } catch (err) {
      const fields = fieldErrorsFrom(err);
      setFieldErrors(fields);
      if (!fields.description && !fields.category) {
        setFormError(errorMessage(err, 'Could not send the report.'));
      }
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-[#0F1B2D]/60 p-4 backdrop-blur-sm animate-in fade-in">
      <div
        role="dialog"
        aria-label="Report to Trust & Safety"
        className="w-full max-w-md rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-[#F2EFE9] pb-3">
          <h3 className="font-serif text-base font-bold text-red-900 flex items-center gap-1.5">
            <Flag size={16} className="text-red-600" />
            Report to Trust & Safety
          </h3>
          <button
            onClick={onClose}
            aria-label="Close"
            className="rounded-lg p-1 text-[#7B8CA3] hover:bg-[#FAF8F4] hover:text-[#0F1B2D]"
          >
            <X size={18} />
          </button>
        </div>

        {existing && (
          <div
            role="status"
            className={`mt-4 rounded-lg border p-2.5 text-[11px] leading-snug ${
              blocked ? 'border-amber-200 bg-amber-50 text-amber-900' : 'border-[#E5E1D8] bg-[#FAF8F4] text-[#5A6E85]'
            }`}
          >
            You reported this {what} {timeAgo(existing.created_at).toLowerCase()}. Status:{' '}
            <strong className="font-semibold">{reportStatusLabel(existing.status)}</strong>.
            {blocked ? ' Moderators are looking at it, so there is no need to report it again.' : ''}
          </div>
        )}

        <div className="mt-4 space-y-3 text-xs">
          <div>
            <label
              htmlFor="report-category"
              className="block text-[11px] font-bold uppercase tracking-wider text-[#7B8CA3] mb-1"
            >
              Violation Category
            </label>
            <select
              id="report-category"
              value={reason}
              disabled={blocked}
              onChange={(e) => setReason(e.target.value)}
              className="w-full rounded-lg border border-[#E5E1D8] bg-white p-2 text-xs text-[#0F1B2D] focus:border-[#0F1B2D] focus:outline-none disabled:opacity-50"
            >
              {REPORT_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
            <FieldError>{fieldErrors.category}</FieldError>
          </div>

          <div>
            <label
              htmlFor="report-notes"
              className="block text-[11px] font-bold uppercase tracking-wider text-[#7B8CA3] mb-1"
            >
              Additional Details for Moderators
            </label>
            <textarea
              id="report-notes"
              rows={3}
              maxLength={2000}
              value={notes}
              disabled={blocked}
              aria-invalid={Boolean(fieldErrors.description)}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={`Describe why this ${what} violates community guidelines (at least 10 characters)...`}
              className="w-full rounded-lg border border-[#E5E1D8] p-2 text-xs text-[#0F1B2D] focus:border-[#0F1B2D] focus:outline-none disabled:opacity-50"
            />
            <FieldError>{fieldErrors.description}</FieldError>
          </div>

          {formError && (
            <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">
              {formError}
            </div>
          )}
        </div>

        <div className="mt-5 flex items-center justify-end gap-2 border-t border-[#F2EFE9] pt-4">
          <button
            onClick={onClose}
            className="rounded-lg border border-[#E5E1D8] px-3.5 py-1.5 text-xs font-semibold text-[#5A6E85] hover:bg-[#FAF8F4]"
          >
            {blocked ? 'Close' : 'Cancel'}
          </button>
          {!blocked && (
            <button
              onClick={submit}
              disabled={checking || submitting || !notes.trim()}
              className="rounded-lg bg-red-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-red-700 transition disabled:opacity-50"
            >
              {submitting ? 'Sending…' : 'Submit Report'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
