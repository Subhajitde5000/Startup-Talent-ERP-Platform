/**
 * Step 15n: display labels for the opportunity values the API uses. The
 * sample listings moved to the dev seed (backend/scripts/seed_dev.py).
 */
export const OPPORTUNITY_CATEGORIES = [
  { value: 'government_grant', label: 'Government Grant' },
  { value: 'biotech_healthtech_grant', label: 'Biotech & Healthtech Grant' },
  { value: 'global_accelerator', label: 'Global Accelerator' },
  { value: 'regional_incubator', label: 'Regional Incubator' },
  { value: 'state_seed_fund', label: 'State Seed Fund' },
  { value: 'non_dilutive_award', label: 'Non-Dilutive Award' },
];

export const OPPORTUNITY_VERIFICATIONS = [
  { value: 'government', label: 'Government Verified' },
  { value: 'partner', label: 'Partner Verified' },
  { value: 'state_government', label: 'State Government Verified' },
  { value: 'dpiit', label: 'DPIIT Accredited' },
];

export const OPPORTUNITY_STATUSES = [
  { value: 'active', label: 'Active' },
  { value: 'under_review', label: 'Under Review' },
  { value: 'paused', label: 'Paused / Closed' },
  { value: 'draft', label: 'Draft (Unpublished)' },
  { value: 'archived', label: 'Archived' },
];

export const OPPORTUNITY_STAGES = [
  { value: 'idea', label: 'Idea' },
  { value: 'prototype', label: 'Prototype' },
  { value: 'early_revenue', label: 'Early Revenue' },
  { value: 'growth', label: 'Growth' },
  { value: 'mature', label: 'Mature' },
];

const lookup = (list) => (value) => list.find((o) => o.value === value)?.label ?? value ?? '—';
export const categoryLabel = lookup(OPPORTUNITY_CATEGORIES);
export const verificationLabel = lookup(OPPORTUNITY_VERIFICATIONS);
export const statusLabel = lookup(OPPORTUNITY_STATUSES);
export const stagesLabel = (stages) =>
  stages?.length ? stages.map(lookup(OPPORTUNITY_STAGES)).join(', ') : '—';

/**
 * Status moves the API accepts (archived is final). A new listing starts as
 * draft or under review; a manager then makes it active.
 */
export const STATUS_MOVES = {
  draft: ['under_review', 'active', 'archived'],
  under_review: ['draft', 'active', 'archived'],
  active: ['paused', 'archived'],
  paused: ['active', 'under_review', 'archived'],
  archived: [],
};

/** Moves only a manager may make (opportunities.publish). */
export const MANAGER_STATUSES = ['active', 'paused', 'archived'];

/** The editable fields in their API shape, from a listing (or blank). */
export function formFromOpportunity(o) {
  return {
    name: o?.name ?? '',
    category: o?.category ?? 'government_grant',
    provider: o?.provider ?? '',
    support_summary: o?.support_summary ?? '',
    stages: o?.stages ?? ['prototype'],
    deadline: o?.deadline ?? '',
    verification_source: o?.verification_source ?? 'government',
    status: o?.status ?? 'draft',
    url: o?.url ?? '',
    description: o?.description ?? '',
  };
}

const clean = (v) => {
  const t = (v ?? '').trim();
  return t === '' ? null : t;
};

/** The create body (status set by the caller). */
export function createBody(form) {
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

/** Only the fields that differ from the stored listing (PATCH body). */
export function changedFields(form, original) {
  const next = { ...createBody(form), status: form.status };
  const out = {};
  for (const [k, v] of Object.entries(next)) {
    const before = original[k] ?? null;
    const same = Array.isArray(v) ? JSON.stringify(v) === JSON.stringify(before) : v === before;
    if (!same) out[k] = v;
  }
  return out;
}

/** API field -> form field id, so 422s land under the right input. */
export const FIELD_IDS = {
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

export function errorsByField(fields) {
  const out = {};
  for (const [key, msg] of Object.entries(fields)) {
    const root = key.split('.')[0];
    if (FIELD_IDS[root] && !out[root]) out[root] = msg;
  }
  return out;
}

export const fmtDeadline = (d) =>
  d ? new Date(`${d}T00:00:00Z`).toLocaleDateString('en-IN', { timeZone: 'UTC', dateStyle: 'medium' }) : 'No deadline';
