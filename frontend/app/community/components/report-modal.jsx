'use client';

import React, { useState } from 'react';
import { X, Flag } from 'lucide-react';
import { api } from '@/lib/api/client';
import { FieldError, fieldErrorsFrom } from '@/components/async-state';
import { REPORT_CATEGORIES, errorMessage } from '../community-config';

/**
 * Report a post to Trust & Safety (Step 10g). The report goes to the shared
 * moderation queue (15e); the reporter is never shown to the author or to
 * space moderators. The server checks everything: 10+ characters of detail,
 * no reporting yourself (409 SELF_REPORT), one open report per item
 * (409 DUPLICATE_REPORT), and the rate limit.
 */
export default function ReportModal({ post, onClose, onReported }) {
  const [reason, setReason] = useState(REPORT_CATEGORIES[0].value);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState({});
  const [formError, setFormError] = useState('');

  const handleSubmit = async () => {
    if (submitting) return;
    setSubmitting(true);
    setFieldErrors({});
    setFormError('');
    try {
      await api.reports.create({
        target_type: 'post',
        target_id: post.id,
        category: reason,
        description: notes.trim(),
      });
      onReported();
    } catch (err) {
      const fields = fieldErrorsFrom(err);
      setFieldErrors(fields);
      if (!fields.description && !fields.category) setFormError(errorMessage(err, 'Could not send the report.'));
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#0F1B2D]/60 p-4 backdrop-blur-sm animate-in fade-in">
      <div className="w-full max-w-md rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#F2EFE9] pb-3">
          <h3 className="font-serif text-base font-bold text-red-900 flex items-center gap-1.5">
            <Flag size={16} className="text-red-600" />
            Report to Trust & Safety
          </h3>
          <button
            onClick={onClose}
            className="rounded-lg p-1 text-[#7B8CA3] hover:bg-[#FAF8F4] hover:text-[#0F1B2D]"
          >
            <X size={18} />
          </button>
        </div>

        <div className="mt-4 space-y-3 text-xs">
          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-[#7B8CA3] mb-1">
              Violation Category
            </label>
            <select
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="w-full rounded-lg border border-[#E5E1D8] bg-white p-2 text-xs text-[#0F1B2D] focus:border-[#0F1B2D] focus:outline-none"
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
            <label className="block text-[11px] font-bold uppercase tracking-wider text-[#7B8CA3] mb-1">
              Additional Details for Moderators
            </label>
            <textarea
              rows={3}
              value={notes}
              maxLength={2000}
              onChange={(e) => setNotes(e.target.value)}
              aria-invalid={Boolean(fieldErrors.description)}
              placeholder="Describe why this post violates community guidelines..."
              className="w-full rounded-lg border border-[#E5E1D8] p-2 text-xs text-[#0F1B2D] focus:border-[#0F1B2D] focus:outline-none"
            />
            <FieldError>{fieldErrors.description}</FieldError>
          </div>

          {formError && (
            <div role="alert" className="rounded-lg border border-[#F1C6C1] bg-[#FEF3F2] p-2.5 text-[11px] text-[#B42318]">
              {formError}
            </div>
          )}
        </div>

        <div className="mt-5 flex items-center justify-end gap-2 border-t border-[#F2EFE9] pt-4">
          <button
            onClick={onClose}
            className="rounded-lg border border-[#E5E1D8] px-3.5 py-1.5 text-xs font-semibold text-[#5A6E85] hover:bg-[#FAF8F4]"
          >
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            disabled={submitting}
            className="rounded-lg bg-red-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-red-700 transition disabled:opacity-50"
          >
            {submitting ? 'Sending…' : 'Submit Report'}
          </button>
        </div>
      </div>
    </div>
  );
}
