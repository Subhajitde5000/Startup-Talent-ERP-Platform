'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import {
  AppShell,
  Badge,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  ProgressBar,
  StatCard,
  ToastProvider,
} from '@/components/ui/index';
import { api, ApiError } from '@/lib/api/client';
import { MentorEarningsSkeleton } from './loading';

const tabs = ['Overview', 'Payments', 'Payouts', 'Invoices and tax', 'Payout settings'];

const money = (value, currency = 'INR') =>
  new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: currency || 'INR',
    maximumFractionDigits: 2,
  }).format(Number(value || 0));

function downloadCsv(rows) {
  // Prefix spreadsheet formula characters to prevent CSV formula injection.
  const cell = (value) => {
    let s = String(value ?? '');
    if (/^[\s]*[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const data = [
    ['Date', 'Startup', 'Session', 'Gross', 'Commission', 'TDS', 'Net', 'Currency', 'Status'],
    ...rows.map((r) => [
      r.earned_on,
      r.startup_name,
      r.session_topic,
      r.gross_amount,
      r.commission_amount,
      r.tds_amount,
      r.net_amount,
      r.currency,
      r.status,
    ]),
  ];
  const url = URL.createObjectURL(
    new Blob([data.map((r) => r.map(cell).join(',')).join('\r\n')], {
      type: 'text/csv;charset=utf-8',
    }),
  );
  const a = document.createElement('a');
  a.href = url;
  a.download = 'earnings.csv';
  a.click();
  URL.revokeObjectURL(url);
}

function MentorEarningsContent() {
  const [tab, setTab] = useState('Overview');
  const [state, setState] = useState({
    phase: 'loading',
    rows: [],
    summary: null,
    error: '',
  });
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setState((s) => ({ ...s, phase: 'loading' }));
      try {
        const summary = await api.earnings.summary(controller.signal);
        const rows = [];
        let offset = 0;
        for (;;) {
          const page = await api.earnings.list({ limit: 50, offset }, controller.signal);
          rows.push(...page.items);
          offset += page.items.length;
          if (!page.items.length || offset >= page.total) break;
        }
        if (!controller.signal.aborted) {
          setState({ phase: 'ready', rows, summary, error: '' });
        }
      } catch (e) {
        if (!controller.signal.aborted) {
          setState((s) => ({
            ...s,
            phase: 'error',
            error: e instanceof ApiError ? e.message : 'Could not load earnings.',
          }));
        }
      }
    }
    load();
    return () => controller.abort();
  }, [revision]);

  const months = useMemo(() => {
    const grouped = new Map();
    for (const r of state.rows) {
      const earnedDate = r.earned_on ? String(r.earned_on) : '';
      const key = `${earnedDate.slice(0, 7) || 'Current'} · ${r.currency || 'INR'}`;
      grouped.set(key, (grouped.get(key) || 0) + Number(r.net_amount || 0));
    }
    return [...grouped.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [state.rows]);

  const summary = state.summary;

  return (
    <AppShell role="mentor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Mentor workspace', href: '/mentor/dashboard' },
            { label: 'Earnings' },
          ]}
          title="Earnings"
          subtitle="Your completed paid sessions and earnings."
          actions={
            state.phase === 'ready' && state.rows.length > 0 ? (
              <Button variant="ghost" onClick={() => downloadCsv(state.rows)}>
                <Icon name="download" size={16} />
                <span>Export CSV</span>
              </Button>
            ) : undefined
          }
        />

        {/* Tabs */}
        <Card>
          <FilterChips
            value={tab}
            onChange={setTab}
            options={tabs.map((t) => ({ value: t, label: t }))}
          />
        </Card>

        {['Payouts', 'Invoices and tax', 'Payout settings'].includes(tab) ? (
          <Card variant="lg">
            <EmptyState
              icon="billing"
              title={`${tab} not available yet`}
              description="This feature will be available when payout management is implemented."
              action={
                <Button variant="ghost" onClick={() => setTab('Overview')}>
                  Back to Overview
                </Button>
              }
            />
          </Card>
        ) : (
          <>
            {state.phase === 'loading' && <MentorEarningsSkeleton />}

            {state.phase === 'error' && (
              <Card variant="warn">
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <Icon name="warning" size={18} />
                    <span>{state.error}</span>
                  </div>
                  <Button variant="sm" onClick={() => setRevision((x) => x + 1)}>
                    Retry
                  </Button>
                </div>
              </Card>
            )}

            {state.phase === 'ready' && summary && (
              <>
                {tab === 'Overview' && (
                  <>
                    {/* Hero Row (2 : 1) */}
                    <div className="fm-row">
                      <Card variant="hero" style={{ flex: '2 1 360px', minWidth: 0 }}>
                        <div className="fm-eyebrow" style={{ color: 'var(--fm-gold)' }}>
                          Lifetime earnings
                        </div>
                        <div className="fm-display" style={{ fontSize: 42, fontWeight: 800, color: 'var(--fm-cream)', marginTop: 8, letterSpacing: '-0.03em' }}>
                          {money(summary.lifetime_amount, summary.currency)}
                        </div>
                        <p style={{ margin: '8px 0 0', fontSize: 13, color: 'rgba(246, 241, 231, 0.84)' }}>
                          Across {summary.session_count} completed paid session{summary.session_count === 1 ? '' : 's'}.
                        </p>
                      </Card>

                      <Card variant="lg" style={{ flex: '1 1 250px', minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12 }}>
                        <div>
                          <h2 className="fm-section-title" style={{ fontSize: 16, marginBottom: 12 }}>Payout summary</h2>
                          <div style={{ display: 'flex', flexDirection: 'column' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid var(--fm-border)', fontSize: 13 }}>
                              <span className="fm-muted">Pending</span>
                              <strong>{money(summary.pending_amount, summary.currency)}</strong>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', fontSize: 13 }}>
                              <span className="fm-muted">Paid</span>
                              <strong style={{ color: 'var(--fm-green)' }}>{money(summary.paid_amount, summary.currency)}</strong>
                            </div>
                          </div>
                        </div>
                        <Button variant="ghost" onClick={() => setTab('Payments')}>
                          View payments ledger
                        </Button>
                      </Card>
                    </div>

                    {/* KPI Stat Row */}
                    <div className="fm-row">
                      <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                        <StatCard
                          label="Pending"
                          icon="runway"
                          value={money(summary.pending_amount, summary.currency)}
                          hint="Awaiting release"
                        />
                      </div>
                      <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                        <StatCard
                          label="Paid"
                          icon="done"
                          value={money(summary.paid_amount, summary.currency)}
                          hint="Settled payouts"
                        />
                      </div>
                      <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                        <StatCard
                          label="Lifetime"
                          icon="commitments"
                          value={money(summary.lifetime_amount, summary.currency)}
                          hint="Total earned"
                        />
                      </div>
                      <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                        <StatCard
                          label="Sessions"
                          icon="calendar"
                          value={summary.session_count}
                          hint="Paid sessions"
                        />
                      </div>
                    </div>

                    {/* Monthly Net Earnings */}
                    <Card variant="lg">
                      <h2 className="fm-section-title" style={{ marginBottom: 14 }}>Net earnings by month</h2>
                      {months.length === 0 ? (
                        <EmptyState
                          icon="revenue"
                          title="No earnings to chart yet"
                          description="Completed paid sessions will populate your monthly net earnings breakdown."
                        />
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                          {months.map(([month, amount]) => {
                            const maxAmount = Math.max(
                              ...months.map(([, v]) => Math.abs(v)),
                              1,
                            );
                            const pct = Math.max(
                              0,
                              Math.min(100, (Math.abs(amount) / maxAmount) * 100),
                            );
                            return (
                              <div key={month} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, fontSize: 13 }}>
                                <span className="fm-muted" style={{ width: 130, fontWeight: 600 }}>{month}</span>
                                <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                                  <ProgressBar value={pct} label={month} />
                                </div>
                                <strong style={{ minWidth: 100, textAlign: 'right' }}>
                                  {money(amount, month.slice(-3))}
                                </strong>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </Card>
                  </>
                )}

                {tab === 'Payments' &&
                  (state.rows.length === 0 ? (
                    <Card variant="lg">
                      <EmptyState
                        icon="commitments"
                        title="No earnings yet"
                        description="Completed paid sessions will appear here."
                      />
                    </Card>
                  ) : (
                    <Card variant="lg">
                      <h2 className="fm-section-title" style={{ marginBottom: 14 }}>Earnings ledger</h2>
                      <div style={{ overflowX: 'auto' }}>
                        <table style={{ width: '100%', minWidth: 820, borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                          <thead>
                            <tr style={{ borderBottom: '1px solid var(--fm-border)', color: 'var(--fm-muted)', fontSize: 12 }}>
                              {['Date', 'Startup', 'Session', 'Gross', 'Commission', 'TDS', 'Net', 'Status'].map((x) => (
                                <th key={x} style={{ padding: '10px 8px', fontWeight: 600 }}>
                                  {x}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody>
                            {state.rows.map((r) => (
                              <tr key={r.id} style={{ borderBottom: '1px solid var(--fm-border)' }}>
                                <td style={{ padding: '12px 8px', fontSize: 12 }}>{r.earned_on}</td>
                                <td style={{ padding: '12px 8px', fontWeight: 700 }}>{r.startup_name || '—'}</td>
                                <td style={{ padding: '12px 8px' }} className="fm-muted">{r.session_topic || '—'}</td>
                                <td style={{ padding: '12px 8px' }}>{money(r.gross_amount, r.currency)}</td>
                                <td style={{ padding: '12px 8px', color: 'var(--fm-amber-ink)' }}>
                                  {money(r.commission_amount, r.currency)}
                                </td>
                                <td style={{ padding: '12px 8px', color: 'var(--fm-amber-ink)' }}>
                                  {money(r.tds_amount, r.currency)}
                                </td>
                                <td style={{ padding: '12px 8px', fontWeight: 700, color: 'var(--fm-green)' }}>
                                  {money(r.net_amount, r.currency)}
                                </td>
                                <td style={{ padding: '12px 8px' }}>
                                  <Badge variant={r.status === 'paid' ? 'green' : 'neutral'}>
                                    {r.status ? String(r.status).replaceAll('_', ' ') : '—'}
                                  </Badge>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </Card>
                  ))}
              </>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}

export default function MentorEarningsPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<MentorEarningsSkeleton />}>
        <MentorEarningsContent />
      </Suspense>
    </ToastProvider>
  );
}
