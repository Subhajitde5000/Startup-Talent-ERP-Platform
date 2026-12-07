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
  SearchPill,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { useAuth } from '@/lib/auth-context';
import { api, ApiError } from '@/lib/api/client';
import { InvestorDisclaimer } from '../investor-data';
import { InvestorDiscoverSkeleton } from './loading';

function formatMoney(value, currency = 'INR') {
  if (value === null || value === undefined || value === '') return '—';
  const num = Number(value);
  if (Number.isNaN(num)) return '—';
  const sym = currency === 'INR' ? '₹' : `${currency} `;
  if (num >= 1e7) return `${sym}${(num / 1e7).toFixed(2).replace(/\.?0+$/, '')} Cr`;
  if (num >= 1e5) return `${sym}${(num / 1e5).toFixed(2).replace(/\.?0+$/, '')} L`;
  return sym + num.toLocaleString('en-IN');
}

const STAGE_LABELS = {
  idea: 'Idea',
  prototype: 'Prototype',
  early_revenue: 'Early revenue',
  growth: 'Growth',
  mature: 'Mature',
};

function stageLabel(stage) {
  return STAGE_LABELS[stage] || stage;
}

function commitPct(target, committed) {
  if (target == null || target === 0 || committed == null) return '—';
  return `${Math.round((Number(committed) / Number(target)) * 100)}%`;
}

const INPUT_STYLE = {
  width: '100%',
  minHeight: 40,
  padding: '0 12px',
  borderRadius: 'var(--fm-r-sm)',
  border: '1px solid var(--fm-border)',
  background: 'var(--fm-surface)',
  color: 'var(--fm-ink)',
  fontSize: 13,
};

function InvestorDiscoverContent() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [filterStage, setFilterStage] = useState('');
  const [sector, setSector] = useState('');
  const [city, setCity] = useState('');
  const [readyOnly, setReadyOnly] = useState(false);
  const [query, setQuery] = useState('');
  const [view, setView] = useState('Cards');
  const [drawer, setDrawer] = useState(null);
  const [modal, setModal] = useState('');
  const [searchName, setSearchName] = useState('');
  const [shortlistedIds, setShortlistedIds] = useState(new Set());

  const [phase, setPhase] = useState('loading'); // loading|ready|error
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [facets, setFacets] = useState({ stages: [], sectors: [] });
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  const notify = (title, variant = 'success') => {
    toast({ title, variant });
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setPhase('loading');
      setError('');
      try {
        const [page, filters] = await Promise.all([
          api.investorDiscovery.list({
            stage: filterStage || undefined,
            sector: sector || undefined,
            city: city || undefined,
            q: query || undefined,
            investment_ready_only: readyOnly || undefined,
            limit: 50,
          }),
          api.investorDiscovery.filters(),
        ]);
        if (cancelled) return;
        setItems(page.items);
        setTotal(page.total);
        setFacets(filters);
        setPhase('ready');
        try {
          const shortlist = await api.investorShortlist.list();
          if (cancelled) return;
          setShortlistedIds(new Set(shortlist.map((e) => e.startup_org_id)));
        } catch {
          // Shortlist is best-effort
        }
      } catch (err) {
        if (cancelled) return;
        setPhase('error');
        setError(err instanceof ApiError ? err.message : 'Could not load startups.');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [filterStage, sector, city, readyOnly, query, user?.id, reload]);

  const available = items;

  const toggleSave = async (startup) => {
    const id = startup.slug;
    try {
      if (shortlistedIds.has(id)) {
        const entries = await api.investorShortlist.list();
        const target = entries.find((e) => e.startup_slug === id);
        if (target) {
          await api.investorShortlist.remove(target.id);
          setShortlistedIds((prev) => {
            const next = new Set(prev);
            next.delete(id);
            return next;
          });
          notify('Removed from shortlist.');
          return;
        }
      }
      await api.investorShortlist.add({ startup_org_id: startup.org_id });
      setShortlistedIds((prev) => new Set(prev).add(id));
      notify('Saved to shortlist.');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not update the shortlist.', 'error');
    }
  };

  const resetFilters = () => {
    setFilterStage('');
    setSector('');
    setCity('');
    setReadyOnly(false);
    setQuery('');
  };

  const startupCard = (s) => (
    <Card key={s.slug} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, minWidth: 0, flex: 1 }}>
          <Avatar name={s.name || 'Startup'} size={46} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <Link
                href={`/investor/startups/${s.slug}`}
                style={{ fontWeight: 700, fontSize: 16, color: 'var(--fm-ink)', textDecoration: 'none' }}
              >
                {s.name}
              </Link>
              {s.mentor_verified && <Badge variant="green">Verified startup</Badge>}
              {s.investment_ready && <Badge variant="warn">Investment Ready</Badge>}
            </div>
            <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 12 }}>
              {s.tagline}
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
              <Badge variant="neutral">{stageLabel(s.stage)}</Badge>
              {s.sector && <Badge variant="neutral">{s.sector}</Badge>}
            </div>
          </div>
        </div>
        <Button
          variant="ghost"
          className="fm-btn--icon"
          aria-label={`Actions for ${s.name}`}
          onClick={() => setDrawer(s)}
        >
          <Icon name="more" size={16} />
        </Button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 10, fontSize: 12 }}>
        <div>
          <span className="fm-muted" style={{ display: 'block' }}>Location</span>
          <strong>{s.city || 'Not shared'}</strong>
        </div>
        <div>
          <span className="fm-muted" style={{ display: 'block' }}>Readiness</span>
          <strong>{s.readiness_score != null ? `${s.readiness_score}/100` : 'Not shared'}</strong>
        </div>
        <div>
          <span className="fm-muted" style={{ display: 'block' }}>Traction</span>
          <strong>{s.traction_summary || 'Not shared'}</strong>
        </div>
        <div>
          <span className="fm-muted" style={{ display: 'block' }}>Round</span>
          <strong>
            {s.round_visible
              ? `${formatMoney(s.round_target, s.round_currency)} · ${commitPct(s.round_target, s.round_committed)} committed`
              : 'Round not shared'}
          </strong>
        </div>
      </div>

      <div style={{ padding: 10, borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-bg)', fontSize: 12 }}>
        <strong style={{ color: 'var(--fm-amber-ink)' }}>Profile</strong> ·{' '}
        <span className="fm-muted">{s.traction_summary || 'Details shared by the founder.'}</span>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, borderTop: '1px solid var(--fm-border)', paddingTop: 12 }}>
        <span className="fm-muted" style={{ fontSize: 12 }}>
          {s.investment_ready ? 'Mentor-verified readiness' : 'Profile shared'}
          {s.updated_at ? ` · Updated ${new Date(s.updated_at).toLocaleDateString()}` : ''}
        </span>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <Link href={`/investor/startups/${s.slug}`} className="fm-btn fm-btn--sm">
            View profile
          </Link>
          <Button variant="sm" onClick={() => toggleSave(s)}>
            {shortlistedIds.has(s.slug) ? 'Saved' : 'Save'}
          </Button>
          <Button
            variant="dark"
            onClick={() => setDrawer(s)}
            style={{ minHeight: 34, padding: '0 14px', fontSize: 12 }}
          >
            Quick preview
          </Button>
        </div>
      </div>
    </Card>
  );

  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Deal flow', href: '/investor/dashboard' },
            { label: 'Discover startups' },
          ]}
          title="Discover startups"
          subtitle="Browse founders who chose to share their profiles with verified investors."
          actions={
            <>
              <Button variant="ghost" onClick={() => setModal('save-search')}>
                <Icon name="add" size={16} />
                <span>Save this search</span>
              </Button>
              <FilterChips
                value={view}
                onChange={setView}
                options={[
                  { value: 'Cards', label: 'Cards' },
                  { value: 'Table', label: 'Table' },
                ]}
              />
            </>
          }
        />

        <div className="fm-row">
          {/* Filters Sidebar */}
          <aside style={{ flex: '0 1 260px', minWidth: 230, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <Card variant="lg">
              <h2 className="fm-section-title" style={{ fontSize: 16, marginBottom: 14 }}>Search &amp; Filters</h2>
              <form onSubmit={(e) => e.preventDefault()} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div>
                  <div className="fm-eyebrow" style={{ marginBottom: 6 }}>Keywords</div>
                  <SearchPill
                    value={query}
                    onChange={setQuery}
                    placeholder="Search name, sector, location"
                  />
                </div>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                  <span className="fm-eyebrow">Stage</span>
                  <select value={filterStage} onChange={(e) => setFilterStage(e.target.value)} style={INPUT_STYLE}>
                    <option value="">All stages</option>
                    {facets.stages.map((x) => (
                      <option key={x} value={x}>{stageLabel(x)}</option>
                    ))}
                  </select>
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                  <span className="fm-eyebrow">Sector</span>
                  <select value={sector} onChange={(e) => setSector(e.target.value)} style={INPUT_STYLE}>
                    <option value="">All sectors</option>
                    {facets.sectors.map((x) => (
                      <option key={x} value={x}>{x}</option>
                    ))}
                  </select>
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                  <span className="fm-eyebrow">Location</span>
                  <input
                    value={city}
                    onChange={(e) => setCity(e.target.value)}
                    placeholder="City or region"
                    style={INPUT_STYLE}
                  />
                </label>

                <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer', paddingTop: 4 }}>
                  <input
                    type="checkbox"
                    checked={readyOnly}
                    onChange={(e) => setReadyOnly(e.target.checked)}
                  />
                  <span>Investment Ready only</span>
                </label>

                <div style={{ borderTop: '1px solid var(--fm-border)', paddingTop: 12 }}>
                  <Button
                    type="button"
                    variant="sm"
                    onClick={() => {
                      resetFilters();
                      notify('Filters reset.', 'info');
                    }}
                  >
                    Reset filters
                  </Button>
                </div>
              </form>
            </Card>

            <Card variant="soft">
              <h2 className="fm-section-title" style={{ fontSize: 16, marginBottom: 8 }}>Saved Searches</h2>
              <p className="fm-muted" style={{ fontSize: 12, margin: '0 0 10px', lineHeight: 1.5 }}>
                Save your active criteria to receive automated daily notifications when matching startups opt in.
              </p>
              <Link href="/investor/searches" className="fm-link" style={{ fontSize: 12 }}>
                Manage saved searches
              </Link>
            </Card>
          </aside>

          {/* Main Results Column */}
          <div style={{ flex: '2 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <Card>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <strong style={{ fontSize: 14 }}>
                  {phase === 'ready' ? `${total} opted-in startup${total === 1 ? '' : 's'}` : 'Loading startups…'}
                </strong>
                <FilterChips
                  value={view}
                  onChange={setView}
                  options={[
                    { value: 'Cards', label: 'Cards' },
                    { value: 'Table', label: 'Table' },
                  ]}
                />
              </div>
            </Card>

            {phase === 'loading' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {[0, 1, 2].map((i) => (
                  <Card key={i} style={{ minHeight: 150 }}>
                    <div className="fm-skeleton" style={{ width: '50%', height: 18 }} />
                    <div className="fm-skeleton" style={{ width: '85%', height: 14, marginTop: 10 }} />
                    <div className="fm-skeleton" style={{ width: '70%', height: 14, marginTop: 8 }} />
                  </Card>
                ))}
              </div>
            )}

            {phase === 'error' && (
              <Card variant="warn">
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <Icon name="warning" size={18} />
                    <span>{error}</span>
                  </div>
                  <Button variant="sm" onClick={() => setReload((n) => n + 1)}>
                    Retry
                  </Button>
                </div>
              </Card>
            )}

            {phase === 'ready' && available.length === 0 && (
              <Card variant="lg">
                <EmptyState
                  icon="search"
                  title="No matching startups"
                  description="No opted-in startups match the current filters. Try widening the stage or sector, or clear the search."
                  action={
                    <Button variant="primary" onClick={resetFilters}>
                      Clear filters
                    </Button>
                  }
                />
              </Card>
            )}

            {phase === 'ready' && available.length > 0 && view === 'Cards' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
                {available.filter((s) => s.investment_ready).length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div className="fm-eyebrow">
                      Investment Ready ({available.filter((s) => s.investment_ready).length})
                    </div>
                    {available.filter((s) => s.investment_ready).map((s) => startupCard(s))}
                  </div>
                )}

                {available.filter((s) => !s.investment_ready).length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <div className="fm-eyebrow">
                      Other opted-in startups ({available.filter((s) => !s.investment_ready).length})
                    </div>
                    {available.filter((s) => !s.investment_ready).map((s) => startupCard(s))}
                  </div>
                )}
              </div>
            )}

            {phase === 'ready' && available.length > 0 && view === 'Table' && (
              <Card variant="lg">
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', minWidth: 800, borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--fm-border)', color: 'var(--fm-muted)', fontSize: 12 }}>
                        {['Startup', 'Stage', 'Sector', 'Readiness', 'Traction', 'Raise', 'Committed', 'Location', 'Actions'].map((x) => (
                          <th key={x} style={{ padding: '10px 8px', fontWeight: 600 }}>{x}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {available.map((s) => (
                        <tr key={s.slug} style={{ borderBottom: '1px solid var(--fm-border)' }}>
                          <td style={{ padding: '12px 8px', fontWeight: 700 }}>
                            <Link href={`/investor/startups/${s.slug}`} className="fm-link">
                              {s.name}
                            </Link>
                          </td>
                          <td style={{ padding: '12px 8px' }}>{stageLabel(s.stage)}</td>
                          <td style={{ padding: '12px 8px' }} className="fm-muted">{s.sector || '—'}</td>
                          <td style={{ padding: '12px 8px', fontWeight: 600 }}>
                            {s.readiness_score != null ? `${s.readiness_score}/100` : '—'}
                          </td>
                          <td style={{ padding: '12px 8px' }} className="fm-muted">{s.traction_summary || '—'}</td>
                          <td style={{ padding: '12px 8px' }}>
                            {s.round_visible ? formatMoney(s.round_target, s.round_currency) : '—'}
                          </td>
                          <td style={{ padding: '12px 8px' }}>
                            {s.round_visible ? commitPct(s.round_target, s.round_committed) : '—'}
                          </td>
                          <td style={{ padding: '12px 8px' }} className="fm-muted">{s.city || '—'}</td>
                          <td style={{ padding: '12px 8px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <Link href={`/investor/startups/${s.slug}`} className="fm-link">
                                View
                              </Link>
                              <Button variant="sm" onClick={() => toggleSave(s)}>
                                {shortlistedIds.has(s.slug) ? 'Saved' : 'Save'}
                              </Button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Card>
            )}
          </div>
        </div>

        <InvestorDisclaimer onLearnMore={() => notify('Platform disclaimer opened.', 'info')} />

        {/* Quick Preview Drawer */}
        <Drawer
          open={Boolean(drawer)}
          onOpenChange={(open) => {
            if (!open) setDrawer(null);
          }}
          title={drawer?.name || 'Quick preview'}
          description={drawer?.tagline || 'Startup snapshot'}
        >
          {drawer && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                {drawer.investment_ready && <Badge variant="warn">Investment Ready</Badge>}
                {drawer.mentor_verified && <Badge variant="green">Verified startup</Badge>}
                <Badge variant="neutral">{stageLabel(drawer.stage)}</Badge>
                {drawer.sector && <Badge variant="neutral">{drawer.sector}</Badge>}
              </div>

              <p style={{ margin: 0, fontSize: 13, lineHeight: 1.6 }}>
                {drawer.traction_summary || 'This startup has opted in to investor discovery.'}
              </p>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <Card style={{ padding: 14 }}>
                  <div className="fm-muted" style={{ fontSize: 12 }}>Location</div>
                  <strong style={{ fontSize: 15 }}>{drawer.city || 'Not shared'}</strong>
                </Card>
                <Card style={{ padding: 14 }}>
                  <div className="fm-muted" style={{ fontSize: 12 }}>Readiness</div>
                  <strong style={{ fontSize: 15 }}>
                    {drawer.readiness_score != null ? `${drawer.readiness_score}/100` : 'Not shared'}
                  </strong>
                </Card>
                <Card style={{ padding: 14 }}>
                  <div className="fm-muted" style={{ fontSize: 12 }}>Round target</div>
                  <strong style={{ fontSize: 15 }}>
                    {drawer.round_visible ? formatMoney(drawer.round_target, drawer.round_currency) : 'Not shared'}
                  </strong>
                </Card>
                <Card style={{ padding: 14 }}>
                  <div className="fm-muted" style={{ fontSize: 12 }}>Committed</div>
                  <strong style={{ fontSize: 15 }}>
                    {drawer.round_visible ? commitPct(drawer.round_target, drawer.round_committed) : '—'}
                  </strong>
                </Card>
              </div>

              <div style={{ padding: 12, borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-bg)', fontSize: 12 }}>
                <strong style={{ color: 'var(--fm-amber-ink)' }}>Traction:</strong>{' '}
                <span className="fm-muted">{drawer.traction_summary || 'Not shared by the founder.'}</span>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <Link href={`/investor/startups/${drawer.slug}`} className="fm-btn fm-btn--ghost">
                  <span>View full profile</span>
                  <Icon name="next" size={14} />
                </Link>
                <Button variant="ghost" onClick={() => toggleSave(drawer)}>
                  {shortlistedIds.has(drawer.slug) ? 'Saved' : 'Save'}
                </Button>
                <Link
                  href={`/investor/startups/${drawer.slug}`}
                  className="fm-btn fm-btn--dark"
                  style={{ color: 'var(--fm-cream)' }}
                >
                  <span>Request intro</span>
                  <Icon name="offers" size={14} />
                </Link>
              </div>
            </div>
          )}
        </Drawer>

        {/* Save Search Modal */}
        <Modal
          open={modal === 'save-search'}
          onOpenChange={(open) => {
            if (!open) setModal('');
          }}
          title="Save this search & alerts"
          footer={
            <>
              <Button variant="ghost" onClick={() => setModal('')}>
                Cancel
              </Button>
              <Button
                variant="primary"
                onClick={async () => {
                  if (!searchName.trim()) {
                    notify('Give the search a name first.', 'warn');
                    return;
                  }
                  try {
                    await api.investorSearches.create({
                      name: searchName.trim(),
                      criteria: {
                        stage: filterStage || undefined,
                        sector: sector || undefined,
                        city: city || undefined,
                        q: query || undefined,
                        investment_ready_only: readyOnly,
                      },
                    });
                    notify(`Saved search "${searchName.trim()}" created.`);
                    setSearchName('');
                    setModal('');
                  } catch (err) {
                    notify(err instanceof ApiError ? err.message : 'Could not save the search.', 'error');
                  }
                }}
              >
                Save search
              </Button>
            </>
          }
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <label htmlFor="search-name" style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
              <span>Search name</span>
              <input
                id="search-name"
                value={searchName}
                onChange={(e) => setSearchName(e.target.value)}
                style={INPUT_STYLE}
              />
            </label>
            <p className="fm-muted" style={{ margin: 0, fontSize: 12 }}>
              Active criteria: <strong>{filterStage || 'Any stage'}</strong> · <strong>{sector || 'Any sector'}</strong> · Investment Ready{' '}
              <strong>{readyOnly ? 'only' : 'included'}</strong>
            </p>
          </div>
        </Modal>
      </div>
    </AppShell>
  );
}

export default function InvestorDiscoverPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<InvestorDiscoverSkeleton />}>
        <InvestorDiscoverContent />
      </Suspense>
    </ToastProvider>
  );
}
