'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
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
  ProgressBar,
  SearchPill,
  StatCard,
} from '@/components/ui/index';
import { PipelineSkeleton } from './loading';

const PIPELINE_STAGE_ORDER = [
  'interested',
  'intro',
  'meeting',
  'data_room',
  'diligence',
  'offer',
  'committed',
] as const;

const PIPELINE_STAGE_LABELS: Record<string, string> = {
  interested: 'Interested',
  intro: 'Intro / Talking',
  meeting: 'Meeting held',
  data_room: 'Data room',
  diligence: 'Diligence',
  offer: 'Offer',
  committed: 'Committed',
};

type DealItem = {
  id: string;
  investor_org_id: string;
  investor_name: string;
  stage: string;
  ticket_size?: number | string | null;
  currency?: string | null;
  next_step?: string | null;
  round_id?: string | null;
  last_activity_at?: string | null;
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

function stageBadgeVariant(stage: string): 'soft' | 'warn' | 'neutral' {
  if (stage === 'committed' || stage === 'offer') return 'soft';
  if (stage === 'diligence' || stage === 'data_room') return 'warn';
  return 'neutral';
}

export default function InvestorPipelinePage() {
  const { user } = useAuth() as { user: { id?: string; display_name?: string; avatar_url?: string } | null };

  const [deals, setDeals] = useState<DealItem[]>([]);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error' | 'none'>('loading');
  const [errorMsg, setErrorMsg] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const [view, setView] = useState<'Board' | 'Table' | 'Funnel'>('Board');
  const [query, setQuery] = useState('');
  const [stageFilter, setStageFilter] = useState<string>('All');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setPhase('loading');
      setErrorMsg('');
      try {
        const orgs = await api.organizations.mine();
        const startup = orgs.find((o) => o.type === 'startup') || null;
        if (cancelled) return;
        if (!startup) {
          setPhase('none');
          return;
        }
        const res = await api.startupInvestorDeals.list(startup.id, { limit: 100 });
        if (cancelled) return;
        setDeals((res.items || []) as DealItem[]);
        setPhase('ready');
      } catch (err) {
        if (cancelled) return;
        setPhase('error');
        setErrorMsg(err instanceof ApiError ? err.message : 'Could not load your investor pipeline.');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user?.id, reloadKey]);

  const filteredDeals = useMemo(() => {
    const q = query.trim().toLowerCase();
    return deals.filter(
      (d) =>
        (stageFilter === 'All' || d.stage === stageFilter) &&
        (!q || (d.investor_name || '').toLowerCase().includes(q))
    );
  }, [deals, stageFilter, query]);

  const activeDiligenceCount = deals.filter(
    (d) => d.stage === 'diligence' || d.stage === 'offer'
  ).length;
  const committedCount = deals.filter((d) => d.stage === 'committed').length;
  const maxStageCount = Math.max(
    1,
    ...PIPELINE_STAGE_ORDER.map((s) => deals.filter((d) => d.stage === s).length)
  );

  return (
    <AppShell
      role="startup"
      userName={user?.display_name || undefined}
      userAvatarUrl={user?.avatar_url || undefined}
    >
      {phase === 'loading' ? (
        <PipelineSkeleton />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Startup', href: '/startup/dashboard' },
              { label: 'Investors', href: '/startup/investors' },
              { label: 'Pipeline' },
            ]}
            title="Investor pipeline"
            subtitle="Track active investor conversations from interest through commitment."
            actions={
              <>
                <Link href="/startup/investors" className="fm-btn fm-btn--ghost">
                  Investor hub
                </Link>
                <Link href="/startup/investors/discover" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
                  <Icon name="search" size={16} />
                  <span>Find investors</span>
                </Link>
              </>
            }
          />

          {phase === 'error' ? (
            <Card variant="warn">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Icon name="warning" size={18} />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>Could not load your investor pipeline</div>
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
                icon="pipeline"
                title="No startup workspace yet"
                description="Create or join a startup to view your investor pipeline."
                actionLabel="Set up your startup"
                actionHref="/onboarding"
              />
            </Card>
          ) : deals.length === 0 ? (
            <Card variant="lg">
              <EmptyState
                icon="pipeline"
                title="No investors in your pipeline yet"
                description="When investors open a deal with your startup, their stage appears here."
                actionLabel="Find investors"
                actionHref="/startup/investors/discover"
              />
            </Card>
          ) : (
            <>
              {/* Stat strip */}
              <div className="fm-row">
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <StatCard
                    icon="pipeline"
                    label="Active deals"
                    value={deals.length}
                    hint="Across all stages"
                  />
                </div>
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <StatCard
                    icon="documents"
                    label="Diligence & offers"
                    value={activeDiligenceCount > 0 ? activeDiligenceCount : undefined}
                    actionLabel={activeDiligenceCount === 0 ? 'View rounds' : undefined}
                    actionHref={activeDiligenceCount === 0 ? '/startup/rounds' : undefined}
                    hint={activeDiligenceCount > 0 ? 'Late-stage conversations' : undefined}
                  />
                </div>
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <StatCard
                    icon="commitments"
                    label="Committed"
                    value={committedCount > 0 ? committedCount : undefined}
                    actionLabel={committedCount === 0 ? 'Open rounds' : undefined}
                    actionHref={committedCount === 0 ? '/startup/rounds' : undefined}
                    hint={committedCount > 0 ? 'Confirmed commitments' : undefined}
                  />
                </div>
              </div>

              {/* Filter + view bar */}
              <Card>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <SearchPill
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Search investors"
                    label="Search investors"
                  />
                  <FilterChips
                    ariaLabel="Pipeline view"
                    value={view}
                    onChange={(v) => setView(v as 'Board' | 'Table' | 'Funnel')}
                    options={[
                      { value: 'Board', label: 'Board' },
                      { value: 'Table', label: 'Table' },
                      { value: 'Funnel', label: 'Funnel' },
                    ]}
                  />
                </div>
                <div style={{ marginTop: 12 }}>
                  <FilterChips
                    ariaLabel="Filter by stage"
                    value={stageFilter}
                    onChange={setStageFilter}
                    options={[
                      { value: 'All', label: 'All stages', count: deals.length },
                      ...PIPELINE_STAGE_ORDER.map((s) => ({
                        value: s,
                        label: PIPELINE_STAGE_LABELS[s],
                        count: deals.filter((d) => d.stage === s).length,
                      })),
                    ]}
                  />
                </div>
              </Card>

              {view === 'Board' ? (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))',
                    gap: 'var(--fm-gap)',
                    alignItems: 'start',
                  }}
                >
                  {PIPELINE_STAGE_ORDER.filter(
                    (s) => stageFilter === 'All' || stageFilter === s
                  ).map((stageVal) => {
                    const stageDeals = filteredDeals.filter((d) => d.stage === stageVal);
                    return (
                      <Card
                        key={stageVal}
                        style={{ background: 'var(--fm-bg)', padding: 14, display: 'flex', flexDirection: 'column', gap: 10 }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <span style={{ fontWeight: 700, fontSize: 13 }}>
                            {PIPELINE_STAGE_LABELS[stageVal]}
                          </span>
                          <Badge variant="neutral">{stageDeals.length}</Badge>
                        </div>

                        {stageDeals.length === 0 ? (
                          <div className="fm-muted" style={{ fontSize: 12, padding: '8px 2px' }}>
                            No deals in this stage
                          </div>
                        ) : (
                          stageDeals.map((d) => (
                            <div
                              key={d.id}
                              style={{
                                background: 'var(--fm-surface)',
                                border: '1px solid var(--fm-border)',
                                borderRadius: 'var(--fm-r-sm)',
                                padding: 12,
                              }}
                            >
                              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                <Avatar name={d.investor_name} size={28} />
                                <Link
                                  href={`/startup/investors/${d.investor_org_id}`}
                                  style={{ fontWeight: 700, fontSize: 13, color: 'inherit', textDecoration: 'none' }}
                                >
                                  {d.investor_name}
                                </Link>
                              </div>
                              <div className="fm-muted" style={{ fontSize: 12, marginTop: 8 }}>
                                {d.ticket_size != null
                                  ? formatMoney(d.ticket_size, d.currency || 'INR')
                                  : 'Ticket not shared'}
                              </div>
                              {d.next_step && (
                                <div className="fm-muted" style={{ fontSize: 11, marginTop: 4 }}>
                                  {d.next_step}
                                </div>
                              )}
                              {d.stage === 'offer' && (
                                <Link
                                  href={d.round_id ? `/startup/rounds/${d.round_id}?tab=offers` : '/startup/rounds'}
                                  style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: 4,
                                    marginTop: 8,
                                    fontSize: 12,
                                    fontWeight: 600,
                                    color: 'var(--fm-green)',
                                    textDecoration: 'none',
                                  }}
                                >
                                  <span>View offer</span>
                                  <Icon name="next" size={12} />
                                </Link>
                              )}
                            </div>
                          ))
                        )}
                      </Card>
                    );
                  })}
                </div>
              ) : view === 'Table' ? (
                <Card variant="lg">
                  {filteredDeals.length === 0 ? (
                    <EmptyState
                      icon="search"
                      title="No matching deals"
                      description="Clear your search or stage filter to view all investors in your pipeline."
                      actionLabel="Reset filters"
                      onAction={() => {
                        setQuery('');
                        setStageFilter('All');
                      }}
                    />
                  ) : (
                    <div className="fm-list">
                      {filteredDeals.map((d) => (
                        <div key={d.id} className="fm-list-row" style={{ padding: '14px 0' }}>
                          <div className="fm-list-row__left">
                            <Avatar name={d.investor_name} size={38} />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                                <Link
                                  href={`/startup/investors/${d.investor_org_id}`}
                                  style={{ fontWeight: 700, fontSize: 14, color: 'inherit', textDecoration: 'none' }}
                                >
                                  {d.investor_name}
                                </Link>
                                <Badge variant={stageBadgeVariant(d.stage)}>
                                  {PIPELINE_STAGE_LABELS[d.stage] || d.stage}
                                </Badge>
                              </div>
                              <div className="fm-muted" style={{ fontSize: 12, marginTop: 3 }}>
                                {d.ticket_size != null ? formatMoney(d.ticket_size, d.currency || 'INR') : 'Ticket not shared'}
                                {' · '}
                                {d.last_activity_at
                                  ? `Updated ${new Date(d.last_activity_at).toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })}`
                                  : 'No recent activity'}
                                {d.next_step ? ` · ${d.next_step}` : ''}
                              </div>
                            </div>
                          </div>
                          <div className="fm-list-row__right">
                            {d.stage === 'offer' ? (
                              <Link
                                href={d.round_id ? `/startup/rounds/${d.round_id}?tab=offers` : '/startup/rounds'}
                                className="fm-btn fm-btn--sm-outline"
                              >
                                View offer
                              </Link>
                            ) : (
                              <Link
                                href={`/startup/investors/${d.investor_org_id}`}
                                className="fm-btn fm-btn--sm-outline"
                              >
                                View
                              </Link>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              ) : (
                <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                  <Card variant="lg" style={{ flex: '1.2 1 380px', minWidth: 0 }}>
                    <h2 className="fm-section-title" style={{ marginBottom: 16 }}>
                      Pipeline by stage
                    </h2>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                      {PIPELINE_STAGE_ORDER.map((stageVal) => {
                        const count = deals.filter((d) => d.stage === stageVal).length;
                        return (
                          <div key={stageVal}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
                              <span>{PIPELINE_STAGE_LABELS[stageVal]}</span>
                              <strong>{count}</strong>
                            </div>
                            <ProgressBar value={(count / maxStageCount) * 100} label={PIPELINE_STAGE_LABELS[stageVal]} />
                          </div>
                        );
                      })}
                    </div>
                  </Card>

                  <Card variant="lg" style={{ flex: '1 1 320px', minWidth: 0 }}>
                    <EmptyState
                      icon="commitments"
                      title="Commitments and raise"
                      description="Expected commitments and raise progress are tracked in your fundraising rounds."
                      actionLabel="Open rounds"
                      actionHref="/startup/rounds"
                    />
                  </Card>
                </div>
              )}

              <div className="fm-muted" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                <Icon name="info" size={14} />
                <span>
                  The platform introduces startups and investors. It is not a broker or adviser unless licensed. Get your own legal and financial advice.
                </span>
              </div>
            </>
          )}
        </div>
      )}
    </AppShell>
  );
}
