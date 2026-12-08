'use client';

import React from 'react';
import { api } from '@/lib/api/client';

export type OpportunityItem = Awaited<ReturnType<typeof api.admin.opportunities.list>>['items'][number];
export type OpportunityDetail = Awaited<ReturnType<typeof api.admin.opportunities.get>>;
export type OpportunityCreateBody = Parameters<typeof api.admin.opportunities.create>[0];
export type OpportunityUpdateBody = Parameters<typeof api.admin.opportunities.update>[1];

export interface OpportunityFormState {
  name: string;
  category: OpportunityCreateBody['category'];
  provider: string;
  support_summary: string;
  stages: OpportunityCreateBody['stages'];
  deadline: string;
  verification_source: OpportunityCreateBody['verification_source'];
  status: NonNullable<OpportunityCreateBody['status']> | 'active' | 'paused' | 'archived';
  url: string;
  description: string;
}

export const OPPORTUNITY_CATEGORIES = [
  { value: 'government_grant', label: 'Government Grant' },
  { value: 'biotech_healthtech_grant', label: 'Biotech & Healthtech Grant' },
  { value: 'global_accelerator', label: 'Global Accelerator' },
  { value: 'regional_incubator', label: 'Regional Incubator' },
  { value: 'state_seed_fund', label: 'State Seed Fund' },
  { value: 'non_dilutive_award', label: 'Non-Dilutive Award' },
] as const;

export const OPPORTUNITY_VERIFICATIONS = [
  { value: 'government', label: 'Government Verified' },
  { value: 'partner', label: 'Partner Verified' },
  { value: 'state_government', label: 'State Government Verified' },
  { value: 'dpiit', label: 'DPIIT Accredited' },
] as const;

export const OPPORTUNITY_STATUSES = [
  { value: 'active', label: 'Active' },
  { value: 'under_review', label: 'Under Review' },
  { value: 'paused', label: 'Paused / Closed' },
  { value: 'draft', label: 'Draft (Unpublished)' },
  { value: 'archived', label: 'Archived' },
] as const;

export const OPPORTUNITY_STAGES = [
  { value: 'idea', label: 'Idea' },
  { value: 'prototype', label: 'Prototype' },
  { value: 'early_revenue', label: 'Early Revenue' },
  { value: 'growth', label: 'Growth' },
  { value: 'mature', label: 'Mature' },
] as const;

export const STATUS_MOVES: Record<string, string[]> = {
  draft: ['under_review', 'active', 'archived'],
  under_review: ['draft', 'active', 'archived'],
  active: ['paused', 'archived'],
  paused: ['active', 'under_review', 'archived'],
  archived: [],
};

const lookup = (list: ReadonlyArray<{ value: string; label: string }>) => (value: string | null | undefined) =>
  list.find((o) => o.value === value)?.label ?? value ?? '—';

export const categoryLabel = lookup(OPPORTUNITY_CATEGORIES);
export const verificationLabel = lookup(OPPORTUNITY_VERIFICATIONS);
export const statusLabel = lookup(OPPORTUNITY_STATUSES);
export const stagesLabel = (stages: string[] | null | undefined) =>
  stages?.length ? stages.map(lookup(OPPORTUNITY_STAGES)).join(', ') : '—';

export const fmtDeadline = (d: string | null | undefined) =>
  d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', dateStyle: 'medium' }) : 'No deadline';

export function formFromOpportunity(o: Partial<OpportunityItem & OpportunityDetail> | null | undefined): OpportunityFormState {
  return {
    name: o?.name ?? '',
    category: (o?.category ?? 'government_grant') as OpportunityFormState['category'],
    provider: o?.provider ?? '',
    support_summary: o?.support_summary ?? '',
    stages: (o?.stages ?? ['prototype']) as OpportunityFormState['stages'],
    deadline: o?.deadline ?? '',
    verification_source: (o?.verification_source ?? 'government') as OpportunityFormState['verification_source'],
    status: (o?.status ?? 'draft') as OpportunityFormState['status'],
    url: o?.url ?? '',
    description: o?.description ?? '',
  };
}

const clean = (v: string | null | undefined): string | null => {
  const t = (v ?? '').trim();
  return t === '' ? null : t;
};

export function createBody(form: OpportunityFormState) {
  return {
    name: form.name.trim(),
    category: form.category,
    provider: clean(form.provider),
    support_summary: form.support_summary.trim(),
    stages: form.stages,
    deadline: form.deadline || null,
    verification_source: form.verification_source,
    url: clean(form.url),
    description: clean(form.description),
  };
}

export function changedFields(form: OpportunityFormState, original: OpportunityItem | OpportunityDetail): Record<string, unknown> {
  const next: Record<string, unknown> = { ...createBody(form), status: form.status };
  const orig = original as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(next)) {
    const before = orig[k] ?? null;
    const same = Array.isArray(v) ? JSON.stringify(v) === JSON.stringify(before) : v === before;
    if (!same) out[k] = v;
  }
  return out;
}

const FIELD_IDS: Record<string, string> = {
  name: 'name',
  category: 'category',
  provider: 'provider',
  support_summary: 'support_summary',
  stages: 'stages',
  deadline: 'deadline',
  verification_source: 'verification_source',
  status: 'status',
  url: 'url',
  description: 'description',
};

export function errorsByField(fields: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, msg] of Object.entries(fields)) {
    const root = key.split('.')[0];
    if (FIELD_IDS[root] && !out[root]) out[root] = msg;
  }
  return out;
}

export async function createOpportunity(form: OpportunityFormState, reason: string): Promise<OpportunityDetail> {
  const publish = form.status === 'active';
  const created = await api.admin.opportunities.create({
    reason,
    ...createBody(form),
    status: publish ? 'draft' : (form.status as OpportunityCreateBody['status']),
  });
  if (!publish) return created;
  try {
    return await api.admin.opportunities.update(created.id, { reason, status: 'active' });
  } catch (err) {
    (err as Error & { createdId?: string }).createdId = created.id;
    throw err;
  }
}

export async function updateOpportunity(
  original: OpportunityItem | OpportunityDetail,
  form: OpportunityFormState,
  reason: string
): Promise<OpportunityDetail | null> {
  const body = changedFields(form, original);
  if (!Object.keys(body).length) return null;
  return api.admin.opportunities.update(original.id, { reason, ...body } as OpportunityUpdateBody);
}

export interface StatusChoice {
  value: string;
  label?: string;
  disabled?: boolean;
}

export function statusChoices({
  current,
  isManager,
  moves,
}: {
  current?: string | null;
  isManager: boolean;
  moves: Record<string, string[]>;
}): StatusChoice[] {
  if (!current) {
    const list: StatusChoice[] = [{ value: 'draft' }, { value: 'under_review' }];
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

const inputStyle: React.CSSProperties = {
  width: '100%',
  height: 40,
  padding: '0 12px',
  borderRadius: 'var(--fm-r-sm)',
  border: '1px solid var(--fm-border)',
  background: 'var(--fm-surface)',
  fontSize: 13,
  color: 'var(--fm-ink)',
};

export function OpportunityFields({
  idPrefix = 'grant',
  form,
  setForm,
  errors = {},
  statusOptions,
  disabled = false,
  descriptionRows = 3,
}: {
  idPrefix?: string;
  form: OpportunityFormState;
  setForm: React.Dispatch<React.SetStateAction<OpportunityFormState>>;
  errors?: Record<string, string>;
  statusOptions: StatusChoice[];
  disabled?: boolean;
  descriptionRows?: number;
}) {
  const set =
    (key: keyof OpportunityFormState) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setForm((f) => ({ ...f, [key]: e.target.value }));
  const id = (key: string) => `${idPrefix}-${key}`;

  const toggleStage = (value: OpportunityFormState['stages'][number]) => {
    const has = form.stages.includes(value);
    const next = has ? form.stages.filter((s) => s !== value) : [...form.stages, value];
    setForm((f) => ({
      ...f,
      stages: OPPORTUNITY_STAGES.map((s) => s.value).filter((s) =>
        next.includes(s)
      ) as OpportunityFormState['stages'],
    }));
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 13 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <label htmlFor={id('name')} style={{ fontWeight: 600 }}>
          Program / Scheme Name <span style={{ color: '#B42318' }}>*</span>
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
          style={inputStyle}
        />
        {errors.name && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.name}</span>}
      </div>

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 220px', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor={id('provider')} style={{ fontWeight: 600 }}>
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
            style={inputStyle}
          />
          {errors.provider && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.provider}</span>}
        </div>

        <div style={{ flex: '1 1 220px', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor={id('category')} style={{ fontWeight: 600 }}>
            Category
          </label>
          <select id={id('category')} value={form.category} onChange={set('category')} disabled={disabled} style={inputStyle}>
            {OPPORTUNITY_CATEGORIES.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
          {errors.category && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.category}</span>}
        </div>
      </div>

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 220px', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor={id('support_summary')} style={{ fontWeight: 600 }}>
            Grant Value / Support <span style={{ color: '#B42318' }}>*</span>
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
            style={inputStyle}
          />
          {errors.support_summary && (
            <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.support_summary}</span>
          )}
        </div>

        <fieldset style={{ flex: '1 1 220px', border: 'none', padding: 0, margin: 0 }}>
          <legend style={{ fontWeight: 600, marginBottom: 6 }}>Eligible Startup Stages</legend>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 14px', minHeight: 40, alignItems: 'center' }}>
            {OPPORTUNITY_STAGES.map((s) => (
              <label key={s.value} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  disabled={disabled}
                  checked={form.stages.includes(s.value)}
                  onChange={() => toggleStage(s.value)}
                />
                <span>{s.label}</span>
              </label>
            ))}
          </div>
          {errors.stages && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.stages}</span>}
        </fieldset>
      </div>

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 220px', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor={id('deadline')} style={{ fontWeight: 600 }}>
            Application Deadline
          </label>
          <input
            id={id('deadline')}
            type="date"
            disabled={disabled}
            value={form.deadline}
            onChange={set('deadline')}
            aria-invalid={Boolean(errors.deadline)}
            style={inputStyle}
          />
          {errors.deadline && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.deadline}</span>}
        </div>

        <div style={{ flex: '1 1 220px', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor={id('verification_source')} style={{ fontWeight: 600 }}>
            Verification Badge
          </label>
          <select
            id={id('verification_source')}
            value={form.verification_source}
            onChange={set('verification_source')}
            disabled={disabled}
            style={inputStyle}
          >
            {OPPORTUNITY_VERIFICATIONS.map((v) => (
              <option key={v.value} value={v.value}>
                {v.label}
              </option>
            ))}
          </select>
          {errors.verification_source && (
            <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.verification_source}</span>
          )}
        </div>
      </div>

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 220px', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor={id('status')} style={{ fontWeight: 600 }}>
            Program Status
          </label>
          <select id={id('status')} value={form.status} onChange={set('status')} disabled={disabled} style={inputStyle}>
            {statusOptions.map((s) => (
              <option key={s.value} value={s.value} disabled={s.disabled}>
                {s.label ?? statusLabel(s.value)}
                {s.disabled ? ' (manager)' : ''}
              </option>
            ))}
          </select>
          {errors.status && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.status}</span>}
        </div>

        <div style={{ flex: '1 1 220px', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor={id('url')} style={{ fontWeight: 600 }}>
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
            style={inputStyle}
          />
          {errors.url && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.url}</span>}
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <label htmlFor={id('description')} style={{ fontWeight: 600 }}>
          Description &amp; Eligibility Criteria
        </label>
        <textarea
          id={id('description')}
          rows={descriptionRows}
          maxLength={4000}
          disabled={disabled}
          value={form.description}
          onChange={set('description')}
          placeholder="Brief summary of grant terms, eligible entity structures, and key milestones required…"
          aria-invalid={Boolean(errors.description)}
          style={{
            width: '100%',
            padding: 12,
            borderRadius: 'var(--fm-r-sm)',
            border: '1px solid var(--fm-border)',
            background: 'var(--fm-surface)',
            fontSize: 13,
            resize: 'vertical',
          }}
        />
        {errors.description && (
          <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.description}</span>
        )}
      </div>
    </div>
  );
}
