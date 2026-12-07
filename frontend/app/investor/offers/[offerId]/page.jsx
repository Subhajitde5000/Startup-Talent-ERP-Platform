'use client';

import { Suspense, useCallback, useState, useEffect } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHeader,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { FieldError } from '@/components/async-state';
import { api, ApiError } from '@/lib/api/client';
import { InvestorDisclaimer } from '../../investor-data';
import InvestorOfferDetailLoading, { OfferDetailSkeleton } from './loading';

const TERMS_TABS = [
  'Terms',
  'Comparison',
  'Negotiation',
  'Documents',
  'Approvals',
  'History',
];

function statusBadgeVariant(status) {
  if (status === 'accepted') return 'green';
  if (status === 'countered' || status === 'declined' || status === 'expired') return 'warn';
  return 'neutral';
}

function formatShortDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function OfferDetailContent() {
  const params = useParams();
  const offerId = String(params?.offerId || '');
  const { toast } = useToast();

  const [offer, setOffer] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [termsTab, setTermsTab] = useState('Terms');
  const [modal, setModal] = useState(''); // '' | 'withdraw' | 'counter'
  const [counterForm, setCounterForm] = useState({
    amount: '',
    valuation_cap: '',
    discount_pct: '',
    notes: '',
  });
  const [counterErrors, setCounterErrors] = useState({});
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!offerId) {
      setError('No offer id in the URL.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const [offerData, historyPage] = await Promise.all([
        api.offers.get(offerId),
        api.offers.history(offerId),
      ]);
      setOffer(offerData);
      setHistory(historyPage.items);
      setCounterForm({
        amount: offerData.amount,
        valuation_cap: offerData.valuation_cap || '',
        discount_pct: offerData.discount_pct || '',
        notes: '',
      });
    } catch (err) {
      setError(err?.message || 'Could not load this offer.');
      setOffer(null);
    } finally {
      setLoading(false);
    }
  }, [offerId]);

  useEffect(() => {
    load();
  }, [load]);

  const isOpen = offer && ['draft', 'sent', 'countered'].includes(offer.status);

  const onWithdraw = async () => {
    if (!offer || busy) return;
    setBusy(true);
    try {
      await api.offers.withdraw(offer.id);
      toast({ title: 'Offer withdrawn.', variant: 'success' });
      setModal('');
      await load();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not withdraw this offer.';
      setModal('');
      setError(msg);
      toast({ title: msg, variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const onCounter = async (e) => {
    e.preventDefault();
    if (!offer || busy) return;
    setCounterErrors({});
    const amountNum = parseFloat(String(counterForm.amount).replace(/[^0-9.]/g, ''));
    if (!amountNum || amountNum <= 0) {
      setCounterErrors({ amount: 'Enter a valid counter amount.' });
      return;
    }
    setBusy(true);
    try {
      await api.offers.counter(offer.id, {
        amount: amountNum,
        currency: offer.currency,
        instrument: offer.instrument,
        valuation_cap: counterForm.valuation_cap ? parseFloat(counterForm.valuation_cap) : null,
        discount_pct: counterForm.discount_pct ? parseFloat(counterForm.discount_pct) : null,
        notes: counterForm.notes || null,
      });
      toast({ title: 'Counter offer sent.', variant: 'success' });
      setModal('');
      await load();
    } catch (err) {
      if (err instanceof ApiError) {
        setCounterErrors(
          Object.fromEntries(
            (err.details || []).map((d) => {
              const key = Array.isArray(d.loc) ? d.loc[d.loc.length - 1] : '';
              return [key, d.msg || 'Invalid value.'];
            })
          )
        );
      }
      const msg = err instanceof ApiError ? err.message : 'Could not send the counter.';
      setError(msg);
      toast({ title: msg, variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  // Comparison: the two most recent versions.
  const comparison = (() => {
    const sorted = [...history].sort((a, b) => a.version - b.version);
    if (sorted.length < 2) return null;
    return [sorted[sorted.length - 2], sorted[sorted.length - 1]];
  })();

  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Deal flow', href: '/investor/dashboard' },
            { label: 'Offers', href: '/investor/offers' },
            { label: offer ? offer.startup_name : 'Offer' },
          ]}
          title={offer ? `Offer · ${offer.startup_name}` : 'Offer'}
          subtitle={offer ? `Review terms, negotiation history and documents for offer ${offer.id}.` : ''}
          actions={
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Link href="/investor/offers" className="fm-btn fm-btn--ghost">
                Back to offers
              </Link>
              {offer && isOpen && (
                <>
                  <Button variant="ghost" onClick={() => setModal('withdraw')} disabled={busy}>
                    Withdraw offer
                  </Button>
                  <Button variant="primary" onClick={() => setModal('counter')} disabled={busy}>
                    <Icon name="message" size={16} />
                    Send counter
                  </Button>
                </>
              )}
            </div>
          }
        />

        {loading && <OfferDetailSkeleton />}

        {!loading && error && !offer && (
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
                    Could not load this offer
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

        {!loading && offer && (
          <>
            <Banner>
              <strong>
                {offer.status === 'countered'
                  ? `${offer.startup_name} countered with version v${offer.version}.`
                  : `Offer ${offer.status}.`}
              </strong>{' '}
              Review the terms and negotiation history below ·{' '}
              {offer.round_target ? `${offer.round_target} ${offer.round_currency || ''}` : 'Round'} ·
              Active Version v{offer.version}.
            </Banner>

            <Tabs
              value={termsTab}
              onValueChange={setTermsTab}
              items={TERMS_TABS.map((t) => ({
                value: t,
                label: t,
                content:
                  t !== termsTab ? null : (
                    <div key={termsTab} style={{ animation: 'fmTabIn 150ms var(--fm-ease-out)' }}>
                      <style>{'@keyframes fmTabIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }'}</style>

                      {termsTab === 'Terms' && (
                        <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                          <div
                            style={{
                              flex: '1.6 1 420px',
                              minWidth: 0,
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 'var(--fm-gap)',
                            }}
                          >
                            <Card>
                              <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
                                Economics &amp; Valuation
                              </h2>
                              <div style={{ display: 'flex', flexDirection: 'column' }}>
                                {[
                                  ['Offer amount', `${offer.amount} ${offer.currency}`],
                                  ['Instrument', offer.instrument],
                                  ['Valuation cap', offer.valuation_cap || '—'],
                                  ['Discount rate', offer.discount_pct ? `${offer.discount_pct}%` : '—'],
                                ].map(([term, val], idx) => (
                                  <div
                                    key={term}
                                    style={{
                                      display: 'grid',
                                      gridTemplateColumns: '1fr 1fr auto',
                                      gap: 12,
                                      padding: '12px 0',
                                      borderTop: idx === 0 ? 'none' : '1px solid var(--fm-border)',
                                      fontSize: 13.5,
                                    }}
                                  >
                                    <span className="fm-muted">{term}</span>
                                    <strong>{val}</strong>
                                    <Badge variant="neutral">v{offer.version}</Badge>
                                  </div>
                                ))}
                              </div>
                            </Card>

                            <Card>
                              <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
                                Governance &amp; Investor Rights
                              </h2>
                              <EmptyState
                                icon="documents"
                                title="Governance terms arrive later"
                                description="Board seats, information rights and pro-rata terms are recorded with the executed term sheet (a later step), not on this offer record."
                              />
                            </Card>

                            <Card>
                              <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
                                Ownership &amp; estimated dilution
                              </h2>
                              <EmptyState
                                icon="analytics"
                                title="Dilution is computed later"
                                description="Cap-table impact and dilution are computed with the commitments step (a later step)."
                              />
                            </Card>
                          </div>

                          <div style={{ flex: '1 1 280px', minWidth: 0 }}>
                            <Card variant="hero">
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                                <span className="fm-eyebrow" style={{ color: 'var(--fm-gold)' }}>
                                  Offer status &amp; next step
                                </span>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                  <h2
                                    className="fm-display"
                                    style={{ margin: 0, fontSize: 22, fontWeight: 700, color: 'var(--fm-cream)', textTransform: 'capitalize' }}
                                  >
                                    {offer.status}
                                  </h2>
                                  <Badge variant={statusBadgeVariant(offer.status)}>
                                    v{offer.version}
                                  </Badge>
                                </div>
                                <div style={{ fontSize: 13, opacity: 0.9, display: 'flex', flexDirection: 'column', gap: 4 }}>
                                  <span>Offer expires: {formatShortDate(offer.expires_on)}</span>
                                  <span>Deal lead: {offer.owner_name || '—'}</span>
                                </div>
                                <div style={{ marginTop: 4 }}>
                                  <Link
                                    href={`/investor/startups/${offer.startup_slug || offer.startup_org_id}/diligence`}
                                    className="fm-btn fm-btn--light fm-btn--sm"
                                  >
                                    Open diligence memo
                                    <Icon name="next" size={16} />
                                  </Link>
                                </div>
                              </div>
                            </Card>
                          </div>
                        </div>
                      )}

                      {termsTab === 'Negotiation' && (
                        <Card>
                          <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 700 }}>
                            Negotiation timeline &amp; counter history
                          </h2>
                          {history.length === 0 ? (
                            <EmptyState
                              icon="message"
                              title="No negotiation history yet"
                              description="Version history will appear here as the offer is sent and countered."
                            />
                          ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                              {[...history]
                                .sort((a, b) => a.version - b.version)
                                .map((v) => (
                                  <div
                                    key={v.id}
                                    style={{
                                      borderRadius: 'var(--fm-r-md)',
                                      padding: 14,
                                      border: `1px solid ${
                                        v.status === 'countered' ? 'var(--fm-amber-border)' : 'var(--fm-border)'
                                      }`,
                                      background:
                                        v.status === 'countered' ? 'var(--fm-amber-bg)' : 'var(--fm-surface)',
                                      fontSize: 13,
                                    }}
                                  >
                                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                                      <strong>
                                        Version v{v.version} · {v.status}
                                      </strong>
                                      <span className="fm-muted" style={{ fontSize: 12 }}>
                                        {new Date(v.created_at).toLocaleString()}
                                      </span>
                                    </div>
                                    <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 12.5 }}>
                                      {v.amount} {v.currency} · {v.instrument} · Cap {v.valuation_cap || '—'} ·{' '}
                                      {v.discount_pct ? `${v.discount_pct}%` : 'no discount'}
                                    </p>
                                  </div>
                                ))}
                            </div>
                          )}

                          {isOpen && (
                            <div
                              style={{
                                marginTop: 18,
                                paddingTop: 16,
                                borderTop: '1px solid var(--fm-border)',
                                display: 'flex',
                                flexDirection: 'column',
                                gap: 10,
                              }}
                            >
                              <label htmlFor="counter-response" style={{ fontSize: 13, fontWeight: 600 }}>
                                Reply to founder&apos;s counter proposal
                              </label>
                              <textarea
                                id="counter-response"
                                className="fm-textarea"
                                value={counterForm.notes}
                                onChange={(e) => setCounterForm({ ...counterForm, notes: e.target.value })}
                                rows={3}
                                placeholder="Explain your stance or propose adjusted terms..."
                              />
                              <div>
                                <Button
                                  variant="primary"
                                  onClick={() => setModal('counter')}
                                  disabled={busy}
                                >
                                  <Icon name="message" size={16} />
                                  Send counter response
                                </Button>
                              </div>
                            </div>
                          )}
                        </Card>
                      )}

                      {termsTab === 'Documents' && (
                        <Card>
                          <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
                            Term sheet documents
                          </h2>
                          <EmptyState
                            icon="documents"
                            title="Documents arrive later"
                            description="Executed term-sheet documents are managed with the data-room step (a later step)."
                          />
                        </Card>
                      )}

                      {termsTab === 'Approvals' && (
                        <Card>
                          <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
                            Internal investment committee approvals
                          </h2>
                          <EmptyState
                            icon="done"
                            title="Approvals arrive later"
                            description="Investment-committee approvals are tracked with the commitments step (a later step)."
                          />
                        </Card>
                      )}

                      {termsTab === 'History' && (
                        <Card>
                          <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 700 }}>
                            Version history
                          </h2>
                          {history.length === 0 ? (
                            <EmptyState
                              icon="calendar"
                              title="No version history"
                              description="Versions will be listed here as the offer evolves."
                            />
                          ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13.5 }}>
                              {[...history]
                                .sort((a, b) => new Date(b.created_at) - new Date(a.created_at))
                                .map((v) => (
                                  <div
                                    key={v.id}
                                    style={{
                                      padding: '8px 0',
                                      borderBottom: '1px solid var(--fm-border)',
                                    }}
                                  >
                                    <strong>{formatShortDate(v.created_at)}:</strong> Version v{v.version} ·{' '}
                                    {v.status} · {v.amount} {v.currency}
                                  </div>
                                ))}
                            </div>
                          )}
                        </Card>
                      )}

                      {termsTab === 'Comparison' && (
                        <Card>
                          <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
                            Term variance comparison
                          </h2>
                          {!comparison ? (
                            <EmptyState
                              icon="offers"
                              title="Not enough versions to compare"
                              description="A comparison appears once the offer has at least two versions (your offer and a counter)."
                            />
                          ) : (
                            <>
                              <p className="fm-muted" style={{ margin: '0 0 14px', fontSize: 13 }}>
                                Comparison between version v{comparison[0].version} and version v
                                {comparison[1].version}.
                              </p>
                              <div style={{ overflowX: 'auto' }}>
                                <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                                  <thead>
                                    <tr style={{ borderBottom: '1px solid var(--fm-border)', color: 'var(--fm-muted)' }}>
                                      <th style={{ padding: '10px 8px' }}>Term</th>
                                      <th style={{ padding: '10px 8px' }}>v{comparison[0].version}</th>
                                      <th style={{ padding: '10px 8px' }}>v{comparison[1].version}</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {[
                                      ['Valuation Cap', comparison[0].valuation_cap || '—', comparison[1].valuation_cap || '—'],
                                      [
                                        'Investment Amount',
                                        `${comparison[0].amount} ${comparison[0].currency}`,
                                        `${comparison[1].amount} ${comparison[1].currency}`,
                                      ],
                                      [
                                        'Discount',
                                        comparison[0].discount_pct ? `${comparison[0].discount_pct}%` : '—',
                                        comparison[1].discount_pct ? `${comparison[1].discount_pct}%` : '—',
                                      ],
                                    ].map(([term, a, b]) => (
                                      <tr key={term} style={{ borderBottom: '1px solid var(--fm-border)' }}>
                                        <td style={{ padding: '10px 8px', fontWeight: 600 }}>{term}</td>
                                        <td style={{ padding: '10px 8px' }}>{a}</td>
                                        <td style={{ padding: '10px 8px', fontWeight: 700, color: 'var(--fm-green)' }}>
                                          {b}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </>
                          )}
                        </Card>
                      )}
                    </div>
                  ),
              }))}
            />

            <InvestorDisclaimer
              onLearnMore={() => toast({ title: 'Platform disclaimer opened.', variant: 'info' })}
            />

            {/* Withdraw Modal */}
            <Modal
              open={modal === 'withdraw'}
              onOpenChange={(open) => {
                if (!open) setModal('');
              }}
              title="Withdraw offer"
              description={`Are you sure you want to withdraw the offer to ${offer.startup_name}? The founders will be respectfully notified.`}
            >
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
                <Button type="button" variant="ghost" onClick={() => setModal('')}>
                  Cancel
                </Button>
                <Button type="button" variant="primary" loading={busy} onClick={onWithdraw}>
                  {busy ? 'Withdrawing…' : 'Confirm withdrawal'}
                </Button>
              </div>
            </Modal>

            {/* Counter Modal */}
            <Modal
              open={modal === 'counter'}
              onOpenChange={(open) => {
                if (!open) setModal('');
              }}
              title="Send counter offer"
              description="Sending a counter creates a new version of this offer. The founders will review the updated terms."
            >
              <form
                onSubmit={onCounter}
                style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 12 }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <label htmlFor="counter-amount" style={{ fontSize: 13, fontWeight: 600 }}>
                    Counter amount
                  </label>
                  <input
                    id="counter-amount"
                    type="number"
                    min="0"
                    className="fm-input"
                    value={counterForm.amount}
                    onChange={(e) => setCounterForm({ ...counterForm, amount: e.target.value })}
                  />
                  {counterErrors.amount && <FieldError>{counterErrors.amount}</FieldError>}
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <label
                    htmlFor="counter-cap"
                    style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
                  >
                    Valuation cap
                    <input
                      id="counter-cap"
                      type="number"
                      min="0"
                      className="fm-input"
                      value={counterForm.valuation_cap}
                      onChange={(e) => setCounterForm({ ...counterForm, valuation_cap: e.target.value })}
                    />
                  </label>

                  <label
                    htmlFor="counter-disc"
                    style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
                  >
                    Discount (%)
                    <input
                      id="counter-disc"
                      type="number"
                      min="0"
                      max="100"
                      className="fm-input"
                      value={counterForm.discount_pct}
                      onChange={(e) => setCounterForm({ ...counterForm, discount_pct: e.target.value })}
                    />
                  </label>
                </div>

                <label
                  htmlFor="counter-notes"
                  style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
                >
                  Note (optional)
                  <textarea
                    id="counter-notes"
                    rows={3}
                    className="fm-textarea"
                    value={counterForm.notes}
                    onChange={(e) => setCounterForm({ ...counterForm, notes: e.target.value })}
                  />
                </label>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
                  <Button type="button" variant="ghost" onClick={() => setModal('')}>
                    Cancel
                  </Button>
                  <Button type="submit" variant="primary" loading={busy}>
                    {busy ? 'Sending…' : 'Send counter'}
                  </Button>
                </div>
              </form>
            </Modal>
          </>
        )}
      </div>
    </AppShell>
  );
}

export default function InvestorOfferDetailPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<InvestorOfferDetailLoading />}>
        <OfferDetailContent />
      </Suspense>
    </ToastProvider>
  );
}
