'use client';

/**
 * Step 15h: the help centre for signed-in users.
 *
 * - /help: published help articles from /help/articles (search runs on the
 *   server) and the "Open Support Ticket" form (POST /support/tickets).
 * - /help/tickets: my tickets.
 * - /help/tickets/[ticketId]: one of my tickets with its thread and a reply
 *   box. Staff replies carry no staff name; internal notes never reach here.
 */
import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Search, ArrowLeft, ChevronRight, MessageCircle } from 'lucide-react';
import { JobSeekerShell } from './index';
import { JobBtn } from './jobseeker-ui';
import { EmptyBlock, ErrorBlock, FieldError, LoadingBlock, fieldErrorsFrom } from './async-state';
import { api } from '@/lib/api/client';

const STATUS_TEXT = {
  new: 'Received',
  open: 'In progress',
  pending: 'Waiting for you',
  on_hold: 'On hold',
  escalated: 'In progress',
  resolved: 'Resolved',
  closed: 'Closed',
};
const STATUS_CLASS = {
  pending: 'bg-[#FDF3E0] text-[#9A6210]',
  resolved: 'bg-[#E7F3EC] text-[#286749]',
  closed: 'bg-slate-100 text-slate-600',
};

const fmtDateTime = (value) =>
  value
    ? new Date(value).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })
    : '—';

function StatusPill({ status }) {
  return (
    <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${STATUS_CLASS[status] || 'bg-[#F3EBDD] text-[#0F1B2D]'}`}>
      {STATUS_TEXT[status] || status}
    </span>
  );
}

export function HelpPage({ page = 'help', view = 'articles', ticketId }) {
  const router = useRouter();
  const [ticketOpen, setTicketOpen] = useState(false);

  return (
    <JobSeekerShell active="Help" page={page}>
      <div className="space-y-6 max-w-4xl pb-10">
        <header className="rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-sm flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="text-xl md:text-2xl font-serif font-bold text-[#0F1B2D]">
              Help & Support Center
            </h1>
            <p className="text-xs text-[#6B7280] mt-1">
              Frequently asked questions, application guides, and priority scam reporting.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {view === 'articles' ? (
              <Link href="/help/tickets" className="text-xs font-semibold text-[#0F1B2D] underline-offset-2 hover:underline">
                My tickets
              </Link>
            ) : (
              <Link href="/help" className="text-xs font-semibold text-[#0F1B2D] underline-offset-2 hover:underline">
                Help articles
              </Link>
            )}
            <JobBtn primary small onClick={() => setTicketOpen(true)}>
              Open Support Ticket
            </JobBtn>
          </div>
        </header>

        {ticketOpen && (
          <NewTicketForm
            onCancel={() => setTicketOpen(false)}
            onCreated={(ticket) => {
              setTicketOpen(false);
              router.push(`/help/tickets/${ticket.id}`);
            }}
          />
        )}

        {view === 'articles' && <Articles />}
        {view === 'tickets' && <MyTickets />}
        {view === 'ticket' && <TicketThread ticketId={ticketId} />}
      </div>
    </JobSeekerShell>
  );
}

function Articles() {
  const [queryInput, setQueryInput] = useState('');
  const [query, setQuery] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [openSlug, setOpenSlug] = useState(null);
  const [article, setArticle] = useState(null);
  const [articleError, setArticleError] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setQuery(queryInput.trim()), 300);
    return () => clearTimeout(t);
  }, [queryInput]);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    api.help
      .list({ q: query || undefined, audience: 'jobseeker', limit: 20 }, controller.signal)
      .then(setResult)
      .catch((err) => {
        if (err?.name !== 'AbortError') setError(err?.message || 'Could not load the help articles.');
      });
    return () => controller.abort();
  }, [query, reloadKey]);

  useEffect(() => {
    if (!openSlug) return undefined;
    const controller = new AbortController();
    setArticle(null);
    setArticleError('');
    api.help
      .get(openSlug, controller.signal)
      .then(setArticle)
      .catch((err) => {
        if (err?.name !== 'AbortError') setArticleError(err?.message || 'Could not load this article.');
      });
    return () => controller.abort();
  }, [openSlug]);

  const items = result?.items || [];

  return (
    <>
      <div className="relative">
        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#A0A7B4]" size={16} />
        <label htmlFor="help-article-search" className="sr-only">Search help articles</label>
        <input
          id="help-article-search"
          type="text"
          placeholder="Search help articles..."
          value={queryInput}
          maxLength={100}
          onChange={(e) => setQueryInput(e.target.value)}
          className="w-full h-11 pl-10 pr-4 rounded-xl border border-[#E5E1D8] bg-white text-xs text-[#0F1B2D] focus:border-[#B8955A] focus:outline-none"
        />
      </div>

      {error ? (
        <ErrorBlock title="Could not load the help articles" message={error} onRetry={() => setReloadKey((k) => k + 1)} />
      ) : !result ? (
        <LoadingBlock label="Loading help articles" />
      ) : items.length === 0 ? (
        <EmptyBlock
          title={query ? 'No articles match your search' : 'No help articles yet'}
          hint={query ? 'Try other words, or open a support ticket and we will help.' : 'Open a support ticket and our team will help.'}
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {items.map((art) => {
            const open = openSlug === art.slug;
            return (
              <div key={art.id} className={`p-4 rounded-xl border border-[#E5E1D8] bg-white space-y-1.5 shadow-sm ${open ? 'sm:col-span-2' : ''}`}>
                <button
                  type="button"
                  onClick={() => setOpenSlug(open ? null : art.slug)}
                  aria-expanded={open}
                  className="w-full text-left"
                >
                  <h3 className="text-xs font-bold text-[#0F1B2D]">{art.title}</h3>
                  {art.summary && <p className="text-xs text-[#6B7280] leading-relaxed mt-1.5">{art.summary}</p>}
                </button>
                {open && (
                  <div className="pt-2 border-t border-[#E5E1D8] mt-2">
                    {articleError ? (
                      <p role="alert" className="text-xs text-[#B42318]">{articleError}</p>
                    ) : !article ? (
                      <p role="status" className="text-xs text-[#6B7280]">Loading…</p>
                    ) : (
                      <p className="text-xs text-[#0F1B2D] leading-relaxed whitespace-pre-wrap">{article.body}</p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </>
  );
}

function NewTicketForm({ onCancel, onCreated }) {
  const [categories, setCategories] = useState([]);
  const [subject, setSubject] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [body, setBody] = useState('');
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api.support
      .categories(controller.signal)
      .then((res) => setCategories(res.items))
      .catch(() => {}); // the ticket can still be sent without a category
    return () => controller.abort();
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setErrors({});
    setFormError('');
    try {
      const ticket = await api.support.create({
        subject: subject.trim(),
        body: body.trim(),
        category_id: categoryId || null,
      });
      onCreated(ticket);
    } catch (err) {
      const fields = fieldErrorsFrom(err);
      setErrors(fields);
      if (!['subject', 'body', 'category_id'].some((k) => fields[k])) {
        setFormError(err?.message || 'The ticket could not be sent.');
      }
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="rounded-xl border border-[#D4C3A3] bg-[#FFF8E8] p-5 space-y-3">
      <h3 className="text-sm font-bold text-[#0F1B2D]">Create Support Ticket</h3>
      <div>
        <label htmlFor="ticket-subject" className="block text-[11px] font-semibold text-[#4A5568] mb-1">Subject</label>
        <input
          id="ticket-subject"
          type="text"
          value={subject}
          maxLength={200}
          onChange={(e) => setSubject(e.target.value)}
          aria-invalid={Boolean(errors.subject)}
          placeholder="A short summary, e.g. Cannot upload my resume"
          className="w-full h-10 px-3 rounded-lg border border-[#E5E1D8] bg-white text-xs text-[#0F1B2D] focus:outline-none"
        />
        <FieldError>{errors.subject}</FieldError>
      </div>
      <div>
        <label htmlFor="ticket-category" className="block text-[11px] font-semibold text-[#4A5568] mb-1">Category</label>
        <select
          id="ticket-category"
          value={categoryId}
          onChange={(e) => setCategoryId(e.target.value)}
          aria-invalid={Boolean(errors.category_id)}
          className="w-full h-10 px-3 rounded-lg border border-[#E5E1D8] bg-white text-xs text-[#0F1B2D] focus:outline-none"
        >
          <option value="">Not sure</option>
          {categories.map((c) => (
            <option key={c.id} value={c.id}>{c.label}</option>
          ))}
        </select>
        <FieldError>{errors.category_id}</FieldError>
      </div>
      <div>
        <label htmlFor="ticket-body" className="block text-[11px] font-semibold text-[#4A5568] mb-1">Details</label>
        <textarea
          id="ticket-body"
          rows={3}
          value={body}
          maxLength={5000}
          onChange={(e) => setBody(e.target.value)}
          aria-invalid={Boolean(errors.body)}
          placeholder="Describe your question or issue in detail..."
          className="w-full p-3 rounded-lg border border-[#E5E1D8] bg-white text-xs text-[#0F1B2D] focus:outline-none"
        />
        <FieldError>{errors.body}</FieldError>
      </div>
      {formError && <p role="alert" className="text-xs text-[#B42318]">{formError}</p>}
      <div className="flex justify-end gap-2">
        <JobBtn secondary small onClick={onCancel} disabled={saving}>
          Cancel
        </JobBtn>
        <JobBtn primary small type="submit" disabled={saving}>
          {saving ? 'Sending…' : 'Submit Ticket'}
        </JobBtn>
      </div>
    </form>
  );
}

const TICKET_PAGE = 20;

function MyTickets() {
  const [offset, setOffset] = useState(0);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setError('');
    api.support
      .list({ limit: TICKET_PAGE, offset }, controller.signal)
      .then(setResult)
      .catch((err) => {
        if (err?.name !== 'AbortError') setError(err?.message || 'Could not load your tickets.');
      });
    return () => controller.abort();
  }, [offset, reloadKey]);

  if (error) return <ErrorBlock title="Could not load your tickets" message={error} onRetry={() => setReloadKey((k) => k + 1)} />;
  if (!result) return <LoadingBlock label="Loading your tickets" />;
  if (result.items.length === 0) {
    return <EmptyBlock title="You have no support tickets" hint="Use Open Support Ticket above if you need help from our team." />;
  }
  return (
    <div className="rounded-xl border border-[#E5E1D8] bg-white shadow-sm">
      <h2 className="px-4 pt-4 pb-2 text-sm font-bold text-[#0F1B2D]">My tickets</h2>
      <ul>
        {result.items.map((t) => (
          <li key={t.id} className="border-t border-[#E5E1D8]">
            <Link href={`/help/tickets/${t.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-[#FAF8F4]">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] text-[#B8955A]">{t.ticket_number}</span>
                  <StatusPill status={t.status} />
                </div>
                <p className="text-xs font-semibold text-[#0F1B2D] truncate mt-0.5">{t.subject}</p>
                <p className="text-[11px] text-[#6B7280]">
                  {t.category?.label ? `${t.category.label} · ` : ''}Updated {fmtDateTime(t.updated_at)}
                </p>
              </div>
              <ChevronRight size={14} className="text-[#A0A7B4] shrink-0" />
            </Link>
          </li>
        ))}
      </ul>
      {result.total > TICKET_PAGE && (
        <div className="flex items-center justify-between border-t border-[#E5E1D8] px-4 py-3 text-xs text-[#6B7280]">
          <span>
            {offset + 1}–{offset + result.items.length} of {result.total}
          </span>
          <div className="flex gap-2">
            <JobBtn secondary small disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - TICKET_PAGE))}>Previous</JobBtn>
            <JobBtn secondary small disabled={offset + result.items.length >= result.total} onClick={() => setOffset(offset + TICKET_PAGE)}>Next</JobBtn>
          </div>
        </div>
      )}
    </div>
  );
}

function TicketThread({ ticketId }) {
  const [ticket, setTicket] = useState(null);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [reply, setReply] = useState('');
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!ticketId) return undefined;
    const controller = new AbortController();
    setError('');
    api.support
      .get(ticketId, controller.signal)
      .then(setTicket)
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setError(err?.status === 404 ? 'We could not find this ticket.' : err?.message || 'Could not load this ticket.');
        }
      });
    return () => controller.abort();
  }, [ticketId, reloadKey]);

  const send = useCallback(
    async (e) => {
      e.preventDefault();
      if (!reply.trim()) {
        setErrors({ body: 'Write a reply first.' });
        return;
      }
      setSaving(true);
      setErrors({});
      setFormError('');
      try {
        setTicket(await api.support.reply(ticketId, { body: reply.trim() }));
        setReply('');
      } catch (err) {
        const fields = fieldErrorsFrom(err);
        setErrors(fields);
        if (!fields.body) setFormError(err?.message || 'Your reply could not be sent.');
      } finally {
        setSaving(false);
      }
    },
    [reply, ticketId],
  );

  const back = (
    <Link href="/help/tickets" className="inline-flex items-center gap-1 text-xs text-[#6B7280] hover:text-[#0F1B2D]">
      <ArrowLeft size={13} /> My tickets
    </Link>
  );

  if (error) {
    return (
      <div className="space-y-3">
        {back}
        <ErrorBlock title="Could not load this ticket" message={error} onRetry={() => setReloadKey((k) => k + 1)} />
      </div>
    );
  }
  if (!ticket) return <LoadingBlock label="Loading ticket" />;

  return (
    <div className="space-y-3">
      {back}
      <div className="rounded-xl border border-[#E5E1D8] bg-white p-5 shadow-sm space-y-4">
        <div>
          <div className="flex items-center gap-2">
            <span className="font-mono text-[11px] text-[#B8955A]">{ticket.ticket_number}</span>
            <StatusPill status={ticket.status} />
            {ticket.category?.label && <span className="text-[11px] text-[#6B7280]">{ticket.category.label}</span>}
          </div>
          <h2 className="text-base font-serif font-bold text-[#0F1B2D] mt-1">{ticket.subject}</h2>
        </div>

        <div className="space-y-3">
          {ticket.messages.map((m) => (
            <div
              key={m.id}
              className={`p-3 rounded-xl border text-xs leading-relaxed ${
                m.from_staff ? 'border-[#B8955A]/30 bg-[#FAF8F4] ml-6' : 'border-[#E5E1D8] bg-white mr-6'
              }`}
            >
              <div className="flex items-center justify-between mb-1">
                <span className="font-bold text-[#0F1B2D] inline-flex items-center gap-1">
                  {m.from_staff && <MessageCircle size={12} className="text-[#B8955A]" />}
                  {m.from_staff ? 'Forma support' : 'You'}
                </span>
                <span className="text-[11px] text-[#A0A7B4]">{fmtDateTime(m.created_at)}</span>
              </div>
              <p className="text-[#0F1B2D] whitespace-pre-wrap">{m.body}</p>
            </div>
          ))}
        </div>

        {ticket.status === 'closed' ? (
          <p className="text-xs text-[#6B7280] border-t border-[#E5E1D8] pt-3">
            This ticket is closed. Open a new ticket if you still need help.
          </p>
        ) : (
          <form onSubmit={send} className="border-t border-[#E5E1D8] pt-3 space-y-2">
            <label htmlFor="ticket-reply-box" className="block text-[11px] font-semibold text-[#4A5568]">Reply</label>
            <textarea
              id="ticket-reply-box"
              rows={3}
              value={reply}
              maxLength={5000}
              onChange={(e) => setReply(e.target.value)}
              aria-invalid={Boolean(errors.body)}
              placeholder={ticket.status === 'resolved' ? 'Replying reopens this ticket…' : 'Add more details or answer our question…'}
              className="w-full p-3 rounded-lg border border-[#E5E1D8] bg-white text-xs text-[#0F1B2D] focus:outline-none"
            />
            <FieldError>{errors.body}</FieldError>
            {formError && <p role="alert" className="text-xs text-[#B42318]">{formError}</p>}
            <div className="flex justify-end">
              <JobBtn primary small type="submit" disabled={saving}>
                {saving ? 'Sending…' : 'Send reply'}
              </JobBtn>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
