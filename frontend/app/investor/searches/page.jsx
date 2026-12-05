'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Badge,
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
import { useAuth } from '@/lib/auth-context';
import { api, ApiError } from '@/lib/api/client';
import { InvestorDisclaimer } from '../investor-data';
import InvestorSearchesLoading, { SearchesSkeleton } from './loading';

const STAGE_LABELS = {
  idea: 'Idea',
  prototype: 'Prototype',
  early_revenue: 'Early revenue',
  growth: 'Growth',
  mature: 'Mature',
};

function formatCriteria(criteria) {
  if (!criteria || Object.keys(criteria).length === 0) {
    return 'All stages · All sectors · Investment Ready included';
  }
  const parts = [];
  if (criteria.stage) parts.push(STAGE_LABELS[criteria.stage] || criteria.stage);
  if (criteria.sector) parts.push(criteria.sector);
  if (criteria.city) parts.push(criteria.city);
  if (criteria.q) parts.push(`"${criteria.q}"`);
  parts.push(
    criteria.investment_ready_only ? 'Investment Ready only' : 'Investment Ready included'
  );
  return parts.join(' · ');
}

function formatShortDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function SearchesContent() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [searchTab, setSearchTab] = useState('Saved searches');
  const [modalOpen, setModalOpen] = useState(false);
  const [phase, setPhase] = useState('loading'); // loading | ready | error
  const [searches, setSearches] = useState([]);
  const [matchCounts, setMatchCounts] = useState({});
  const [error, setError] = useState('');
  const [newSearchName, setNewSearchName] = useState('');
  const [newSearchStage, setNewSearchStage] = useState('');
  const [newSearchSector, setNewSearchSector] = useState('');
  const [creating, setCreating] = useState(false);
  const [togglingId, setTogglingId] = useState(null);
  const [duplicatingId, setDuplicatingId] = useState(null);
  const [deletingId, setDeletingId] = useState(null);

  const load = async () => {
    setPhase('loading');
    setError('');
    try {
      const list = await api.investorSearches.list();
      setSearches(list);
      const counts = {};
      await Promise.all(
        list.map(async (s) => {
          try {
            const page = await api.investorSearches.matches(s.id, { limit: 1 });
            counts[s.id] = page.total;
          } catch {
            counts[s.id] = 0;
          }
        })
      );
      setMatchCounts(counts);
      setPhase('ready');
    } catch (err) {
      setPhase('error');
      setError(err instanceof ApiError ? err.message : 'Could not load saved searches.');
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const totalMatches = Object.values(matchCounts).reduce((a, b) => a + b, 0);
  const activeAlertsCount = searches.filter((s) => s.is_active).length;

  const createSearch = async (ev) => {
    ev?.preventDefault?.();
    if (!newSearchName.trim() || creating) return;
    setCreating(true);
    try {
      await api.investorSearches.create({
        name: newSearchName.trim(),
        criteria: {
          stage: newSearchStage || undefined,
          sector: newSearchSector || undefined,
          investment_ready_only: false,
        },
      });
      toast({ title: `Saved search "${newSearchName.trim()}" created.`, variant: 'success' });
      setNewSearchName('');
      setNewSearchStage('');
      setNewSearchSector('');
      setModalOpen(false);
      load();
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not create the search.',
        variant: 'error',
      });
    } finally {
      setCreating(false);
    }
  };

  const handleToggleAlert = async (search) => {
    setTogglingId(search.id);
    try {
      await api.investorSearches.update(search.id, { is_active: !search.is_active });
      toast({
        title: search.is_active ? 'Alerts paused.' : 'Alerts resumed.',
        variant: 'success',
      });
      load();
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not update alerts.',
        variant: 'error',
      });
    } finally {
      setTogglingId(null);
    }
  };

  const handleDuplicate = async (search) => {
    setDuplicatingId(search.id);
    try {
      await api.investorSearches.create({
        name: `${search.name} (Copy)`,
        criteria: search.criteria,
      });
      toast({ title: 'Search duplicated.', variant: 'success' });
      load();
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not duplicate.',
        variant: 'error',
      });
    } finally {
      setDuplicatingId(null);
    }
  };

  const handleDelete = async (search) => {
    setDeletingId(search.id);
    try {
      await api.investorSearches.remove(search.id);
      toast({ title: 'Search deleted.', variant: 'success' });
      load();
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not delete.',
        variant: 'error',
      });
    } finally {
      setDeletingId(null);
    }
  };

  const tabOptions = [
    { value: 'Saved searches', label: 'Saved searches', count: searches.length },
    { value: 'Alerts', label: 'Alerts', count: activeAlertsCount },
    { value: 'Recommendation settings', label: 'Recommendation settings' },
  ];

  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Deal flow', href: '/investor/dashboard' },
            { label: 'Saved searches' },
          ]}
          title="Saved searches and alerts"
          subtitle="Get a quiet signal when new opted-in startups match your investment criteria."
          actions={
            <Button variant="primary" onClick={() => setModalOpen(true)}>
              <Icon name="add" size={16} />
              New saved search
            </Button>
          }
        />

        {phase === 'loading' && <SearchesSkeleton />}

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
                    Could not load saved searches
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
            {/* Row 1: 3 Stat Cards */}
            <div className="fm-row">
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <StatCard
                  label="Saved searches"
                  icon="savedSearches"
                  value={searches.length > 0 ? searches.length : undefined}
                  hint={searches.length > 0 ? 'Active thesis filters' : undefined}
                  actionLabel={searches.length === 0 ? 'Create saved search' : undefined}
                  onAction={searches.length === 0 ? () => setModalOpen(true) : undefined}
                />
              </div>
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <StatCard
                  label="Alerts active"
                  icon="notifications"
                  value={searches.length > 0 ? activeAlertsCount : undefined}
                  hint={searches.length > 0 ? 'Monitoring new startups' : 'Enable on any search'}
                />
              </div>
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <StatCard
                  label="Total matches"
                  icon="search"
                  value={searches.length > 0 ? totalMatches : undefined}
                  hint={searches.length > 0 ? 'Across saved searches' : 'Computed once saved'}
                />
              </div>
            </div>

            {/* Sub-navigation FilterChips */}
            <FilterChips options={tabOptions} value={searchTab} onChange={setSearchTab} />

            {/* Row 2: Content Row (1.6fr 1fr) */}
            <div className="fm-row" style={{ alignItems: 'flex-start' }}>
              {/* Main Column */}
              <div style={{ flex: '1.6 1 420px', minWidth: 0 }}>
                {searchTab === 'Saved searches' && (
                  <Card>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        marginBottom: 14,
                        flexWrap: 'wrap',
                      }}
                    >
                      <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                        Saved searches
                      </h2>
                      <span className="fm-muted" style={{ fontSize: 13 }}>
                        {searches.length} configured
                      </span>
                    </div>

                    {searches.length === 0 ? (
                      <EmptyState
                        icon="savedSearches"
                        title="No saved searches yet"
                        description="Create a saved search to get notified automatically when new startups match your thesis."
                        actionLabel="Create saved search"
                        onAction={() => setModalOpen(true)}
                      />
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                        {searches.map((s) => (
                          <div
                            key={s.id}
                            style={{
                              border: '1px solid var(--fm-border)',
                              borderRadius: 'var(--fm-r-md)',
                              padding: 16,
                              display: 'flex',
                              flexDirection: 'column',
                              gap: 12,
                            }}
                          >
                            <div
                              style={{
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'flex-start',
                                gap: 12,
                                flexWrap: 'wrap',
                              }}
                            >
                              <div style={{ minWidth: 0 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                  <span className="fm-display" style={{ fontSize: 16, fontWeight: 700 }}>
                                    {s.name}
                                  </span>
                                  <Badge variant={s.is_active ? 'green' : 'neutral'}>
                                    {s.is_active ? 'Alerts on' : 'Alerts paused'}
                                  </Badge>
                                </div>
                                <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                                  {formatCriteria(s.criteria)}
                                </p>
                              </div>
                            </div>

                            <div
                              style={{
                                display: 'flex',
                                flexWrap: 'wrap',
                                alignItems: 'center',
                                gap: 10,
                                fontSize: 12.5,
                              }}
                            >
                              <span style={{ fontWeight: 600, color: 'var(--fm-green)' }}>
                                {matchCounts[s.id] || 0} matching startups
                              </span>
                              <span className="fm-muted">·</span>
                              <span className="fm-muted">Updated {formatShortDate(s.updated_at)}</span>
                            </div>

                            <div
                              style={{
                                display: 'flex',
                                flexWrap: 'wrap',
                                alignItems: 'center',
                                gap: 8,
                                paddingTop: 12,
                                borderTop: '1px solid var(--fm-border)',
                              }}
                            >
                              <Link
                                href="/investor/discover"
                                className="fm-btn fm-btn--dark fm-btn--sm"
                              >
                                <Icon name="search" size={14} />
                                View results
                              </Link>
                              <Button
                                variant="ghost"
                                size="sm"
                                loading={togglingId === s.id}
                                onClick={() => handleToggleAlert(s)}
                              >
                                {s.is_active ? 'Pause alerts' : 'Resume alerts'}
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                loading={duplicatingId === s.id}
                                onClick={() => handleDuplicate(s)}
                              >
                                Duplicate
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                loading={deletingId === s.id}
                                onClick={() => handleDelete(s)}
                                style={{ color: 'var(--fm-amber-ink)' }}
                              >
                                <Icon name="delete" size={14} />
                                Delete
                              </Button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                )}

                {searchTab === 'Alerts' && (
                  <Card>
                    <EmptyState
                      icon="notifications"
                      title="Alerts arrive in a later step"
                      description="Push and email alert delivery for saved searches is wired in a later step of the deal-flow build. Saved searches are stored and match counts are computed here."
                      actionLabel="View saved searches"
                      onAction={() => setSearchTab('Saved searches')}
                    />
                  </Card>
                )}

                {searchTab === 'Recommendation settings' && (
                  <Card>
                    <h2 className="fm-display" style={{ margin: '0 0 8px', fontSize: 18, fontWeight: 700 }}>
                      Thesis &amp; criteria feed
                    </h2>
                    <p className="fm-muted" style={{ margin: '0 0 16px', fontSize: 13.5, lineHeight: 1.6 }}>
                      Your stage, sector, ticket size and location preferences feed into our smart
                      match scoring algorithms. Matches are suggestions to review, never advice or
                      guaranteed returns.
                    </p>
                    <Link
                      href="/investor/profile/edit"
                      className="fm-btn fm-btn--primary fm-btn--sm"
                      style={{ color: '#fff' }}
                    >
                      <Icon name="edit" size={14} />
                      Edit investment preferences
                    </Link>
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
                      Thesis radar
                    </span>
                    <h2
                      className="fm-display"
                      style={{ margin: 0, fontSize: 22, fontWeight: 700, color: 'var(--fm-cream)' }}
                    >
                      {searches.length > 0
                        ? `${totalMatches} matching startups`
                        : 'Set up your first alert'}
                    </h2>
                    <p style={{ margin: 0, fontSize: 13.5, opacity: 0.9, lineHeight: 1.55 }}>
                      {searches.length > 0
                        ? `${activeAlertsCount} of ${searches.length} saved searches are actively tracking new opted-in startups.`
                        : 'Save a stage and sector filter to track matching startups without re-entering criteria.'}
                    </p>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
                      <Button variant="light" size="sm" onClick={() => setModalOpen(true)}>
                        <Icon name="add" size={14} />
                        New saved search
                      </Button>
                      <Link href="/investor/discover" className="fm-btn fm-btn--ghost fm-btn--sm" style={{ color: 'var(--fm-cream)', borderColor: 'rgba(246, 241, 231, 0.35)' }}>
                        Discover
                      </Link>
                    </div>
                  </div>
                </Card>

                <Card>
                  <h3 className="fm-display" style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 700 }}>
                    Investment preferences
                  </h3>
                  <p className="fm-muted" style={{ margin: '0 0 12px', fontSize: 13, lineHeight: 1.55 }}>
                    Keep your fund thesis, ticket range, and target sectors updated for stronger match recommendations.
                  </p>
                  <Link href="/investor/profile/edit" className="fm-btn fm-btn--ghost fm-btn--sm">
                    <Icon name="settings" size={14} />
                    Edit preferences
                  </Link>
                </Card>
              </div>
            </div>

            <InvestorDisclaimer
              onLearnMore={() => toast({ title: 'Platform disclaimer opened.', variant: 'info' })}
            />

            <Modal
              open={modalOpen}
              onOpenChange={setModalOpen}
              title="New saved search"
              description="Save criteria to track matching startups and compute live match counts."
            >
              <form
                onSubmit={createSearch}
                style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 12 }}
              >
                <label
                  htmlFor="modal-search-name"
                  style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
                >
                  Search name
                  <input
                    id="modal-search-name"
                    className="fm-input"
                    required
                    value={newSearchName}
                    onChange={(e) => setNewSearchName(e.target.value)}
                    placeholder="e.g. B2B SaaS Seed"
                  />
                </label>

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <label
                    htmlFor="modal-search-stage"
                    style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
                  >
                    Stage
                    <select
                      id="modal-search-stage"
                      className="fm-select"
                      value={newSearchStage}
                      onChange={(e) => setNewSearchStage(e.target.value)}
                    >
                      <option value="">Any stage</option>
                      {Object.entries(STAGE_LABELS).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label
                    htmlFor="modal-search-sector"
                    style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
                  >
                    Sector
                    <input
                      id="modal-search-sector"
                      className="fm-input"
                      value={newSearchSector}
                      onChange={(e) => setNewSearchSector(e.target.value)}
                      placeholder="e.g. Fintech"
                    />
                  </label>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
                  <Button type="button" variant="ghost" onClick={() => setModalOpen(false)}>
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant="primary"
                    loading={creating}
                    disabled={!newSearchName.trim()}
                  >
                    {creating ? 'Creating…' : 'Create search'}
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

export default function InvestorSearchesPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<InvestorSearchesLoading />}>
        <SearchesContent />
      </Suspense>
    </ToastProvider>
  );
}
