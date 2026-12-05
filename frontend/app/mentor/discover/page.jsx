'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  SearchPill,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, ApiError } from '@/lib/api/client';
import { STAGE_LABEL } from '@/lib/mentorship-labels';
import { MentorDiscoverSkeleton } from './loading';

/**
 * `/mentor/discover` reuses Step 5h's `GET /startups` (the signed-in
 * discovery read), which already returns the startups that opted in to
 * mentor discovery.
 */
function MentorDiscoverContent() {
  const { toast } = useToast();
  const [search, setSearch] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [stage, setStage] = useState('');
  const [items, setItems] = useState([]);
  const [phase, setPhase] = useState('loading');
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    const id = setTimeout(() => setSearchTerm(search.trim()), 300);
    return () => clearTimeout(id);
  }, [search]);

  useEffect(() => {
    let alive = true;
    (async () => {
      setPhase('loading');
      setLoadError('');
      try {
        const page = await api.startups.discover(
          { limit: 50, stage: stage || undefined, q: searchTerm || undefined },
          undefined,
        );
        if (!alive) return;
        setItems(page.items);
        setPhase('ready');
      } catch (err) {
        if (!alive) return;
        setLoadError(
          err instanceof ApiError ? err.message : 'Could not load startups.',
        );
        setPhase('error');
      }
    })();
    return () => {
      alive = false;
    };
  }, [searchTerm, stage, reload]);

  const stageOptions = useMemo(
    () => [
      { value: '', label: 'All stages' },
      ...Object.entries(STAGE_LABEL).map(([key, label]) => ({ value: key, label })),
    ],
    [],
  );

  const hasFilters = Boolean(searchTerm || stage);

  return (
    <AppShell role="mentor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Mentor workspace', href: '/mentor/dashboard' },
            { label: 'Discover startups' },
          ]}
          title="Discover startups"
          subtitle="Explore startups that chose to be discoverable by mentors."
          actions={
            <Link href="/mentor/profile/edit" className="fm-btn fm-btn--ghost">
              <Icon name="filter" size={16} />
              <span>Edit mentor preferences</span>
            </Link>
          }
        />

        <Banner>
          Only startups that opted in to mentor discovery appear here. We don’t filter on personal characteristics of founders.
        </Banner>

        {/* Search & Stage Filter Bar */}
        <Card>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ minWidth: 220, flex: '1 1 260px', maxWidth: 380 }}>
              <SearchPill
                value={search}
                onChange={setSearch}
                placeholder="Search startups"
              />
            </div>

            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
              <FilterChips
                value={stage}
                onChange={setStage}
                options={stageOptions}
              />
              {phase === 'ready' && (
                <span className="fm-muted" style={{ fontSize: 12 }}>
                  {items.length} startup{items.length === 1 ? '' : 's'}
                </span>
              )}
            </div>
          </div>
        </Card>

        {phase === 'loading' && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: 16 }}>
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Card key={i} style={{ minHeight: 190 }}>
                <div className="fm-skeleton" style={{ width: '65%', height: 18 }} />
                <div className="fm-skeleton" style={{ width: '90%', height: 14, marginTop: 12 }} />
                <div className="fm-skeleton" style={{ width: '75%', height: 14, marginTop: 8 }} />
                <div className="fm-skeleton" style={{ width: 130, height: 36, borderRadius: 999, marginTop: 20 }} />
              </Card>
            ))}
          </div>
        )}

        {phase === 'error' && (
          <Card variant="warn">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Icon name="warning" size={18} />
                <span>{loadError}</span>
              </div>
              <Button variant="sm" onClick={() => setReload((n) => n + 1)}>
                Retry
              </Button>
            </div>
          </Card>
        )}

        {phase === 'ready' && items.length === 0 && (
          <Card variant="lg">
            <EmptyState
              icon={hasFilters ? 'search' : 'stageToolkit'}
              title={hasFilters ? 'No startups match these filters' : 'No startups to show'}
              description={
                hasFilters
                  ? 'Clear the search or stage filter to see all discoverable startups.'
                  : 'Startups that opt in to mentor discovery will appear here.'
              }
              action={
                hasFilters ? (
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setSearch('');
                      setStage('');
                    }}
                  >
                    Clear filters
                  </Button>
                ) : (
                  <Link href="/mentor/profile/edit" className="fm-btn fm-btn--primary">
                    Edit mentor preferences
                  </Link>
                )
              }
            />
          </Card>
        )}

        {phase === 'ready' && items.length > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: 16 }}>
            {items.map((s) => (
              <Card
                key={s.slug}
                style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12 }}
              >
                <div>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                    <Avatar name={s.name || 'Startup'} size={46} />
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <Link
                        href={`/mentor/discover/${s.slug}`}
                        style={{ fontWeight: 700, fontSize: 16, color: 'var(--fm-ink)', textDecoration: 'none' }}
                      >
                        {s.name}
                      </Link>
                      <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 12, lineHeight: 1.4 }}>
                        {s.tagline || 'No tagline added yet.'}
                      </p>
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
                    {s.stage && (
                      <Badge variant="green">{STAGE_LABEL[s.stage] || s.stage}</Badge>
                    )}
                    {s.sector && <Badge variant="neutral">{s.sector}</Badge>}
                    {s.city && <Badge variant="neutral">{s.city}</Badge>}
                  </div>

                  <p className="fm-muted" style={{ margin: '10px 0 0', fontSize: 13, lineHeight: 1.5 }}>
                    {s.summary || 'No summary shared.'}
                  </p>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderTop: '1px solid var(--fm-border)', paddingTop: 12 }}>
                  <Button
                    variant="sm"
                    onClick={() =>
                      toast({
                        title: 'How requests work',
                        description:
                          'Only startups can start a mentorship request. Your profile is visible to them here.',
                        variant: 'info',
                      })
                    }
                  >
                    How requests work
                  </Button>
                  <Link
                    href={`/mentor/discover/${s.slug}`}
                    className="fm-btn fm-btn--dark"
                    style={{ minHeight: 36, padding: '0 14px', fontSize: 12, color: 'var(--fm-cream)' }}
                  >
                    <span>View startup profile</span>
                    <Icon name="startupProfile" size={14} />
                  </Link>
                </div>
              </Card>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}

export default function MentorDiscoverPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<MentorDiscoverSkeleton />}>
        <MentorDiscoverContent />
      </Suspense>
    </ToastProvider>
  );
}
