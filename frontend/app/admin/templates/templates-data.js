/**
 * Labels and form helpers for content items (Step 15p): templates,
 * announcements and rubrics from /admin/content. Shared by /admin/templates*
 * and /admin/content. The old demo templates now live in the dev seed
 * (backend/scripts/seed_dev.py, seed_step15p).
 */

export const CONTENT_TYPES = [
  { value: 'template', label: 'Template', prefix: 'TPL' },
  { value: 'announcement', label: 'System Announcement', prefix: 'ANN' },
  { value: 'rubric', label: 'AI Evaluation Rubric', prefix: 'RUB' },
];

export const TEMPLATE_CATEGORIES = [
  { value: 'offer_letters', label: 'Offer Letters' },
  { value: 'employment_contracts', label: 'Employment Contracts' },
  { value: 'consulting_advisory', label: 'Consulting & Advisory' },
  { value: 'internship_trainee', label: 'Internship & Trainee' },
  { value: 'confidentiality_nda', label: 'Confidentiality & NDA' },
  { value: 'contractor_freelance', label: 'Contractor & Freelance' },
];

export const TEMPLATE_STATUSES = [
  { value: 'draft', label: 'Draft' },
  { value: 'under_review', label: 'Under Review' },
  { value: 'published', label: 'Published' },
  { value: 'archived', label: 'Archived' },
];

export const TEMPLATE_AUDIENCES = [
  { value: 'startup', label: 'Startups' },
  { value: 'employer', label: 'Employers' },
  { value: 'investor', label: 'Investors' },
  { value: 'jobseeker', label: 'Job Seekers' },
  { value: 'mentor', label: 'Mentors' },
];

/** Allowed status moves (mirrors content_service._MOVES). */
export const CONTENT_MOVES = {
  draft: ['under_review', 'published', 'archived'],
  under_review: ['draft', 'published', 'archived'],
  published: ['under_review', 'archived'],
  archived: [],
};
/** Statuses only managers may set (content.publish). */
export const CONTENT_MANAGER_STATUSES = ['published', 'archived'];

const find = (list, v) => list.find((x) => x.value === v)?.label;
export const contentTypeLabel = (t) => find(CONTENT_TYPES, t) ?? t;
export const categoryLabel = (c) => (c ? find(TEMPLATE_CATEGORIES, c) ?? c : '—');
export const contentStatusLabel = (s) => find(TEMPLATE_STATUSES, s) ?? s;
export function audiencesLabel(list) {
  if (!list?.length) return '—';
  if (list.length === TEMPLATE_AUDIENCES.length) return 'All Roles';
  return list.map((a) => find(TEMPLATE_AUDIENCES, a) ?? a).join(' & ');
}

/** Status options for the editor: the current one plus allowed moves, manager-only ones only for managers. */
export function contentStatusChoices(current, isManager) {
  const values = current ? [current, ...CONTENT_MOVES[current]] : ['draft', 'under_review'];
  return TEMPLATE_STATUSES.filter(
    (s) => values.includes(s.value) && (isManager || s.value === current || !CONTENT_MANAGER_STATUSES.includes(s.value)),
  );
}

/** Metadata form state from an item (or blank for a new one of `type`). */
export function formFromItem(item, type = 'template') {
  return {
    content_type: item?.content_type ?? type,
    title: item?.title ?? '',
    description: item?.description ?? '',
    category: item?.category ?? (type === 'template' ? 'offer_letters' : ''),
    audiences: item?.audiences ?? ['startup', 'employer'],
    tags: (item?.tags ?? []).join(', '),
    owner_id: item?.owner?.id ?? '',
    status: item?.status ?? 'draft',
  };
}

export const tagList = (text) =>
  text
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

/** PATCH body fields that differ from the item (no reason). */
export function changedItemFields(form, item) {
  const out = {};
  if (form.title.trim() !== item.title) out.title = form.title.trim();
  if ((form.description.trim() || null) !== (item.description || null)) out.description = form.description.trim() || null;
  if (item.content_type === 'template' && form.category !== item.category) out.category = form.category;
  const sameList = (a, b) => a.length === b.length && a.every((x) => b.includes(x));
  if (!sameList(form.audiences, item.audiences)) out.audiences = form.audiences;
  const tags = tagList(form.tags);
  if (tags.join('\u0000') !== item.tags.join('\u0000')) out.tags = tags;
  if (form.owner_id && form.owner_id !== (item.owner?.id ?? '')) out.owner_id = form.owner_id;
  if (form.status !== item.status) out.status = form.status;
  return out;
}

/** API field paths ("tags.0") mapped to form fields. */
export function itemErrorsByField(fields) {
  const out = {};
  for (const [key, msg] of Object.entries(fields)) {
    const top = key.split('.')[0];
    if (!out[top]) out[top] = msg;
  }
  return out;
}
