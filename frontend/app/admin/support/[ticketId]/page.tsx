'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import RoleGuard from '@/components/role-guard';
import { useAdminAuth } from '@/lib/auth-context';
import { api, ApiError } from '@/lib/api/client';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { ReasonDrawer, type ReasonChoice, type ReasonSubmitValues } from '@/components/ui/ReasonDrawer';
import { fmtDateTime } from '../../users/format';
import { AdminSupportDetailSkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

type TicketDetail = Awaited<ReturnType<typeof api.admin.support.get>>;
type TicketHistoryItem = TicketDetail['history'][number];
type CategoryItem = Awaited<ReturnType<typeof api.admin.support.categories>>['items'][number];
type UpdateBody = Parameters<typeof api.admin.support.update>[1];

const DONE = ['resolved', 'closed'];
const STATUS_CHOICES = ['open', 'pending', 'on_hold', 'escalated', 'resolved', 'closed'] as const;
const PRIORITIES = ['urgent', 'high', 'normal', 'low'] as const;

const STATUS_LABEL: Record<string, string> = {
  new: 'New',
  open: 'Open',
  pending: 'Waiting for requester',
  on_hold: 'On hold',
  escalated: 'Escalated',
  resolved: 'Resolved',
  closed: 'Closed',
};

const SLA_LABEL: Record<string, string> = {
  on_track: 'On track',
  at_risk: 'At risk',
  breached: 'Breached',
  met: 'Met',
  paused: 'Paused',
};

const CHANNEL_LABEL: Record<string, string> = {
  in_app: 'In app',
  email: 'Email',
  phone: 'Phone',
  chat: 'Chat',
  social: 'Social',
};

const MACROS = [
  {
    key: 'more-info',
    label: 'Request more info',
    body: 'Thanks for reaching out. Could you share a few more details (the steps you took, what you expected and what happened) so we can look into this?',
  },
  {
    key: 'resolved',
    label: 'Confirm resolution',
    body: 'We have made the change on our side. Please check again and reply here if anything still looks wrong.',
  },
];

const statusLabel = (s: string | null | undefined) =>
  (s && STATUS_LABEL[s]) || (s ? String(s).replace(/_/g, ' ') : '—');
const slaLabel = (s: string | null | undefined) =>
  s ? SLA_LABEL[s] || String(s).replace(/_/g, ' ') : '—';
const channelLabel = (c: string | null | undefined) =>
  (c && CHANNEL_LABEL[c]) || (c ? String(c).replace(/_/g, ' ') : '—');
const roleText = (r: string | null | undefined) =>
  r === 'jobseeker' ? 'job seeker' : r || 'user';

function statusBadgeVariant(s: string): 'warn' | 'soft' | 'neutral' {
  if (s === 'escalated' || s === 'pending' || s === 'on_hold') return 'warn';
  if (s === 'new' || s === 'open' || s === 'resolved') return 'soft';
  return 'neutral';
}

function priorityBadgeVariant(p: string): 'warn' | 'neutral' {
  return p === 'urgent' || p === 'high' ? 'warn' : 'neutral';
}

function slaDue(sla: TicketDetail['sla'] | null | undefined): string {
  if (!sla?.target_at || sla.state === 'met' || sla.state === 'paused') return '';
  const mins = Math.round((new Date(sla.target_at).getTime() - Date.now()) / 60000);
  const abs = Math.abs(mins);
  const text = abs < 60 ? `${abs}m` : abs < 2880 ? `${Math.round(abs / 60)}h` : `${Math.round(abs / 1440)}d`;
  return mins >= 0 ? `${text} left` : `${text} over`;
}

function fieldErrorsFrom(err: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  const details = (err as { details?: unknown })?.details;
  if (Array.isArray(details)) {
    for (const d of details) {
      const item = d as { loc?: unknown[]; msg?: string };
      const key = item.loc?.[item.loc.length - 1];
      if (typeof key === 'string' && item.msg) out[key] = item.msg;
    }
  }
  return out;
}

function fmtVal(v: unknown): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'string' && /^[0-9a-f-]{36}$/.test(v)) return v.slice(0, 8);
  return String(v).replace(/_/g, ' ');
}

function historyText(h: TicketHistoryItem): string {
  const before = (h.before ?? {}) as Record<string, unknown>;
  const after = (h.after ?? {}) as Record<string, unknown>;
  const changed = Object.keys(after).filter(
    (k) => k !== 'sla_target_at' && JSON.stringify(after[k]) !== JSON.stringify(before[k])
  );
  const name = String(h.action || '').split('.').pop()?.replace(/_/g, ' ') ?? '';
  if (!changed.length) return name ? name[0].toUpperCase() + name.slice(1) : 'Updated';
  return changed
    .slice(0, 2)
    .map(
      (k) =>
        `${k.replace(/_id$/, '').replace(/_to$/, '').replace(/_/g, ' ')}: ${fmtVal(before[k])} → ${fmtVal(after[k])}`
    )
    .join(' · ');
}

type DialogMode = 'resolve' | 'status' | 'priority' | 'category' | 'take' | 'release' | null;

function TicketDetailView() {
  const params = useParams<{ ticketId: string }>();
  const ticketId = params?.ticketId ?? '';

  const adminAuth = useAdminAuth() as unknown as {
    admin?: { id?: string } | null;
  } | null;
  const admin = adminAuth?.admin;
  const { toast } = useToast();

  const [ticket, setTicket] = useState<TicketDetail | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [categories, setCategories] = useState<CategoryItem[]>([]);

  const [replyText, setReplyText] = useState('');
  const [replyErrors, setReplyErrors] = useState<Record<string, string>>({});
  const [internalNote, setInternalNote] = useState('');
  const [noteErrors, setNoteErrors] = useState<Record<string, string>>({});
  const [sending, setSending] = useState<'reply' | 'note' | null>(null);
  const [actionError, setActionError] = useState('');
  const [dialog, setDialog] = useState<DialogMode>(null);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    if (!ticketId) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setError('');
    api.admin.support
      .get(ticketId, controller.signal)
      .then(setTicket)
      .catch((err) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          const status = (err as { status?: number })?.status;
          setError(
            status === 404
              ? 'This ticket does not exist.'
              : err instanceof ApiError
                ? err.message
                : 'Could not load this ticket.'
          );
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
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

  const post = async (kind: 'reply' | 'note') => {
    if (!ticket) return;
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
      const next = await api.admin.support.message(ticket.id, {
        body: text,
        internal: kind === 'note',
      });
      setTicket(next);
      if (kind === 'note') {
        setInternalNote('');
        toast({ title: 'Internal note added' });
      } else {
        setReplyText('');
        toast({
          title: 'Reply sent',
          description: `Reply sent to ${next.requester?.display_name || 'the requester'}.`,
        });
      }
    } catch (err) {
      const fields = fieldErrorsFrom(err);
      setErrs(fields);
      if (!fields.body) {
        setActionError(err instanceof ApiError ? err.message : 'The message could not be saved.');
      }
    } finally {
      setSending(null);
    }
  };

  const submitDialog = async ({ reason, choice }: ReasonSubmitValues) => {
    if (!ticket || !dialog) return;
    const body: UpdateBody = { reason };
    if (dialog === 'resolve') body.status = 'resolved';
    if (dialog === 'status') body.status = choice as UpdateBody['status'];
    if (dialog === 'priority') body.priority = choice as UpdateBody['priority'];
    if (dialog === 'category') body.category_id = choice;
    if (dialog === 'take') body.assignee_id = admin?.id ?? null;
    if (dialog === 'release') body.assignee_id = null;

    const next = await api.admin.support.update(ticket.id, body);
    setTicket(next);
    const mode = dialog;
    setDialog(null);
    toast({
      title:
        mode === 'take'
          ? `${next.ticket_number} assigned to you`
          : mode === 'release'
            ? `${next.ticket_number} released`
            : `${next.ticket_number} updated`,
    });
  };

  if (loading && !ticket) {
    return <AdminSupportDetailSkeletonContent />;
  }

  if (error && !ticket) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Operations' },
            { label: 'Support Desk', href: '/admin/support' },
            { label: 'Ticket' },
          ]}
          title="Support Ticket"
          actions={
            <Link href="/admin/support" style={{ textDecoration: 'none' }}>
              <Button variant="sm">Back to queue</Button>
            </Link>
          }
        />
        <Banner
          action={
            <Button variant="sm" onClick={reload}>
              Retry
            </Button>
          }
        >
          <strong>Could not load this ticket:</strong> {error}
        </Banner>
      </div>
    );
  }

  if (!ticket) {
    return (
      <EmptyState
        icon="message"
        title="Ticket not found"
        description="This support ticket could not be located."
        actionLabel="Back to Support Desk"
        actionHref="/admin/support"
      />
    );
  }

  const requesterName = ticket.requester?.display_name || 'Deleted user';
  const done = DONE.includes(ticket.status);
  const closed = ticket.status === 'closed';
  const mine = Boolean(ticket.assigned_to?.id && ticket.assigned_to.id === admin?.id);

  const dialogConfig: Record<
    Exclude<DialogMode, null>,
    {
      title: string;
      description?: string;
      confirmLabel: string;
      choices?: ReasonChoice[];
      choiceLabel?: string;
      choiceField?: string;
    }
  > = {
    resolve: {
      title: `Resolve ${ticket.ticket_number}`,
      description:
        'The requester can still reply, which reopens the ticket. The reason is recorded in the audit log.',
      confirmLabel: 'Resolve ticket',
    },
    status: {
      title: `Change status of ${ticket.ticket_number}`,
      confirmLabel: 'Change status',
      choices: STATUS_CHOICES.filter((s) => s !== ticket.status).map((s) => ({
        value: s,
        label: statusLabel(s),
      })),
      choiceLabel: 'New status',
      choiceField: 'status',
      description: 'Closed is final: a closed ticket can no longer be replied to or changed.',
    },
    priority: {
      title: `Change priority of ${ticket.ticket_number}`,
      confirmLabel: 'Change priority',
      choices: PRIORITIES.filter((p) => p !== ticket.priority).map((p) => ({
        value: p,
        label: p[0].toUpperCase() + p.slice(1),
      })),
      choiceLabel: 'New priority',
      choiceField: 'priority',
      description: 'The first-response target moves with the priority.',
    },
    category: {
      title: `Re-categorise ${ticket.ticket_number}`,
      confirmLabel: 'Change category',
      choices: categories
        .filter((c) => c.id !== ticket.category?.id)
        .map((c) => ({ value: c.id, label: c.label })),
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

  const activeDialog = dialog ? dialogConfig[dialog] : null;

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Operations' },
          { label: 'Support Desk', href: '/admin/support' },
          { label: ticket.ticket_number },
        ]}
        title={ticket.subject}
        subtitle={`${ticket.ticket_number} · ${ticket.category?.label || 'Uncategorised'} · ${statusLabel(ticket.status)}`}
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link href="/admin/support" style={{ textDecoration: 'none' }}>
              <Button variant="light">Back to queue</Button>
            </Link>
            {!done && (
              <Button variant="primary" onClick={() => setDialog('resolve')}>
                <Icon name="done" size={16} />
                Resolve Ticket
              </Button>
            )}
          </div>
        }
      />

      <div className="fm-row">
        <div style={{ flex: '2 1 460px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="hero">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
              <div>
                <div style={{ fontSize: 12, opacity: 0.75, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  {ticket.ticket_number} · {channelLabel(ticket.channel)}
                </div>
                <div style={{ fontSize: 20, fontWeight: 700, marginTop: 4 }}>{requesterName}</div>
                <div style={{ fontSize: 13, opacity: 0.85, marginTop: 2, textTransform: 'capitalize' }}>
                  {roleText(ticket.requester?.role)}
                  {ticket.requester?.organization_name ? ` · ${ticket.requester.organization_name}` : ''}
                </div>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <Badge variant={priorityBadgeVariant(ticket.priority)}>{ticket.priority}</Badge>
                <Badge variant={statusBadgeVariant(ticket.status)}>{statusLabel(ticket.status)}</Badge>
              </div>
            </div>
            <div style={{ marginTop: 14, fontSize: 13, opacity: 0.88 }}>
              SLA Target: <strong>{slaLabel(ticket.sla?.state)}</strong>
              {slaDue(ticket.sla) ? ` (${slaDue(ticket.sla)})` : ''}
            </div>
          </Card>

          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
              <Icon name="message" size={18} />
              <div style={{ fontSize: 16, fontWeight: 700 }}>Customer Conversation Thread</div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {ticket.messages.map((msg) => (
                <div
                  key={msg.id}
                  style={{
                    padding: 14,
                    borderRadius: 'var(--fm-r-md)',
                    border: msg.internal
                      ? '1px dashed var(--fm-amber-border)'
                      : '1px solid var(--fm-border)',
                    background: msg.internal
                      ? 'var(--fm-amber-bg)'
                      : msg.from_staff
                        ? 'var(--fm-green-soft)'
                        : 'var(--fm-surface)',
                    marginLeft: msg.from_staff || msg.internal ? 16 : 0,
                    marginRight: !msg.from_staff && !msg.internal ? 16 : 0,
                    fontSize: 13,
                    lineHeight: 1.55,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <span style={{ fontWeight: 700 }}>
                        {msg.from_staff ? msg.author?.display_name || 'Staff' : requesterName}
                      </span>
                      <Badge variant={msg.internal ? 'warn' : msg.from_staff ? 'soft' : 'neutral'}>
                        {msg.internal ? 'Internal note' : msg.from_staff ? 'Platform staff' : roleText(ticket.requester?.role)}
                      </Badge>
                    </div>
                    <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>{fmtDateTime(msg.created_at)}</span>
                  </div>
                  <p style={{ margin: 0, whiteSpace: 'pre-wrap' }}>{msg.body}</p>
                </div>
              ))}

              {closed ? (
                <div style={{ paddingTop: 12, borderTop: '1px solid var(--fm-track)', fontSize: 13, color: 'var(--fm-muted)' }}>
                  This ticket is closed. Closed tickets cannot be replied to.
                </div>
              ) : (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void post('reply');
                  }}
                  style={{
                    paddingTop: 14,
                    borderTop: '1px solid var(--fm-track)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 10,
                  }}
                >
                  <label htmlFor="ticket-reply" style={{ fontSize: 13, fontWeight: 600 }}>
                    Send Public Staff Response
                  </label>
                  <textarea
                    id="ticket-reply"
                    rows={3}
                    maxLength={5000}
                    value={replyText}
                    onChange={(e) => setReplyText(e.target.value)}
                    aria-invalid={Boolean(replyErrors.body)}
                    placeholder={`Type your response to ${requesterName}…`}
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
                  {replyErrors.body && (
                    <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>
                      {replyErrors.body}
                    </span>
                  )}
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                      {MACROS.map((m) => (
                        <Button key={m.key} variant="sm" onClick={() => setReplyText(m.body)}>
                          + Macro: {m.label}
                        </Button>
                      ))}
                    </div>
                    <Button type="submit" variant="primary" loading={sending === 'reply'}>
                      <Icon name="message" size={16} />
                      {sending === 'reply' ? 'Sending…' : 'Send Reply'}
                    </Button>
                  </div>
                </form>
              )}

              {actionError && (
                <Banner>
                  <strong>Error:</strong> {actionError}
                </Banner>
              )}
            </div>
          </Card>
        </div>

        <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <Icon name="users" size={18} />
              <div style={{ fontSize: 16, fontWeight: 700 }}>Requester &amp; Ticket Context</div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
              <ContextRow label="Requester">
                <strong>{requesterName}</strong>
                {ticket.requester?.verified ? ' · Verified' : ''}
              </ContextRow>
              {ticket.requester?.email && (
                <ContextRow label="Email">
                  <span style={{ wordBreak: 'break-all' }}>{ticket.requester.email}</span>
                </ContextRow>
              )}
              <ContextRow label="Role / Type">
                <span style={{ textTransform: 'capitalize' }}>{roleText(ticket.requester?.role)}</span>
              </ContextRow>
              {ticket.requester?.organization_name && (
                <ContextRow label="Organization">{ticket.requester.organization_name}</ContextRow>
              )}
              <ContextRow label="Channel">{channelLabel(ticket.channel)}</ContextRow>
              <ContextRow label="Status">
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span>{statusLabel(ticket.status)}</span>
                  {!closed && (
                    <Button variant="sm" onClick={() => setDialog('status')}>
                      Change
                    </Button>
                  )}
                </div>
              </ContextRow>
              <ContextRow label="Category">
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span>{ticket.category?.label || 'Uncategorised'}</span>
                  {!closed && categories.length > 0 && (
                    <Button variant="sm" onClick={() => setDialog('category')}>
                      Change
                    </Button>
                  )}
                </div>
              </ContextRow>
              <ContextRow label="Priority">
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <Badge variant={priorityBadgeVariant(ticket.priority)}>{ticket.priority}</Badge>
                  {!closed && (
                    <Button variant="sm" onClick={() => setDialog('priority')}>
                      Change
                    </Button>
                  )}
                </div>
              </ContextRow>
              <ContextRow label="Assigned Specialist" last>
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                  <span>{ticket.assigned_to?.display_name || 'Unassigned'}</span>
                  {!closed && !mine && (
                    <Button variant="sm" onClick={() => setDialog('take')}>
                      Take
                    </Button>
                  )}
                  {!closed && mine && (
                    <Button variant="sm" onClick={() => setDialog('release')}>
                      Release
                    </Button>
                  )}
                </div>
              </ContextRow>
            </div>
          </Card>

          {!closed && (
            <Card>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <Icon name="edit" size={18} />
                <div style={{ fontSize: 16, fontWeight: 700 }}>Internal Staff Note</div>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                <label htmlFor="ticket-internal-note" className="fm-sr-only">
                  Internal note
                </label>
                <textarea
                  id="ticket-internal-note"
                  rows={3}
                  maxLength={5000}
                  value={internalNote}
                  onChange={(e) => setInternalNote(e.target.value)}
                  aria-invalid={Boolean(noteErrors.body)}
                  placeholder="Internal notes visible only to operations staff…"
                  style={{
                    width: '100%',
                    padding: 10,
                    borderRadius: 'var(--fm-r-sm)',
                    border: '1px solid var(--fm-border)',
                    background: 'var(--fm-surface)',
                    fontSize: 13,
                    resize: 'vertical',
                  }}
                />
                {noteErrors.body && (
                  <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>
                    {noteErrors.body}
                  </span>
                )}
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <Button variant="sm" onClick={() => void post('note')} loading={sending === 'note'}>
                    {sending === 'note' ? 'Saving…' : 'Save Note'}
                  </Button>
                </div>
              </div>
            </Card>
          )}

          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <Icon name="runway" size={18} />
              <div style={{ fontSize: 16, fontWeight: 700 }}>Ticket Timeline</div>
            </div>
            {ticket.history.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--fm-muted)' }}>No staff actions yet.</div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {ticket.history.map((h) => (
                  <div
                    key={h.id}
                    style={{
                      paddingBottom: 10,
                      borderBottom: '1px solid var(--fm-track)',
                      fontSize: 13,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ fontWeight: 600 }}>{historyText(h)}</span>
                      <span style={{ fontSize: 11, color: 'var(--fm-muted)', flexShrink: 0 }}>
                        {fmtDateTime(h.created_at)}
                      </span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                      {h.actor?.display_name || 'System'}
                      {h.reason ? ` — ${h.reason}` : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      {activeDialog && (
        <ReasonDrawer
          open={dialog !== null}
          title={activeDialog.title}
          description={activeDialog.description}
          confirmLabel={activeDialog.confirmLabel}
          choices={activeDialog.choices}
          choiceLabel={activeDialog.choiceLabel}
          choiceField={activeDialog.choiceField}
          messageLabel="Audit Reason"
          messagePlaceholder="Record why you are making this change…"
          messageRequired
          onSubmit={submitDialog}
          onClose={() => setDialog(null)}
        />
      )}
    </div>
  );
}

function ContextRow({
  label,
  last = false,
  children,
}: {
  label: string;
  last?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div
      style={{
        display: 'flex',
        justifyContent: 'space-between',
        alignItems: 'center',
        gap: 8,
        paddingBottom: last ? 0 : 8,
        borderBottom: last ? 'none' : '1px solid var(--fm-track)',
      }}
    >
      <span style={{ color: 'var(--fm-muted)', flexShrink: 0 }}>{label}</span>
      <span style={{ textAlign: 'right', fontWeight: 500 }}>{children}</span>
    </div>
  );
}

export default function AdminSupportDetailPage() {
  return (
    <AdminRoleGuard adminLevel="support">
      <ToastProvider>
        <AppShell role="admin">
          <Suspense fallback={<AdminSupportDetailSkeletonContent />}>
            <TicketDetailView />
          </Suspense>
        </AppShell>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
