'use client';

/**
 * Shared editor pieces for /admin/templates/new and /admin/templates/[id]
 * (Step 15p): the metadata fields, the body editor with placeholder tokens,
 * and the owner choices. The version is set by the server (v1, v2, …) and
 * shown read-only.
 */
import React, { useEffect, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { FieldError } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { TEMPLATE_AUDIENCES, TEMPLATE_CATEGORIES } from './templates-data';

const INPUT =
  'w-full h-9 rounded-lg border border-[#E5E1D8] bg-white px-3 text-xs outline-none focus:border-[#B8955A] disabled:bg-[#FAF8F4]';
const LABEL = 'block text-xs font-semibold text-[#0F1B2D] mb-1';

const OWNER_LEVELS = ['support', 'manager', 'super_admin'];

/**
 * Owner select options. Managers see all active support+ staff (GET
 * /admin/staff is manager-only); support staff choose between themselves and
 * the current owner.
 */
export function useOwnerOptions({ admin, isManager, current }) {
  const [staff, setStaff] = useState(null);
  useEffect(() => {
    if (!isManager) return undefined;
    const controller = new AbortController();
    api.admin
      .listStaff({ limit: 100 }, controller.signal)
      .then((page) => setStaff(page.items))
      .catch(() => setStaff([]));
    return () => controller.abort();
  }, [isManager]);

  const options = [];
  const add = (id, name) => {
    if (id && !options.some((o) => o.value === id)) options.push({ value: id, label: name });
  };
  if (current) add(current.id, current.display_name);
  if (admin) add(admin.id, `${admin.display_name} (you)`);
  for (const s of staff ?? []) {
    if (s.status === 'active' && OWNER_LEVELS.includes(s.permission_level)) add(s.user_id, s.display_name);
  }
  return options;
}

export default function ContentFields({
  form,
  setForm,
  errors = {},
  disabled = false,
  version,
  statusOptions,
  ownerOptions,
  typeLabel = 'Template',
}) {
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const toggleAudience = (value) =>
    setForm((f) => ({
      ...f,
      audiences: f.audiences.includes(value) ? f.audiences.filter((a) => a !== value) : [...f.audiences, value],
    }));
  const isTemplate = form.content_type === 'template';

  return (
    <>
      <div>
        <label htmlFor="content-title" className={LABEL}>
          {typeLabel} Title <span className="text-red-500">*</span>
        </label>
        <input
          id="content-title"
          type="text"
          value={form.title}
          onChange={set('title')}
          disabled={disabled}
          maxLength={200}
          aria-invalid={Boolean(errors.title)}
          placeholder="e.g. Standard Executive Founder Offer Letter with Vesting Schedule"
          className={`${INPUT} font-medium text-[#0F1B2D]`}
        />
        <FieldError>{errors.title}</FieldError>
      </div>

      <div className={`grid grid-cols-1 ${isTemplate ? 'sm:grid-cols-2' : ''} gap-4`}>
        {isTemplate && (
          <div>
            <label htmlFor="content-category" className={LABEL}>
              Template Category <span className="text-red-500">*</span>
            </label>
            <select id="content-category" value={form.category} onChange={set('category')} disabled={disabled} className={INPUT}>
              {TEMPLATE_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </select>
            <FieldError>{errors.category}</FieldError>
          </div>
        )}

        <fieldset>
          <legend className={LABEL}>
            Target Audience <span className="text-red-500">*</span>
          </legend>
          <div className="flex flex-wrap gap-x-3 gap-y-1.5 pt-1">
            {TEMPLATE_AUDIENCES.map((a) => (
              <label key={a.value} className="inline-flex items-center gap-1.5 text-xs text-[#0F1B2D]">
                <input
                  type="checkbox"
                  checked={form.audiences.includes(a.value)}
                  onChange={() => toggleAudience(a.value)}
                  disabled={disabled}
                  className="accent-[#B8955A]"
                />
                {a.label}
              </label>
            ))}
          </div>
          <FieldError>{errors.audiences}</FieldError>
        </fieldset>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div>
          <label htmlFor="content-version" className={LABEL}>
            Version Code
          </label>
          <input
            id="content-version"
            type="text"
            value={version || 'v1 (set on save)'}
            readOnly
            disabled
            title="The server numbers versions; saving a new body adds the next one."
            className={`${INPUT} font-mono`}
          />
        </div>

        <div>
          <label htmlFor="content-status" className={LABEL}>
            Status
          </label>
          <select id="content-status" value={form.status} onChange={set('status')} disabled={disabled} className={INPUT}>
            {statusOptions.map((s) => (
              <option key={s.value} value={s.value}>{s.label}</option>
            ))}
          </select>
          <FieldError>{errors.status}</FieldError>
        </div>

        <div>
          <label htmlFor="content-owner" className={LABEL}>
            Author / Owner
          </label>
          <select id="content-owner" value={form.owner_id} onChange={set('owner_id')} disabled={disabled} className={INPUT}>
            {!form.owner_id && <option value="">You (default)</option>}
            {ownerOptions.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
          <FieldError>{errors.owner_id}</FieldError>
        </div>
      </div>

      <div>
        <label htmlFor="content-description" className={LABEL}>
          Summary Description
        </label>
        <textarea
          id="content-description"
          rows={2}
          value={form.description}
          onChange={set('description')}
          disabled={disabled}
          aria-invalid={Boolean(errors.description)}
          placeholder="Short description highlighting the legal context and intended use-case..."
          className="w-full rounded-lg border border-[#E5E1D8] bg-white p-3 text-xs outline-none focus:border-[#B8955A] disabled:bg-[#FAF8F4]"
        />
        <FieldError>{errors.description}</FieldError>
      </div>

      <div>
        <label htmlFor="content-tags" className={LABEL}>
          Tags & Search Keywords (comma-separated)
        </label>
        <input
          id="content-tags"
          type="text"
          value={form.tags}
          onChange={set('tags')}
          disabled={disabled}
          aria-invalid={Boolean(errors.tags)}
          placeholder="e.g. Executive, ESOP, Founder Stage, Offer Letter"
          className={INPUT}
        />
        <FieldError>{errors.tags}</FieldError>
      </div>
    </>
  );
}

const TOKENS = [
  '{{COMPANY_NAME}}',
  '{{CANDIDATE_NAME}}',
  '{{ROLE_TITLE}}',
  '{{EFFECTIVE_DATE}}',
  '{{ANNUAL_CTC}}',
  '{{EQUITY_PERCENTAGE}}',
  '{{DURATION_MONTHS}}',
];

/** Markdown body editor with token buttons and a plain preview. */
export function BodyEditor({ body, setBody, error, disabled = false, rows = 16 }) {
  const [tab, setTab] = useState('editor');
  const tabBtn = (key, text) => (
    <button
      type="button"
      onClick={() => setTab(key)}
      className={`px-3 py-1 text-xs font-semibold rounded-md transition ${
        tab === key ? 'bg-[#0F1B2D] text-white' : 'text-[#4A5568] hover:bg-gray-100'
      }`}
    >
      {text}
    </button>
  );

  return (
    <div className="space-y-3">
      {!disabled && (
        <div className="flex flex-wrap items-center gap-1.5 p-2 rounded-lg bg-[#FAF8F4] border border-[#E5E1D8]">
          <span className="text-[10px] font-semibold text-[#8C6B32] uppercase tracking-wider flex items-center gap-1 mr-1">
            <Sparkles size={11} /> Quick Tokens:
          </span>
          {TOKENS.map((tok) => (
            <button
              key={tok}
              type="button"
              onClick={() => setBody(`${body} ${tok} `)}
              className="px-2 py-0.5 rounded border border-[#E5E1D8] bg-white hover:bg-[#F3EBDD] hover:border-[#B8955A] font-mono text-[10px] text-[#0F1B2D] transition shadow-2xs"
            >
              {tok}
            </button>
          ))}
        </div>
      )}

      <div className="flex items-center justify-between border-b border-[#E5E1D8] pb-2">
        <div className="flex items-center gap-2">
          {tabBtn('editor', 'Markdown Editor')}
          {tabBtn('preview', 'Document Preview')}
        </div>
        <span className="text-[11px] text-[#A0A7B4] font-mono">{body.length} characters</span>
      </div>

      {tab === 'editor' ? (
        <div>
          <textarea
            rows={rows}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            readOnly={disabled}
            aria-label="Document body"
            aria-invalid={Boolean(error)}
            placeholder="Write the document in Markdown or legal text formatting..."
            className="w-full rounded-lg border border-[#E5E1D8] bg-white p-3 font-mono text-xs outline-none focus:border-[#B8955A] leading-relaxed"
          />
          <FieldError>{error}</FieldError>
          <p className="text-[11px] text-[#A0A7B4] mt-1">
            Supports Markdown headers (###), bold, bullet lists, and double curly bracket tokens.
          </p>
        </div>
      ) : (
        <div className="rounded-lg border border-[#E5E1D8] bg-white p-5 min-h-[300px] font-mono text-xs whitespace-pre-wrap leading-relaxed text-[#0F1B2D]">
          {body || <span className="text-gray-400 italic">No document text entered yet.</span>}
        </div>
      )}
    </div>
  );
}
