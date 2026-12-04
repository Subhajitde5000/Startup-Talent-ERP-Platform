'use client';
/**
 * Step 15n: the opportunity form fields shared by the quick-edit drawer,
 * /admin/opportunities/new and /admin/opportunities/[id] (same markup the
 * three pages had). Values are in API shape; `errors` are server messages
 * keyed by API field. `statusOptions` is the list of statuses this admin may
 * pick right now (see STATUS_MOVES); `disabled` makes everything read-only.
 */
import React from 'react';
import { FieldError } from '@/components/async-state';
import {
  OPPORTUNITY_CATEGORIES,
  OPPORTUNITY_STAGES,
  OPPORTUNITY_VERIFICATIONS,
  statusLabel,
} from './opportunities-data';

const INPUT =
  'w-full h-9 px-3 rounded-lg border border-[#E5E1D8] bg-white text-xs text-[#0F1B2D] focus:outline-none focus:border-[#B8955A] disabled:bg-[#FAF8F4] disabled:text-[#718096]';
const SELECT =
  'w-full h-9 px-2.5 rounded-lg border border-[#E5E1D8] bg-white text-xs text-[#0F1B2D] focus:outline-none focus:border-[#B8955A] disabled:bg-[#FAF8F4] disabled:text-[#718096]';
const LABEL = 'block font-semibold text-[#0F1B2D] mb-1';

export default function OpportunityFields({
  idPrefix = 'grant',
  form,
  setForm,
  errors = {},
  statusOptions,
  disabled = false,
  descriptionRows = 3,
}) {
  const set = (key) => (e) => setForm({ ...form, [key]: e.target.value });
  const id = (key) => `${idPrefix}-${key}`;
  const toggleStage = (value) => {
    const has = form.stages.includes(value);
    const next = has ? form.stages.filter((s) => s !== value) : [...form.stages, value];
    setForm({ ...form, stages: OPPORTUNITY_STAGES.map((s) => s.value).filter((s) => next.includes(s)) });
  };

  return (
    <>
      <div>
        <label htmlFor={id('name')} className={LABEL}>
          Program / Scheme Name <span className="text-rose-600">*</span>
        </label>
        <input
          id={id('name')}
          type="text"
          required
          maxLength={200}
          disabled={disabled}
          value={form.name}
          onChange={set('name')}
          placeholder="e.g. MeitY TIDE 2.0 Entrepreneurship Grant"
          aria-invalid={Boolean(errors.name)}
          className={INPUT}
        />
        <FieldError>{errors.name}</FieldError>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={id('provider')} className={LABEL}>
            Agency / Grantor Provider
          </label>
          <input
            id={id('provider')}
            type="text"
            maxLength={200}
            disabled={disabled}
            value={form.provider}
            onChange={set('provider')}
            placeholder="e.g. Ministry of Electronics & IT"
            aria-invalid={Boolean(errors.provider)}
            className={INPUT}
          />
          <FieldError>{errors.provider}</FieldError>
        </div>

        <div>
          <label htmlFor={id('category')} className={LABEL}>
            Category
          </label>
          <select id={id('category')} value={form.category} onChange={set('category')} disabled={disabled} className={SELECT}>
            {OPPORTUNITY_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
          <FieldError>{errors.category}</FieldError>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={id('support_summary')} className={LABEL}>
            Grant Value / Support <span className="text-rose-600">*</span>
          </label>
          <input
            id={id('support_summary')}
            type="text"
            required
            maxLength={200}
            disabled={disabled}
            value={form.support_summary}
            onChange={set('support_summary')}
            placeholder="e.g. Up to ₹30 Lakhs (Equity-Free)"
            aria-invalid={Boolean(errors.support_summary)}
            className={INPUT}
          />
          <FieldError>{errors.support_summary}</FieldError>
        </div>

        <fieldset>
          <legend className={LABEL}>Eligible Startup Stages</legend>
          <div className="flex flex-wrap gap-x-3 gap-y-1.5 min-h-9 items-center">
            {OPPORTUNITY_STAGES.map((s) => (
              <label key={s.value} className="inline-flex items-center gap-1.5 text-xs text-[#0F1B2D] cursor-pointer">
                <input
                  type="checkbox"
                  disabled={disabled}
                  checked={form.stages.includes(s.value)}
                  onChange={() => toggleStage(s.value)}
                  className="rounded accent-[#B8955A]"
                />
                <span>{s.label}</span>
              </label>
            ))}
          </div>
          <FieldError>{errors.stages}</FieldError>
        </fieldset>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={id('deadline')} className={LABEL}>
            Application Deadline
          </label>
          <input
            id={id('deadline')}
            type="date"
            disabled={disabled}
            value={form.deadline}
            onChange={set('deadline')}
            aria-invalid={Boolean(errors.deadline)}
            className={INPUT}
          />
          <FieldError>{errors.deadline}</FieldError>
        </div>

        <div>
          <label htmlFor={id('verification_source')} className={LABEL}>
            Verification Badge
          </label>
          <select
            id={id('verification_source')}
            value={form.verification_source}
            onChange={set('verification_source')}
            disabled={disabled}
            className={SELECT}
          >
            {OPPORTUNITY_VERIFICATIONS.map((v) => (
              <option key={v.value} value={v.value}>
                {v.label}
              </option>
            ))}
          </select>
          <FieldError>{errors.verification_source}</FieldError>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <label htmlFor={id('status')} className={LABEL}>
            Program Status
          </label>
          <select id={id('status')} value={form.status} onChange={set('status')} disabled={disabled} className={SELECT}>
            {statusOptions.map((s) => (
              <option key={s.value} value={s.value} disabled={s.disabled}>
                {s.label ?? statusLabel(s.value)}
                {s.disabled ? ' (manager)' : ''}
              </option>
            ))}
          </select>
          <FieldError>{errors.status}</FieldError>
        </div>

        <div>
          <label htmlFor={id('url')} className={LABEL}>
            Official Application Portal URL
          </label>
          <input
            id={id('url')}
            type="url"
            maxLength={500}
            disabled={disabled}
            value={form.url}
            onChange={set('url')}
            placeholder="https://agency.gov.in/apply"
            aria-invalid={Boolean(errors.url)}
            className={INPUT}
          />
          <FieldError>{errors.url}</FieldError>
        </div>
      </div>

      <div>
        <label htmlFor={id('description')} className={LABEL}>
          Description & Eligibility Criteria
        </label>
        <textarea
          id={id('description')}
          rows={descriptionRows}
          maxLength={4000}
          disabled={disabled}
          value={form.description}
          onChange={set('description')}
          placeholder="Brief summary of grant terms, eligible entity structures, and key milestones required..."
          aria-invalid={Boolean(errors.description)}
          className="w-full p-3 rounded-lg border border-[#E5E1D8] bg-white text-xs text-[#0F1B2D] focus:outline-none focus:border-[#B8955A] disabled:bg-[#FAF8F4]"
        />
        <FieldError>{errors.description}</FieldError>
      </div>
    </>
  );
}

/**
 * Status choices for this admin. On create: draft / under review, plus active
 * for managers (created, then published). On edit: the current status plus
 * the allowed moves; manager-only ones are shown disabled for support.
 */
export function statusChoices({ current, isManager, moves }) {
  if (!current) {
    const list = [{ value: 'draft' }, { value: 'under_review' }];
    if (isManager) list.push({ value: 'active' });
    return list;
  }
  return [
    { value: current },
    ...(moves[current] || []).map((s) => ({
      value: s,
      disabled: !isManager && ['active', 'paused', 'archived'].includes(s),
    })),
  ];
}
