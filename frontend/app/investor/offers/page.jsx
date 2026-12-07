'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  StatCard,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api } from '@/lib/api/client';
import { InvestorDisclaimer } from '../investor-data';
import InvestorOffersLoading, { OffersSkeleton } from './loading';

// Tab -> offer statuses it shows (the API lists by status; we filter the
// loaded list client-side so multi-status tabs stay a single request).
const TAB_STATUSES = {
  Drafts: ['draft'],
  'Awaiting approval': ['sent'],
  Sent: ['sent'],
  Countered: ['countered'],
  Accepted: ['accepted'],
  'Closed and declined': ['declined', 'expired', 'withdrawn'],
};

const TAB_ITEMS = [
  'All',
  'Drafts',
  'Awaiting approval',
  'Sent',
  'Countered',
  'Accepted',
  'Closed and declined',
];

const VIEW_OPTIONS = [
  { value: 'Cards', label: 'Cards' },
  { value: 'Table', label: 'Table' },
];

const OPEN_STATUSES = ['draft', 'sent', 'countered'];

function statusBadgeVariant(status) {
  if (status === 'accepted') return 'green';
  if (status === 'countered' || status === 'declined' || status === 'expired') return 'warn';
  return 'neutral';
}

function formatShortDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function OffersContent() {
  const { toast } = useToast();
  const [tab, setTab] = useState('All');
  const [view, setView] = useState('Cards');
  const [offersList, setOffersList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const page = await api.offers.list({ limit: 100 });
      setOffersList(page.items);
    } catch (err) {
      setError(err?.message || 'Could not load your offers.');
      setOffersList([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const filteredOffers = useMemo(() => {
    if (tab === 'All') return offersList;
    const statuses = TAB_STATUSES[tab] || [];
    return offersList.filter((o) => statuses.includes(o.status));
  }, [offersList, tab]);

  const stats = useMemo(() => {
    const open = offersList.filter((o) => OPEN_STATUSES.includes(o.status));
    const awaiting = offersList.filter((o) => o.status === 'sent');
    const now = Date.now();
    const week = now + 7 * 24 * 60 * 60 * 1000;
    const expiring = offersList.filter((o) => {
      if (!OPEN_STATUSES.includes(o.status) || !o.expires_on) return false;
      const t = new Date(o.expires_on).getTime();
      return t >= now && t <= week;
    });
    const accepted = offersList.filter((o) => o.status === 'accepted');
    const total = open.reduce((sum, o) => sum + (parseFloat(o.amount) || 0), 0);
    return {
      open: open.length,
      awaiting: awaiting.length,
      expiring: expiring.length,
      accepted: accepted.length,
      total,
    };
  }, [offersList]);

  const fmtMoney = (n) =>
    new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 0,
    }).format(n);

  const featuredOffer =
    offersList.find((o) => o.status === 'countered') ||
    offersList.find((o) => OPEN_STATUSES.includes(o.status)) ||
    null;

  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Deal flow', href: '/investor/dashboard' },
            { label: 'Offers' },
          ]}
          title="Offers and term sheets"
          subtitle="Track offers and term sheet versions across your active deals."
          actions={
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <FilterChips options={VIEW_OPTIONS} value={view} onChange={setView} />
              <Link
                href="/investor/offers/new"
                className="fm-btn fm-btn--primary"
                style={{ color: '#fff' }}
              >
                <Icon name="add" size={16} />
                New offer
              </Link>
            </div>
          }
        />

        {loading && <OffersSkeleton />}

        {!loading && error && (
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
                    Could not load your offers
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

        {!loading && !error && (
          <>
            {/* Row 1: 5 Stat Cards */}
            <div className="fm-row">
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Open offers"
                  icon="offers"
                  value={offersList.length > 0 ? stats.open : undefined}
                  actionLabel={offersList.length === 0 ? 'New offer' : undefined}
                  actionHref={offersList.length === 0 ? '/investor/offers/new' : undefined}
                  hint={offersList.length > 0 ? 'Draft, sent & countered' : undefined}
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Awaiting response"
                  icon="requests"
                  value={offersList.length > 0 ? stats.awaiting : undefined}
                  hint="Sent to founders"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Total offered (open)"
                  icon="commitments"
                  value={stats.total > 0 ? fmtMoney(stats.total) : undefined}
                  hint="Across open offers"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Expiring in 7 days"
                  icon="calendar"
                  value={offersList.length > 0 ? stats.expiring : undefined}
                  hint="Needs review"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Accepted · documents"
                  icon="done"
                  value={offersList.length > 0 ? stats.accepted : undefined}
                  hint="Ready for closing"
                />
              </div>
            </div>

            {/* Tabs */}
            <Tabs
              value={tab}
              onValueChange={setTab}
              items={TAB_ITEMS.map((t) => ({
                value: t,
                label: t,
                content:
                  t !== tab ? null : (
                    <div key={`${tab}-${view}`} style={{ animation: 'fmTabIn 150ms var(--fm-ease-out)' }}>
                      <style>{'@keyframes fmTabIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }'}</style>

                      <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                        {/* Left Column */}
                        <div style={{ flex: '1.6 1 420px', minWidth: 0 }}>
                          {filteredOffers.length === 0 ? (
                            <Card>
                              <EmptyState
                                icon="offers"
                                title="No offers here yet"
                                description={
                                  tab === 'All'
                                    ? 'Create an offer for a round to start tracking term sheets.'
                                    : 'No offers with this status. Switch back to All to view all offers.'
                                }
                                actionLabel={tab === 'All' ? 'New offer' : 'Show all'}
                                actionHref={tab === 'All' ? '/investor/offers/new' : undefined}
                                onAction={tab === 'All' ? undefined : () => setTab('All')}
                              />
                            </Card>
                          ) : view === 'Cards' ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
                              {filteredOffers.map((o) => (
                                <Card key={o.id}>
                                  <div
                                    style={{
                                      display: 'flex',
                                      justifyContent: 'space-between',
                                      alignItems: 'flex-start',
                                      gap: 12,
                                      flexWrap: 'wrap',
                                    }}
                                  >
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                                      <Avatar name={o.startup_name || 'Startup'} size={40} />
                                      <div style={{ minWidth: 0 }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                          <span className="fm-display" style={{ fontSize: 16, fontWeight: 700 }}>
                                            {o.startup_name}
                                          </span>
                                          <span className="fm-muted" style={{ fontSize: 12.5 }}>
                                            {o.round_target ? `${o.round_target} ${o.round_currency || ''}` : 'Round'}
                                          </span>
                                        </div>
                                      </div>
                                    </div>
                                    <Badge variant={statusBadgeVariant(o.status)}>{o.status}</Badge>
                                  </div>

                                  <div
                                    style={{
                                      display: 'grid',
                                      gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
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
                                        Offered amount
                                      </span>
                                      <strong style={{ display: 'block', marginTop: 4 }}>
                                        {o.amount} · {o.instrument}
                                      </strong>
                                    </div>
                                    <div>
                                      <span className="fm-muted" style={{ display: 'block' }}>
                                        Valuation / Cap
                                      </span>
                                      <strong style={{ display: 'block', marginTop: 4 }}>
                                        {o.valuation_cap || '—'}
                                      </strong>
                                    </div>
                                    <div>
                                      <span className="fm-muted" style={{ display: 'block' }}>
                                        Active version
                                      </span>
                                      <strong style={{ display: 'block', marginTop: 4 }}>
                                        v{o.version} · {formatShortDate(o.created_at)}
                                      </strong>
                                    </div>
                                    <div>
                                      <span className="fm-muted" style={{ display: 'block' }}>
                                        Expiration
                                      </span>
                                      <strong style={{ display: 'block', marginTop: 4 }}>
                                        {formatShortDate(o.expires_on)}
                                      </strong>
                                    </div>
                                  </div>

                                  <div
                                    style={{
                                      display: 'flex',
                                      flexWrap: 'wrap',
                                      alignItems: 'center',
                                      justifyContent: 'space-between',
                                      gap: 12,
                                    }}
                                  >
                                    <span className="fm-muted" style={{ fontSize: 12.5 }}>
                                      Deal Lead: {o.owner_name || '—'}
                                    </span>
                                    <Link
                                      href={`/investor/offers/${o.id}`}
                                      className="fm-btn fm-btn--primary fm-btn--sm"
                                      style={{ color: '#fff' }}
                                    >
                                      <Icon name="offers" size={16} />
                                      Open offer workspace
                                    </Link>
                                  </div>
                                </Card>
                              ))}
                            </div>
                          ) : (
                            <Card style={{ padding: 0, overflow: 'hidden' }}>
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
                                        'Startup',
                                        'Round',
                                        'Offer & Instrument',
                                        'Cap / Valuation',
                                        'Version',
                                        'Status',
                                        'Expires',
                                        'Owner',
                                        'Actions',
                                      ].map((x) => (
                                        <th key={x} style={{ padding: '12px 14px', fontWeight: 600, fontSize: 12 }}>
                                          {x}
                                        </th>
                                      ))}
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {filteredOffers.map((o) => (
                                      <tr key={o.id} style={{ borderBottom: '1px solid var(--fm-border)' }}>
                                        <td style={{ padding: '12px 14px', fontWeight: 600 }}>
                                          {o.startup_name}
                                        </td>
                                        <td style={{ padding: '12px 14px' }}>
                                          {o.round_target ? `${o.round_target} ${o.round_currency || ''}` : '—'}
                                        </td>
                                        <td style={{ padding: '12px 14px', fontWeight: 600 }}>
                                          {o.amount} · {o.instrument}
                                        </td>
                                        <td style={{ padding: '12px 14px' }}>{o.valuation_cap || '—'}</td>
                                        <td style={{ padding: '12px 14px' }}>v{o.version}</td>
                                        <td style={{ padding: '12px 14px' }}>
                                          <Badge variant={statusBadgeVariant(o.status)}>{o.status}</Badge>
                                        </td>
                                        <td style={{ padding: '12px 14px' }}>{formatShortDate(o.expires_on)}</td>
                                        <td style={{ padding: '12px 14px' }}>{o.owner_name || '—'}</td>
                                        <td style={{ padding: '12px 14px' }}>
                                          <Link
                                            href={`/investor/offers/${o.id}`}
                                            className="fm-btn fm-btn--ghost fm-btn--sm"
                                          >
                                            Open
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
                                {featuredOffer?.status === 'countered' ? 'Counter received' : 'Term sheet focus'}
                              </span>
                              {featuredOffer ? (
                                <>
                                  <h2
                                    className="fm-display"
                                    style={{ margin: 0, fontSize: 22, fontWeight: 700, color: 'var(--fm-cream)' }}
                                  >
                                    {featuredOffer.startup_name}
                                  </h2>
                                  <p style={{ margin: 0, fontSize: 13.5, opacity: 0.9, lineHeight: 1.55 }}>
                                    {featuredOffer.amount} · {featuredOffer.instrument} · v{featuredOffer.version} ({featuredOffer.status})
                                  </p>
                                  <div style={{ marginTop: 4 }}>
                                    <Link
                                      href={`/investor/offers/${featuredOffer.id}`}
                                      className="fm-btn fm-btn--light fm-btn--sm"
                                    >
                                      Review offer
                                      <Icon name="next" size={16} />
                                    </Link>
                                  </div>
                                </>
                              ) : (
                                <>
                                  <h2
                                    className="fm-display"
                                    style={{ margin: 0, fontSize: 22, fontWeight: 700, color: 'var(--fm-cream)' }}
                                  >
                                    Draft a term sheet
                                  </h2>
                                  <p style={{ margin: 0, fontSize: 13.5, opacity: 0.9, lineHeight: 1.55 }}>
                                    Propose investment terms against any active fundraising round and track counter versions in one place.
                                  </p>
                                  <div style={{ marginTop: 4 }}>
                                    <Link href="/investor/offers/new" className="fm-btn fm-btn--light fm-btn--sm">
                                      <Icon name="add" size={16} />
                                      New offer
                                    </Link>
                                  </div>
                                </>
                              )}
                            </div>
                          </Card>

                          <Card>
                            <h3 className="fm-display" style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 700 }}>
                              Deal workflow
                            </h3>
                            <p className="fm-muted" style={{ margin: '0 0 12px', fontSize: 13, lineHeight: 1.55 }}>
                              Drafts remain private until sent. Every counter creates a new tracked version for comparison.
                            </p>
                            <Link href="/investor/pipeline" className="fm-btn fm-btn--ghost fm-btn--sm">
                              <Icon name="pipeline" size={16} />
                              Open pipeline
                            </Link>
                          </Card>
                        </div>
                      </div>
                    </div>
                  ),
              }))}
            />
          </>
        )}

        <InvestorDisclaimer
          onLearnMore={() => toast({ title: 'Platform disclaimer opened.', variant: 'info' })}
        />
      </div>
    </AppShell>
  );
}

export default function InvestorOffersPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<InvestorOffersLoading />}>
        <OffersContent />
      </Suspense>
    </ToastProvider>
  );
}
