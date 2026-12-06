// community-actions.js - moderator actions shared by the feed card, the post
// page and the Reported tab (Step 10h). The server decides who may do what
// (`can_moderate` on a post, 403 otherwise) and returns the updated post or
// comment; nothing here guesses a result.
import { api } from '@/lib/api/client';

const HIDE_REASON = 'Reason (shown to the author)';

/** The "⋯" menu items for a post you moderate (pin / lock / hide or restore). */
export function postModeratorActions(post) {
  if (!post || !post.can_moderate) return [];
  const hidden = post.status === 'hidden';
  const out = [];
  if (!hidden && post.status !== 'removed') {
    out.push(
      post.pinned_at ? { key: 'unpin', label: 'Unpin' } : { key: 'pin', label: 'Pin to space' },
      post.locked_at ? { key: 'unlock', label: 'Unlock thread' } : { key: 'lock', label: 'Lock thread' },
      { key: 'hide', label: 'Hide post', reasonLabel: HIDE_REASON },
    );
  }
  // An admin hide cannot be undone here (409 ADMIN_HIDDEN, shown in the menu).
  if (hidden) out.push({ key: 'unhide', label: 'Restore post' });
  return out;
}

export const MODERATION_TOAST = {
  pin: 'Pinned to the space',
  unpin: 'Unpinned',
  lock: 'Thread locked',
  unlock: 'Thread unlocked',
  hide: 'Post hidden',
  unhide: 'Post restored',
};

/** Run a space moderator action on a post; resolves to the updated post. */
export function moderatePost(post, key, reason) {
  switch (key) {
    case 'pin':
      return api.community.pin(post.id);
    case 'unpin':
      return api.community.unpin(post.id);
    case 'lock':
      return api.community.lock(post.id);
    case 'unlock':
      return api.community.unlock(post.id);
    case 'hide':
      return api.community.hidePost(post.id, { reason });
    case 'unhide':
      return api.community.unhidePost(post.id);
    default:
      return Promise.reject(new Error(`Unknown action ${key}`));
  }
}

/** Hide / restore for a reported item in the Reported tab (post or comment). */
export function reportedItemActions(item) {
  if (item.status === 'hidden') return [{ key: 'unhide', label: 'Restore' }];
  if (item.status === 'removed') return [];
  return [{ key: 'hide', label: item.target_type === 'post' ? 'Hide post' : 'Hide comment', reasonLabel: HIDE_REASON }];
}

export function moderateReportedItem(item, key, reason) {
  const isPost = item.target_type === 'post';
  if (key === 'hide') {
    return isPost
      ? api.community.hidePost(item.target_id, { reason })
      : api.community.hideComment(item.target_id, { reason });
  }
  return isPost ? api.community.unhidePost(item.target_id) : api.community.unhideComment(item.target_id);
}
