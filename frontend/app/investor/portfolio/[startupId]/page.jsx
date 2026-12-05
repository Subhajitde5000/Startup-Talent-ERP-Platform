'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AppShell,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api } from '@/lib/api/client';
import { InvestorDisclaimer } from '../../investor-data';
import InvestorPortfolioCompanyLoading, { PortfolioCompanySkeleton } from './loading';

const PORTFOLIO_TABS = [
  'Overview',
  'Updates and reports',
  'Metrics',
  'Round and cap table',
  'Documents',
  'Meetings and notes',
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
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function PortfolioCompanyContent() {
  const params = useParams();
  const startupId = String(params?.startupId || '');
  const { toast } = useToast();

  const [holding, setHolding] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [portfolioTab, setPortfolioTab] = useState('Overview');

  const load = useCallback(async () => {
    if (!startupId) {
      setError('No company in the URL.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const page = await api.commitments.listHoldings({ limit: 100 });
      const match = page.items.find(
        (h) => h.startup_slug === startupId || h.startup_org_id === startupId
      );
      setHolding(match || null);
    } catch (err) {
      setError(err?.message || 'Could not load this company view.');
      setHolding(null);
    } finally {
      setLoading(false);
    }
  }, [startupId]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Deal flow', href: '/investor/dashboard' },
            { label: 'Portfolio', href: '/investor/portfolio' },
            { label: holding ? holding.startup_name : 'Company' },
          ]}
          title={holding ? `${holding.startup_name} · Portfolio view` : 'Portfolio view'}
          subtitle="Updates, reports and performance data shared by the founding team."
          actions={
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Link href="/investor/portfolio" className="fm-btn fm-btn--ghost">
                Back to portfolio
              </Link>
              <Button
                variant="ghost"
                onClick={() =>
                  toast({
                    title: 'Update request sent to the founding team.',
                    variant: 'info',
                  })
                }
              >
                Request update
              </Button>
              <Link
                href="/investor/messages"
                className="fm-btn fm-btn--primary"
                style={{ color: '#fff' }}
              >
                <Icon name="message" size={16} />
                Message founder
              </Link>
            </div>
          }
        />

        {loading && <PortfolioCompanySkeleton />}

        {!loading && error && !holding && (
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
                    Could not load this company view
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

        {!loading && !error && !holding && (
          <Card>
            <EmptyState
              icon="startupProfile"
              title="No holding for this company"
              description="This company is not in your portfolio yet. Add it from the portfolio overview."
              actionLabel="Back to portfolio"
              actionHref="/investor/portfolio"
            />
          </Card>
        )}

        {!loading && holding && (
          <>
            <Card variant="soft">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
                <Icon name="info" size={16} />
                <span>
                  Showing data {holding.startup_name} shares with active investors · Last updated{' '}
                  {formatShortDate(holding.updated_at)}.
                </span>
              </div>
            </Card>

            <Tabs
              value={portfolioTab}
              onValueChange={setPortfolioTab}
              items={PORTFOLIO_TABS.map((t) => ({
                value: t,
                label: t,
                content:
                  t !== portfolioTab ? null : (
                    <div key={portfolioTab} style={{ animation: 'fmTabIn 150ms var(--fm-ease-out)' }}>
                      <style>{'@keyframes fmTabIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }'}</style>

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
                          {portfolioTab === 'Overview' && (
                            <>
                              <Card>
                                <h2 className="fm-display" style={{ margin: '0 0 8px', fontSize: 18, fontWeight: 700 }}>
                                  Investment snapshot
                                </h2>
                                <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6 }}>
                                  {holding.startup_tagline || holding.startup_name}
                                </p>
                                <div
                                  style={{
                                    display: 'grid',
                                    gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
                                    gap: 12,
                                    marginTop: 14,
                                    paddingTop: 14,
                                    borderTop: '1px solid var(--fm-border)',
                                    fontSize: 13,
                                  }}
                                >
                                  <div>
                                    <span className="fm-muted" style={{ display: 'block' }}>
                                      Invested
                                    </span>
                                    <strong style={{ display: 'block', marginTop: 4 }}>
                                      {holding.invested_amount} {holding.currency}
                                    </strong>
                                  </div>
                                  <div>
                                    <span className="fm-muted" style={{ display: 'block' }}>
                                      Instrument
                                    </span>
                                    <strong style={{ display: 'block', marginTop: 4 }}>
                                      {holding.instrument}
                                    </strong>
                                  </div>
                                  <div>
                                    <span className="fm-muted" style={{ display: 'block' }}>
                                      Ownership
                                    </span>
                                    <strong style={{ display: 'block', marginTop: 4 }}>
                                      {holding.ownership_pct ? `${holding.ownership_pct}%` : '—'}
                                    </strong>
                                  </div>
                                </div>
                              </Card>

                              <Card>
                                <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
                                  Latest founder update
                                </h2>
                                <EmptyState
                                  icon="message"
                                  title="Founder updates arrive later"
                                  description="Quarterly founder updates are part of the portfolio updates step (a later step)."
                                />
                              </Card>

                              <Card>
                                <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
                                  Key performance metrics
                                </h2>
                                <EmptyState
                                  icon="analytics"
                                  title="Metrics arrive later"
                                  description="MRR, runway and team metrics are reported by the startup with the portfolio metrics step (a later step)."
                                />
                              </Card>
                            </>
                          )}

                          {portfolioTab === 'Updates and reports' && (
                            <Card>
                              <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
                                Quarterly reports archive
                              </h2>
                              <EmptyState
                                icon="documents"
                                title="Reports arrive later"
                                description="Board update packs and reports are managed with the portfolio documents step (a later step)."
                              />
                            </Card>
                          )}

                          {portfolioTab === 'Metrics' && (
                            <Card>
                              <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
                                Monthly Recurring Revenue trend
                              </h2>
                              <EmptyState
                                icon="revenue"
                                title="Metrics trend arrives later"
                                description="Traction trends are reported by the startup with the portfolio metrics step (a later step)."
                              />
                            </Card>
                          )}

                          {portfolioTab === 'Round and cap table' && (
                            <Card>
                              <h2 className="fm-display" style={{ margin: '0 0 10px', fontSize: 18, fontWeight: 700 }}>
                                Capitalization summary
                              </h2>
                              <p style={{ margin: '0 0 16px', fontSize: 13.5, fontWeight: 500 }}>
                                Your holding: {holding.invested_amount} {holding.currency} in{' '}
                                {holding.instrument} ·{' '}
                                {holding.ownership_pct ? `${holding.ownership_pct}%` : '—'} estimated
                                ownership
                              </p>
                              <EmptyState
                                icon="analytics"
                                title="Cap table arrives later"
                                description="Full cap-table breakdown is computed with the commitments/cap-table step (a later step)."
                              />
                            </Card>
                          )}

                          {portfolioTab === 'Documents' && (
                            <Card>
                              <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
                                Executed investment documents
                              </h2>
                              <EmptyState
                                icon="documents"
                                title="Documents arrive later"
                                description="Executed investment documents are managed with the data-room step (a later step)."
                              />
                            </Card>
                          )}

                          {portfolioTab === 'Meetings and notes' && (
                            <Card>
                              <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
                                Private notes &amp; check-ins
                              </h2>
                              <EmptyState
                                icon="calendar"
                                title="Private notes arrive later"
                                description="Partner notes and check-in memos are tracked with the meetings/notes step (a later step)."
                              />
                            </Card>
                          )}
                        </div>

                        {/* Right Column: Hero + Upcoming Events */}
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
                                Holding summary
                              </span>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                <h2
                                  className="fm-display"
                                  style={{ margin: 0, fontSize: 22, fontWeight: 700, color: 'var(--fm-cream)' }}
                                >
                                  {holding.invested_amount} {holding.currency}
                                </h2>
                                <Badge variant={statusBadgeVariant(holding.status)}>
                                  {holding.status}
                                </Badge>
                              </div>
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
                                  <dt style={{ opacity: 0.78 }}>Ownership</dt>
                                  <dd style={{ margin: 0, fontWeight: 600 }}>
                                    {holding.ownership_pct ? `${holding.ownership_pct}%` : '—'}
                                  </dd>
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
                                  <dd style={{ margin: 0, fontWeight: 600 }}>{holding.instrument}</dd>
                                </div>
                                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                                  <dt style={{ opacity: 0.78 }}>Invested on</dt>
                                  <dd style={{ margin: 0, fontWeight: 600 }}>
                                    {formatShortDate(holding.invested_on)}
                                  </dd>
                                </div>
                                {holding.exit_value && (
                                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                                    <dt style={{ opacity: 0.78 }}>Exit value</dt>
                                    <dd style={{ margin: 0, fontWeight: 600 }}>{holding.exit_value}</dd>
                                  </div>
                                )}
                              </dl>
                            </div>
                          </Card>

                          <Card>
                            <h3 className="fm-display" style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>
                              Upcoming events
                            </h3>
                            <EmptyState
                              icon="calendar"
                              title="No scheduled events"
                              description="Upcoming update and pro-rata windows are tracked with the portfolio updates step (a later step)."
                            />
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

export default function InvestorPortfolioCompanyPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<InvestorPortfolioCompanyLoading />}>
        <PortfolioCompanyContent />
      </Suspense>
    </ToastProvider>
  );
}
