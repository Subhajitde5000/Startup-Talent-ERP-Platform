'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHeader,
  StatCard,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { FieldError } from '@/components/async-state';
import { api, ApiError } from '@/lib/api/client';
import { InvestorDisclaimer } from '../investor-data';
import InvestorCommitmentsLoading, { CommitmentsSkeleton } from './loading';

// Tab -> commitment statuses it shows.
const TAB_STATUSES = {
  Active: ['pledged', 'documented', 'funded'],
  'Awaiting funds': ['pledged', 'documented'],
  Closed: ['funded'],
  Cancelled: ['cancelled'],
};

const TAB_ITEMS = ['Active', 'Awaiting funds', 'Closed', 'Cancelled'];

function statusBadgeVariant(status) {
  if (status === 'funded') return 'green';
  if (status === 'cancelled') return 'warn';
  return 'neutral';
}

function formatShortDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function CommitmentsContent() {
  const { toast } = useToast();
  const [tab, setTab] = useState('Active');
  const [modalOpen, setModalOpen] = useState(false);

  const [commitments, setCommitments] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // New-commitment modal: accepted offers to link against.
  const [acceptedOffers, setAcceptedOffers] = useState([]);
  const [form, setForm] = useState({ offer_id: '', amount: '', committed_on: '', reference: '' });
  const [formErrors, setFormErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const page = await api.commitments.list({ limit: 100 });
      setCommitments(page.items);
    } catch (err) {
      setError(err?.message || 'Could not load your commitments.');
      setCommitments([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const loadAcceptedOffers = useCallback(async () => {
    try {
      const page = await api.offers.list({ status: 'accepted', limit: 50 });
      setAcceptedOffers(page.items);
    } catch {
      setAcceptedOffers([]);
    }
  }, []);

  useEffect(() => {
    if (modalOpen) loadAcceptedOffers();
  }, [modalOpen, loadAcceptedOffers]);

  const filtered = useMemo(() => {
    if (tab === 'Active') return commitments.filter((c) => c.status !== 'cancelled');
    const statuses = TAB_STATUSES[tab] || [];
    return commitments.filter((c) => statuses.includes(c.status));
  }, [commitments, tab]);

  const stats = useMemo(() => {
    const active = commitments.filter((c) => c.status !== 'cancelled');
    const funded = commitments.filter((c) => c.status === 'funded');
    const pending = commitments.filter((c) => c.status === 'pledged' || c.status === 'documented');
    const sum = (rows) => rows.reduce((s, c) => s + (parseFloat(c.amount) || 0), 0);
    return {
      total: sum(active),
      sent: sum(funded),
      pending: sum(pending),
      activeCount: active.length,
      fundedCount: funded.length,
    };
  }, [commitments]);

  const fmtMoney = (n) =>
    new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 0,
    }).format(n);

  const selectedOffer = acceptedOffers.find((o) => o.id === form.offer_id);

  const onCreate = async (e) => {
    e.preventDefault();
    setFormErrors({});
    if (!form.offer_id) {
      setFormErrors({ offer_id: 'Select an accepted offer to commit against.' });
      return;
    }
    const amountNum = parseFloat(String(form.amount).replace(/[^0-9.]/g, ''));
    if (!amountNum || amountNum <= 0) {
      setFormErrors({ amount: 'Enter a valid amount.' });
      return;
    }
    setSaving(true);
    try {
      await api.commitments.create({
        round_id: selectedOffer.round_id,
        offer_id: selectedOffer.id,
        amount: amountNum,
        currency: selectedOffer.currency,
        committed_on: form.committed_on || null,
        reference: form.reference || null,
      });
      toast({ title: 'Commitment recorded.', variant: 'success' });
      setModalOpen(false);
      setForm({ offer_id: '', amount: '', committed_on: '', reference: '' });
      await load();
    } catch (err) {
      if (err instanceof ApiError) {
        setFormErrors(
          Object.fromEntries(
            (err.details || []).map((d) => {
              const key = Array.isArray(d.loc) ? d.loc[d.loc.length - 1] : '';
              return [key, d.msg || 'Invalid value.'];
            })
          )
        );
      }
      const msg = err instanceof ApiError ? err.message : 'Could not record the commitment.';
      setError(msg);
      toast({ title: msg, variant: 'error' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Deal flow', href: '/investor/dashboard' },
            { label: 'Commitments' },
          ]}
          title="Commitments & capital allocation"
          subtitle="Track capital commitments, definitive documents and funds settlement."
          actions={
            <Button variant="primary" onClick={() => setModalOpen(true)}>
              <Icon name="add" size={16} />
              Record commitment
            </Button>
          }
        />

        {loading && <CommitmentsSkeleton />}

        {!loading && error && !commitments.length && (
          <Card variant="warn">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 16,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <Icon name="warning" size={20} />
                <div>
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                    Could not load your commitments
                  </h2>
                  <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                    {error}
                  </p>
                </div>
              </div>
              <Button variant="primary" onClick={load}>
                Retry
              </Button>
            </div>
          </Card>
        )}

        {!loading && (!error || commitments.length > 0) && (
          <>
            {/* Row 1: 5 Stat Cards */}
            <div className="fm-row">
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Total committed"
                  icon="commitments"
                  value={commitments.length > 0 ? fmtMoney(stats.total) : undefined}
                  actionLabel={commitments.length === 0 ? 'Record commitment' : undefined}
                  onAction={commitments.length === 0 ? () => setModalOpen(true) : undefined}
                  hint={commitments.length > 0 ? 'Active allocation' : undefined}
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Funds sent"
                  icon="done"
                  value={commitments.length > 0 ? fmtMoney(stats.sent) : undefined}
                  hint="Settled capital"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Funds pending"
                  icon="calendar"
                  value={commitments.length > 0 ? fmtMoney(stats.pending) : undefined}
                  hint="Pledged & documented"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Active commitments"
                  icon="offers"
                  value={commitments.length > 0 ? stats.activeCount : undefined}
                  hint="Non-cancelled"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Funded"
                  icon="done"
                  value={commitments.length > 0 ? stats.fundedCount : undefined}
                  hint="Completed wires"
                />
              </div>
            </div>

            {commitments.length === 0 ? (
              <Card>
                <EmptyState
                  icon="commitments"
                  title="No commitments yet"
                  description="Record a commitment against an accepted offer to start tracking capital allocation."
                  actionLabel="Record commitment"
                  onAction={() => setModalOpen(true)}
                />
              </Card>
            ) : (
              <Tabs
                value={tab}
                onValueChange={setTab}
                items={TAB_ITEMS.map((t) => ({
                  value: t,
                  label: t,
                  content:
                    t !== tab ? null : (
                      <div key={tab} style={{ animation: 'fmTabIn 150ms var(--fm-ease-out)' }}>
                        <style>{'@keyframes fmTabIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }'}</style>

                        <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                          {/* Left Column: Commitment Registry */}
                          <div style={{ flex: '1.6 1 420px', minWidth: 0 }}>
                            <Card style={{ padding: 0, overflow: 'hidden' }}>
                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: 12,
                                  padding: '16px 20px',
                                  borderBottom: '1px solid var(--fm-border)',
                                }}
                              >
                                <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                                  Commitment registry
                                </h2>
                                <span className="fm-muted" style={{ fontSize: 13 }}>
                                  {filtered.length} shown
                                </span>
                              </div>

                              {filtered.length === 0 ? (
                                <div style={{ padding: 24 }}>
                                  <EmptyState
                                    icon="commitments"
                                    title="No commitments in this view"
                                    description="Switch back to Active to view your open and funded commitments."
                                    actionLabel="Show active"
                                    onAction={() => setTab('Active')}
                                  />
                                </div>
                              ) : (
                                <div style={{ overflowX: 'auto' }}>
                                  <table
                                    style={{
                                      width: '100%',
                                      minWidth: 860,
                                      borderCollapse: 'collapse',
                                      textAlign: 'left',
                                      fontSize: 13,
                                    }}
                                  >
                                    <thead>
                                      <tr
                                        style={{
                                          borderBottom: '1px solid var(--fm-border)',
                                          background: 'var(--fm-bg)',
                                          color: 'var(--fm-muted)',
                                        }}
                                      >
                                        {[
                                          'Startup & Round',
                                          'Amount',
                                          'Linked Offer',
                                          'Status',
                                          'Committed',
                                          'Funded',
                                          'Reference',
                                          'Actions',
                                        ].map((x) => (
                                          <th key={x} style={{ padding: '12px 14px', fontWeight: 600, fontSize: 12 }}>
                                            {x}
                                          </th>
                                        ))}
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {filtered.map((c) => (
                                        <tr key={c.id} style={{ borderBottom: '1px solid var(--fm-border)' }}>
                                          <td style={{ padding: '12px 14px', fontWeight: 600 }}>
                                            {c.startup_name}
                                            {c.round_target ? (
                                              <span
                                                className="fm-muted"
                                                style={{ display: 'block', fontSize: 11.5, fontWeight: 400 }}
                                              >
                                                {c.round_target} {c.round_currency || ''}
                                              </span>
                                            ) : null}
                                          </td>
                                          <td style={{ padding: '12px 14px', fontWeight: 600 }}>
                                            {c.amount} {c.currency}
                                          </td>
                                          <td style={{ padding: '12px 14px' }}>
                                            {c.offer_id ? (
                                              <Link href={`/investor/offers/${c.offer_id}`} className="fm-link">
                                                View offer
                                              </Link>
                                            ) : (
                                              '—'
                                            )}
                                          </td>
                                          <td style={{ padding: '12px 14px' }}>
                                            <Badge variant={statusBadgeVariant(c.status)}>
                                              {c.status}
                                            </Badge>
                                          </td>
                                          <td style={{ padding: '12px 14px' }}>
                                            {formatShortDate(c.committed_on)}
                                          </td>
                                          <td style={{ padding: '12px 14px' }}>
                                            {formatShortDate(c.funded_on)}
                                          </td>
                                          <td style={{ padding: '12px 14px' }}>{c.reference || '—'}</td>
                                          <td style={{ padding: '12px 14px' }}>
                                            <Link
                                              href={`/investor/commitments/${c.id}`}
                                              className="fm-btn fm-btn--ghost fm-btn--sm"
                                            >
                                              View details
                                              <Icon name="next" size={16} />
                                            </Link>
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              )}
                            </Card>
                          </div>

                          {/* Right Column: Hero + Summary */}
                          <div
                            style={{
                              flex: '1 1 280px',
                              minWidth: 0,
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 'var(--fm-gap)',
                            }}
                          >
                            <Card variant="hero">
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                                <span className="fm-eyebrow" style={{ color: 'var(--fm-gold)' }}>
                                  Capital allocation
                                </span>
                                <h2
                                  className="fm-display"
                                  style={{ margin: 0, fontSize: 22, fontWeight: 700, color: 'var(--fm-cream)' }}
                                >
                                  {fmtMoney(stats.total)}
                                </h2>
                                <p style={{ margin: 0, fontSize: 13.5, opacity: 0.9, lineHeight: 1.55 }}>
                                  {fmtMoney(stats.sent)} settled across {stats.fundedCount} funded{' '}
                                  {stats.fundedCount === 1 ? 'commitment' : 'commitments'};{' '}
                                  {fmtMoney(stats.pending)} awaiting documentation or wire.
                                </p>
                                <div style={{ marginTop: 4 }}>
                                  <Button variant="light" size="sm" onClick={() => setModalOpen(true)}>
                                    <Icon name="add" size={16} />
                                    Record commitment
                                  </Button>
                                </div>
                              </div>
                            </Card>

                            <Card>
                              <h3 className="fm-display" style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 700 }}>
                                Settlement workflow
                              </h3>
                              <p className="fm-muted" style={{ margin: '0 0 12px', fontSize: 13, lineHeight: 1.55 }}>
                                Commitments link to accepted term sheet offers and move from pledged → documented → funded.
                              </p>
                              <Link href="/investor/offers" className="fm-btn fm-btn--ghost fm-btn--sm">
                                <Icon name="offers" size={16} />
                                View offers
                              </Link>
                            </Card>
                          </div>
                        </div>
                      </div>
                    ),
                }))}
              />
            )}
          </>
        )}

        <InvestorDisclaimer
          onLearnMore={() => toast({ title: 'Platform disclaimer opened.', variant: 'info' })}
        />

        <Modal
          open={modalOpen}
          onOpenChange={setModalOpen}
          title="Record commitment"
          description="Link a capital commitment to an accepted term sheet offer."
        >
          <form
            onSubmit={onCreate}
            style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 12 }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label htmlFor="comm-offer" style={{ fontSize: 13, fontWeight: 600 }}>
                Accepted term sheet offer
              </label>
              <select
                id="comm-offer"
                className="fm-select"
                value={form.offer_id}
                onChange={(e) => {
                  const offer = acceptedOffers.find((o) => o.id === e.target.value);
                  setForm((f) => ({
                    ...f,
                    offer_id: e.target.value,
                    amount: offer ? String(offer.amount) : '',
                  }));
                }}
              >
                <option value="">Select an accepted offer…</option>
                {acceptedOffers.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.startup_name} · {o.amount} {o.currency}
                  </option>
                ))}
              </select>
              {formErrors.offer_id && <FieldError>{formErrors.offer_id}</FieldError>}
              {acceptedOffers.length === 0 && (
                <p className="fm-muted" style={{ margin: 0, fontSize: 12.5 }}>
                  No accepted offers yet. An offer must be accepted before a commitment can be recorded.
                </p>
              )}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label htmlFor="comm-amount" style={{ fontSize: 13, fontWeight: 600 }}>
                Commitment amount
              </label>
              <input
                id="comm-amount"
                type="number"
                min="0"
                className="fm-input"
                value={form.amount}
                onChange={(e) => setForm({ ...form, amount: e.target.value })}
              />
              {formErrors.amount && <FieldError>{formErrors.amount}</FieldError>}
            </div>

            <label
              htmlFor="comm-date"
              style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
            >
              Committed on
              <input
                id="comm-date"
                type="date"
                className="fm-input"
                value={form.committed_on}
                onChange={(e) => setForm({ ...form, committed_on: e.target.value })}
              />
            </label>

            <label
              htmlFor="comm-ref"
              style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
            >
              Reference (optional)
              <input
                id="comm-ref"
                className="fm-input"
                value={form.reference}
                onChange={(e) => setForm({ ...form, reference: e.target.value })}
              />
            </label>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
              <Button type="button" variant="ghost" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={saving}>
                {saving ? 'Recording…' : 'Record commitment'}
              </Button>
            </div>
          </form>
        </Modal>
      </div>
    </AppShell>
  );
}

export default function InvestorCommitmentsPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<InvestorCommitmentsLoading />}>
        <CommitmentsContent />
      </Suspense>
    </ToastProvider>
  );
}
