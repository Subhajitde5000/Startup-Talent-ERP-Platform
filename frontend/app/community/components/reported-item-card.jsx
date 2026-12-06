'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, Check, Trash2, CheckCircle2 } from 'lucide-react';
import { FieldError, fieldErrorsFrom } from '@/components/async-state';
import { ROLE_LABEL, authorInitials, authorName, errorMessage, reportedSummary, timeAgo } from '../community-config';
import ModeratorMenu from './moderator-menu';

/**
 * One reported or auto-flagged post / comment (Step 10h), in the old post
 * card's frame. `mode="space"`: a space moderator's Reported tab (no
 * reporters, no report texts). `mode="admin"`: the admin Flagged Queue, with
 * Dismiss / Remove resolving the item's moderation cases (15e).
 */
export default function ReportedItemCard({
  item,
  mode,
  menuActions = [],
  onMenuAction,
  onOpen,
  canTriage = false,
  canEnforce = false,
  onDismiss,
  onRemove,
}) {
  const isAdmin = mode === 'admin';
  const [decision, setDecision] = useState(null); // 'dismiss' | 'remove'
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const isOpen = item.status !== 'removed';

  const submitDecision = async (e) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      await (decision === 'remove' ? onRemove(item, reason.trim()) : onDismiss(item, reason.trim()));
      setDecision(null);
      setReason('');
    } catch (err) {
      const fields = fieldErrorsFrom(err);
      setError(fields.reason || errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  const reportsLabel =
    item.report_count > 0
      ? `${item.report_count} ${item.report_count === 1 ? 'report' : 'reports'}`
      : 'Auto-flagged';

  return (
    <article
      className={`rounded-xl border bg-white p-4 sm:p-5 shadow-xs transition hover:border-[#CBD5E1] ${
        item.status === 'flagged' ? 'border-amber-300 ring-1 ring-amber-200' : 'border-[#E5E1D8]'
      }`}
    >
      {/* Moderation Alert Banner */}
      <div className="mb-3.5">
        {isAdmin ? (
          <div className="rounded-lg border border-red-200 bg-red-50/90 p-3 text-xs text-red-900">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-bold">
                <AlertTriangle size={14} className="shrink-0 text-red-600" />
                Flagged: {reportedSummary(item)}
              </span>
              <span className="shrink-0 text-[10px] text-red-700">{reportsLabel}</span>
            </div>
            {decision ? (
              <form onSubmit={submitDecision} className="mt-2 space-y-1.5 border-t border-red-200/60 pt-2">
                <label className="block text-[11px] font-semibold">
                  {decision === 'remove'
                    ? 'Why remove it? (audit log; the author sees the standard removal notice)'
                    : 'Why dismiss? (audit log; closes every open case on this item)'}
                </label>
                <textarea
                  rows={2}
                  autoFocus
                  maxLength={500}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full rounded border border-red-200 bg-white p-2 text-xs text-[#0F1B2D] focus:border-red-400 focus:outline-none"
                />
                <FieldError>{error}</FieldError>
                <div className="flex items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDecision(null);
                      setError('');
                    }}
                    className="rounded border border-red-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0F1B2D] hover:bg-red-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className={`rounded px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50 ${
                      decision === 'remove'
                        ? 'bg-red-600 text-white hover:bg-red-700'
                        : 'border border-red-300 bg-white text-[#0F1B2D] hover:bg-red-50'
                    }`}
                  >
                    {busy ? 'Saving…' : decision === 'remove' ? 'Remove' : 'Dismiss'}
                  </button>
                </div>
              </form>
            ) : (
              (canTriage || canEnforce) &&
              isOpen && (
                <div className="mt-2 flex items-center justify-end gap-2 border-t border-red-200/60 pt-2">
                  {!canEnforce && (
                    <span className="mr-auto text-[10px] text-red-700">Removing needs a manager.</span>
                  )}
                  <button
                    type="button"
                    disabled={!canTriage}
                    onClick={() => setDecision('dismiss')}
                    className="flex items-center gap-1 rounded border border-red-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0F1B2D] hover:bg-red-50 transition disabled:opacity-40"
                  >
                    <Check size={12} className="text-emerald-600" />
                    Dismiss
                  </button>
                  <button
                    type="button"
                    disabled={!canEnforce}
                    title={canEnforce ? undefined : 'Removing content needs a manager'}
                    onClick={() => setDecision('remove')}
                    className="flex items-center gap-1 rounded bg-red-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-red-700 transition disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    <Trash2 size={12} />
                    Remove
                  </button>
                </div>
              )
            )}
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-2.5 py-1 text-[11px] font-semibold text-amber-800">
            <span className="flex items-center gap-1.5">
              <AlertTriangle size={12} className="shrink-0 text-amber-600" />
              <span>Reported: {reportedSummary(item)}</span>
            </span>
            <span className="shrink-0 font-normal">{reportsLabel}</span>
          </div>
        )}
      </div>

      {/* Top Header: Author + Meta */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#0F1B2D] font-serif font-bold text-white text-xs shadow-xs">
            {authorInitials(item.author)}
          </div>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="text-xs font-bold text-[#0F1B2D]">{authorName(item.author)}</span>
              {item.author?.verified && <CheckCircle2 size={12} className="text-[#B8955A]" />}
              {item.author && (
                <span className="rounded bg-[#FAF8F4] px-1.5 py-0.2 text-[9px] font-semibold text-[#5A6E85] border border-[#E5E1D8]">
                  {ROLE_LABEL[item.author.role] || item.author.role}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5 text-[10px] text-[#7B8CA3]">
              <span>Flagged {timeAgo(item.first_flagged_at)}</span>
              <span>•</span>
              <span className="text-[#B8955A] font-medium">#{item.space.name}</span>
            </div>
          </div>
        </div>

        <span className="shrink-0 rounded-full bg-[#FAF8F4] px-2 py-0.5 text-[10px] font-semibold text-[#0F1B2D] border border-[#E5E1D8]">
          {item.target_type === 'post' ? 'Post' : 'Comment'}
          {item.status !== 'flagged' && item.status !== 'published' && ` • ${item.status === 'hidden' ? 'Hidden' : 'Removed'}`}
        </span>
      </div>

      {/* Title & Preview */}
      <div className="mt-2.5">
        {isAdmin && item.case_ids.length > 0 ? (
          <Link
            href={`/admin/moderation/${item.case_ids[0]}`}
            className="font-serif text-sm sm:text-base font-bold text-[#0F1B2D] hover:text-[#B8955A] transition leading-snug"
          >
            {item.target_type === 'comment' ? `Comment on: ${item.title}` : item.title}
          </Link>
        ) : (
          <h2
            onClick={onOpen ? () => onOpen(item) : undefined}
            className={`font-serif text-sm sm:text-base font-bold text-[#0F1B2D] leading-snug ${
              onOpen ? 'cursor-pointer hover:text-[#B8955A] transition' : ''
            }`}
          >
            {item.target_type === 'comment' ? `Comment on: ${item.title}` : item.title}
          </h2>
        )}
        {item.preview && (
          <p className="mt-1.5 text-xs leading-relaxed text-[#4A5568] line-clamp-3 whitespace-pre-line">{item.preview}</p>
        )}
      </div>

      {/* Action Bar */}
      {menuActions.length > 0 && (
        <div className="mt-3 flex items-center justify-between border-t border-[#F2EFE9] pt-2.5 text-xs text-[#5A6E85]">
          <span className="text-[11px]">Last activity {timeAgo(item.last_activity_at)}</span>
          <ModeratorMenu actions={menuActions} onAction={(key, text) => onMenuAction(item, key, text)} />
        </div>
      )}
    </article>
  );
}
