'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  Modal,
  PageHeader,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { FieldError } from '@/components/async-state';
import { api, ApiError } from '@/lib/api/client';
import { InvestorDisclaimer } from '../investor-data';
import InvestorPortfolioLoading, { PortfolioSkeleton } from './loading';

const INSTRUMENTS = ['equity', 'safe', 'convertible_note', 'ccd', 'ccps', 'debt', 'other'];

const VIEW_OPTIONS = [
  { value: 'Cards', label: 'Cards' },
  { value: 'Table', label: 'Table' },
];

function statusBadgeVariant(status) {
  if (status === 'active') return 'green';
  if (status === 'written_off') return 'warn';
  return 'neutral';
}

function formatShortDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function PortfolioContent() {
  const { toast } = useToast();
  const [view, setView] = useState('Cards');
  const [modalOpen, setModalOpen] = useState(false);

  const [holdings, setHoldings] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Add-holding modal: startups to pick from (discovery module).
  const [startups, setStartups] = useState([]);
  const [form, setForm] = useState({
    startup_org_id: '',
    instrument: 'safe',
    invested_amount: '',
    ownership_pct: '',
    invested_on: '',
  });
  const [formErrors, setFormErrors] = useState({});
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const page = await api.commitments.listHoldings({ limit: 100 });
      setHoldings(page.items);
    } catch (err) {
      setError(err?.message || 'Could not load your portfolio.');
      setHoldings([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (modalOpen) {
      api.investorDiscovery
        .list({ limit: 50 })
        .then((page) => setStartups(page.items))
        .catch(() => setStartups([]));
    }
  }, [modalOpen]);

  const stats = useMemo(() => {
    const sum = (rows) => rows.reduce((s, h) => s + (parseFloat(h.invested_amount) || 0), 0);
    return {
      companies: holdings.length,
      total: sum(holdings),
      active: holdings.filter((h) => h.status === 'active').length,
      exited: holdings.filter((h) =>
        ['exited', 'partially_exited', 'written_off'].includes(h.status)
      ).length,
    };
  }, [holdings]);

  const fmtMoney = (n) =>
    new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 0,
    }).format(n);

  const onCreate = async (e) => {
    e.preventDefault();
    setFormErrors({});
    if (!form.startup_org_id) {
      setFormErrors({ startup_org_id: 'Choose a company.' });
      return;
    }
    const amountNum = parseFloat(String(form.invested_amount).replace(/[^0-9.]/g, ''));
    if (!amountNum || amountNum <= 0) {
      setFormErrors({ invested_amount: 'Enter a valid amount.' });
      return;
    }
    setSaving(true);
    try {
      await api.commitments.createHolding({
        startup_org_id: form.startup_org_id,
        instrument: form.instrument,
        invested_amount: amountNum,
        currency: 'INR',
        ownership_pct: form.ownership_pct ? parseFloat(form.ownership_pct) : null,
        invested_on: form.invested_on || null,
      });
      toast({ title: 'Portfolio holding recorded.', variant: 'success' });
      setModalOpen(false);
      setForm({
        startup_org_id: '',
        instrument: 'safe',
        invested_amount: '',
        ownership_pct: '',
        invested_on: '',
      });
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
      const msg = err instanceof ApiError ? err.message : 'Could not add this holding.';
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
            { label: 'Portfolio' },
          ]}
          title="Portfolio overview"
          subtitle="Updates, metrics and performance reports from companies you funded."
          actions={
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <FilterChips options={VIEW_OPTIONS} value={view} onChange={setView} />
              <Button variant="primary" onClick={() => setModalOpen(true)}>
                <Icon name="add" size={16} />
                Add holding
              </Button>
            </div>
          }
        />

        {loading && <PortfolioSkeleton />}

        {!loading && error && !holdings.length && (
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
                    Could not load your portfolio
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

        {!loading && (!error || holdings.length > 0) && (
          <>
            {/* Row 1: 5 Stat Cards */}
            <div className="fm-row">
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Companies"
                  icon="startupProfile"
                  value={holdings.length > 0 ? stats.companies : undefined}
                  actionLabel={holdings.length === 0 ? 'Add holding' : undefined}
                  onAction={holdings.length === 0 ? () => setModalOpen(true) : undefined}
                  hint={holdings.length > 0 ? 'In portfolio' : undefined}
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Total invested"
                  icon="commitments"
                  value={holdings.length > 0 ? fmtMoney(stats.total) : undefined}
                  hint="Cost basis"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Active holdings"
                  icon="done"
                  value={holdings.length > 0 ? stats.active : undefined}
                  hint="Currently active"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Exited"
                  icon="revenue"
                  value={holdings.length > 0 ? stats.exited : undefined}
                  hint="Realized / written off"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Reported value"
                  icon="analytics"
                  hint="Startup-disclosed rounds"
                />
              </div>
            </div>

            <Banner>
              Reported values reflect startup-disclosed round valuations and metric updates, not
              liquid secondary market valuations.
            </Banner>

            {holdings.length === 0 ? (
              <Card>
                <EmptyState
                  icon="analytics"
                  title="No portfolio holdings yet"
                  description="Add a holding to track companies you have invested in."
                  actionLabel="Add holding"
                  onAction={() => setModalOpen(true)}
                />
              </Card>
            ) : (
              <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                {/* Left Column */}
                <div
                  style={{
                    flex: '1.6 1 420px',
                    minWidth: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 'var(--fm-gap)',
                  }}
                >
                  <div key={view} style={{ animation: 'fmViewIn 150ms var(--fm-ease-out)' }}>
                    <style>{'@keyframes fmViewIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }'}</style>
                    {view === 'Cards' ? (
                      <div className="fm-row">
                        {holdings.map((h) => (
                          <div key={h.id} style={{ flex: '1 1 280px', minWidth: 0 }}>
                            <Card>
                              <div
                                style={{
                                  display: 'flex',
                                  justifyContent: 'space-between',
                                  alignItems: 'flex-start',
                                  gap: 12,
                                }}
                              >
                                <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                                  <Avatar name={h.startup_name || 'Startup'} size={36} />
                                  <div style={{ minWidth: 0 }}>
                                    <div className="fm-display" style={{ fontSize: 16, fontWeight: 700 }}>
                                      {h.startup_name}
                                    </div>
                                    <div className="fm-muted" style={{ fontSize: 12.5 }}>
                                      {h.startup_sector || '—'}
                                    </div>
                                  </div>
                                </div>
                                <Badge variant={statusBadgeVariant(h.status)}>{h.status}</Badge>
                              </div>

                              <div
                                style={{
                                  display: 'grid',
                                  gridTemplateColumns: '1fr 1fr',
                                  gap: 12,
                                  padding: '14px 0',
                                  margin: '12px 0',
                                  borderTop: '1px solid var(--fm-border)',
                                  borderBottom: '1px solid var(--fm-border)',
                                  fontSize: 12.5,
                                }}
                              >
                                <div>
                                  <span className="fm-muted" style={{ display: 'block' }}>
                                    Invested
                                  </span>
                                  <strong style={{ display: 'block', marginTop: 4 }}>
                                    {h.invested_amount} {h.currency} · {h.instrument}
                                  </strong>
                                </div>
                                <div>
                                  <span className="fm-muted" style={{ display: 'block' }}>
                                    Est. Ownership
                                  </span>
                                  <strong style={{ display: 'block', marginTop: 4 }}>
                                    {h.ownership_pct ? `${h.ownership_pct}%` : '—'}
                                  </strong>
                                </div>
                                <div>
                                  <span className="fm-muted" style={{ display: 'block' }}>
                                    Invested on
                                  </span>
                                  <strong style={{ display: 'block', marginTop: 4 }}>
                                    {formatShortDate(h.invested_on)}
                                  </strong>
                                </div>
                                <div>
                                  <span className="fm-muted" style={{ display: 'block' }}>
                                    Exit value
                                  </span>
                                  <strong style={{ display: 'block', marginTop: 4 }}>
                                    {h.exit_value || '—'}
                                  </strong>
                                </div>
                              </div>

                              <Link
                                href={`/investor/portfolio/${h.startup_slug || h.startup_org_id}`}
                                className="fm-btn fm-btn--ghost fm-btn--sm"
                              >
                                Open company view
                                <Icon name="next" size={16} />
                              </Link>
                            </Card>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <Card style={{ padding: 0, overflow: 'hidden' }}>
                        <div style={{ overflowX: 'auto' }}>
                          <table
                            style={{
                              width: '100%',
                              minWidth: 760,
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
                                {['Company', 'Invested', 'Date', 'Ownership', 'Instrument', 'Status', 'Actions'].map((x) => (
                                  <th key={x} style={{ padding: '12px 14px', fontWeight: 600, fontSize: 12 }}>
                                    {x}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody>
                              {holdings.map((h) => (
                                <tr key={h.id} style={{ borderBottom: '1px solid var(--fm-border)' }}>
                                  <td style={{ padding: '12px 14px', fontWeight: 600 }}>
                                    {h.startup_name}
                                  </td>
                                  <td style={{ padding: '12px 14px', fontWeight: 600 }}>
                                    {h.invested_amount} {h.currency}
                                  </td>
                                  <td style={{ padding: '12px 14px' }}>
                                    {formatShortDate(h.invested_on)}
                                  </td>
                                  <td style={{ padding: '12px 14px' }}>
                                    {h.ownership_pct ? `${h.ownership_pct}%` : '—'}
                                  </td>
                                  <td style={{ padding: '12px 14px' }}>{h.instrument}</td>
                                  <td style={{ padding: '12px 14px' }}>
                                    <Badge variant={statusBadgeVariant(h.status)}>{h.status}</Badge>
                                  </td>
                                  <td style={{ padding: '12px 14px' }}>
                                    <Link
                                      href={`/investor/portfolio/${h.startup_slug || h.startup_org_id}`}
                                      className="fm-btn fm-btn--ghost fm-btn--sm"
                                    >
                                      View
                                      <Icon name="next" size={16} />
                                    </Link>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </Card>
                    )}
                  </div>

                  {/* Performance & Overdue row */}
                  <div className="fm-row">
                    <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                      <Card>
                        <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>
                          Quarterly portfolio deployment trend
                        </h2>
                        <EmptyState
                          icon="revenue"
                          title="Deployment trend arrives later"
                          description="Aggregate deployment and performance metrics are computed with the portfolio metrics step (a later step)."
                        />
                      </Card>
                    </div>
                    <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                      <Card>
                        <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>
                          Action required updates
                        </h2>
                        <EmptyState
                          icon="calendar"
                          title="Company updates arrive later"
                          description="Quarterly updates and overdue-tracking are part of the portfolio updates step (a later step)."
                        />
                      </Card>
                    </div>
                  </div>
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
                        Capital deployed
                      </span>
                      <h2
                        className="fm-display"
                        style={{ margin: 0, fontSize: 22, fontWeight: 700, color: 'var(--fm-cream)' }}
                      >
                        {fmtMoney(stats.total)}
                      </h2>
                      <p style={{ margin: 0, fontSize: 13.5, opacity: 0.9, lineHeight: 1.55 }}>
                        Across {stats.companies} portfolio{' '}
                        {stats.companies === 1 ? 'company' : 'companies'} ({stats.active} active).
                      </p>
                      <div style={{ marginTop: 4 }}>
                        <Button variant="light" size="sm" onClick={() => setModalOpen(true)}>
                          <Icon name="add" size={16} />
                          Add holding
                        </Button>
                      </div>
                    </div>
                  </Card>

                  <Card>
                    <h3 className="fm-display" style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 700 }}>
                      Commitments &amp; settlement
                    </h3>
                    <p className="fm-muted" style={{ margin: '0 0 12px', fontSize: 13, lineHeight: 1.55 }}>
                      Track pledged capital, definitive documents, and wired funds before adding companies to your portfolio.
                    </p>
                    <Link href="/investor/commitments" className="fm-btn fm-btn--ghost fm-btn--sm">
                      <Icon name="commitments" size={16} />
                      View commitments
                    </Link>
                  </Card>
                </div>
              </div>
            )}
          </>
        )}

        <InvestorDisclaimer
          onLearnMore={() => toast({ title: 'Platform disclaimer opened.', variant: 'info' })}
        />

        <Modal
          open={modalOpen}
          onOpenChange={setModalOpen}
          title="Add portfolio company"
          description="Record an existing or newly closed investment holding."
        >
          <form
            onSubmit={onCreate}
            style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 12 }}
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label htmlFor="h-name" style={{ fontSize: 13, fontWeight: 600 }}>
                Company
              </label>
              <select
                id="h-name"
                className="fm-select"
                value={form.startup_org_id}
                onChange={(e) => setForm({ ...form, startup_org_id: e.target.value })}
              >
                <option value="">Select a company…</option>
                {startups.map((s) => (
                  <option key={s.org_id} value={s.org_id}>
                    {s.name}
                  </option>
                ))}
              </select>
              {formErrors.startup_org_id && <FieldError>{formErrors.startup_org_id}</FieldError>}
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              <label htmlFor="h-amt" style={{ fontSize: 13, fontWeight: 600 }}>
                Amount invested
              </label>
              <input
                id="h-amt"
                type="number"
                min="0"
                className="fm-input"
                value={form.invested_amount}
                onChange={(e) => setForm({ ...form, invested_amount: e.target.value })}
              />
              {formErrors.invested_amount && <FieldError>{formErrors.invested_amount}</FieldError>}
            </div>

            <label
              htmlFor="h-inst"
              style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
            >
              Instrument
              <select
                id="h-inst"
                className="fm-select"
                value={form.instrument}
                onChange={(e) => setForm({ ...form, instrument: e.target.value })}
              >
                {INSTRUMENTS.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <label
                htmlFor="h-own"
                style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
              >
                Ownership %
                <input
                  id="h-own"
                  type="number"
                  min="0"
                  max="100"
                  className="fm-input"
                  value={form.ownership_pct}
                  onChange={(e) => setForm({ ...form, ownership_pct: e.target.value })}
                />
              </label>

              <label
                htmlFor="h-date"
                style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
              >
                Invested on
                <input
                  id="h-date"
                  type="date"
                  className="fm-input"
                  value={form.invested_on}
                  onChange={(e) => setForm({ ...form, invested_on: e.target.value })}
                />
              </label>
            </div>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
              <Button type="button" variant="ghost" onClick={() => setModalOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={saving}>
                {saving ? 'Recording…' : 'Record holding'}
              </Button>
            </div>
          </form>
        </Modal>
      </div>
    </AppShell>
  );
}

export default function InvestorPortfolioPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<InvestorPortfolioLoading />}>
        <PortfolioContent />
      </Suspense>
    </ToastProvider>
  );
}
