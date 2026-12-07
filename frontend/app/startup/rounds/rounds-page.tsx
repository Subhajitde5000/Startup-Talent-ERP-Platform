'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { fieldErrorsFrom } from '@/components/async-state';
import {
  AppShell,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHeader,
  ProgressBar,
  StatCard,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { RoundsSkeleton } from './loading';

type RoundItem = {
  id: string;
  name: string;
  status: string;
  round_type: string;
  instrument?: string | null;
  target_amount?: number | string | null;
  committed_amount?: number | string | null;
  remaining_amount?: number | string | null;
  progress_pct?: number | string | null;
  currency?: string | null;
  closes_on?: string | null;
};

type RoundForm = {
  name: string;
  round_type: string;
  target_amount: string;
  min_raise: string;
  instrument: string;
  min_ticket: string;
  closes_on: string;
};

const INITIAL_ROUND_FORM: RoundForm = {
  name: '',
  round_type: 'pre_seed',
  target_amount: '',
  min_raise: '',
  instrument: 'equity',
  min_ticket: '',
  closes_on: '',
};

function formatMoney(value: unknown, currency = 'INR'): string {
  if (value === null || value === undefined || value === '') return '—';
  const num = Number(value);
  if (Number.isNaN(num)) return '—';
  const sym = currency === 'INR' ? '₹' : `${currency} `;
  if (num >= 1e7) return `${sym}${(num / 1e7).toFixed(2).replace(/\.?0+$/, '')} Cr`;
  if (num >= 1e5) return `${sym}${(num / 1e5).toFixed(2).replace(/\.?0+$/, '')} L`;
  return `${sym}${num.toLocaleString('en-IN')}`;
}

function progressNum(value: unknown): number {
  if (value === null || value === undefined || value === '') return 0;
  const n = Number(value);
  return Number.isNaN(n) ? 0 : n;
}

function roundStatusVariant(status: string): 'soft' | 'warn' | 'neutral' {
  const s = status.toLowerCase();
  if (s === 'open' || s === 'closed') return 'soft';
  if (s === 'draft') return 'warn';
  return 'neutral';
}

function RoundsContent() {
  const { user } = useAuth() as {
    user: { id?: string; display_name?: string; avatar_url?: string; roles?: string[] } | null;
  };
  const { toast } = useToast();

  const [orgId, setOrgId] = useState<string | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [rounds, setRounds] = useState<RoundItem[]>([]);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error' | 'none'>('loading');
  const [errorMsg, setErrorMsg] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const [createOpen, setCreateOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [roundForm, setRoundForm] = useState<RoundForm>(INITIAL_ROUND_FORM);
  const [roundErrors, setRoundErrors] = useState<Record<string, string>>({});
  const [savingRound, setSavingRound] = useState(false);

  const cancelledRef = useRef(false);

  const loadRounds = async (startupId: string) => {
    setPhase('loading');
    setErrorMsg('');
    try {
      const result = await api.fundingRounds.list(startupId, { sort: 'created_at' });
      if (cancelledRef.current) return;
      setRounds((result.items || []) as RoundItem[]);
      setPhase('ready');
    } catch (err) {
      if (cancelledRef.current) return;
      setPhase('error');
      setErrorMsg(err instanceof ApiError ? err.message : 'Could not load your rounds.');
    }
  };

  useEffect(() => {
    cancelledRef.current = false;
    (async () => {
      try {
        const orgs = await api.organizations.mine();
        const startup = orgs.find((o) => o.type === 'startup') || null;
        if (cancelledRef.current) return;
        if (!startup) {
          setOrgId(null);
          setPhase('none');
          return;
        }
        setOrgId(startup.id);
        setCanEdit(['owner', 'admin', 'member'].includes(startup.my_role ?? ''));
        await loadRounds(startup.id);
      } catch (err) {
        if (cancelledRef.current) return;
        setPhase('error');
        setErrorMsg(err instanceof ApiError ? err.message : 'Could not load your rounds.');
      }
    })();

    return () => {
      cancelledRef.current = true;
    };
  }, [user?.id, reloadKey]);

  const handleCreateRound = async () => {
    if (!orgId || savingRound) return;
    setSavingRound(true);
    setRoundErrors({});
    try {
      await api.fundingRounds.create(orgId, {
        name: roundForm.name.trim(),
        round_type: roundForm.round_type as any,
        target_amount: roundForm.target_amount || null,
        min_raise: roundForm.min_raise || null,
        instrument: (roundForm.instrument || null) as any,
        min_ticket: roundForm.min_ticket || null,
        closes_on: roundForm.closes_on || null,
      });
      setCreateOpen(false);
      setRoundForm(INITIAL_ROUND_FORM);
      toast({ title: 'Round created.' });
      await loadRounds(orgId);
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) {
        setRoundErrors(fieldErrorsFrom(err) as Record<string, string>);
      } else {
        toast({
          title: err instanceof ApiError ? err.message : 'Could not create the round.',
          variant: 'warn',
        });
      }
    } finally {
      setSavingRound(false);
    }
  };

  const totals = useMemo(() => {
    const currency = rounds[0]?.currency || 'INR';
    const target = rounds.reduce((acc, r) => acc + (Number(r.target_amount) || 0), 0);
    const committed = rounds.reduce((acc, r) => acc + (Number(r.committed_amount) || 0), 0);
    return { currency, target, committed };
  }, [rounds]);

  const guideTabs = [
    {
      value: 'overview',
      label: '1. Overview & Roadmap',
      content: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <div style={{ fontWeight: 700, fontSize: 16 }}>The Fundraising Lifecycle</div>
            <p className="fm-muted" style={{ fontSize: 13, margin: '4px 0 0', lineHeight: 1.5 }}>
              A successful financing round follows five phases from internal calibration to wire transfers and cap table allotment.
            </p>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
            {[
              ['1. Draft Terms & Targets', 'Determine your runway requirements (18–24 months), target raise, minimum closing threshold, and instrument.'],
              ['2. Prepare the Data Room', 'Assemble financial projections, cap table details, historical traction metrics, and corporate documents.'],
              ['3. Open Round & Outreach', 'Move your round from Draft to Open. Run investor intro calls, pitch presentations, and track pipeline momentum.'],
              ['4. Offers & Term Sheets', 'Secure soft commitments and identify a lead investor to set pricing terms. Compare offers on valuation and dilution.'],
            ].map(([t, d]) => (
              <div key={t} style={{ padding: 12, borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)', background: 'var(--fm-bg)' }}>
                <div style={{ fontWeight: 700, fontSize: 13 }}>{t}</div>
                <p className="fm-muted" style={{ fontSize: 12, margin: '6px 0 0', lineHeight: 1.45 }}>{d}</p>
              </div>
            ))}
          </div>
          <div style={{ padding: 12, borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-amber-bg)', border: '1px solid var(--fm-amber-border)', color: 'var(--fm-amber-ink)' }}>
            <div style={{ fontWeight: 700, fontSize: 13 }}>Stage 5: Execution & Legal Close</div>
            <p style={{ fontSize: 12, margin: '4px 0 0', lineHeight: 1.45 }}>
              Sign definitive agreements (SHA / SSA / Convertible agreements), verify wire deposits, execute board allotment resolutions, and update your cap table.
            </p>
          </div>
        </div>
      ),
    },
    {
      value: 'terms',
      label: '2. Terms & Instruments',
      content: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {[
            ['Equity (Priced Round)', 'Seed, Series A+', 'Shares issued at an agreed pre-money valuation and price per share. Best for institutional rounds with lead investors.'],
            ['SAFE (Simple Agreement for Future Equity)', 'Pre-seed, Early Seed', 'Converts into equity upon the next qualified priced round. Low legal overhead with a Valuation Cap and/or Discount Rate.'],
            ['Convertible Notes & CCPS / CCD', 'Bridge, Seed, India VC standard', 'Compulsorily Convertible Preference Shares (CCPS) or Convertible Debentures (CCD) are widespread under Indian corporate law.'],
          ].map(([title, stage, desc]) => (
            <div key={title} style={{ padding: 12, borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <strong style={{ fontSize: 13 }}>{title}</strong>
                <span className="fm-muted" style={{ fontSize: 11 }}>{stage}</span>
              </div>
              <p className="fm-muted" style={{ fontSize: 12, margin: '6px 0 0', lineHeight: 1.45 }}>{desc}</p>
            </div>
          ))}
        </div>
      ),
    },
    {
      value: 'dataroom',
      label: '3. Data Room Prep',
      content: (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
          {[
            ['1. Pitch & Product', ['Executive Pitch Deck (12–15 slides)', 'Product architecture & roadmap brief', 'Customer testimonials & case studies']],
            ['2. Financials & Unit Economics', ['24-month financial model & budget', 'Historical P&L, balance sheet, bank statements', 'Unit economics: CAC, LTV, Gross Margins, Burn']],
            ['3. Cap Table & Equity', ['Fully diluted shareholding pattern', 'ESOP pool sizing and grant schedule', 'Existing convertible notes or SAFEs']],
            ['4. Legal & Corporate', ['Certificate of Incorporation, MOA & AOA', 'Founder IP assignment agreements', 'Key employee & advisor contracts']],
          ].map(([heading, bullets]) => (
            <div key={heading as string} style={{ padding: 12, borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)' }}>
              <strong style={{ fontSize: 13 }}>{heading}</strong>
              <ul className="fm-muted" style={{ fontSize: 12, margin: '8px 0 0', paddingLeft: 16, lineHeight: 1.55 }}>
                {(bullets as string[]).map((b) => (
                  <li key={b}>{b}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ),
    },
    {
      value: 'closing',
      label: '4. Closing Checklist',
      content: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {[
            ['Minimum Raise Reached', 'Total firm commitments meet or exceed your minimum raise threshold.'],
            ['Definitive Agreements Executed', 'SHA, SSA, or SAFE documents signed by founders, shareholders, and incoming investors.'],
            ['Funds Received & Allotted', 'Wire transfers reconciled and board allotment resolutions filed.'],
          ].map(([t, d]) => (
            <div key={t} style={{ padding: 12, borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)' }}>
              <strong style={{ fontSize: 13 }}>{t}</strong>
              <p className="fm-muted" style={{ fontSize: 12, margin: '4px 0 0', lineHeight: 1.45 }}>{d}</p>
            </div>
          ))}
        </div>
      ),
    },
  ];

  const isInvestorRole = Boolean(user?.roles?.includes('investor'));

  return (
    <AppShell
      role="startup"
      userName={user?.display_name || undefined}
      userAvatarUrl={user?.avatar_url || undefined}
    >
      {phase === 'loading' ? (
        <RoundsSkeleton />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Startup', href: '/startup/dashboard' },
              { label: 'Rounds' },
            ]}
            title="Fundraising rounds"
            subtitle="Set round terms, track targets, and manage investor commitments."
            actions={
              <>
                <Button variant="ghost" onClick={() => setGuideOpen(true)}>
                  <Icon name="info" size={16} />
                  <span>Read round guide</span>
                </Button>
                {canEdit && (
                  <Button variant="dark" onClick={() => setCreateOpen(true)}>
                    <Icon name="add" size={16} />
                    <span>New round</span>
                  </Button>
                )}
              </>
            }
          />

          {phase === 'error' ? (
            <Card variant="warn">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Icon name="warning" size={18} />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>Could not load your rounds</div>
                    <div style={{ fontSize: 13, color: 'var(--fm-amber-ink)', marginTop: 2 }}>{errorMsg}</div>
                  </div>
                </div>
                <Button variant="dark" onClick={() => setReloadKey((k) => k + 1)}>
                  Retry
                </Button>
              </div>
            </Card>
          ) : phase === 'none' ? (
            <Card variant="lg">
              <EmptyState
                icon="investors"
                title={isInvestorRole ? 'Investor Workspace' : 'No startup workspace yet'}
                description={
                  isInvestorRole
                    ? 'You are logged in as an investor. Fundraising rounds are created and managed by startups in their founder workspaces.'
                    : 'Create or join a startup to start tracking fundraising rounds.'
                }
                actionLabel={isInvestorRole ? 'Go to Investor Discovery' : 'Set up your startup'}
                actionHref={isInvestorRole ? '/investor/discover' : '/onboarding'}
              />
            </Card>
          ) : rounds.length === 0 ? (
            <Card variant="lg">
              <EmptyState
                icon="investors"
                title="No fundraising rounds yet"
                description="Set up your first round to start tracking your raise, commitments, and investor offers."
                actionLabel={canEdit ? 'New round' : undefined}
                onAction={canEdit ? () => setCreateOpen(true) : undefined}
              />
            </Card>
          ) : (
            <>
              <div className="fm-row">
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <StatCard icon="investors" label="Rounds" value={rounds.length} hint="Total tracked rounds" />
                </div>
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <StatCard
                    icon="revenue"
                    label="Combined target"
                    value={totals.target > 0 ? formatMoney(totals.target, totals.currency) : undefined}
                    hint="Across listed rounds"
                  />
                </div>
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <StatCard
                    icon="commitments"
                    label="Total committed"
                    value={totals.committed > 0 ? formatMoney(totals.committed, totals.currency) : undefined}
                    hint="Verified commitments"
                  />
                </div>
              </div>

              <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                <div style={{ flex: '1.5 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
                  {rounds.map((r) => {
                    const pct = progressNum(r.progress_pct);
                    const cur = r.currency || 'INR';
                    return (
                      <Card key={r.id} variant="lg">
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                          <div className="fm-display" style={{ fontSize: 20, fontWeight: 700 }}>
                            {r.name}
                          </div>
                          <Badge variant={roundStatusVariant(r.status)}>{r.status}</Badge>
                        </div>

                        <div
                          style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))',
                            gap: 10,
                            marginTop: 14,
                          }}
                        >
                          {[
                            ['Target', formatMoney(r.target_amount, cur)],
                            ['Committed', formatMoney(r.committed_amount, cur)],
                            ['Remaining', formatMoney(r.remaining_amount, cur)],
                            ['Progress', `${pct}%`],
                          ].map(([label, val]) => (
                            <div
                              key={label}
                              style={{
                                padding: 12,
                                borderRadius: 'var(--fm-r-sm)',
                                background: 'var(--fm-bg)',
                              }}
                            >
                              <div className="fm-muted" style={{ fontSize: 12 }}>{label}</div>
                              <div className="fm-display" style={{ fontSize: 18, fontWeight: 700, marginTop: 2 }}>{val}</div>
                            </div>
                          ))}
                        </div>

                        <div style={{ marginTop: 14 }}>
                          <ProgressBar value={pct} label={`${r.name} progress`} />
                        </div>

                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 14 }}>
                          <span className="fm-muted" style={{ fontSize: 12 }}>
                            {r.round_type} · {r.instrument || 'No instrument'} · Closing target {r.closes_on || '—'}
                          </span>
                          <Link href={`/startup/rounds/${r.id}`} className="fm-btn fm-btn--sm-outline">
                            <span>Open round</span>
                            <Icon name="next" size={14} />
                          </Link>
                        </div>
                      </Card>
                    );
                  })}

                  <Card variant="lg">
                    <EmptyState
                      icon="deliverables"
                      title="Round milestones arrive later"
                      description="Milestones such as first commitment and term-sheet signing are recorded with offers and commitments."
                    />
                  </Card>
                </div>

                <aside style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
                  <Card variant="hero">
                    <div className="fm-eyebrow" style={{ color: 'rgba(246,241,231,0.72)' }}>
                      Getting started
                    </div>
                    <div className="fm-display" style={{ fontSize: 20, fontWeight: 700, marginTop: 8 }}>
                      Fundraising Round Guide
                    </div>
                    <p style={{ fontSize: 13, opacity: 0.9, margin: '8px 0 18px', lineHeight: 1.5 }}>
                      Set round terms, prepare your data room, connect with investors, record offers and close with your counsel.
                    </p>
                    <Button variant="light" onClick={() => setGuideOpen(true)}>
                      <span>Read round guide</span>
                      <Icon name="next" size={16} />
                    </Button>
                  </Card>
                </aside>
              </div>

              <div className="fm-muted" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                <Icon name="info" size={14} />
                <span>
                  The platform introduces startups and investors. It is not a broker or adviser unless licensed. Get your own legal and financial advice.
                </span>
              </div>
            </>
          )}

          {/* Create Round Modal */}
          <Modal
            open={createOpen}
            onOpenChange={(open) => {
              setCreateOpen(open);
              if (!open) setRoundErrors({});
            }}
            title="Set up a fundraising round"
            description="Define your target raise, instrument, and closing timeline."
            footer={
              <>
                <Button variant="ghost" onClick={() => setCreateOpen(false)}>
                  Cancel
                </Button>
                <Button variant="dark" loading={savingRound} onClick={handleCreateRound}>
                  {savingRound ? 'Creating…' : 'Create round'}
                </Button>
              </>
            }
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div>
                <label htmlFor="fm-round-name" style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                  Round name
                </label>
                <input
                  id="fm-round-name"
                  value={roundForm.name}
                  onChange={(e) => setRoundForm({ ...roundForm, name: e.target.value })}
                  placeholder="Pre-seed"
                  style={{ width: '100%', minHeight: 42, padding: '0 12px', borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)', fontSize: 14 }}
                />
                {roundErrors.name && <p style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: '4px 0 0' }}>{roundErrors.name}</p>}
              </div>

              <div>
                <label htmlFor="fm-round-type" style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                  Round type
                </label>
                <select
                  id="fm-round-type"
                  value={roundForm.round_type}
                  onChange={(e) => setRoundForm({ ...roundForm, round_type: e.target.value })}
                  style={{ width: '100%', minHeight: 42, padding: '0 12px', borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)', background: 'var(--fm-surface)', fontSize: 14 }}
                >
                  <option value="pre_seed">Pre-seed</option>
                  <option value="seed">Seed</option>
                  <option value="series_a">Series A</option>
                  <option value="series_b">Series B</option>
                  <option value="bridge">Bridge</option>
                  <option value="safe">SAFE</option>
                  <option value="other">Other</option>
                </select>
                {roundErrors.round_type && <p style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: '4px 0 0' }}>{roundErrors.round_type}</p>}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label htmlFor="fm-round-target" style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                    Target raise
                  </label>
                  <input
                    id="fm-round-target"
                    value={roundForm.target_amount}
                    onChange={(e) => setRoundForm({ ...roundForm, target_amount: e.target.value })}
                    placeholder="25000000"
                    style={{ width: '100%', minHeight: 42, padding: '0 12px', borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)', fontSize: 14 }}
                  />
                  {roundErrors.target_amount && <p style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: '4px 0 0' }}>{roundErrors.target_amount}</p>}
                </div>
                <div>
                  <label htmlFor="fm-round-min" style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                    Minimum raise
                  </label>
                  <input
                    id="fm-round-min"
                    value={roundForm.min_raise}
                    onChange={(e) => setRoundForm({ ...roundForm, min_raise: e.target.value })}
                    placeholder="15000000"
                    style={{ width: '100%', minHeight: 42, padding: '0 12px', borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)', fontSize: 14 }}
                  />
                  {roundErrors.min_raise && <p style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: '4px 0 0' }}>{roundErrors.min_raise}</p>}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label htmlFor="fm-round-instrument" style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                    Instrument
                  </label>
                  <select
                    id="fm-round-instrument"
                    value={roundForm.instrument}
                    onChange={(e) => setRoundForm({ ...roundForm, instrument: e.target.value })}
                    style={{ width: '100%', minHeight: 42, padding: '0 12px', borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)', background: 'var(--fm-surface)', fontSize: 14 }}
                  >
                    <option value="equity">Equity</option>
                    <option value="safe">SAFE</option>
                    <option value="convertible_note">Convertible note</option>
                    <option value="ccd">CCD</option>
                    <option value="ccps">CCPS</option>
                    <option value="debt">Debt</option>
                    <option value="other">Other</option>
                  </select>
                  {roundErrors.instrument && <p style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: '4px 0 0' }}>{roundErrors.instrument}</p>}
                </div>
                <div>
                  <label htmlFor="fm-round-ticket" style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                    Minimum ticket
                  </label>
                  <input
                    id="fm-round-ticket"
                    value={roundForm.min_ticket}
                    onChange={(e) => setRoundForm({ ...roundForm, min_ticket: e.target.value })}
                    placeholder="1000000"
                    style={{ width: '100%', minHeight: 42, padding: '0 12px', borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)', fontSize: 14 }}
                  />
                  {roundErrors.min_ticket && <p style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: '4px 0 0' }}>{roundErrors.min_ticket}</p>}
                </div>
              </div>

              <div>
                <label htmlFor="fm-round-closes" style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                  Closing date
                </label>
                <input
                  id="fm-round-closes"
                  type="date"
                  value={roundForm.closes_on}
                  onChange={(e) => setRoundForm({ ...roundForm, closes_on: e.target.value })}
                  style={{ width: '100%', minHeight: 42, padding: '0 12px', borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)', fontSize: 14 }}
                />
                {roundErrors.closes_on && <p style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: '4px 0 0' }}>{roundErrors.closes_on}</p>}
              </div>

              <div style={{ padding: 10, borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-amber-bg)', border: '1px solid var(--fm-amber-border)', color: 'var(--fm-amber-ink)', fontSize: 12 }}>
                Round terms and instruments have legal consequences. Review with a lawyer.
              </div>
            </div>
          </Modal>

          {/* Round Guide Modal */}
          <Modal
            open={guideOpen}
            onOpenChange={setGuideOpen}
            title="Fundraising Round Guide"
            description="Step-by-step guidance on round structures, investor due diligence, instruments, and closing workflows."
            footer={
              <Button variant="dark" onClick={() => setGuideOpen(false)}>
                Close guide
              </Button>
            }
          >
            <Tabs items={guideTabs} defaultValue="overview" />
          </Modal>
        </div>
      )}
    </AppShell>
  );
}

export default function StartupRoundsPage() {
  return (
    <ToastProvider>
      <RoundsContent />
    </ToastProvider>
  );
}
