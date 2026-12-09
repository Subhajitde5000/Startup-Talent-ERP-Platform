'use client';

import React, { useState } from 'react';
import { X, Flag } from 'lucide-react';
import { REPORT_OPTIONS } from '../community-api';
import { fileFieldErrors } from '@/lib/api/client';

export default function ReportModal({
  post,
  onClose,
  onSubmitReport,
}) {
  const [optionId, setOptionId] = useState(REPORT_OPTIONS[0].id);
  const [notes, setNotes] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});

  const handleSubmit = async () => {
    if (submitting) return;
    const description = notes.trim();
    // The API requires at least 10 characters of detail for moderators.
    if (description.length < 10) {
      setServerError('');
      setFieldErrors({
        description: 'Please give the moderators at least 10 characters of detail.',
      });
      return;
    }
    const option = REPORT_OPTIONS.find((o) => o.id === optionId) || REPORT_OPTIONS[0];
    setSubmitting(true);
    setServerError('');
    setFieldErrors({});
    try {
      await onSubmitReport(option.category, description);
    } catch (err) {
      setServerError(err?.message || 'Could not submit the report. Please try again.');
      setFieldErrors(fileFieldErrors(err));
    } finally {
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
          {serverError && (
            <div className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-[11px] font-semibold text-red-800">
              {serverError}
            </div>
          )}

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-[#7B8CA3] mb-1">
              Violation Category
            </label>
            <select
              value={optionId}
              onChange={(e) => setOptionId(e.target.value)}
              className="w-full rounded-lg border border-[#E5E1D8] bg-white p-2 text-xs text-[#0F1B2D] focus:border-[#0F1B2D] focus:outline-none"
            >
              {REPORT_OPTIONS.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
            {fieldErrors.category && (
              <p className="mt-1 text-[11px] font-semibold text-red-700">
                {fieldErrors.category}
              </p>
            )}
          </div>

          <div>
            <label className="block text-[11px] font-bold uppercase tracking-wider text-[#7B8CA3] mb-1">
              Additional Details for Moderators
            </label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Describe why this post violates community guidelines (required, at least 10 characters)..."
              className={`w-full rounded-lg border p-2 text-xs text-[#0F1B2D] focus:border-[#0F1B2D] focus:outline-none ${
                fieldErrors.description ? 'border-red-300' : 'border-[#E5E1D8]'
              }`}
            />
            {fieldErrors.description && (
              <p className="mt-1 text-[11px] font-semibold text-red-700">
                {fieldErrors.description}
              </p>
            )}
          </div>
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
            className="rounded-lg bg-red-600 px-4 py-1.5 text-xs font-bold text-white hover:bg-red-700 transition disabled:opacity-60"
          >
            {submitting ? 'Submitting…' : 'Submit Report'}
          </button>
        </div>
      </div>
    </div>
  );
}
