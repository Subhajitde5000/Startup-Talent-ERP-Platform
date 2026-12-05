'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AppShell,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  Skeleton,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { FieldError } from '@/components/async-state';
import { api, ApiError } from '@/lib/api/client';
import { InvestorDisclaimer } from '../../investor-data';
import InvestorNewOfferLoading from './loading';

const INSTRUMENTS = [
  { value: 'safe', label: 'SAFE (Simple Agreement for Future Equity)' },
  { value: 'equity', label: 'Equity (Priced Round)' },
  { value: 'convertible_note', label: 'Convertible Note' },
  { value: 'ccd', label: 'Compulsory Convertible Debent (CCD)' },
  { value: 'ccps', label: 'Compulsory Convertible Preference Share (CCPS)' },
  { value: 'debt', label: 'Debt' },
  { value: 'other', label: 'Other' },
];

function NewOfferContent() {
  const router = useRouter();
  const { toast } = useToast();
  const [startups, setStartups] = useState([]);
  const [startupsLoading, setStartupsLoading] = useState(true);
  const [startupsError, setStartupsError] = useState('');

  const [startupOrgId, setStartupOrgId] = useState('');
  const [rounds, setRounds] = useState([]);
  const [roundsLoading, setRoundsLoading] = useState(false);

  const [form, setForm] = useState({
    round_id: '',
    amount: '',
    instrument: 'safe',
    valuation_cap: '',
    discount_pct: '',
    expires_on: '',
    notes: '',
  });
  const [formErrors, setFormErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [savingDraft, setSavingDraft] = useState(false);
  const [submitError, setSubmitError] = useState('');

  const loadStartups = useCallback(async () => {
    setStartupsLoading(true);
    setStartupsError('');
    try {
      const page = await api.investorDiscovery.list({ limit: 50 });
      setStartups(page.items);
    } catch (err) {
      setStartupsError(err?.message || 'Could not load startups.');
    } finally {
      setStartupsLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStartups();
  }, [loadStartups]);

  // Load the selected startup's rounds (offer is created against a round).
  useEffect(() => {
    if (!startupOrgId) {
      setRounds([]);
      return;
    }
    const startup = startups.find((s) => s.org_id === startupOrgId);
    if (!startup) return;
    let active = true;
    setRoundsLoading(true);
    api.investorDiscovery
      .rounds(startup.slug || startup.org_id, { limit: 50 })
      .then((page) => {
        if (active) setRounds(page.items);
      })
      .catch(() => {
        if (active) setRounds([]);
      })
      .finally(() => {
        if (active) setRoundsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [startupOrgId, startups]);

  const selectedStartup = startups.find((s) => s.org_id === startupOrgId);
  const selectedRound = rounds.find((r) => r.id === form.round_id);

  const onSubmit = async (e) => {
    e.preventDefault();
    setFormErrors({});
    setSubmitError('');
    if (!form.round_id) {
      setFormErrors({ round_id: 'Select a fundraising round.' });
      return;
    }
    const amountNum = parseFloat(String(form.amount).replace(/[^0-9.]/g, ''));
    if (!amountNum || amountNum <= 0) {
      setFormErrors({ amount: 'Enter a valid amount.' });
      return;
    }
    setSaving(true);
    try {
      const created = await api.offers.create({
        round_id: form.round_id,
        amount: amountNum,
        currency: selectedRound?.currency || 'INR',
        instrument: form.instrument,
        valuation_cap: form.valuation_cap ? parseFloat(form.valuation_cap) : null,
        discount_pct: form.discount_pct ? parseFloat(form.discount_pct) : null,
        expires_on: form.expires_on || null,
        notes: form.notes || null,
      });
      // Create makes a draft; sending it puts it before the founder.
      await api.offers.send(created.id);
      toast({ title: 'Offer submitted to founder.', variant: 'success' });
      router.push(`/investor/offers/${created.id}`);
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
        setSubmitError(err.message);
      } else {
        setSubmitError('Could not create the offer.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSaveDraft = async () => {
    if (saving || savingDraft) return;
    setSavingDraft(true);
    try {
      const created = await api.offers.create({
        round_id: form.round_id,
        amount: parseFloat(String(form.amount).replace(/[^0-9.]/g, '')) || 0,
        currency: selectedRound?.currency || 'INR',
        instrument: form.instrument,
        valuation_cap: form.valuation_cap ? parseFloat(form.valuation_cap) : null,
        discount_pct: form.discount_pct ? parseFloat(form.discount_pct) : null,
        expires_on: form.expires_on || null,
        notes: form.notes || null,
      });
      toast({ title: 'Term sheet draft saved.', variant: 'success' });
      router.push(`/investor/offers/${created.id}`);
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not save the draft.',
        variant: 'error',
      });
    } finally {
      setSavingDraft(false);
    }
  };

  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Deal flow', href: '/investor/dashboard' },
            { label: 'Offers', href: '/investor/offers' },
            { label: 'New offer' },
          ]}
          title="Create term sheet offer"
          subtitle="Draft and propose investment terms for an active company in your pipeline."
          actions={
            <Link href="/investor/offers" className="fm-btn fm-btn--ghost">
              Back to offers
            </Link>
          }
        />

        <div className="fm-row" style={{ alignItems: 'flex-start' }}>
          {/* Form Fields Column */}
          <form
            onSubmit={onSubmit}
            style={{
              flex: '1.6 1 420px',
              minWidth: 0,
              display: 'flex',
              flexDirection: 'column',
              gap: 'var(--fm-gap)',
            }}
          >
            <Card>
              <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 700 }}>
                1 · Startup and fundraising round
              </h2>

              {startupsLoading ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <Skeleton style={{ width: '40%', height: 14 }} />
                  <Skeleton style={{ width: '100%', height: 44, borderRadius: 'var(--fm-r-sm)' }} />
                </div>
              ) : startupsError ? (
                <Card variant="warn">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                    <span style={{ fontSize: 13 }}>{startupsError}</span>
                    <Button type="button" variant="primary" size="sm" onClick={loadStartups}>
                      Retry
                    </Button>
                  </div>
                </Card>
              ) : startups.length === 0 ? (
                <EmptyState
                  icon="offers"
                  title="No startups to offer"
                  description="Discover startups to find a round to invest in."
                  actionLabel="Discover startups"
                  actionHref="/investor/discover"
                />
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <label
                    htmlFor="target-startup"
                    style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
                  >
                    Select startup from pipeline
                    <select
                      id="target-startup"
                      className="fm-select"
                      value={startupOrgId}
                      onChange={(e) => {
                        setStartupOrgId(e.target.value);
                        setForm((f) => ({ ...f, round_id: '' }));
                      }}
                    >
                      <option value="">Select a startup…</option>
                      {startups.map((s) => (
                        <option key={s.org_id} value={s.org_id}>
                          {s.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  {startupOrgId && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      <label htmlFor="target-round" style={{ fontSize: 13, fontWeight: 600 }}>
                        Fundraising round
                      </label>
                      {roundsLoading ? (
                        <Skeleton style={{ width: '100%', height: 44, borderRadius: 'var(--fm-r-sm)' }} />
                      ) : rounds.length === 0 ? (
                        <p className="fm-muted" style={{ margin: 0, fontSize: 13 }}>
                          This startup has no visible rounds to offer against.
                        </p>
                      ) : (
                        <select
                          id="target-round"
                          className="fm-select"
                          value={form.round_id}
                          onChange={(e) => setForm((f) => ({ ...f, round_id: e.target.value }))}
                        >
                          <option value="">Select a round…</option>
                          {rounds.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name} · {r.round_type}
                            </option>
                          ))}
                        </select>
                      )}
                      {formErrors.round_id && <FieldError>{formErrors.round_id}</FieldError>}
                    </div>
                  )}
                </div>
              )}
            </Card>

            <Card>
              <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 700 }}>
                2 · Investment amount &amp; instrument
              </h2>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                  gap: 14,
                }}
              >
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <label htmlFor="offer-amount" style={{ fontSize: 13, fontWeight: 600 }}>
                    Proposed commitment amount
                  </label>
                  <input
                    id="offer-amount"
                    type="number"
                    min="0"
                    className="fm-input"
                    value={form.amount}
                    onChange={(e) => setForm({ ...form, amount: e.target.value })}
                    placeholder="e.g. 2500000"
                  />
                  {formErrors.amount && <FieldError>{formErrors.amount}</FieldError>}
                </div>

                <label
                  htmlFor="offer-inst"
                  style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
                >
                  Investment instrument
                  <select
                    id="offer-inst"
                    className="fm-select"
                    value={form.instrument}
                    onChange={(e) => setForm({ ...form, instrument: e.target.value })}
                  >
                    {INSTRUMENTS.map((t) => (
                      <option key={t.value} value={t.value}>
                        {t.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label
                  htmlFor="offer-val"
                  style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
                >
                  Valuation cap / Pre-money valuation
                  <input
                    id="offer-val"
                    type="number"
                    min="0"
                    className="fm-input"
                    value={form.valuation_cap}
                    onChange={(e) => setForm({ ...form, valuation_cap: e.target.value })}
                    placeholder="e.g. 100000000"
                  />
                </label>

                <label
                  htmlFor="offer-disc"
                  style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
                >
                  Discount rate (%)
                  <input
                    id="offer-disc"
                    type="number"
                    min="0"
                    max="100"
                    className="fm-input"
                    value={form.discount_pct}
                    onChange={(e) => setForm({ ...form, discount_pct: e.target.value })}
                    placeholder="e.g. 15"
                  />
                </label>
              </div>
            </Card>

            <Card>
              <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 700 }}>
                3 · Expiry &amp; cover note
              </h2>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ maxWidth: 260 }}>
                  <label
                    htmlFor="offer-exp"
                    style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
                  >
                    Offer expiry date
                    <input
                      id="offer-exp"
                      type="date"
                      className="fm-input"
                      value={form.expires_on}
                      onChange={(e) => setForm({ ...form, expires_on: e.target.value })}
                    />
                  </label>
                </div>

                <label
                  htmlFor="cover-msg"
                  style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
                >
                  Note to founder
                  <textarea
                    id="cover-msg"
                    rows={4}
                    className="fm-textarea"
                    value={form.notes}
                    onChange={(e) => setForm({ ...form, notes: e.target.value })}
                    placeholder="Outline context, rationale and strategic partnership value..."
                  />
                </label>
              </div>
            </Card>

            {submitError && (
              <Card variant="warn">
                <span role="alert" style={{ fontSize: 13, fontWeight: 600 }}>
                  {submitError}
                </span>
              </Card>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              <Button type="submit" variant="primary" loading={saving} disabled={savingDraft}>
                {saving ? 'Submitting…' : 'Submit offer to founder'}
              </Button>
              <Button
                type="button"
                variant="ghost"
                loading={savingDraft}
                disabled={saving}
                onClick={handleSaveDraft}
              >
                {savingDraft ? 'Saving…' : 'Save as draft'}
              </Button>
              <Button
                type="button"
                variant="ghost"
                onClick={() => toast({ title: 'Sample SAFE template downloaded.', variant: 'info' })}
              >
                <Icon name="documents" size={16} />
                Generate sample SAFE
              </Button>
            </div>
          </form>

          {/* Live Summary Column */}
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
                  Term sheet summary
                </span>
                <h2
                  className="fm-display"
                  style={{ margin: 0, fontSize: 20, fontWeight: 700, color: 'var(--fm-cream)' }}
                >
                  {selectedStartup?.name || 'Select a startup'}
                </h2>
                <dl style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: 8,
                      paddingBottom: 6,
                      borderBottom: '1px solid rgba(246, 241, 231, 0.16)',
                    }}
                  >
                    <dt style={{ opacity: 0.78 }}>Round</dt>
                    <dd style={{ margin: 0, fontWeight: 600 }}>{selectedRound?.name || '—'}</dd>
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: 8,
                      paddingBottom: 6,
                      borderBottom: '1px solid rgba(246, 241, 231, 0.16)',
                    }}
                  >
                    <dt style={{ opacity: 0.78 }}>Amount</dt>
                    <dd style={{ margin: 0, fontWeight: 600 }}>{form.amount || '—'}</dd>
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      justifyContent: 'space-between',
                      gap: 8,
                      paddingBottom: 6,
                      borderBottom: '1px solid rgba(246, 241, 231, 0.16)',
                    }}
                  >
                    <dt style={{ opacity: 0.78 }}>Instrument</dt>
                    <dd style={{ margin: 0, fontWeight: 600, textAlign: 'right' }}>
                      {INSTRUMENTS.find((t) => t.value === form.instrument)?.label || form.instrument}
                    </dd>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <dt style={{ opacity: 0.78 }}>Valuation</dt>
                    <dd style={{ margin: 0, fontWeight: 600 }}>{form.valuation_cap || '—'}</dd>
                  </div>
                </dl>
              </div>
            </Card>

            <Card>
              <h3 className="fm-display" style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 700 }}>
                Legal note
              </h3>
              <p className="fm-muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.55 }}>
                Term sheet records created here are non-binding unless a mutually executed agreement
                expressly states otherwise. Always obtain independent legal and financial advice
                before executing binding venture commitments.
              </p>
            </Card>
          </div>
        </div>

        <InvestorDisclaimer
          onLearnMore={() => toast({ title: 'Platform disclaimer opened.', variant: 'info' })}
        />
      </div>
    </AppShell>
  );
}

export default function InvestorNewOfferPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<InvestorNewOfferLoading />}>
        <NewOfferContent />
      </Suspense>
    </ToastProvider>
  );
}
