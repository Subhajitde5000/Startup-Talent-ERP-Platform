'use client';

/**
 * Step 15h: the support queue. Support staff and above work tickets here
 * (reply, escalate, claim the next unassigned one); every value comes from
 * /admin/support/tickets. Customer satisfaction has no source yet, so it is
 * not shown.
 */
import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  MessageCircle,
  RefreshCcw,
  ArrowRight,
  Send,
  ShieldAlert,
  ExternalLink,
  ChevronRight,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import {
  Card,
  Btn,
  StatChip,
  TabBar,
  ResponsiveTable,
  DetailDrawer,
  MetricCard,
  toast,
} from '@/components/admin-ui';
import { EmptyBlock, ErrorBlock, FieldError, LoadingBlock, fieldErrorsFrom } from '@/components/async-state';
import { api } from '@/lib/api/client';
import ReasonDialog, { ActionToast } from '../users/reason-dialog';
import { fmtCount } from '../users/format';
import {
  PRIORITIES,
  fmtHours,
  priorityTone,
  roleText,
  slaClass,
  slaDue,
  slaLabel,
  statusTone,
  statusLabel,
} from './format';
import Pill from './pill';

const PAGE_SIZE = 20;

/** Each tab is a server-side filter; the count comes from the queue-wide `counts`. */
const TABS = [
  { key: 'queue', label: 'All Open Queue', query: { open_only: true }, count: (c) => c.open },
  { key: 'mine', label: 'Assigned to Me', query: { open_only: true, assigned: 'me' }, count: (c) => c.mine },
  { key: 'waiting-for-requester', label: 'Waiting for User', query: { status: 'pending' }, count: (c) => c.pending },
  { key: 'escalated', label: 'Escalated', query: { status: 'escalated' }, count: (c) => c.escalated },
  { key: 'resolved', label: 'Resolved', query: { status: 'resolved' } },
];

export default function AdminSupportPage() {
  return (
    <RoleGuard adminLevel="support">
      <SupportQueue />
    </RoleGuard>
  );
}

function SupportQueue() {
  const [activeTab, setActiveTab] = useState('queue');
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [priorityFilter, setPriorityFilter] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [reloadKey, setReloadKey] = useState(0);
  const [page, setPage] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [categories, setCategories] = useState([]);

  const [selected, setSelected] = useState(null);
  const [replyText, setReplyText] = useState('');
  const [replyErrors, setReplyErrors] = useState({});
  const [actionError, setActionError] = useState('');
  const [sending, setSending] = useState(false);
  const [claiming, setClaiming] = useState(false);
  const [escalating, setEscalating] = useState(false);

  const reload = () => setReloadKey((k) => k + 1);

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
      .catch(() => {}); // the filter just stays at "All categories"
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
          priority: priorityFilter === 'all' ? undefined : priorityFilter,
          q: searchQuery || undefined,
          sort: activeTab === 'resolved' ? 'updated_desc' : 'sla_asc',
          limit: PAGE_SIZE,
          offset,
        },
        controller.signal,
      )
      .then(setPage)
      .catch((err) => {
        if (err?.name !== 'AbortError') setError(err?.message || 'Could not load the support queue.');
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [activeTab, categoryFilter, priorityFilter, searchQuery, offset, reloadKey]);

  const handleRefresh = useCallback(() => {
    setReloadKey((k) => k + 1);
    toast('Support queue refreshed');
  }, []);

  const tickets = page?.items || [];
  const total = page?.total ?? 0;
  const counts = page?.counts;
  const kpi = (n) => (counts ? fmtCount(n) : error ? '—' : '…');
  const tabs = TABS.map((t) => ({ key: t.key, label: t.label, count: counts && t.count ? t.count(counts) : undefined }));
  const filtered = categoryFilter !== 'all' || priorityFilter !== 'all' || searchQuery;

  const openTicket = (t) => {
    setSelected(t);
    setReplyText('');
    setReplyErrors({});
    setActionError('');
  };

  const claimNext = async () => {
    setClaiming(true);
    try {
      const next = await api.admin.support.claimNext();
      openTicket(next);
      toast(`${next.ticket_number} is now assigned to you`);
      reload();
    } catch (err) {
      toast(err?.status === 404 ? 'No unassigned tickets are waiting' : err?.message || 'Could not claim a ticket');
    } finally {
      setClaiming(false);
    }
  };

  const sendReply = async () => {
    if (!replyText.trim()) {
      setReplyErrors({ body: 'Write a reply first.' });
      return;
    }
    setSending(true);
    setReplyErrors({});
    setActionError('');
    try {
      const next = await api.admin.support.message(selected.id, { body: replyText.trim(), internal: false });
      toast(`Reply sent on ${next.ticket_number}`);
      setReplyText('');
      setSelected(next);
      reload();
    } catch (err) {
      const fields = fieldErrorsFrom(err);
      setReplyErrors(fields);
      if (!fields.body) setActionError(err?.message || 'The reply could not be sent.');
    } finally {
      setSending(false);
    }
  };

  const submitEscalation = async ({ reason }) => {
    const next = await api.admin.support.update(selected.id, { reason, status: 'escalated' });
    toast(`${next.ticket_number} escalated`);
    setEscalating(false);
    setSelected(next);
    reload();
  };

  return (
    <AdminShell active="Support" onRefresh={handleRefresh}>
      <ActionToast />
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6 border-b border-[#E5E1D8] pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">Customer Support Desk</h1>
          <p className="text-xs text-[#4A5568] mt-1 max-w-2xl">
            Unified operations support desk for Startups, Mentors, Investors, Job Seekers, and Employers.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Btn small secondary icon={RefreshCcw} onClick={handleRefresh} title="Sync support tickets">
            Sync
          </Btn>
          <Btn small onClick={claimNext} disabled={claiming} title="Take the unassigned ticket with the earliest SLA target">
            {claiming ? 'Claiming…' : 'Claim Next'}
          </Btn>
        </div>
      </div>

      {/* KPI Overview */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 mb-6">
        <MetricCard
          label="Open Tickets"
          value={kpi(counts?.open)}
          sub={counts ? `${fmtCount(counts.unassigned)} unassigned` : 'Queue-wide'}
          status="pending"
        />
        <MetricCard
          label="SLA Breached"
          value={kpi(counts?.sla_breached)}
          sub="Open tickets past the first-response target"
          status={counts?.sla_breached ? 'critical' : 'live'}
        />
        <MetricCard
          label="Avg First Response"
          value={counts ? fmtHours(counts.avg_first_response_hours_30d) : kpi()}
          sub={counts && counts.avg_first_response_hours_30d == null ? 'No responses in the last 30 days' : 'Tickets opened in the last 30 days'}
          status="resolved"
        />
      </div>

      {/* Tabs */}
      <TabBar
        active={activeTab}
        onChange={(key) => {
          setActiveTab(key);
          setOffset(0);
        }}
        tabs={tabs}
      />

      {/* Filters Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#E5E1D8] pb-3 mb-6">
        <div className="flex flex-wrap items-center gap-2">
          <div>
            <label htmlFor="support-category-select" className="sr-only">Filter by category</label>
            <select
              id="support-category-select"
              value={categoryFilter}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                setOffset(0);
              }}
              className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-2.5 text-xs text-[#0F1B2D] outline-none"
            >
              <option value="all">All categories</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="support-priority-select" className="sr-only">Filter by priority</label>
            <select
              id="support-priority-select"
              value={priorityFilter}
              onChange={(e) => {
                setPriorityFilter(e.target.value);
                setOffset(0);
              }}
              className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-2.5 text-xs text-[#0F1B2D] outline-none capitalize"
            >
              <option value="all">All Priorities</option>
              {PRIORITIES.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="support-search-input" className="sr-only">Search tickets</label>
          <input
            id="support-search-input"
            type="text"
            value={searchInput}
            maxLength={100}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search ticket number, requester email, subject…"
            className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-3 text-xs w-60 sm:w-72 outline-none"
          />
        </div>
      </div>

      {/* Tickets Table */}
      {loading && !page ? (
        <LoadingBlock label="Loading support tickets" />
      ) : error ? (
        <ErrorBlock title="Could not load the support queue" message={error} onRetry={reload} />
      ) : tickets.length === 0 ? (
        <EmptyBlock
          title={filtered ? 'No tickets match these filters' : 'No tickets in this view'}
          hint={
            filtered
              ? 'Search matches the subject, the ticket number or the requester’s email.'
              : 'Tickets appear here when users open them from the help centre.'
          }
        />
      ) : (
        <Card title="Active Queue" titleIcon={MessageCircle} padded={false}>
          <ResponsiveTable>
            <table className="w-full text-left text-xs border-collapse">
              <thead>
                <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                  {['Ticket ID', 'Requester', 'Subject', 'Category', 'Priority', 'SLA Clock', 'Status', 'Assignee', 'Action'].map((h) => (
                    <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {tickets.map((t) => (
                  <tr
                    key={t.id}
                    onClick={() => openTicket(t)}
                    className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] cursor-pointer transition"
                  >
                    <td className="p-3 font-mono font-medium text-[#0F1B2D] whitespace-nowrap">{t.ticket_number}</td>
                    <td className="p-3 whitespace-nowrap">
                      <span className="font-medium text-[#0F1B2D]">{t.requester?.display_name || 'Deleted user'}</span>
                      <span className="text-[11px] text-[#A0A7B4] ml-1 capitalize">({roleText(t.requester?.role)})</span>
                    </td>
                    <td className="p-3 font-medium text-[#0F1B2D] max-w-xs truncate" title={t.subject}>
                      {t.subject}
                    </td>
                    <td className="p-3 text-[#4A5568] whitespace-nowrap">{t.category?.label || 'Uncategorised'}</td>
                    <td className="p-3 whitespace-nowrap">
                      <Pill tone={priorityTone(t.priority)}>{t.priority}</Pill>
                    </td>
                    <td className="p-3 whitespace-nowrap">
                      <span className={`font-medium ${slaClass(t.sla?.state)}`}>{slaLabel(t.sla?.state)}</span>
                      {slaDue(t.sla) && <span className="block text-[11px] text-[#718096]">{slaDue(t.sla)}</span>}
                    </td>
                    <td className="p-3 whitespace-nowrap">
                      <Pill tone={statusTone(t.status)}>{statusLabel(t.status)}</Pill>
                    </td>
                    <td className="p-3 text-[#4A5568] whitespace-nowrap">{t.assigned_to?.display_name || 'Unassigned'}</td>
                    <td className="p-3 whitespace-nowrap">
                      <span className="text-xs font-medium text-[#B8955A] hover:underline flex items-center gap-1">
                        Reply <ChevronRight size={13} />
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ResponsiveTable>
          {total > PAGE_SIZE && (
            <div className="flex items-center justify-between border-t border-[#E5E1D8] p-3 text-xs text-[#718096]">
              <span>
                Showing {fmtCount(offset + 1)}–{fmtCount(offset + tickets.length)} of {fmtCount(total)}
              </span>
              <div className="flex gap-2">
                <Btn small secondary disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
                  Previous
                </Btn>
                <Btn small secondary disabled={loading || offset + tickets.length >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>
                  Next
                </Btn>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* Ticket Reply Drawer */}
      {selected && !escalating && (
        <DetailDrawer open onClose={() => setSelected(null)} title={`Ticket ${selected.ticket_number}`}>
          <div className="space-y-4 text-xs">
            {/* Direct Link to Ticket Detail Workspace */}
            <div className="rounded-xl border border-[#E5E1D8] bg-gradient-to-r from-[#FAF8F4] via-amber-50/40 to-[#FAF8F4] p-3.5 flex items-center justify-between gap-3 shadow-xs">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-[#0F1B2D] text-[#B8955A] flex items-center justify-center shrink-0 shadow-xs">
                  <ExternalLink size={16} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-xs text-[#0F1B2D]">Open Full Ticket Workspace</span>
                    <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold bg-[#B8955A]/15 text-[#8C6D37]">
                      {selected.ticket_number}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#718096] truncate mt-0.5">
                    Full conversation thread, internal notes & audit timeline
                  </p>
                </div>
              </div>
              <Link
                href={`/admin/support/${selected.id}`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F1B2D] text-white hover:bg-[#1C2B42] text-xs font-semibold shrink-0 transition shadow-xs group"
                title={`Open ${selected.ticket_number}`}
              >
                <span>Open</span>
                <ArrowRight size={13} className="text-[#B8955A] group-hover:translate-x-0.5 transition-transform" />
              </Link>
            </div>

            <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-sm text-[#0F1B2D]">{selected.subject}</span>
                <span className="inline-flex items-center gap-1.5 shrink-0">
                  <Pill tone={priorityTone(selected.priority)}>{selected.priority}</Pill>
                  <span className="text-[11px] text-[#4A5568]">{statusLabel(selected.status)}</span>
                </span>
              </div>
              <div className="text-[#4A5568] flex flex-wrap items-center gap-2">
                <span>From: <strong>{selected.requester?.display_name || 'Deleted user'}</strong></span>
                <span>• Role: <strong className="capitalize">{roleText(selected.requester?.role)}</strong></span>
                {selected.requester?.verified && <StatChip status="verified" />}
              </div>
            </div>

            <div>
              <span className="text-[#A0A7B4] block text-[11px] mb-1">Requester Inbound Message</span>
              <div className="rounded-xl border border-[#E5E1D8] bg-white p-3.5 text-[#0F1B2D] leading-relaxed whitespace-pre-wrap">
                {selected.first_message || 'No message text.'}
              </div>
            </div>

            <div className="space-y-2 pt-2">
              <label htmlFor="ticket-reply-textarea" className="font-semibold text-[#0F1B2D] block">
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
                className="w-full rounded-xl border border-[#E5E1D8] p-3 text-xs text-[#0F1B2D] outline-none focus:border-[#B8955A]"
              />
              <FieldError>{replyErrors.body}</FieldError>
            </div>

            {actionError && <p role="alert" className="text-[11px] text-rose-700">{actionError}</p>}

            <div className="pt-2 border-t border-[#E5E1D8] space-y-2">
              <div className="flex gap-2">
                <Btn onClick={sendReply} disabled={sending} className="flex-1" icon={Send}>
                  {sending ? 'Sending…' : 'Send Response'}
                </Btn>
                <Btn
                  secondary
                  onClick={() => setEscalating(true)}
                  disabled={selected.status === 'escalated' || selected.status === 'closed'}
                  className="flex-1"
                  icon={ShieldAlert}
                >
                  Escalate
                </Btn>
              </div>
              <Link
                href={`/admin/support/${selected.id}`}
                className="w-full inline-flex items-center justify-center gap-2 rounded-lg border border-[#E5E1D8] bg-white px-3.5 py-2.5 text-xs font-semibold text-[#0F1B2D] hover:bg-[#FAF8F4] hover:border-[#B8955A] transition shadow-xs group"
              >
                <span>Navigate to Dedicated Ticket Page ({selected.ticket_number})</span>
                <ArrowRight size={13} className="text-[#B8955A] group-hover:translate-x-0.5 transition-transform" />
              </Link>
            </div>
          </div>
        </DetailDrawer>
      )}

      {selected && escalating && (
        <ReasonDialog
          title={`Escalate ${selected.ticket_number}`}
          description="The ticket moves to Escalated and stays in the queue until someone resolves it. The reason is recorded in the audit log."
          confirmLabel="Escalate ticket"
          onSubmit={submitEscalation}
          onClose={() => setEscalating(false)}
        />
      )}
    </AdminShell>
  );
}
