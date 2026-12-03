/**
 * Step 15n: create / update calls shared by the three opportunity pages.
 *
 * A listing is created as draft or under review (the API rule). When a
 * manager picks "Active" on create, the listing is created as a draft and
 * then published with the same reason: two audit rows, which is what
 * happened. If publishing fails, the draft still exists, so the error
 * carries `createdId` for the caller to send the admin to it.
 */
import { api } from '@/lib/api/client';
import { changedFields, createBody } from './opportunities-data';

export async function createOpportunity(form, reason) {
  const publish = form.status === 'active';
  const created = await api.admin.opportunities.create({
    reason,
    ...createBody(form),
    status: publish ? 'draft' : form.status,
  });
  if (!publish) return created;
  try {
    return await api.admin.opportunities.update(created.id, { reason, status: 'active' });
  } catch (err) {
    err.createdId = created.id;
    throw err;
  }
}

/** PATCH only what changed; resolves to null when nothing did. */
export async function updateOpportunity(original, form, reason) {
  const body = changedFields(form, original);
  if (!Object.keys(body).length) return null;
  return api.admin.opportunities.update(original.id, { reason, ...body });
}
