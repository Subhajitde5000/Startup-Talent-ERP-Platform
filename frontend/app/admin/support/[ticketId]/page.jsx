'use client';

/**
 * Step 15h: one support ticket with its full thread (internal notes
 * included), the context sidebar and the audit timeline. Support staff and
 * above reply, add notes, change status / priority / category and take or
 * release the ticket; handing it to someone else is a manager action and
 * is left to the API (403 below manager).
 */
import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  MessageCircle,
  User,
  Send,
  CheckCircle2,
  Tag,
  History,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { Card, Btn, StatChip, toast } from '@/components/admin-ui';
import { ErrorBlock, FieldError, LoadingBlock, fieldErrorsFrom } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import ReasonDialog, { ActionToast } from '../../users/reason-dialog';
import { fmtDateTime } from '../../users/format';
import {
  MACROS,
  PRIORITIES,
  STATUS_CHOICES,
  channelLabel,
  priorityTone,
  roleText,
  slaClass,
  slaDue,
  slaLabel,
  statusLabel,
} from '../format';
import Pill from '../pill';

const DONE = ['resolved', 'closed'];

export default function TicketDetailPage({ params }) {
  return (
    <RoleGuard adminLevel="support">
      <TicketDetail ticketId={params?.ticketId} />
    </RoleGuard>
  );
}

function TicketDetail({ ticketId }) {
  const { admin } = useAdminAuth();
  const [ticket, setTicket] = useState(null);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [categories, setCategories] = useState([]);

  const [replyText, setReplyText] = useState('');
  const [replyErrors, setReplyErrors] = useState({});
  const [internalNote, setInternalNote] = useState('');
  const [noteErrors, setNoteErrors] = useState({});
  const [sending, setSending] = useState(null); // 'reply' | 'note'
  const [actionError, setActionError] = useState('');
  const [dialog, setDialog] = useState(null); // 'resolve' | 'status' | 'priority' | 'category' | 'take' | 'release'

  useEffect(() => {
    if (!ticketId) return undefined;
    const controller = new AbortController();
    setError('');
    api.admin.support
      .get(ticketId, controller.signal)
      .then(setTicket)
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setError(err?.status === 404 ? 'This ticket does not exist.' : err?.message || 'Could not load this ticket.');
        }
      });
    return () => controller.abort();
  }, [ticketId, reloadKey]);

  useEffect(() => {
    const controller = new AbortController();
    api.admin.support
      .categories(controller.signal)
      .then((res) => setCategories(res.items))
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  const post = async (kind) => {
    const text = (kind === 'note' ? internalNote : replyText).trim();
    const setErrs = kind === 'note' ? setNoteErrors : setReplyErrors;
    if (!text) {
      setErrs({ body: kind === 'note' ? 'Write a note first.' : 'Write a reply first.' });
      return;
    }
    setSending(kind);
    setErrs({});
    setActionError('');
    try {
      const next = await api.admin.support.message(ticket.id, { body: text, internal: kind === 'note' });
      setTicket(next);
      if (kind === 'note') {
        setInternalNote('');
        toast('Internal note added');
      } else {
        setReplyText('');
        toast(`Reply sent to ${next.requester?.display_name || 'the requester'}`);
      }
    } catch (err) {
      const fields = fieldErrorsFrom(err);
      setErrs(fields);
      if (!fields.body) setActionError(err?.message || 'The message could not be saved.');
    } finally {
      setSending(null);
    }
  };

  const submitDialog = async ({ reason, choice }) => {
    const body = { reason };
    if (dialog === 'resolve') body.status = 'resolved';
    if (dialog === 'status') body.status = choice;
    if (dialog === 'priority') body.priority = choice;
    if (dialog === 'category') body.category_id = choice;
    if (dialog === 'take') body.assignee_id = admin?.id;
    if (dialog === 'release') body.assignee_id = null;
    const next = await api.admin.support.update(ticket.id, body);
    setTicket(next);
    setDialog(null);
    toast(
      dialog === 'take'
        ? `${next.ticket_number} is now assigned to you`
        : dialog === 'release'
          ? `${next.ticket_number} released to the queue`
          : `${next.ticket_number} updated`,
    );
  };

  if (error) {
    return (
      <AdminShell active="Support">
        <BackLink />
        <ErrorBlock title="Could not load this ticket" message={error} onRetry={reload} />
      </AdminShell>
    );
  }
  if (!ticket) {
    return (
      <AdminShell active="Support">
        <BackLink />
        <LoadingBlock label="Loading ticket" />
      </AdminShell>
    );
  }

  const requesterName = ticket.requester?.display_name || 'Deleted user';
  const done = DONE.includes(ticket.status);
  const closed = ticket.status === 'closed';
  const mine = ticket.assigned_to?.id && ticket.assigned_to.id === admin?.id;

  const dialogProps = {
    resolve: {
      title: `Resolve ${ticket.ticket_number}`,
      description: 'The requester can still reply, which reopens the ticket. The reason is recorded in the audit log.',
      confirmLabel: 'Resolve ticket',
    },
    status: {
      title: `Change status of ${ticket.ticket_number}`,
      confirmLabel: 'Change status',
      choices: STATUS_CHOICES.filter((s) => s !== ticket.status).map((s) => ({ value: s, label: statusLabel(s) })),
      choiceLabel: 'New status',
      choiceField: 'status',
      description: 'Closed is final: a closed ticket can no longer be replied to or changed.',
    },
    priority: {
      title: `Change priority of ${ticket.ticket_number}`,
      confirmLabel: 'Change priority',
      choices: PRIORITIES.filter((p) => p !== ticket.priority).map((p) => ({ value: p, label: p[0].toUpperCase() + p.slice(1) })),
      choiceLabel: 'New priority',
      choiceField: 'priority',
      description: 'The first-response target moves with the priority.',
    },
    category: {
      title: `Re-categorise ${ticket.ticket_number}`,
      confirmLabel: 'Change category',
      choices: categories.filter((c) => c.id !== ticket.category?.id).map((c) => ({ value: c.id, label: c.label })),
      choiceLabel: 'New category',
      choiceField: 'category_id',
    },
    take: {
      title: `Take ${ticket.ticket_number}`,
      description: ticket.assigned_to
        ? `It is assigned to ${ticket.assigned_to.display_name}. Taking over a colleague’s ticket needs the manager level.`
        : 'The ticket is assigned to you.',
      confirmLabel: 'Assign to me',
    },
    release: {
      title: `Release ${ticket.ticket_number}`,
      description: 'The ticket goes back to the unassigned queue.',
      confirmLabel: 'Release ticket',
    },
  };

  return (
    <AdminShell active="Support">
      <ActionToast />
      <BackLink current={ticket.ticket_number} />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 border-b border-[#E5E1D8] pb-5">
        <div className="flex items-start gap-3">
          <Link
            href="/admin/support"
            className="p-2 rounded-lg border border-[#E5E1D8] bg-white text-[#4A5568] hover:text-[#0F1B2D] transition shrink-0 mt-1"
            title="Back to Support Desk"
          >
            <ArrowLeft size={16} />
          </Link>
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="font-mono text-xs font-bold text-[#B8955A]">{ticket.ticket_number}</span>
              <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                done ? 'bg-[#E7F3EC] text-[#286749]' : 'bg-[#FDF3E0] text-[#9A6210]'
              }`}>
                {statusLabel(ticket.status)}
              </span>
              <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-slate-100 text-slate-700 capitalize">
                {ticket.category?.label || 'Uncategorised'}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">
              {ticket.subject}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {!done && (
            <Btn icon={CheckCircle2} onClick={() => setDialog('resolve')}>
              Resolve Ticket
            </Btn>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Main Conversation Thread (2 cols) */}
        <div className="lg:col-span-2 space-y-4">
          <Card title="Customer Conversation Thread" titleIcon={MessageCircle}>
            <div className="space-y-4">
              {ticket.messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`p-4 rounded-xl border text-xs leading-relaxed ${
                    msg.internal
                      ? 'border-dashed border-amber-300 bg-amber-50/60 ml-4 sm:ml-8'
                      : msg.from_staff
                        ? 'border-[#B8955A]/30 bg-[#FAF8F4] ml-4 sm:ml-8'
                        : 'border-[#E5E1D8] bg-white mr-4 sm:mr-8'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <div className="flex items-center gap-2">
                      <span className="font-bold text-[#0F1B2D]">
                        {msg.from_staff ? msg.author?.display_name || 'Staff' : requesterName}
                      </span>
                      <span className="text-[10px] px-1.5 py-0.2 rounded bg-white border border-[#E5E1D8] text-[#4A5568] capitalize">
                        {msg.internal ? 'Internal note' : msg.from_staff ? 'Platform staff' : roleText(ticket.requester?.role)}
                      </span>
                    </div>
                    <span className="text-[11px] text-[#A0A7B4]">{fmtDateTime(msg.created_at)}</span>
                  </div>
                  <p className="text-[#0F1B2D] whitespace-pre-wrap">{msg.body}</p>
                </div>
              ))}

              {/* Reply Box */}
              {closed ? (
                <p className="pt-4 border-t border-[#E5E1D8] text-xs text-[#718096]">
                  This ticket is closed. Closed tickets cannot be replied to.
                </p>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    post('reply');
                  }}
                  className="pt-4 border-t border-[#E5E1D8] space-y-3"
                >
                  <label htmlFor="ticket-reply" className="block text-xs font-semibold text-[#0F1B2D]">
                    Send Public Staff Response
                  </label>
                  <textarea
                    id="ticket-reply"
                    rows={3}
                    maxLength={5000}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    aria-invalid={Boolean(replyErrors.body)}
                    placeholder={`Type your response to ${requesterName}...`}
                    className="w-full p-3 rounded-xl border border-[#E5E1D8] bg-white text-xs text-[#0F1B2D] focus:outline-none focus:border-[#B8955A]"
                  />
                  <FieldError>{replyErrors.body}</FieldError>
                  <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {MACROS.map((m) => (
                        <button
                          key={m.key}
                          type="button"
                          onClick={() => setReplyText(m.body)}
                          className="text-[11px] text-[#4A5568] hover:text-[#0F1B2D] bg-[#FAF8F4] border border-[#E5E1D8] px-2 py-1 rounded"
                        >
                          + Macro: {m.label}
                        </button>
                      ))}
                    </div>
                    <Btn type="submit" icon={Send} disabled={sending === 'reply'}>
                      {sending === 'reply' ? 'Sending…' : 'Send Reply'}
                    </Btn>
                  </div>
                </form>
              )}
              {actionError && <p role="alert" className="text-[11px] text-rose-700">{actionError}</p>}
            </div>
          </Card>
        </div>

        {/* Sidebar Context */}
        <div className="space-y-4 text-xs">
          <Card title="Requester & Ticket Context" titleIcon={User}>
            <div className="space-y-2.5">
              <Row label="Requester">
                <span className="font-semibold text-[#0F1B2D]">{requesterName}</span>
                {ticket.requester?.verified && <span className="ml-1"><StatChip status="verified" /></span>}
              </Row>
              {ticket.requester?.email && (
                <Row label="Email"><span className="font-medium text-[#0F1B2D] break-all">{ticket.requester.email}</span></Row>
              )}
              <Row label="Role / Type"><span className="font-medium text-[#0F1B2D] capitalize">{roleText(ticket.requester?.role)}</span></Row>
              {ticket.requester?.organization_name && (
                <Row label="Organization"><span className="font-medium text-[#0F1B2D]">{ticket.requester.organization_name}</span></Row>
              )}
              <Row label="Channel"><span className="font-medium text-[#0F1B2D]">{channelLabel(ticket.channel)}</span></Row>
              <Row label="Status">
                <span className="font-medium text-[#0F1B2D]">{statusLabel(ticket.status)}</span>
                {!closed && <ChangeLink onClick={() => setDialog('status')} />}
              </Row>
              <Row label="Category">
                <span className="font-medium text-[#0F1B2D]">{ticket.category?.label || 'Uncategorised'}</span>
                {!closed && categories.length > 0 && <ChangeLink onClick={() => setDialog('category')} />}
              </Row>
              <Row label="Priority">
                <Pill tone={priorityTone(ticket.priority)}>{ticket.priority}</Pill>
                {!closed && <ChangeLink onClick={() => setDialog('priority')} />}
              </Row>
              <Row label="Assigned Specialist">
                <span className="font-medium text-[#0F1B2D]">{ticket.assigned_to?.display_name || 'Unassigned'}</span>
                {!closed && !mine && <ChangeLink label="Take" onClick={() => setDialog('take')} />}
                {!closed && mine && <ChangeLink label="Release" onClick={() => setDialog('release')} />}
              </Row>
              <Row label="SLA Target" last>
                <span className={`font-bold ${slaClass(ticket.sla?.state)}`}>{slaLabel(ticket.sla?.state)}</span>
                {slaDue(ticket.sla) && <span className="ml-1 text-[11px] text-[#718096]">({slaDue(ticket.sla)})</span>}
              </Row>
            </div>
          </Card>

          {!closed && (
            <Card title="Internal Staff Note" titleIcon={Tag}>
              <div className="space-y-2">
                <label htmlFor="ticket-internal-note" className="sr-only">Internal note</label>
                <textarea
                  id="ticket-internal-note"
                  rows={3}
                  maxLength={5000}
                  value={internalNote}
                  onChange={(e) => setInternalNote(e.target.value)}
                  aria-invalid={Boolean(noteErrors.body)}
                  placeholder="Internal notes visible only to operations staff..."
                  className="w-full p-2.5 rounded-xl border border-[#E5E1D8] bg-white text-xs text-[#0F1B2D] focus:outline-none focus:border-[#B8955A]"
                />
                <FieldError>{noteErrors.body}</FieldError>
                <Btn small secondary onClick={() => post('note')} disabled={sending === 'note'}>
                  {sending === 'note' ? 'Saving…' : 'Save Note'}
                </Btn>
              </div>
            </Card>
          )}

          <Card title="Ticket Timeline" titleIcon={History}>
            {ticket.history.length === 0 ? (
              <p className="text-[#718096]">No staff actions yet.</p>
            ) : (
              <ul className="space-y-2.5">
                {ticket.history.map((h) => (
                  <li key={h.id} className="border-b border-[#E5E1D8]/60 pb-2 last:border-0">
                    <div className="flex justify-between gap-2">
                      <span className="font-medium text-[#0F1B2D]">{historyText(h)}</span>
                      <span className="text-[11px] text-[#A0A7B4] shrink-0">{fmtDateTime(h.created_at)}</span>
                    </div>
                    <span className="text-[11px] text-[#718096]">
                      {h.actor?.display_name || 'System'}
                      {h.reason ? ` — ${h.reason}` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>

      {dialog && (
        <ReasonDialog {...dialogProps[dialog]} onSubmit={submitDialog} onClose={() => setDialog(null)} />
      )}
    </AdminShell>
  );
}

function BackLink({ current }) {
  return (
    <div className="flex items-center gap-2 text-xs text-[#718096] mb-4">
      <Link href="/admin/support" className="hover:text-[#0F1B2D] transition flex items-center gap-1">
        <ArrowLeft size={13} />
        <span>Support Desk Queue</span>
      </Link>
      {current && (
        <>
          <span>/</span>
          <span className="font-mono text-[#0F1B2D] font-medium">{current}</span>
        </>
      )}
    </div>
  );
}

function Row({ label, last, children }) {
  return (
    <div className={`flex items-center justify-between gap-2 py-1.5 ${last ? '' : 'border-b border-[#E5E1D8]'}`}>
      <span className="text-[#4A5568] shrink-0">{label}</span>
      <span className="text-right">{children}</span>
    </div>
  );
}

function ChangeLink({ label = 'Change', onClick }) {
  return (
    <button type="button" onClick={onClick} className="ml-2 text-[11px] font-medium text-[#B8955A] hover:underline">
      {label}
    </button>
  );
}

/** "Status: open → resolved" style summary of one audit row. */
function historyText(h) {
  const before = h.before || {};
  const after = h.after || {};
  const changed = Object.keys(after).filter(
    (k) => k !== 'sla_target_at' && JSON.stringify(after[k]) !== JSON.stringify(before[k]),
  );
  const name = String(h.action || '').split('.').pop().replace(/_/g, ' ');
  if (!changed.length) return name ? name[0].toUpperCase() + name.slice(1) : 'Updated';
  return changed
    .slice(0, 2)
    .map((k) => `${k.replace(/_id$/, '').replace(/_to$/, '').replace(/_/g, ' ')}: ${fmtVal(before[k])} → ${fmtVal(after[k])}`)
    .join(' · ');
}

function fmtVal(v) {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v)) return v.slice(0, 8);
  return String(v).replace(/_/g, ' ');
}
