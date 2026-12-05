'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import {
  AppShell,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  ProgressBar,
  StatCard,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api } from '@/lib/api/client';
import { InvestorDisclaimer } from '../investor-data';
import InvestorInsightsLoading, { InsightsSkeleton } from './loading';

const INSIGHT_TABS = [
  'Overview',
  'Deal flow',
  'Sectors',
  'Rounds and valuations',
  'Readiness and mentoring',
  'My activity vs platform',
];

function InsightsContent() {
  const { toast } = useToast();
  const [insights, setInsights] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [insightTab, setInsightTab] = useState('Overview');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      setInsights(await api.workspace.insights());
    } catch (err) {
      setError(err?.message || 'Could not load platform insights.');
      setInsights(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const lastMonth = (list) => (list && list.length ? list[list.length - 1].count : 0);

  const stageTotal = insights?.startups_by_stage_total ?? 0;
  const maxStage = stageTotal || 1;

  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Deal flow', href: '/investor/dashboard' },
            { label: 'Insights' },
          ]}
          title="Venture ecosystem insights"
          subtitle="Aggregated, anonymized benchmark intelligence across opted-in platform startups."
          actions={
            <Button
              variant="ghost"
              onClick={() =>
                toast({
                  title: 'Ecosystem insights report exported.',
                  variant: 'success',
                })
              }
            >
              <Icon name="download" size={16} />
              Export report
            </Button>
          }
        />

        <Card variant="soft">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
            <Icon name="info" size={16} />
            <span>
              Aggregated platform data · Descriptive benchmarks only, never investment forecasts.
              Minimum cohort threshold n ≥ {insights?.cohort_threshold ?? '—'}.
            </span>
          </div>
        </Card>

        {loading && <InsightsSkeleton />}

        {!loading && error && !insights && (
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
                    Could not load platform insights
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

        {!loading && insights && (
          <>
            <Tabs
              value={insightTab}
              onValueChange={setInsightTab}
              items={INSIGHT_TABS.map((t) => ({
                value: t,
                label: t,
                content:
                  t !== insightTab ? null : (
                    <div key={insightTab} style={{ animation: 'fmTabIn 150ms var(--fm-ease-out)' }}>
                      <style>{'@keyframes fmTabIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }'}</style>

                      {insightTab === 'Overview' && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
                          <div className="fm-row">
                            <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                              <StatCard
                                label="Opted-in startups"
                                icon="startupProfile"
                                value={stageTotal > 0 ? stageTotal : undefined}
                                hint="Across all stages"
                              />
                            </div>
                            <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                              <StatCard
                                label="New profiles · latest month"
                                icon="add"
                                value={lastMonth(insights.monthly_new_profiles)}
                                hint="Published this month"
                              />
                            </div>
                            <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                              <StatCard
                                label="Round launches · latest month"
                                icon="revenue"
                                value={lastMonth(insights.monthly_round_launches)}
                                hint="Active rounds opened"
                              />
                            </div>
                            <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                              <StatCard
                                label="Cohort threshold (n)"
                                icon="analytics"
                                value={insights.cohort_threshold}
                                hint="Minimum anonymity floor"
                              />
                            </div>
                          </div>

                          <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                            <div style={{ flex: '1.5 1 380px', minWidth: 0 }}>
                              <Card>
                                <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 700 }}>
                                  Startups by development stage
                                </h2>
                                {Object.keys(insights.startups_by_stage).length === 0 ? (
                                  <EmptyState
                                    icon="analytics"
                                    title="No stage distribution yet"
                                    description="Stage counts appear as startups opt in."
                                  />
                                ) : (
                                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                                    {Object.entries(insights.startups_by_stage).map(([stage, count]) => {
                                      const pct = Math.round((count / maxStage) * 100);
                                      return (
                                        <div key={stage} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                                            <span style={{ fontWeight: 600 }}>{stage}</span>
                                            <span className="fm-muted">
                                              {count} ({pct}%)
                                            </span>
                                          </div>
                                          <ProgressBar value={count === 0 ? 0 : Math.max(6, pct)} />
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                                <p className="fm-muted" style={{ margin: '14px 0 0', fontSize: 12.5 }}>
                                  Platform data · Minimum cohort threshold n ≥ {insights.cohort_threshold}
                                </p>
                              </Card>
                            </div>

                            <div style={{ flex: '1 1 280px', minWidth: 0 }}>
                              <Card variant="hero">
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                                  <span className="fm-eyebrow" style={{ color: 'var(--fm-gold)' }}>
                                    Monthly ecosystem trends
                                  </span>
                                  <h2
                                    className="fm-display"
                                    style={{ margin: 0, fontSize: 20, fontWeight: 700, color: 'var(--fm-cream)' }}
                                  >
                                    {lastMonth(insights.monthly_new_profiles)} new profiles
                                  </h2>
                                  <ul
                                    style={{
                                      margin: 0,
                                      paddingLeft: 18,
                                      display: 'flex',
                                      flexDirection: 'column',
                                      gap: 8,
                                      fontSize: 13,
                                      opacity: 0.92,
                                      lineHeight: 1.5,
                                    }}
                                  >
                                    <li>
                                      <strong>{lastMonth(insights.monthly_new_profiles)} new profiles</strong>{' '}
                                      published by founders this month across the platform.
                                    </li>
                                    <li>
                                      <strong>{lastMonth(insights.monthly_round_launches)} round launches</strong>{' '}
                                      recorded this month.
                                    </li>
                                    <li>
                                      Descriptive benchmarks only — no forecasts or predictions are made.
                                    </li>
                                  </ul>
                                </div>
                              </Card>
                            </div>
                          </div>
                        </div>
                      )}

                      {insightTab === 'My activity vs platform' && (
                        <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                          <div style={{ flex: '1.5 1 380px', minWidth: 0 }}>
                            <Card>
                              <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 700 }}>
                                Your funnel vs platform averages (Private to you)
                              </h2>
                              {insights.your_funnel ? (
                                <div
                                  style={{
                                    display: 'grid',
                                    gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
                                    gap: 12,
                                  }}
                                >
                                  {[
                                    ['Profiles reviewed', insights.your_funnel.profiles_reviewed],
                                    ['Shortlisted', insights.your_funnel.shortlisted],
                                    ['Intro requests', insights.your_funnel.intro_requests],
                                    ['Data rooms opened', insights.your_funnel.data_rooms_opened],
                                    ['Offers extended', insights.your_funnel.offers_extended],
                                  ].map(([label, val]) => (
                                    <div
                                      key={label}
                                      style={{
                                        border: '1px solid var(--fm-border)',
                                        borderRadius: 'var(--fm-r-sm)',
                                        padding: 12,
                                      }}
                                    >
                                      <span className="fm-muted" style={{ fontSize: 12 }}>
                                        {label}
                                      </span>
                                      <div className="fm-display" style={{ fontSize: 22, fontWeight: 700, marginTop: 4 }}>
                                        {val}
                                      </div>
                                    </div>
                                  ))}
                                </div>
                              ) : (
                                <EmptyState
                                  icon="analytics"
                                  title="No private funnel data"
                                  description="Your activity counts will appear here."
                                />
                              )}
                            </Card>
                          </div>

                          <div style={{ flex: '1 1 280px', minWidth: 0 }}>
                            <Card variant="hero">
                              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                                <span className="fm-eyebrow" style={{ color: 'var(--fm-gold)' }}>
                                  Privacy &amp; scope
                                </span>
                                <h3
                                  className="fm-display"
                                  style={{ margin: 0, fontSize: 20, fontWeight: 700, color: 'var(--fm-cream)' }}
                                >
                                  Descriptive, not predictive
                                </h3>
                                <p style={{ margin: 0, fontSize: 13.5, opacity: 0.9, lineHeight: 1.55 }}>
                                  These are counts of your activity on the platform, not forecasts or
                                  benchmarks against other investors.
                                </p>
                              </div>
                            </Card>
                          </div>
                        </div>
                      )}

                      {insightTab !== 'Overview' && insightTab !== 'My activity vs platform' && (
                        <Card>
                          <EmptyState
                            icon="analytics"
                            title={`${insightTab} breakdowns arrive later`}
                            description="Sector, deal-flow and round-level benchmark distributions are part of the analytics module (a later step)."
                            actionLabel="View overview"
                            onAction={() => setInsightTab('Overview')}
                          />
                        </Card>
                      )}
                    </div>
                  ),
              }))}
            />

            <InvestorDisclaimer
              onLearnMore={() => toast({ title: 'Platform disclaimer opened.', variant: 'info' })}
            />
          </>
        )}
      </div>
    </AppShell>
  );
}

export default function InvestorInsightsPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<InvestorInsightsLoading />}>
        <InsightsContent />
      </Suspense>
    </ToastProvider>
  );
}
