'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Avatar,
  Badge,
  Button,
  Card,
  Drawer,
  EmptyState,
  FilterChips,
  Icon,
  Modal,
  PageHeader,
  ProgressBar,
  SearchPill,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { useAuth } from '@/lib/auth-context';
import { api, ApiError } from '@/lib/api/client';
import { InvestorDisclaimer } from '../investor-data';
import InvestorPipelineLoading, { PipelineSkeleton } from './loading';

const PIPELINE_STAGE_ORDER = [
  'interested',
  'intro',
  'meeting',
  'data_room',
  'diligence',
  'offer',
  'committed',
];

const PIPELINE_STAGE_LABELS = {
  interested: 'Interested',
  intro: 'Intro',
  meeting: 'Meeting',
  data_room: 'Data room',
  diligence: 'Diligence',
  offer: 'Offer',
  committed: 'Committed',
  passed: 'Passed',
  closed: 'Closed',
};

const VIEW_OPTIONS = [
  { value: 'Board', label: 'Board' },
  { value: 'Table', label: 'Table' },
  { value: 'Funnel', label: 'Funnel' },
];

function stageLabel(stage) {
  return PIPELINE_STAGE_LABELS[stage] || stage;
}

function formatMoney(value, currency = 'INR') {
  if (value === null || value === undefined || value === '') return '—';
  const num = Number(value);
  if (Number.isNaN(num)) return '—';
  const sym = currency === 'INR' ? '₹' : currency + ' ';
  if (num >= 1e7) return sym + (num / 1e7).toFixed(2).replace(/\.?0+$/, '') + ' Cr';
  if (num >= 1e5) return sym + (num / 1e5).toFixed(2).replace(/\.?0+$/, '') + ' L';
  return sym + num.toLocaleString('en-IN');
}

function daysSince(dateStr) {
  if (!dateStr) return Infinity;
  return Math.floor((Date.now() - new Date(dateStr).getTime()) / (1000 * 60 * 60 * 24));
}

function formatShortDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function PipelineContent() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [view, setView] = useState('Board');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [phase, setPhase] = useState('loading'); // loading | ready | error
  const [deals, setDeals] = useState([]);
  const [summary, setSummary] = useState({ counts: {}, total: 0 });
  const [error, setError] = useState('');
  const [drawer, setDrawer] = useState(null);
  const [draft, setDraft] = useState({});
  const [savingDrawer, setSavingDrawer] = useState(false);
  const [removingDeal, setRemovingDeal] = useState(false);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [loadingAddModal, setLoadingAddModal] = useState(false);
  const [shortlist, setShortlist] = useState([]);
  const [addingShortlistId, setAddingShortlistId] = useState(null);

  const load = async () => {
    setPhase('loading');
    setError('');
    try {
      const [page, sum] = await Promise.all([
        api.investorDeals.list({ limit: 100 }),
        api.investorDeals.summary(),
      ]);
      setDeals(page.items);
      setSummary(sum);
      setPhase('ready');
    } catch (err) {
      setPhase('error');
      setError(err instanceof ApiError ? err.message : 'Could not load your pipeline.');
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const openAdd = async () => {
    if (loadingAddModal) return;
    setLoadingAddModal(true);
    try {
      const entries = await api.investorShortlist.list();
      setShortlist(entries);
    } catch {
      setShortlist([]);
    } finally {
      setLoadingAddModal(false);
    }
    setAddModalOpen(true);
  };

  const filteredDeals = deals.filter((d) => {
    const matchSearch =
      !search ||
      `${d.startup_name} ${d.startup_sector || ''} ${d.startup_tagline || ''}`
        .toLowerCase()
        .includes(search.toLowerCase());
    const matchFilter = filter === 'all' || d.stage === filter;
    return matchSearch && matchFilter;
  });

  const stalled = deals.filter((d) => daysSince(d.last_activity_at) > 14);
  const expectedCommitments = deals
    .filter((d) => d.stage === 'offer' || d.stage === 'committed')
    .reduce((acc, d) => acc + (Number(d.ticket_size) || 0), 0);

  const countsByStage = (stage) => summary.counts[stage] || 0;

  const openDrawer = (deal) => {
    setDrawer(deal);
    setDraft({
      stage: deal.stage,
      ticket_size: deal.ticket_size != null ? String(deal.ticket_size) : '',
      probability: deal.probability != null ? String(deal.probability) : '',
      next_step: deal.next_step || '',
      fit_note: deal.fit_note || '',
    });
  };

  const saveDrawer = async (ev) => {
    ev?.preventDefault?.();
    if (!drawer || savingDrawer) return;
    setSavingDrawer(true);
    try {
      const updated = await api.investorDeals.update(drawer.id, {
        stage: draft.stage,
        ticket_size: draft.ticket_size === '' ? null : draft.ticket_size,
        probability: draft.probability === '' ? null : Number(draft.probability),
        next_step: draft.next_step || null,
        fit_note: draft.fit_note || null,
      });
      setDeals((prev) => prev.map((d) => (d.id === updated.id ? updated : d)));
      setDrawer(updated);
      setDraft({
        stage: updated.stage,
        ticket_size: updated.ticket_size != null ? String(updated.ticket_size) : '',
        probability: updated.probability != null ? String(updated.probability) : '',
        next_step: updated.next_step || '',
        fit_note: updated.fit_note || '',
      });
      toast({ title: `Updated ${updated.startup_name}.`, variant: 'success' });
      load();
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not save the deal.';
      setError(msg);
      toast({ title: msg, variant: 'error' });
    } finally {
      setSavingDrawer(false);
    }
  };

  const handleRemoveDeal = async () => {
    if (!drawer || removingDeal) return;
    setRemovingDeal(true);
    try {
      await api.investorDeals.remove(drawer.id);
      toast({ title: 'Deal removed from pipeline.', variant: 'success' });
      setDrawer(null);
      load();
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not remove deal.',
        variant: 'error',
      });
    } finally {
      setRemovingDeal(false);
    }
  };

  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Deal flow', href: '/investor/dashboard' },
            { label: 'Pipeline' },
          ]}
          title="Deal pipeline"
          subtitle="Track every investment opportunity, diligence stage, next step and decision."
          actions={
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <FilterChips options={VIEW_OPTIONS} value={view} onChange={setView} />
              <Button variant="primary" loading={loadingAddModal} onClick={openAdd}>
                <Icon name="add" size={16} />
                {loadingAddModal ? 'Loading…' : 'Add startup'}
              </Button>
            </div>
          }
        />

        {phase === 'loading' && <PipelineSkeleton view={view} />}

        {phase === 'error' && (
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
                    Could not load your pipeline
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

        {phase === 'ready' && (
          <>
            {/* Row 1: 5 Stat Cards */}
            <div className="fm-row">
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="In pipeline"
                  icon="pipeline"
                  value={summary.total > 0 ? summary.total : undefined}
                  actionLabel={summary.total === 0 ? 'Add startup' : undefined}
                  onAction={summary.total === 0 ? openAdd : undefined}
                  hint={summary.total > 0 ? 'Active deals' : undefined}
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Data rooms open"
                  icon="documents"
                  value={
                    summary.total > 0
                      ? countsByStage('data_room') + countsByStage('diligence')
                      : undefined
                  }
                  hint="Data room & diligence"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Expected commitments"
                  icon="commitments"
                  value={expectedCommitments > 0 ? formatMoney(expectedCommitments) : undefined}
                  hint="Offer & committed"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Needs follow-up"
                  icon="calendar"
                  value={summary.total > 0 ? stalled.length : undefined}
                  hint="14+ days quiet"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Committed"
                  icon="done"
                  value={summary.total > 0 ? countsByStage('committed') : undefined}
                  hint="Closed commitments"
                />
              </div>
            </div>

            {/* Row 2: Filter Bar + Hero Focus Card */}
            <div className="fm-row" style={{ alignItems: 'stretch' }}>
              <div style={{ flex: '1.6 1 420px', minWidth: 0 }}>
                <Card style={{ height: '100%', display: 'flex', alignItems: 'center' }}>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: 10,
                      width: '100%',
                    }}
                  >
                    <SearchPill
                      value={search}
                      onChange={setSearch}
                      placeholder="Search deals in pipeline..."
                      label="Search deals in pipeline"
                    />
                    <select
                      className="fm-select"
                      aria-label="Filter by pipeline stage"
                      value={filter}
                      onChange={(e) => setFilter(e.target.value)}
                      style={{ minHeight: 40, fontSize: 13 }}
                    >
                      <option value="all">All stages</option>
                      {PIPELINE_STAGE_ORDER.map((x) => (
                        <option key={x} value={x}>
                          {stageLabel(x)}
                        </option>
                      ))}
                    </select>
                    <Link href="/investor/compare" className="fm-btn fm-btn--ghost fm-btn--sm">
                      Compare deals
                      <Icon name="next" size={16} />
                    </Link>
                  </div>
                </Card>
              </div>

              <div style={{ flex: '1 1 280px', minWidth: 0 }}>
                <Card variant="hero" style={{ height: '100%' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    <span className="fm-eyebrow" style={{ color: 'var(--fm-gold)' }}>
                      Pipeline focus
                    </span>
                    <h2
                      className="fm-display"
                      style={{ margin: 0, fontSize: 20, fontWeight: 700, color: 'var(--fm-cream)' }}
                    >
                      {stalled.length > 0
                        ? `${stalled.length} ${stalled.length === 1 ? 'deal needs' : 'deals need'} follow-up`
                        : deals.length > 0
                          ? `${deals.length} active ${deals.length === 1 ? 'deal' : 'deals'} tracked`
                          : 'Start your deal pipeline'}
                    </h2>
                    <p style={{ margin: 0, fontSize: 13, opacity: 0.9, lineHeight: 1.5 }}>
                      {stalled.length > 0
                        ? `${stalled[0].startup_name} has had no activity for ${daysSince(stalled[0].last_activity_at)} days.`
                        : 'Click any deal card to update stage, ticket size, probability, or next steps.'}
                    </p>
                    {stalled.length > 0 ? (
                      <div>
                        <Button
                          variant="light"
                          size="sm"
                          onClick={() => openDrawer(stalled[0])}
                        >
                          Update {stalled[0].startup_name}
                        </Button>
                      </div>
                    ) : deals.length === 0 ? (
                      <div>
                        <Button variant="light" size="sm" loading={loadingAddModal} onClick={openAdd}>
                          <Icon name="add" size={16} />
                          {loadingAddModal ? 'Loading…' : 'Add from shortlist'}
                        </Button>
                      </div>
                    ) : null}
                  </div>
                </Card>
              </div>
            </div>

            <div key={view} style={{ animation: 'fmViewIn 150ms var(--fm-ease-out)' }}>
              <style>{'@keyframes fmViewIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }'}</style>
            {/* Board View */}
            {view === 'Board' && (
              <div
                style={{
                  display: 'flex',
                  gap: 'var(--fm-gap)',
                  overflowX: 'auto',
                  paddingBottom: 12,
                }}
              >
                {PIPELINE_STAGE_ORDER.map((stage) => {
                  const stageDeals = filteredDeals.filter((d) => d.stage === stage);
                  return (
                    <section
                      key={stage}
                      style={{
                        width: 280,
                        flexShrink: 0,
                        borderRadius: 'var(--fm-r-lg)',
                        background: 'var(--fm-track)',
                        padding: 14,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 10,
                      }}
                    >
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          padding: '0 4px',
                        }}
                      >
                        <span className="fm-eyebrow" style={{ color: 'var(--fm-ink)' }}>
                          {stageLabel(stage)}
                        </span>
                        <Badge variant="neutral">{stageDeals.length}</Badge>
                      </div>

                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {stageDeals.map((d) => (
                          <button
                            key={d.id}
                            type="button"
                            onClick={() => openDrawer(d)}
                            className="fm-card"
                            style={{
                              width: '100%',
                              padding: 14,
                              textAlign: 'left',
                              cursor: 'pointer',
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 8,
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                              <Avatar name={d.startup_name || 'Startup'} size={32} />
                              <span className="fm-display" style={{ fontSize: 14, fontWeight: 700 }}>
                                {d.startup_name}
                              </span>
                            </div>

                            <p className="fm-muted" style={{ margin: 0, fontSize: 12.5 }}>
                              {d.startup_sector || 'Sector not shared'} ·{' '}
                              {d.round_target != null
                                ? formatMoney(d.round_target, d.round_currency)
                                : 'Round not shared'}
                            </p>

                            <div
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                gap: 8,
                                fontSize: 12.5,
                                fontWeight: 600,
                              }}
                            >
                              <span>
                                {d.ticket_size != null
                                  ? formatMoney(d.ticket_size, d.currency)
                                  : 'Ticket not set'}
                              </span>
                              <span style={{ color: 'var(--fm-amber-ink)' }}>
                                {d.next_step || 'No next step'}
                              </span>
                            </div>

                            <div
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                fontSize: 11.5,
                                color: 'var(--fm-muted)',
                                borderTop: '1px solid var(--fm-border)',
                                paddingTop: 8,
                              }}
                            >
                              <span>
                                {d.last_activity_at
                                  ? `Active ${formatShortDate(d.last_activity_at)}`
                                  : 'No activity'}
                              </span>
                              <span>{d.owner_name || 'Unassigned'}</span>
                            </div>
                          </button>
                        ))}

                        {stageDeals.length === 0 && (
                          <div
                            style={{
                              borderRadius: 'var(--fm-r-md)',
                              border: '1px dashed var(--fm-border)',
                              padding: 16,
                              textAlign: 'center',
                              fontSize: 12,
                              color: 'var(--fm-muted)',
                            }}
                          >
                            No deals in this stage
                          </div>
                        )}
                      </div>
                    </section>
                  );
                })}
              </div>
            )}

            {/* Table View */}
            {view === 'Table' && (
              <Card style={{ padding: 0, overflow: 'hidden' }}>
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', minWidth: 960, borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--fm-border)', background: 'var(--fm-bg)', color: 'var(--fm-muted)' }}>
                        {[
                          'Startup',
                          'Stage',
                          'Sector',
                          'Readiness',
                          'Round',
                          'Ticket',
                          'Probability',
                          'Owner',
                          'Next step',
                          'Last activity',
                          'Actions',
                        ].map((x) => (
                          <th key={x} style={{ padding: '12px 14px', fontWeight: 600, fontSize: 12 }}>
                            {x}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {filteredDeals.map((d) => (
                        <tr key={d.id} style={{ borderBottom: '1px solid var(--fm-border)' }}>
                          <td style={{ padding: '12px 14px', fontWeight: 600 }}>{d.startup_name}</td>
                          <td style={{ padding: '12px 14px' }}>
                            <select
                              aria-label={`Stage for ${d.startup_name}`}
                              className="fm-select"
                              style={{ minHeight: 34, fontSize: 12.5 }}
                              value={d.stage}
                              onChange={async (e) => {
                                try {
                                  const updated = await api.investorDeals.update(d.id, {
                                    stage: e.target.value,
                                  });
                                  setDeals((prev) =>
                                    prev.map((x) => (x.id === updated.id ? updated : x))
                                  );
                                  toast({
                                    title: `Updated ${d.startup_name} stage to ${stageLabel(e.target.value)}.`,
                                    variant: 'success',
                                  });
                                } catch (err) {
                                  toast({
                                    title:
                                      err instanceof ApiError
                                        ? err.message
                                        : 'Could not update stage.',
                                    variant: 'error',
                                  });
                                }
                              }}
                            >
                              {PIPELINE_STAGE_ORDER.map((x) => (
                                <option key={x} value={x}>
                                  {stageLabel(x)}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td style={{ padding: '12px 14px' }}>{d.startup_sector || '—'}</td>
                          <td style={{ padding: '12px 14px', fontWeight: 600 }}>
                            {d.startup_readiness_score != null ? `${d.startup_readiness_score}/100` : '—'}
                          </td>
                          <td style={{ padding: '12px 14px' }}>
                            {d.round_target != null
                              ? formatMoney(d.round_target, d.round_currency)
                              : '—'}
                          </td>
                          <td style={{ padding: '12px 14px', fontWeight: 600 }}>
                            {d.ticket_size != null ? formatMoney(d.ticket_size, d.currency) : '—'}
                          </td>
                          <td style={{ padding: '12px 14px' }}>
                            {d.probability != null ? `${d.probability}%` : '—'}
                          </td>
                          <td style={{ padding: '12px 14px' }}>{d.owner_name || '—'}</td>
                          <td style={{ padding: '12px 14px', color: 'var(--fm-amber-ink)', fontWeight: 500 }}>
                            {d.next_step || '—'}
                          </td>
                          <td style={{ padding: '12px 14px' }}>
                            {formatShortDate(d.last_activity_at)}
                          </td>
                          <td style={{ padding: '12px 14px' }}>
                            <Button variant="ghost" size="sm" onClick={() => openDrawer(d)}>
                              Details
                              <Icon name="next" size={16} />
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {filteredDeals.length === 0 && (
                  <div style={{ padding: 24 }}>
                    <EmptyState
                      icon="pipeline"
                      title="No deals match"
                      description="Adjust the search or stage filter to see deals in your pipeline."
                      actionLabel={deals.length === 0 ? 'Add startup' : 'Clear filters'}
                      onAction={
                        deals.length === 0
                          ? openAdd
                          : () => {
                              setSearch('');
                              setFilter('all');
                            }
                      }
                    />
                  </div>
                )}
              </Card>
            )}

            {/* Funnel View */}
            {view === 'Funnel' && (
              <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                <div style={{ flex: '1.2 1 360px', minWidth: 0 }}>
                  <Card>
                    <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 700 }}>
                      Pipeline conversion funnel
                    </h2>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                      {PIPELINE_STAGE_ORDER.map((s, i) => {
                        const count = countsByStage(s);
                        const baseCount = Math.max(1, countsByStage(PIPELINE_STAGE_ORDER[0]));
                        const pct = Math.min(100, Math.round((count / baseCount) * 100));
                        return (
                          <div key={s} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                              <span style={{ fontWeight: 600 }}>{stageLabel(s)}</span>
                              <span className="fm-muted">
                                {count} {count === 1 ? 'deal' : 'deals'} ·{' '}
                                {i === 0 ? 'Base' : `-${Math.max(0, 100 - pct)}% drop`}
                              </span>
                            </div>
                            <ProgressBar value={count === 0 ? 0 : Math.max(8, pct)} />
                          </div>
                        );
                      })}
                    </div>
                    <p className="fm-muted" style={{ margin: '14px 0 0', fontSize: 12.5 }}>
                      Counts reflect your live pipeline, not investment guarantees.
                    </p>
                  </Card>
                </div>

                <div style={{ flex: '1 1 320px', minWidth: 0 }}>
                  <Card>
                    <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 700 }}>
                      Stalled deals · 14+ days no activity
                    </h2>
                    {stalled.length === 0 ? (
                      <EmptyState
                        icon="done"
                        title="No stalled deals"
                        description="All deals in your pipeline have had recent activity within the last 14 days."
                      />
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {stalled.map((d) => (
                          <div
                            key={d.id}
                            style={{
                              border: '1px solid var(--fm-border)',
                              borderRadius: 'var(--fm-r-md)',
                              padding: 12,
                              display: 'flex',
                              justifyContent: 'space-between',
                              alignItems: 'center',
                              gap: 10,
                              flexWrap: 'wrap',
                            }}
                          >
                            <div>
                              <div style={{ fontWeight: 600, fontSize: 13.5 }}>{d.startup_name}</div>
                              <div style={{ fontSize: 12, color: 'var(--fm-amber-ink)', marginTop: 2 }}>
                                No activity for {daysSince(d.last_activity_at)}d · Stage:{' '}
                                {stageLabel(d.stage)}
                              </div>
                            </div>
                            <Button variant="ghost" size="sm" onClick={() => openDrawer(d)}>
                              Schedule follow-up
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                </div>
              </div>
            )}

            </div>

            <Card variant="soft">
              <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
                <Icon name="trust" size={16} />
                <span>
                  Pipeline stage, ticket size, deal probability and notes are private to your
                  investment team.
                </span>
              </div>
            </Card>

            <InvestorDisclaimer
              onLearnMore={() => toast({ title: 'Platform disclaimer opened.', variant: 'info' })}
            />

            {/* Deal Management Drawer */}
            <Drawer
              open={Boolean(drawer)}
              onOpenChange={(open) => {
                if (!open) setDrawer(null);
              }}
              title={drawer?.startup_name || 'Deal management'}
              description={drawer?.startup_tagline || 'Update stage, ticket size, probability, and next steps.'}
            >
              {drawer && (
                <form
                  onSubmit={saveDrawer}
                  style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 12 }}
                >
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <Badge variant="green">{stageLabel(draft.stage)}</Badge>
                    {drawer.startup_sector && (
                      <Badge variant="neutral">{drawer.startup_sector}</Badge>
                    )}
                  </div>

                  <label
                    htmlFor="drawer-stage"
                    style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
                  >
                    Pipeline stage
                    <select
                      id="drawer-stage"
                      className="fm-select"
                      value={draft.stage}
                      onChange={(e) => setDraft((prev) => ({ ...prev, stage: e.target.value }))}
                    >
                      {PIPELINE_STAGE_ORDER.map((x) => (
                        <option key={x} value={x}>
                          {stageLabel(x)}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label
                    htmlFor="drawer-ticket"
                    style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
                  >
                    Expected ticket size (₹)
                    <input
                      id="drawer-ticket"
                      type="number"
                      min="0"
                      className="fm-input"
                      value={draft.ticket_size}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, ticket_size: e.target.value }))
                      }
                    />
                  </label>

                  <label
                    htmlFor="drawer-prob"
                    style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
                  >
                    Probability (%)
                    <input
                      id="drawer-prob"
                      type="number"
                      min="0"
                      max="100"
                      className="fm-input"
                      value={draft.probability}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, probability: e.target.value }))
                      }
                    />
                  </label>

                  <label
                    htmlFor="drawer-next"
                    style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
                  >
                    Next action step
                    <input
                      id="drawer-next"
                      className="fm-input"
                      value={draft.next_step}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, next_step: e.target.value }))
                      }
                    />
                  </label>

                  <label
                    htmlFor="drawer-note"
                    style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
                  >
                    Fit note
                    <textarea
                      id="drawer-note"
                      rows={3}
                      className="fm-textarea"
                      value={draft.fit_note}
                      onChange={(e) =>
                        setDraft((prev) => ({ ...prev, fit_note: e.target.value }))
                      }
                    />
                  </label>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 4 }}>
                    <Button type="submit" variant="primary" loading={savingDrawer}>
                      {savingDrawer ? 'Saving…' : 'Save changes'}
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      loading={removingDeal}
                      onClick={handleRemoveDeal}
                      style={{ color: 'var(--fm-amber-ink)' }}
                    >
                      <Icon name="delete" size={16} />
                      {removingDeal ? 'Removing…' : 'Remove deal'}
                    </Button>
                  </div>

                  <div
                    style={{
                      display: 'grid',
                      gridTemplateColumns: '1fr 1fr',
                      gap: 8,
                      paddingTop: 12,
                      borderTop: '1px solid var(--fm-border)',
                    }}
                  >
                    <Link
                      href={`/investor/startups/${drawer.startup_slug}`}
                      className="fm-btn fm-btn--ghost fm-btn--sm"
                    >
                      Profile
                      <Icon name="openElsewhere" size={16} />
                    </Link>
                    <Link href="/investor/compare" className="fm-btn fm-btn--ghost fm-btn--sm">
                      Compare
                      <Icon name="next" size={16} />
                    </Link>
                  </div>
                </form>
              )}
            </Drawer>

            {/* Add Startup Modal */}
            <Modal
              open={addModalOpen}
              onOpenChange={setAddModalOpen}
              title="Add to pipeline"
              description="Promote a startup from your shortlist into your deal pipeline."
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 12 }}>
                {shortlist.length === 0 ? (
                  <EmptyState
                    icon="shortlist"
                    title="Your shortlist is empty"
                    description="Bookmark a startup from Discover to add it to your pipeline here."
                    actionLabel="Discover startups"
                    actionHref="/investor/discover"
                  />
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {shortlist.map((e) => (
                      <div
                        key={e.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                          padding: 12,
                          borderRadius: 'var(--fm-r-md)',
                          border: '1px solid var(--fm-border)',
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                          <Avatar name={e.startup_name || 'Startup'} size={32} />
                          <span style={{ fontWeight: 600, fontSize: 13.5 }}>{e.startup_name}</span>
                        </div>
                        <Button
                          variant="primary"
                          size="sm"
                          loading={addingShortlistId === e.id}
                          onClick={async () => {
                            if (addingShortlistId) return;
                            setAddingShortlistId(e.id);
                            try {
                              await api.investorDeals.create({
                                startup_org_id: e.startup_org_id,
                                stage: 'interested',
                              });
                              setShortlist((prev) => prev.filter((entry) => entry.id !== e.id));
                              toast({
                                title: `Added ${e.startup_name} to the pipeline.`,
                                variant: 'success',
                              });
                              load();
                            } catch (err) {
                              if (err instanceof ApiError && err.status === 409) {
                                setShortlist((prev) => prev.filter((entry) => entry.id !== e.id));
                                try {
                                  await api.investorShortlist.remove(e.id);
                                } catch {
                                  // The deal already exists; the shortlist will reconcile on reload.
                                }
                                toast({
                                  title: `${e.startup_name} is already in the pipeline.`,
                                  variant: 'info',
                                });
                              } else {
                                toast({
                                  title:
                                    err instanceof ApiError ? err.message : 'Could not add deal.',
                                  variant: 'error',
                                });
                              }
                            } finally {
                              setAddingShortlistId(null);
                            }
                          }}
                        >
                          {addingShortlistId === e.id ? 'Adding…' : 'Add deal'}
                        </Button>
                      </div>
                    ))}
                  </div>
                )}

                <div
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    paddingTop: 8,
                  }}
                >
                  <Link href="/investor/discover" className="fm-link" style={{ fontSize: 13 }}>
                    Discover startups
                  </Link>
                  <Button type="button" variant="ghost" onClick={() => setAddModalOpen(false)}>
                    Close
                  </Button>
                </div>
              </div>
            </Modal>
          </>
        )}
      </div>
    </AppShell>
  );
}

export default function InvestorPipelinePage() {
  return (
    <ToastProvider>
      <Suspense fallback={<InvestorPipelineLoading />}>
        <PipelineContent />
      </Suspense>
    </ToastProvider>
  );
}
