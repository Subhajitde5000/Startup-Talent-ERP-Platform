'use client';

import React from 'react';
import { AlertTriangle } from 'lucide-react';

/**
 * The amber notice on a post that is under review (flagged by the scan or a
 * report, 10g) or that moderators hid / removed (10h). Hidden and removed
 * posts are only shown to their author and space staff, with the
 * moderator's note (`moderation_note`). Renders nothing otherwise.
 */
export default function ModerationStatusChip({ post, className = '' }) {
  const { status } = post;
  if (status !== 'flagged' && status !== 'hidden' && status !== 'removed') return null;
  const text =
    status === 'flagged'
      ? 'Under Trust & Safety review.'
      : `${status === 'hidden' ? 'Hidden' : 'Removed'} by moderators${
          post.moderation_note ? `: ${post.moderation_note}` : '.'
        }`;
  return (
    <div
      className={`inline-flex items-center gap-1.5 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800 ${className}`}
    >
      <AlertTriangle size={12} className="shrink-0 text-amber-600" />
      <span>{text}</span>
    </div>
  );
}
