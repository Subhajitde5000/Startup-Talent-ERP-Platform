/**
 * Save helpers for the content editor (Step 15p). Creation only allows
 * draft / under review, so a manager's "Publish" is create + PATCH status,
 * both with the same reason. If the second call fails the item exists as a
 * draft: the error carries `createdId` so the page can open it.
 */
import { api } from '@/lib/api/client';
import { tagList } from './templates-data';

export async function createContent(form, body, reason, { publish = false } = {}) {
  const created = await api.admin.content.create({
    reason,
    content_type: form.content_type,
    title: form.title.trim(),
    description: form.description.trim() || null,
    category: form.content_type === 'template' ? form.category : null,
    audiences: form.audiences,
    tags: tagList(form.tags),
    owner_id: form.owner_id || null,
    status: publish ? 'under_review' : form.status,
    body,
  });
  if (!publish) return created;
  try {
    return await api.admin.content.update(created.id, { reason, status: 'published' });
  } catch (err) {
    err.createdId = created.id;
    throw err;
  }
}
