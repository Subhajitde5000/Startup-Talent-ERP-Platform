'use client';

import React, { useEffect, useState } from 'react';
import { api } from '@/lib/api/client';
import { Button, FilterChips, Icon } from '@/components/ui/index';

export type ContentItem = Awaited<ReturnType<typeof api.admin.content.get>>;
export type ContentCreateBody = Parameters<typeof api.admin.content.create>[0];
export type ContentUpdateBody = Parameters<typeof api.admin.content.update>[1];
export type ContentType = ContentCreateBody['content_type'];
export type TemplateCategory = NonNullable<ContentCreateBody['category']>;
export type TemplateAudience = NonNullable<ContentCreateBody['audiences']>[number];
export type ContentStatus = NonNullable<ContentUpdateBody['status']>;

export interface ContentFormState {
  content_type: ContentType;
  title: string;
  description: string;
  category: TemplateCategory | '';
  audiences: TemplateAudience[];
  tags: string;
  owner_id: string;
  status: ContentStatus;
}

export const CONTENT_TYPES = [
  { value: 'template' as const, label: 'Template', prefix: 'TPL' },
  { value: 'announcement' as const, label: 'System Announcement', prefix: 'ANN' },
  { value: 'rubric' as const, label: 'AI Evaluation Rubric', prefix: 'RUB' },
];

export const TEMPLATE_CATEGORIES = [
  { value: 'offer_letters' as const, label: 'Offer Letters' },
  { value: 'employment_contracts' as const, label: 'Employment Contracts' },
  { value: 'consulting_advisory' as const, label: 'Consulting & Advisory' },
  { value: 'internship_trainee' as const, label: 'Internship & Trainee' },
  { value: 'confidentiality_nda' as const, label: 'Confidentiality & NDA' },
  { value: 'contractor_freelance' as const, label: 'Contractor & Freelance' },
];

export const TEMPLATE_STATUSES = [
  { value: 'draft' as const, label: 'Draft' },
  { value: 'under_review' as const, label: 'Under Review' },
  { value: 'published' as const, label: 'Published' },
  { value: 'archived' as const, label: 'Archived' },
];

export const TEMPLATE_AUDIENCES = [
  { value: 'startup' as const, label: 'Startups' },
  { value: 'employer' as const, label: 'Employers' },
  { value: 'investor' as const, label: 'Investors' },
  { value: 'jobseeker' as const, label: 'Job Seekers' },
  { value: 'mentor' as const, label: 'Mentors' },
];

const CONTENT_MOVES: Record<ContentStatus, ContentStatus[]> = {
  draft: ['under_review', 'published', 'archived'],
  under_review: ['draft', 'published', 'archived'],
  published: ['under_review', 'archived'],
  archived: [],
};

const CONTENT_MANAGER_STATUSES: ContentStatus[] = ['published', 'archived'];

const findLabel = (list: ReadonlyArray<{ value: string; label: string }>, v: string | null | undefined) =>
  list.find((x) => x.value === v)?.label;

export const contentTypeLabel = (t: string) => findLabel(CONTENT_TYPES, t) ?? t;
export const categoryLabel = (c: string | null | undefined) =>
  c ? findLabel(TEMPLATE_CATEGORIES, c) ?? c : '—';
export const contentStatusLabel = (s: string) => findLabel(TEMPLATE_STATUSES, s) ?? s;

export function audiencesLabel(list: string[] | null | undefined): string {
  if (!list?.length) return '—';
  if (list.length === TEMPLATE_AUDIENCES.length) return 'All Roles';
  return list.map((a) => findLabel(TEMPLATE_AUDIENCES, a) ?? a).join(' & ');
}

export function contentStatusChoices(current: ContentStatus | null, isManager: boolean) {
  const values: ContentStatus[] = current
    ? [current, ...(CONTENT_MOVES[current] ?? [])]
    : ['draft', 'under_review'];
  return TEMPLATE_STATUSES.filter(
    (s) =>
      values.includes(s.value) &&
      (isManager || s.value === current || !CONTENT_MANAGER_STATUSES.includes(s.value))
  );
}

export function formFromItem(
  item: Partial<ContentItem> | null | undefined,
  type: ContentType = 'template'
): ContentFormState {
  return {
    content_type: (item?.content_type ?? type) as ContentType,
    title: item?.title ?? '',
    description: item?.description ?? '',
    category: (item?.category ?? (type === 'template' ? 'offer_letters' : '')) as TemplateCategory | '',
    audiences: (item?.audiences ?? ['startup', 'employer']) as TemplateAudience[],
    tags: (item?.tags ?? []).join(', '),
    owner_id: item?.owner?.id ?? '',
    status: (item?.status ?? 'draft') as ContentStatus,
  };
}

export const tagList = (text: string): string[] =>
  text
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

export function changedItemFields(form: ContentFormState, item: ContentItem): Partial<ContentUpdateBody> {
  const out: Partial<ContentUpdateBody> = {};
  if (form.title.trim() !== item.title) out.title = form.title.trim();
  if ((form.description.trim() || null) !== (item.description || null)) {
    out.description = form.description.trim() || null;
  }
  if (item.content_type === 'template' && form.category !== item.category) {
    out.category = (form.category || null) as ContentUpdateBody['category'];
  }
  const sameList = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
  if (!sameList(form.audiences, item.audiences)) out.audiences = form.audiences;
  const tags = tagList(form.tags);
  if (tags.join('\u0000') !== item.tags.join('\u0000')) out.tags = tags;
  if (form.owner_id && form.owner_id !== (item.owner?.id ?? '')) out.owner_id = form.owner_id;
  if (form.status !== item.status) out.status = form.status;
  return out;
}

export function itemErrorsByField(fields: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, msg] of Object.entries(fields)) {
    const top = key.split('.')[0];
    if (!out[top]) out[top] = msg;
  }
  return out;
}

export async function createContent(
  form: ContentFormState,
  body: string,
  reason: string,
  { publish = false }: { publish?: boolean } = {}
): Promise<ContentItem> {
  const created = await api.admin.content.create({
    reason,
    content_type: form.content_type,
    title: form.title.trim(),
    description: form.description.trim() || null,
    category: form.content_type === 'template' ? (form.category || null) : null,
    audiences: form.audiences,
    tags: tagList(form.tags),
    owner_id: form.owner_id || null,
    status: publish ? 'under_review' : (form.status as ContentCreateBody['status']),
    body,
  });
  if (!publish) return created;
  try {
    return await api.admin.content.update(created.id, { reason, status: 'published' });
  } catch (err) {
    (err as Error & { createdId?: string }).createdId = created.id;
    throw err;
  }
}

const OWNER_LEVELS = ['support', 'manager', 'super_admin'];

export interface OwnerOption {
  value: string;
  label: string;
}

export function useOwnerOptions({
  admin,
  isManager,
  current,
}: {
  admin?: { id?: string; display_name?: string | null } | null;
  isManager: boolean;
  current?: { id: string; display_name: string } | null;
}): OwnerOption[] {
  type StaffItem = Awaited<ReturnType<typeof api.admin.listStaff>>['items'][number];
  const [staff, setStaff] = useState<StaffItem[] | null>(null);

  useEffect(() => {
    if (!isManager) return undefined;
    const controller = new AbortController();
    api.admin
      .listStaff({ limit: 100 }, controller.signal)
      .then((page) => setStaff(page.items))
      .catch(() => setStaff([]));
    return () => controller.abort();
  }, [isManager]);

  const options: OwnerOption[] = [];
  const add = (id: string | undefined, name: string | null | undefined) => {
    if (id && name && !options.some((o) => o.value === id)) {
      options.push({ value: id, label: name });
    }
  };
  if (current) add(current.id, current.display_name);
  if (admin?.id) add(admin.id, `${admin.display_name || 'You'} (you)`);
  for (const s of staff ?? []) {
    if (s.status === 'active' && OWNER_LEVELS.includes(s.permission_level)) {
      add(s.user_id, s.display_name);
    }
  }
  return options;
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

export function ContentFields({
  form,
  setForm,
  errors = {},
  disabled = false,
  version,
  statusOptions,
  ownerOptions,
  typeLabel = 'Template',
}: {
  form: ContentFormState;
  setForm: React.Dispatch<React.SetStateAction<ContentFormState>>;
  errors?: Record<string, string>;
  disabled?: boolean;
  version?: string | null;
  statusOptions: ReadonlyArray<{ value: string; label: string }>;
  ownerOptions: OwnerOption[];
  typeLabel?: string;
}) {
  const set =
    (key: keyof ContentFormState) =>
    (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
      setForm((f) => ({ ...f, [key]: e.target.value }));

  const toggleAudience = (value: TemplateAudience) =>
    setForm((f) => ({
      ...f,
      audiences: f.audiences.includes(value)
        ? f.audiences.filter((a) => a !== value)
        : [...f.audiences, value],
    }));

  const isTemplate = form.content_type === 'template';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 13 }}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <label htmlFor="content-title" style={{ fontWeight: 600 }}>
          {typeLabel} Title <span style={{ color: '#B42318' }}>*</span>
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
          style={inputStyle}
        />
        {errors.title && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.title}</span>}
      </div>

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        {isTemplate && (
          <div style={{ flex: '1 1 220px', display: 'flex', flexDirection: 'column', gap: 4 }}>
            <label htmlFor="content-category" style={{ fontWeight: 600 }}>
              Template Category <span style={{ color: '#B42318' }}>*</span>
            </label>
            <select
              id="content-category"
              value={form.category}
              onChange={set('category')}
              disabled={disabled}
              style={inputStyle}
            >
              {TEMPLATE_CATEGORIES.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
            {errors.category && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.category}</span>}
          </div>
        )}

        <fieldset style={{ flex: '1 1 240px', border: 'none', padding: 0, margin: 0 }}>
          <legend style={{ fontWeight: 600, marginBottom: 6 }}>
            Target Audience <span style={{ color: '#B42318' }}>*</span>
          </legend>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 14px', minHeight: 40, alignItems: 'center' }}>
            {TEMPLATE_AUDIENCES.map((a) => (
              <label key={a.value} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer' }}>
                <input
                  type="checkbox"
                  checked={form.audiences.includes(a.value)}
                  onChange={() => toggleAudience(a.value)}
                  disabled={disabled}
                />
                <span>{a.label}</span>
              </label>
            ))}
          </div>
          {errors.audiences && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.audiences}</span>}
        </fieldset>
      </div>

      <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 160px', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor="content-version" style={{ fontWeight: 600 }}>
            Version Code
          </label>
          <input
            id="content-version"
            type="text"
            value={version || 'v1 (set on save)'}
            readOnly
            disabled
            title="The server numbers versions; saving a new body adds the next one."
            style={{ ...inputStyle, fontFamily: 'monospace' }}
          />
        </div>

        <div style={{ flex: '1 1 160px', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor="content-status" style={{ fontWeight: 600 }}>
            Status
          </label>
          <select
            id="content-status"
            value={form.status}
            onChange={set('status')}
            disabled={disabled}
            style={inputStyle}
          >
            {statusOptions.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          {errors.status && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.status}</span>}
        </div>

        <div style={{ flex: '1 1 180px', display: 'flex', flexDirection: 'column', gap: 4 }}>
          <label htmlFor="content-owner" style={{ fontWeight: 600 }}>
            Author / Owner
          </label>
          <select
            id="content-owner"
            value={form.owner_id}
            onChange={set('owner_id')}
            disabled={disabled}
            style={inputStyle}
          >
            {!form.owner_id && <option value="">You (default)</option>}
            {ownerOptions.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
          {errors.owner_id && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.owner_id}</span>}
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <label htmlFor="content-description" style={{ fontWeight: 600 }}>
          Summary Description
        </label>
        <textarea
          id="content-description"
          rows={2}
          value={form.description}
          onChange={set('description')}
          disabled={disabled}
          aria-invalid={Boolean(errors.description)}
          placeholder="Short description highlighting the legal context and intended use-case…"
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

      <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
        <label htmlFor="content-tags" style={{ fontWeight: 600 }}>
          Tags &amp; Search Keywords (comma-separated)
        </label>
        <input
          id="content-tags"
          type="text"
          value={form.tags}
          onChange={set('tags')}
          disabled={disabled}
          aria-invalid={Boolean(errors.tags)}
          placeholder="e.g. Executive, ESOP, Founder Stage, Offer Letter"
          style={inputStyle}
        />
        {errors.tags && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.tags}</span>}
      </div>
    </div>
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

export function BodyEditor({
  body,
  setBody,
  error,
  disabled = false,
  rows = 16,
}: {
  body: string;
  setBody: (next: string) => void;
  error?: string;
  disabled?: boolean;
  rows?: number;
}) {
  const [tab, setTab] = useState<'editor' | 'preview'>('editor');

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      {!disabled && (
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 6,
            padding: 10,
            borderRadius: 'var(--fm-r-md)',
            border: '1px solid var(--fm-border)',
            background: 'var(--fm-bg)',
          }}
        >
          <span style={{ fontSize: 11, fontWeight: 700, color: 'var(--fm-muted)', display: 'inline-flex', alignItems: 'center', gap: 4, marginRight: 4 }}>
            <Icon name="readiness" size={13} />
            Quick Tokens:
          </span>
          {TOKENS.map((tok) => (
            <Button key={tok} variant="sm" onClick={() => setBody(`${body} ${tok} `)}>
              <span style={{ fontFamily: 'monospace', fontSize: 11 }}>{tok}</span>
            </Button>
          ))}
        </div>
      )}

      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
        <FilterChips
          ariaLabel="Editor view"
          value={tab}
          onChange={(v) => setTab(v as 'editor' | 'preview')}
          options={[
            { value: 'editor', label: 'Markdown Editor' },
            { value: 'preview', label: 'Document Preview' },
          ]}
        />
        <span style={{ fontSize: 12, fontFamily: 'monospace', color: 'var(--fm-muted)' }}>
          {body.length} characters
        </span>
      </div>

      {tab === 'editor' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <textarea
            rows={rows}
            value={body}
            onChange={(e) => setBody(e.target.value)}
            readOnly={disabled}
            aria-label="Document body"
            aria-invalid={Boolean(error)}
            placeholder="Write the document in Markdown or legal text formatting…"
            style={{
              width: '100%',
              padding: 12,
              borderRadius: 'var(--fm-r-sm)',
              border: '1px solid var(--fm-border)',
              background: 'var(--fm-surface)',
              fontFamily: 'monospace',
              fontSize: 12,
              lineHeight: 1.6,
              resize: 'vertical',
            }}
          />
          {error && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{error}</span>}
          <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
            Supports Markdown headers (###), bold, bullet lists, and double curly bracket tokens.
          </div>
        </div>
      ) : (
        <div
          style={{
            padding: 16,
            borderRadius: 'var(--fm-r-md)',
            border: '1px solid var(--fm-border)',
            background: 'var(--fm-surface)',
            minHeight: 280,
            fontFamily: 'monospace',
            fontSize: 12,
            whiteSpace: 'pre-wrap',
            lineHeight: 1.6,
          }}
        >
          {body || <span style={{ color: 'var(--fm-muted)', fontStyle: 'italic' }}>No document text entered yet.</span>}
        </div>
      )}
    </div>
  );
}
