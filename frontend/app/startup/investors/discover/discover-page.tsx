'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import {
  AppShell,
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  SearchPill,
  SkeletonCard,
} from '@/components/ui/index';
import { DiscoverInvestorsSkeleton } from './loading';

type InvestorItem = {
  id: string;
  name: string;
  logo_initials?: string | null;
  verified?: boolean;
  investor_type?: string | null;
  city?: string | null;
  min_ticket?: number | string | null;
  max_ticket?: number | string | null;
  currency?: string | null;
  sectors?: string[];
  stage_focus?: string[];
  summary?: string | null;
  website?: string | null;
};

type DirectoryFacets = {
  sectors: string[];
  stage_focus: string[];
  types: string[];
};

function investorVisibilityEnabled(profileVisibility?: string | null): boolean {
  return profileVisibility === 'public' || profileVisibility === 'mentors_and_investors';
}

function formatMoney(value: unknown, currency = 'INR'): string {
  if (value === null || value === undefined || value === '') return '—';
  const num = Number(value);
  if (Number.isNaN(num)) return '—';
  const sym = currency === 'INR' ? '₹' : `${currency} `;
  if (num >= 1e7) return `${sym}${(num / 1e7).toFixed(2).replace(/\.?0+$/, '')} Cr`;
  if (num >= 1e5) return `${sym}${(num / 1e5).toFixed(2).replace(/\.?0+$/, '')} L`;
  return `${sym}${num.toLocaleString('en-IN')}`;
}

function formatTicketRange(min: unknown, max: unknown, currency = 'INR'): string {
  const lo = min == null ? null : formatMoney(min, currency);
  const hi = max == null ? null : formatMoney(max, currency);
  if (lo && hi) return `${lo} – ${hi}`;
  if (lo) return lo;
  if (hi) return hi;
  return 'Not shared';
}

export default function DiscoverInvestorsPage() {
  const { user } = useAuth() as { user: { id?: string; display_name?: string; avatar_url?: string } | null };

  const [orgId, setOrgId] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const [profilePhase, setProfilePhase] = useState<'loading' | 'ready' | 'error'>('loading');

  const [query, setQuery] = useState('');
  const [items, setItems] = useState<InvestorItem[]>([]);
  const [summary, setSummary] = useState<{ total: number; verified: number } | null>(null);
  const [facets, setFacets] = useState<DirectoryFacets | null>(null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error' | 'none'>('loading');
  const [errorMsg, setErrorMsg] = useState('');

  const [selectedSectors, setSelectedSectors] = useState<string[]>([]);
  const [selectedStages, setSelectedStages] = useState<string[]>([]);
  const [selectedTypes, setSelectedTypes] = useState<string[]>([]);

  const cancelledRef = useRef(false);

  const loadDirectory = async (startupId: string, q: string) => {
    setPhase('loading');
    setErrorMsg('');
    try {
      const [page, sum, fac] = await Promise.all([
        api.investorDirectory.list(startupId, { q: q || undefined, limit: 50 }),
        api.investorDirectory.summary(startupId),
        api.investorDirectory.filters(startupId),
      ]);
      if (cancelledRef.current) return;
      setItems((page.items || []) as InvestorItem[]);
      setSummary(sum as { total: number; verified: number });
      setFacets(fac as DirectoryFacets);
      setPhase('ready');
    } catch (err) {
      if (cancelledRef.current) return;
      setPhase('error');
      setErrorMsg(err instanceof ApiError ? err.message : 'Could not load investors.');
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
          setProfilePhase('ready');
          return;
        }
        setOrgId(startup.id);

        const [profRes] = await Promise.allSettled([api.startupProfile.get(startup.id)]);
        if (cancelledRef.current) return;
        if (profRes.status === 'fulfilled') {
          setVisible(investorVisibilityEnabled(profRes.value.profile_visibility));
          setProfilePhase('ready');
        } else {
          setProfilePhase('error');
        }

        await loadDirectory(startup.id, '');
      } catch (err) {
        if (cancelledRef.current) return;
        setPhase('error');
        setErrorMsg(err instanceof ApiError ? err.message : 'Could not load this page.');
        setProfilePhase('error');
      }
    })();

    return () => {
      cancelledRef.current = true;
    };
  }, [user?.id]);

  const toggleItem = (list: string[], setList: (v: string[]) => void, value: string) => {
    setList(list.includes(value) ? list.filter((x) => x !== value) : [...list, value]);
  };

  const hasFacetFilters =
    selectedSectors.length > 0 || selectedStages.length > 0 || selectedTypes.length > 0;

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      if (
        selectedSectors.length > 0 &&
        !(item.sectors || []).some((s) => selectedSectors.includes(s))
      ) {
        return false;
      }
      if (
        selectedStages.length > 0 &&
        !(item.stage_focus || []).some((s) => selectedStages.includes(s))
      ) {
        return false;
      }
      if (
        selectedTypes.length > 0 &&
        (!item.investor_type || !selectedTypes.includes(item.investor_type))
      ) {
        return false;
      }
      return true;
    });
  }, [items, selectedSectors, selectedStages, selectedTypes]);

  const clearAllFilters = () => {
    setQuery('');
    setSelectedSectors([]);
    setSelectedStages([]);
    setSelectedTypes([]);
    if (orgId) loadDirectory(orgId, '');
  };

  return (
    <AppShell
      role="startup"
      userName={user?.display_name || undefined}
      userAvatarUrl={user?.avatar_url || undefined}
    >
      {phase === 'loading' && !facets && items.length === 0 ? (
        <DiscoverInvestorsSkeleton />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Startup', href: '/startup/dashboard' },
              { label: 'Investors', href: '/startup/investors' },
              { label: 'Find investors' },
            ]}
            title="Find investors"
            subtitle="Browse verified investors aligned with your stage and sector."
            actions={
              <>
                <Link href="/startup/investors" className="fm-btn fm-btn--ghost">
                  Investor hub
                </Link>
                <Link href="/startup/investors/settings" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
                  <Icon name="settings" size={16} />
                  <span>Visibility settings</span>
                </Link>
              </>
            }
          />

          {profilePhase !== 'loading' && !visible && (
            <Banner
              action={
                <Link href="/startup/investors/settings" className="fm-btn fm-btn--sm-outline">
                  Change visibility
                </Link>
              }
            >
              {profilePhase === 'error'
                ? 'Could not verify visibility status. Manage your investor visibility in settings.'
                : 'Your profile is private. Verified investors cannot discover you until you update visibility.'}
            </Banner>
          )}

          <Card style={{ padding: '12px 18px', background: 'var(--fm-green-soft)', borderColor: 'transparent' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, color: 'var(--fm-green-deep)' }}>
              <Icon name="info" size={16} />
              <span>
                Intro requests are limited to 5 per day. Investors decide whether to accept; no data room access is shared automatically.
              </span>
            </div>
          </Card>

          <div className="fm-row" style={{ alignItems: 'flex-start' }}>
            {/* Filter sidebar */}
            <Card style={{ flex: '1 1 240px', minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15 }}>
                  <Icon name="filter" size={16} />
                  <span>Investor filters</span>
                </div>
                {hasFacetFilters && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedSectors([]);
                      setSelectedStages([]);
                      setSelectedTypes([]);
                    }}
                    style={{
                      background: 'none',
                      border: 0,
                      padding: 0,
                      color: 'var(--fm-green)',
                      fontSize: 12,
                      fontWeight: 600,
                      cursor: 'pointer',
                    }}
                  >
                    Reset
                  </button>
                )}
              </div>

              {facets ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  {facets.sectors.length > 0 && (
                    <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
                      <legend style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>Sector</legend>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {facets.sectors.map((o) => (
                          <label key={o} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--fm-muted)', cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              checked={selectedSectors.includes(o)}
                              onChange={() => toggleItem(selectedSectors, setSelectedSectors, o)}
                            />
                            <span>{o}</span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}

                  {facets.stage_focus.length > 0 && (
                    <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
                      <legend style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>Stage focus</legend>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {facets.stage_focus.map((o) => (
                          <label key={o} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--fm-muted)', cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              checked={selectedStages.includes(o)}
                              onChange={() => toggleItem(selectedStages, setSelectedStages, o)}
                            />
                            <span>{o}</span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}

                  {facets.types.length > 0 && (
                    <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
                      <legend style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>Type</legend>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {facets.types.map((o) => (
                          <label key={o} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--fm-muted)', cursor: 'pointer' }}>
                            <input
                              type="checkbox"
                              checked={selectedTypes.includes(o)}
                              onChange={() => toggleItem(selectedTypes, setSelectedTypes, o)}
                            />
                            <span>{o.replace('_', ' ')}</span>
                          </label>
                        ))}
                      </div>
                    </fieldset>
                  )}
                </div>
              ) : (
                <p className="fm-muted" style={{ fontSize: 12, margin: 0 }}>
                  Loading filters…
                </p>
              )}

              <p className="fm-muted" style={{ fontSize: 11, margin: '16px 0 0', lineHeight: 1.45 }}>
                No filters on personal protected characteristics.
              </p>
            </Card>

            {/* Directory column */}
            <div style={{ flex: '3 1 560px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <SearchPill
                  value={query}
                  onChange={(e) => {
                    const v = e.target.value;
                    setQuery(v);
                    if (orgId) loadDirectory(orgId, v);
                  }}
                  placeholder="Search verified investors"
                  label="Search verified investors"
                />
                {summary && (
                  <span className="fm-muted" style={{ fontSize: 13 }}>
                    {summary.total} investor{summary.total === 1 ? '' : 's'} listed · {summary.verified} KYC verified
                  </span>
                )}
              </div>

              {phase === 'loading' ? (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
                    gap: 'var(--fm-gap)',
                  }}
                >
                  <SkeletonCard lines={4} />
                  <SkeletonCard lines={4} />
                  <SkeletonCard lines={4} />
                </div>
              ) : phase === 'error' ? (
                <Card variant="warn">
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <Icon name="warning" size={18} />
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 15 }}>Could not load investors</div>
                        <div style={{ fontSize: 13, color: 'var(--fm-amber-ink)', marginTop: 2 }}>
                          {errorMsg || 'Something went wrong while loading the directory.'}
                        </div>
                      </div>
                    </div>
                    <Button variant="dark" onClick={() => orgId && loadDirectory(orgId, query)}>
                      Retry
                    </Button>
                  </div>
                </Card>
              ) : phase === 'none' ? (
                <Card variant="lg">
                  <EmptyState
                    icon="investors"
                    title="No startup workspace yet"
                    description="Create or join a startup to browse the investor directory."
                    actionLabel="Set up your startup"
                    actionHref="/onboarding"
                  />
                </Card>
              ) : filteredItems.length === 0 ? (
                <Card variant="lg">
                  <EmptyState
                    icon="search"
                    title="No investors match that search"
                    description="Try a different name, sector or stage, or clear your filters to see all listed investors."
                    actionLabel="Clear search"
                    onAction={clearAllFilters}
                  />
                </Card>
              ) : (
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fill, minmax(270px, 1fr))',
                    gap: 'var(--fm-gap)',
                  }}
                >
                  {filteredItems.map((x) => (
                    <Card
                      key={x.id}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        justifyContent: 'space-between',
                        gap: 14,
                      }}
                    >
                      <div>
                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                          <Avatar name={x.name} size={44} />
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                              <Link
                                href={`/startup/investors/${x.id}`}
                                style={{ fontWeight: 700, fontSize: 15, color: 'inherit', textDecoration: 'none' }}
                              >
                                {x.name}
                              </Link>
                            </div>
                            <div className="fm-muted" style={{ fontSize: 12, marginTop: 2 }}>
                              {x.investor_type ? x.investor_type.replace('_', ' ') : 'Investor'}
                              {x.city ? ` · ${x.city}` : ''}
                            </div>
                          </div>
                        </div>

                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
                          {x.verified && <Badge variant="soft">KYC verified</Badge>}
                          {(x.sectors || []).slice(0, 2).map((s) => (
                            <Badge key={s} variant="neutral">{s}</Badge>
                          ))}
                          {(x.stage_focus || []).slice(0, 1).map((s) => (
                            <Badge key={s} variant="neutral">{s}</Badge>
                          ))}
                        </div>

                        <div style={{ fontSize: 13, marginTop: 10 }}>
                          <span className="fm-muted">Typical ticket: </span>
                          <strong>{formatTicketRange(x.min_ticket, x.max_ticket, x.currency || 'INR')}</strong>
                        </div>

                        {x.summary && (
                          <p
                            className="fm-muted"
                            style={{
                              fontSize: 13,
                              margin: '8px 0 0',
                              lineHeight: 1.45,
                              display: '-webkit-box',
                              WebkitLineClamp: 2,
                              WebkitBoxOrient: 'vertical',
                              overflow: 'hidden',
                            }}
                          >
                            {x.summary}
                          </p>
                        )}
                      </div>

                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                          paddingTop: 12,
                          borderTop: '1px solid var(--fm-border)',
                        }}
                      >
                        <span className="fm-muted" style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {x.website || 'Profile listed'}
                        </span>
                        <Link href={`/startup/investors/${x.id}`} className="fm-btn fm-btn--sm-outline">
                          View profile
                        </Link>
                      </div>
                    </Card>
                  ))}
                </div>
              )}
            </div>
          </div>

          <div className="fm-muted" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
            <Icon name="info" size={14} />
            <span>
              The platform introduces startups and investors. It is not a broker or adviser unless licensed. Get your own legal and financial advice.
            </span>
          </div>
        </div>
      )}
    </AppShell>
  );
}
