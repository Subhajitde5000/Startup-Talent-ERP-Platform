'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import RoleGuard from '@/components/role-guard';
import { api, ApiError } from '@/lib/api/client';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  Drawer,
  EmptyState,
  Icon,
  PageHeader,
  SearchPill,
  StatCard,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { ReasonDrawer, type ReasonSubmitValues } from '@/components/ui/ReasonDrawer';
import { AdminSupportSkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

type TicketPage = Awaited<ReturnType<typeof api.admin.support.list>>;
type TicketRow = TicketPage['items'][number];
type TicketCounts = TicketPage['counts'];
type CategoryItem = Awaited<ReturnType<typeof api.admin.support.categories>>['items'][number];
type SupportQuery = Parameters<typeof api.admin.support.list>[0];
type TicketPriority = NonNullable<SupportQuery>['priority'];

const PAGE_SIZE = 20;

const STATUS_LABEL: Record<string, string> = {
  new: 'New',
  open: 'Open',
  pending: 'Waiting for requester',
  on_hold: 'On hold',
  escalated: 'Escalated',
  resolved: 'Resolved',
  closed: 'Closed',
};

const PRIORITIES = ['urgent', 'high', 'normal', 'low'] as const;

const SLA_LABEL: Record<string, string> = {
  on_track: 'On track',
  at_risk: 'At risk',
  breached: 'Breached',
  met: 'Met',
  paused: 'Paused',
};

const statusLabel = (s: string | null | undefined) =>
  (s && STATUS_LABEL[s]) || (s ? String(s).replace(/_/g, ' ') : '—');
const slaLabel = (s: string | null | undefined) =>
  s ? SLA_LABEL[s] || String(s).replace(/_/g, ' ') : '—';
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

function fmtCount(n: number | null | undefined): string {
  if (typeof n !== 'number') return '—';
  return n.toLocaleString('en-IN');
}

function fmtHours(hours: number | null | undefined): string {
  if (typeof hours !== 'number') return '—';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))}m`;
  return `${hours < 10 ? hours.toFixed(1) : Math.round(hours)}h`;
}

function slaDue(sla: TicketRow['sla'] | null | undefined): string {
  if (!sla?.target_at || sla.state === 'met' || sla.state === 'paused') return '';
  const mins = Math.round((new Date(sla.target_at).getTime() - Date.now()) / 60000);
  const abs = Math.abs(mins);
  const text = abs < 60 ? `${abs}m` : abs < 2880 ? `${Math.round(abs / 60)}h` : `${Math.round(abs / 1440)}d`;
  return mins >= 0 ? `${text} left` : `${text} over`;
}

interface TabDef {
  key: string;
  label: string;
  query: SupportQuery;
  count?: (c: TicketCounts) => number;
}

const TABS: TabDef[] = [
  { key: 'queue', label: 'All Open Queue', query: { open_only: true }, count: (c) => c.open },
  { key: 'mine', label: 'Assigned to Me', query: { open_only: true, assigned: 'me' }, count: (c) => c.mine },
  { key: 'waiting-for-requester', label: 'Waiting for User', query: { status: 'pending' }, count: (c) => c.pending },
  { key: 'escalated', label: 'Escalated', query: { status: 'escalated' }, count: (c) => c.escalated },
  { key: 'resolved', label: 'Resolved', query: { status: 'resolved' } },
];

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

function SupportQueueView() {
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState('queue');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);

  const [page, setPage] = useState<TicketPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [categories, setCategories] = useState<CategoryItem[]>([]);

  const [selected, setSelected] = useState<TicketRow | null>(null);
  const [replyText, setReplyText] = useState('');
  const [replyErrors, setReplyErrors] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState('');
  const [sending, setSending] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [escalating, setEscalating] = useState(false);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    const t = setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setOffset(0);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    const controller = new AbortController();
    api.admin.support
      .categories(controller.signal)
      .then((res) => setCategories(res.items))
      .catch(() => {});
    return () => controller.abort();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const tab = TABS.find((t) => t.key === activeTab) || TABS[0];
    setLoading(true);
    setError('');
    api.admin.support
      .list(
        {
          ...tab.query,
          category_id: categoryFilter === 'all' ? undefined : categoryFilter,
          priority: priorityFilter === 'all' ? undefined : (priorityFilter as TicketPriority),
          q: searchQuery || undefined,
          sort: activeTab === 'resolved' ? 'updated_desc' : 'sla_asc',
          limit: PAGE_SIZE,
          offset,
        },
        controller.signal
      )
      .then(setPage)
      .catch((err) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setError(err instanceof ApiError ? err.message : 'Could not load the support queue.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [activeTab, categoryFilter, priorityFilter, searchQuery, offset, reloadKey]);

  const handleRefresh = useCallback(() => {
    setReloadKey((k) => k + 1);
    toast({ title: 'Support queue refreshed' });
  }, [toast]);

  const openTicket = (t: TicketRow) => {
    setSelected(t);
    setReplyText('');
    setReplyErrors({});
    setActionError('');
  };

  const claimNext = async () => {
    setClaiming(true);
    try {
      const next = await api.admin.support.claimNext();
      openTicket(next as unknown as TicketRow);
      toast({ title: 'Ticket claimed', description: `${next.ticket_number} is now assigned to you.` });
      reload();
    } catch (err) {
      const status = (err as { status?: number })?.status;
      toast({
        title: status === 404 ? 'Queue clear' : 'Could not claim ticket',
        description:
          status === 404
            ? 'No unassigned tickets are waiting.'
            : err instanceof ApiError
              ? err.message
              : 'Could not claim a ticket.',
        variant: status === 404 ? 'default' : 'warn',
      });
    } finally {
      setClaiming(false);
    }
  };

  const sendReply = async () => {
    if (!selected) return;
    if (!replyText.trim()) {
      setReplyErrors({ body: 'Write a reply first.' });
      return;
    }
    setSending(true);
    setReplyErrors({});
    setActionError('');
    try {
      const next = await api.admin.support.message(selected.id, {
        body: replyText.trim(),
        internal: false,
      });
      toast({ title: 'Reply sent', description: `Response sent on ${next.ticket_number}.` });
      setReplyText('');
      setSelected(next as unknown as TicketRow);
      reload();
    } catch (err) {
      const fields = fieldErrorsFrom(err);
      setReplyErrors(fields);
      if (!fields.body) {
        setActionError(err instanceof ApiError ? err.message : 'The reply could not be sent.');
      }
    } finally {
      setSending(false);
    }
  };

  const submitEscalation = async ({ reason }: ReasonSubmitValues) => {
    if (!selected) return;
    const next = await api.admin.support.update(selected.id, { reason, status: 'escalated' });
    toast({ title: 'Ticket escalated', description: `${next.ticket_number} moved to Escalated.` });
    setEscalating(false);
    setSelected(next as unknown as TicketRow);
    reload();
  };

  if (loading && !page) {
    return <AdminSupportSkeletonContent />;
  }

  const tickets = page?.items ?? [];
  const total = page?.total ?? 0;
  const counts = page?.counts;
  const filtered = categoryFilter !== 'all' || priorityFilter !== 'all' || Boolean(searchQuery);

  const queueBody = error ? (
    <Banner
      action={
        <Button variant="sm" onClick={reload}>
          Retry
        </Button>
      }
    >
      <strong>Could not load the support queue:</strong> {error}
    </Banner>
  ) : tickets.length === 0 ? (
    <Card>
      <EmptyState
        icon="message"
        title={filtered ? 'No tickets match these filters' : 'No tickets in this view'}
        description={
          filtered
            ? 'Search matches the subject, the ticket number, or the requester’s email.'
            : 'Tickets appear here when users open them from the help centre.'
        }
        actionLabel={filtered ? 'Clear filters' : undefined}
        onAction={
          filtered
            ? () => {
                setCategoryFilter('all');
                setPriorityFilter('all');
                setSearchInput('');
                setSearchQuery('');
                setOffset(0);
              }
            : undefined
        }
      />
    </Card>
  ) : (
    <Card>
      <div
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          gap: 12,
          flexWrap: 'wrap',
          marginBottom: 12,
        }}
      >
        <div>
          <div style={{ fontSize: 16, fontWeight: 700 }}>Active Queue</div>
          <div style={{ fontSize: 13, color: 'var(--fm-muted)' }}>
            Showing {fmtCount(offset + 1)}–{fmtCount(offset + tickets.length)} of {fmtCount(total)}
          </div>
        </div>
      </div>

      <div className="fm-sup-desktop" style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
          <thead>
            <tr
              style={{
                borderBottom: '1px solid var(--fm-track)',
                textAlign: 'left',
                color: 'var(--fm-muted)',
                fontSize: 12,
              }}
            >
              <th style={{ padding: '10px 8px' }}>Ticket ID</th>
              <th style={{ padding: '10px 8px' }}>Requester</th>
              <th style={{ padding: '10px 8px' }}>Subject</th>
              <th style={{ padding: '10px 8px' }}>Category</th>
              <th style={{ padding: '10px 8px' }}>Priority</th>
              <th style={{ padding: '10px 8px' }}>SLA Clock</th>
              <th style={{ padding: '10px 8px' }}>Status</th>
              <th style={{ padding: '10px 8px' }}>Assignee</th>
              <th style={{ padding: '10px 8px', textAlign: 'right' }}>Action</th>
            </tr>
          </thead>
          <tbody>
            {tickets.map((t) => (
              <tr
                key={t.id}
                onClick={() => openTicket(t)}
                style={{ borderBottom: '1px solid var(--fm-track)', cursor: 'pointer' }}
              >
                <td style={{ padding: '10px 8px', fontFamily: 'monospace', fontWeight: 700, whiteSpace: 'nowrap' }}>
                  {t.ticket_number}
                </td>
                <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>
                  <div style={{ fontWeight: 600 }}>{t.requester?.display_name || 'Deleted user'}</div>
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)', textTransform: 'capitalize' }}>
                    {roleText(t.requester?.role)}
                  </div>
                </td>
                <td
                  style={{
                    padding: '10px 8px',
                    maxWidth: 240,
                    overflow: 'hidden',
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                    fontWeight: 600,
                  }}
                  title={t.subject}
                >
                  {t.subject}
                </td>
                <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                  {t.category?.label || 'Uncategorised'}
                </td>
                <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>
                  <Badge variant={priorityBadgeVariant(t.priority)}>{t.priority}</Badge>
                </td>
                <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>
                  <div
                    style={{
                      fontWeight: 600,
                      color:
                        t.sla?.state === 'breached'
                          ? '#B42318'
                          : t.sla?.state === 'at_risk'
                            ? 'var(--fm-amber-ink)'
                            : 'var(--fm-green)',
                    }}
                  >
                    {slaLabel(t.sla?.state)}
                  </div>
                  {slaDue(t.sla) && (
                    <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>{slaDue(t.sla)}</div>
                  )}
                </td>
                <td style={{ padding: '10px 8px', whiteSpace: 'nowrap' }}>
                  <Badge variant={statusBadgeVariant(t.status)}>{statusLabel(t.status)}</Badge>
                </td>
                <td style={{ padding: '10px 8px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                  {t.assigned_to?.display_name || 'Unassigned'}
                </td>
                <td style={{ padding: '10px 8px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                  <Button
                    variant="sm"
                    onClick={(e) => {
                      e.stopPropagation();
                      openTicket(t);
                    }}
                  >
                    Reply
                    <Icon name="chevronRight" size={14} />
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="fm-sup-mobile">
        {tickets.map((t) => (
          <div
            key={t.id}
            style={{
              padding: 14,
              borderRadius: 'var(--fm-r-md)',
              border: '1px solid var(--fm-track)',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontFamily: 'monospace', fontSize: 12, fontWeight: 700, color: 'var(--fm-muted)' }}>
                  {t.ticket_number}
                </div>
                <div style={{ fontWeight: 700, fontSize: 14, marginTop: 2 }}>{t.subject}</div>
              </div>
              <Badge variant={statusBadgeVariant(t.status)}>{statusLabel(t.status)}</Badge>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', fontSize: 12, color: 'var(--fm-muted)' }}>
              <span>{t.requester?.display_name || 'Deleted user'}</span>
              <span>·</span>
              <Badge variant={priorityBadgeVariant(t.priority)}>{t.priority}</Badge>
              <span>·</span>
              <span>
                {slaLabel(t.sla?.state)}
                {slaDue(t.sla) ? ` (${slaDue(t.sla)})` : ''}
              </span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                {t.assigned_to?.display_name || 'Unassigned'}
              </span>
              <Button variant="sm" onClick={() => openTicket(t)}>
                Reply
                <Icon name="chevronRight" size={14} />
              </Button>
            </div>
          </div>
        ))}
      </div>

      {total > PAGE_SIZE && (
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            marginTop: 14,
            paddingTop: 12,
            borderTop: '1px solid var(--fm-track)',
            flexWrap: 'wrap',
          }}
        >
          <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
            Showing {fmtCount(offset + 1)}–{fmtCount(offset + tickets.length)} of {fmtCount(total)}
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <Button
              variant="sm"
              disabled={loading || offset === 0}
              onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
            >
              Previous
            </Button>
            <Button
              variant="sm"
              disabled={loading || offset + tickets.length >= total}
              onClick={() => setOffset(offset + PAGE_SIZE)}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </Card>
  );

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <style>{`
        .fm-sup-desktop { display: block; }
        .fm-sup-mobile { display: none; }
        @media (max-width: 767px) {
          .fm-sup-desktop { display: none; }
          .fm-sup-mobile { display: flex; flex-direction: column; gap: 12px; }
        }
      `}</style>

      <PageHeader
        breadcrumbs={[{ label: 'Operations' }, { label: 'Support Desk' }]}
        title="Customer Support Desk"
        subtitle="Unified operations support desk for Startups, Mentors, Investors, Job Seekers, and Employers."
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Button variant="light" onClick={handleRefresh}>
              <Icon name="activity" size={16} />
              Sync
            </Button>
            <Button variant="primary" onClick={claimNext} loading={claiming}>
              <Icon name="next" size={16} />
              {claiming ? 'Claiming…' : 'Claim Next'}
            </Button>
          </div>
        }
      />

      <div className="fm-row">
        <StatCard
          label="Open Tickets"
          value={counts ? fmtCount(counts.open) : '—'}
          hint={counts ? `${fmtCount(counts.unassigned)} unassigned` : 'Queue-wide'}
          icon="message"
        />
        <StatCard
          label="SLA Breached"
          value={counts ? fmtCount(counts.sla_breached) : '—'}
          hint="Open tickets past the first-response target"
          icon="warning"
        />
        <StatCard
          label="Avg First Response"
          value={counts ? fmtHours(counts.avg_first_response_hours_30d) : '—'}
          hint={
            counts && counts.avg_first_response_hours_30d == null
              ? 'No responses in the last 30 days'
              : 'Tickets opened in the last 30 days'
          }
          icon="runway"
        />
      </div>

      <Card>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
              <Icon name="filter" size={15} />
              <select
                aria-label="Filter by category"
                value={categoryFilter}
                onChange={(e) => {
                  setCategoryFilter(e.target.value);
                  setOffset(0);
                }}
                style={{
                  height: 38,
                  padding: '0 12px',
                  borderRadius: 'var(--fm-r-pill)',
                  border: '1px solid var(--fm-border)',
                  background: 'var(--fm-surface)',
                  fontSize: 13,
                  color: 'var(--fm-ink)',
                }}
              >
                <option value="all">All categories</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            </label>

            <select
              aria-label="Filter by priority"
              value={priorityFilter}
              onChange={(e) => {
                setPriorityFilter(e.target.value);
                setOffset(0);
              }}
              style={{
                height: 38,
                padding: '0 12px',
                borderRadius: 'var(--fm-r-pill)',
                border: '1px solid var(--fm-border)',
                background: 'var(--fm-surface)',
                fontSize: 13,
                color: 'var(--fm-ink)',
                textTransform: 'capitalize',
              }}
            >
              <option value="all">All Priorities</option>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          </div>

          <SearchPill
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search ticket #, email, subject…"
            label="Search tickets"
          />
        </div>
      </Card>

      <Tabs
        value={activeTab}
        onValueChange={(key) => {
          setActiveTab(key);
          setOffset(0);
        }}
        items={TABS.map((t) => ({
          value: t.key,
          label: counts && t.count ? `${t.label} (${t.count(counts)})` : t.label,
          content: queueBody,
        }))}
      />

      <Drawer
        open={Boolean(selected) && !escalating}
        onOpenChange={(open) => {
          if (!open) setSelected(null);
        }}
        title={selected ? `Ticket ${selected.ticket_number}` : 'Ticket'}
        description={selected ? selected.subject : undefined}
      >
        {selected && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 13 }}>
            <Card variant="hero">
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 11, opacity: 0.78, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                    Full Ticket Workspace
                  </div>
                  <div style={{ fontSize: 15, fontWeight: 700, marginTop: 2 }}>{selected.ticket_number}</div>
                  <div style={{ fontSize: 12, opacity: 0.8, marginTop: 2 }}>
                    Full conversation thread, internal notes &amp; audit timeline
                  </div>
                </div>
                <Link href={`/admin/support/${selected.id}`} style={{ textDecoration: 'none', flexShrink: 0 }}>
                  <Button variant="light">
                    Open
                    <Icon name="openElsewhere" size={15} />
                  </Button>
                </Link>
              </div>
            </Card>

            <div
              style={{
                padding: 12,
                borderRadius: 'var(--fm-r-md)',
                border: '1px solid var(--fm-border)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                <span style={{ fontWeight: 700 }}>{selected.subject}</span>
                <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                  <Badge variant={priorityBadgeVariant(selected.priority)}>{selected.priority}</Badge>
                  <Badge variant={statusBadgeVariant(selected.status)}>{statusLabel(selected.status)}</Badge>
                </div>
              </div>
              <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                From <strong>{selected.requester?.display_name || 'Deleted user'}</strong> ·{' '}
                <span style={{ textTransform: 'capitalize' }}>{roleText(selected.requester?.role)}</span>
                {selected.requester?.verified ? ' · Verified' : ''}
              </div>
            </div>

            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Requester Inbound Message
              </div>
              <div
                style={{
                  padding: 12,
                  borderRadius: 'var(--fm-r-md)',
                  border: '1px solid var(--fm-border)',
                  background: 'var(--fm-surface)',
                  whiteSpace: 'pre-wrap',
                  lineHeight: 1.5,
                }}
              >
                {selected.first_message || 'No message text.'}
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label htmlFor="ticket-reply-textarea" style={{ fontWeight: 600 }}>
                Official Staff Response
              </label>
              <textarea
                id="ticket-reply-textarea"
                rows={4}
                maxLength={5000}
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                aria-invalid={Boolean(replyErrors.body)}
                placeholder="Type your reply to the requester…"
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
            </div>

            {actionError && (
              <Banner>
                <strong>Error:</strong> {actionError}
              </Banner>
            )}

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', paddingTop: 8, borderTop: '1px solid var(--fm-track)' }}>
              <Button variant="primary" onClick={sendReply} loading={sending} style={{ flex: 1 }}>
                <Icon name="message" size={16} />
                {sending ? 'Sending…' : 'Send Response'}
              </Button>
              <Button
                variant="light"
                onClick={() => setEscalating(true)}
                disabled={selected.status === 'escalated' || selected.status === 'closed'}
                style={{ flex: 1 }}
              >
                <Icon name="moderation" size={16} />
                Escalate
              </Button>
            </div>
          </div>
        )}
      </Drawer>

      <ReasonDrawer
        open={Boolean(selected) && escalating}
        title={selected ? `Escalate ${selected.ticket_number}` : 'Escalate ticket'}
        description="The ticket moves to Escalated and stays in the queue until someone resolves it. The reason is recorded in the audit log."
        confirmLabel="Escalate ticket"
        destructive
        messageLabel="Escalation Reason"
        messagePlaceholder="Explain why this ticket requires escalation…"
        messageRequired
        onSubmit={submitEscalation}
        onClose={() => setEscalating(false)}
      />
    </div>
  );
}

export default function AdminSupportPage() {
  return (
    <AdminRoleGuard adminLevel="support">
      <ToastProvider>
        <AppShell role="admin">
          <Suspense fallback={<AdminSupportSkeletonContent />}>
            <SupportQueueView />
          </Suspense>
        </AppShell>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
