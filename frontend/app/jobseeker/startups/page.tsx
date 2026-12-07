'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  SkeletonCard,
  ToastProvider,
} from '@/components/ui/index';
import {
  api,
  useCareerSearch,
  useCareerResource,
  jobView,
  stageLabels,
  lifecycle,
  errorLabel,
} from '@/components/career-data';
import type { MarketplaceJob, UserMeRead } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { StartupsSkeletonContent } from './loading';

interface StartupItem {
  id: string;
  name: string;
  logo?: string | null;
  verified?: boolean;
  stage?: string | null;
  sector?: string | null;
  summary?: string | null;
  city?: string | null;
  region?: string | null;
  country?: string | null;
  open_jobs_count?: number;
}

function JobActionButton({
  job,
  user,
  hasRole,
}: {
  job: MarketplaceJob;
  user: UserMeRead | null;
  hasRole: (role: string) => boolean;
}) {
  if (job.own_application_id) {
    return (
      <Link href={`/jobseeker/applications/${job.own_application_id}`} className="fm-btn fm-btn--ghost fm-btn--sm">
        {(job.own_application_stage && stageLabels[job.own_application_stage as keyof typeof stageLabels]) ||
          'View application'}
      </Link>
    );
  }
  if (!user) {
    return (
      <Link
        href={`/login?next=${encodeURIComponent(`/jobseeker/jobs/${job.id}/apply`)}`}
        className="fm-btn fm-btn--primary fm-btn--sm"
        style={{ color: '#fff' }}
      >
        Sign in to apply
      </Link>
    );
  }
  if (!hasRole('jobseeker')) {
    return <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Job-seeker role required to apply</span>;
  }
  if (!job.can_apply) {
    return <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Not accepting applications</span>;
  }
  return (
    <Link href={`/jobseeker/jobs/${job.id}/apply`} className="fm-btn fm-btn--primary fm-btn--sm" style={{ color: '#fff' }}>
      Apply Now
      <Icon name="next" size={14} />
    </Link>
  );
}

function StartupsContent() {
  const { user, hasRole } = useAuth() as {
    user: UserMeRead | null;
    hasRole: (role: string) => boolean;
  };
  const [viewMode, setViewMode] = useState<'startups' | 'jobs'>('startups');
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState('');
  const [sectorFilter, setSectorFilter] = useState('');
  const [pagination, setPagination] = useState({ key: '', offset: 0 });

  const searchQuery = useCareerSearch(search);
  const query = {
    q: searchQuery || undefined,
    stage: (stageFilter || undefined) as 'idea' | 'prototype' | 'early_revenue' | 'growth' | 'mature' | undefined,
    sector: sectorFilter || undefined,
    limit: 20,
  };
  const key = JSON.stringify(query);
  const offset = pagination.key === key + viewMode ? pagination.offset : 0;

  const directory = useCareerResource(
    `startups:${key}:${viewMode === 'startups' ? offset : 0}`,
    (signal) =>
      api.careers.startups(
        { ...query, offset: viewMode === 'startups' ? offset : 0 },
        Boolean(user),
        signal
      )
  );
  const listings = useCareerResource(
    `startup-jobs:${key}:${viewMode === 'jobs' ? offset : 0}`,
    (signal) =>
      api.careers.jobs(
        {
          ...query,
          org_type: 'startup',
          offset: viewMode === 'jobs' ? offset : 0,
        },
        Boolean(user),
        signal
      )
  );

  const filteredStartups = ((directory.data?.items || []) as StartupItem[]).map((c) => ({
    ...c,
    stageLabel: c.stage ? lifecycle[c.stage as keyof typeof lifecycle] || c.stage : null,
    industry: c.sector || 'Not provided',
    location: [c.city, c.region, c.country].filter(Boolean).join(', ') || 'Not provided',
  }));
  const startupJobs = listings.data?.items || [];
  const resource = viewMode === 'startups' ? directory : listings;
  const pageData = resource.data;
  const hasFilters = Boolean(search.trim() || stageFilter || sectorFilter);

  const resetFilters = () => {
    setSearch('');
    setStageFilter('');
    setSectorFilter('');
  };

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      <div className="space-y-6">
        <PageHeader
          title="Startups Hiring Now"
          subtitle="Explore startups with current openings and published company information."
          actions={
            <Link href="/jobseeker/jobs" className="fm-btn fm-btn--ghost">
              <Icon name="search" size={16} />
              Browse All Jobs
            </Link>
          }
        />

        {/* Hero Mode Switch */}
        <Card variant="hero">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 14 }}>
            <div style={{ maxWidth: 620 }}>
              <div style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, marginBottom: 6 }}>
                <Icon name="startupProfile" size={15} />
                Startup Hiring Directory
              </div>
              <p style={{ margin: 0, fontSize: 14, lineHeight: 1.55, opacity: 0.92 }}>
                Switch between verified startup profiles and their active open positions.
              </p>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <Button
                variant={viewMode === 'startups' ? 'light' : 'dark'}
                onClick={() => setViewMode('startups')}
                aria-pressed={viewMode === 'startups'}
              >
                Startups Directory ({directory.loading ? '…' : directory.data?.total ?? '—'})
              </Button>
              <Button
                variant={viewMode === 'jobs' ? 'light' : 'dark'}
                onClick={() => setViewMode('jobs')}
                aria-pressed={viewMode === 'jobs'}
              >
                Startup Jobs ({listings.loading ? '…' : listings.data?.total ?? '—'})
              </Button>
            </div>
          </div>
        </Card>

        {/* Filter bar */}
        <Card>
          <div className="fm-row" style={{ alignItems: 'center' }}>
            <div style={{ flex: '2 1 240px', position: 'relative' }}>
              <span
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  left: 14,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--fm-muted)',
                  display: 'inline-flex',
                  pointerEvents: 'none',
                }}
              >
                <Icon name="search" size={16} />
              </span>
              <input
                type="text"
                aria-label="Search startups"
                maxLength={100}
                placeholder="Search by company, sector, or city..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="fm-input"
                style={{ paddingLeft: 40 }}
              />
            </div>

            <div style={{ flex: '1 1 160px' }}>
              <select
                aria-label="Filter by stage"
                value={stageFilter}
                onChange={(e) => setStageFilter(e.target.value)}
                className="fm-select"
              >
                <option value="">All Stages</option>
                {Object.entries(lifecycle).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            <div style={{ flex: '1 1 160px' }}>
              <select
                aria-label="Filter by sector"
                value={sectorFilter}
                onChange={(e) => setSectorFilter(e.target.value)}
                className="fm-select"
              >
                <option value="">All Sectors</option>
                <option value="FinTech">FinTech</option>
                <option value="Healthcare">Healthcare</option>
                <option value="SaaS">SaaS</option>
                <option value="EdTech">EdTech</option>
              </select>
            </div>

            <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
              Investment readiness unavailable
            </span>
          </div>
        </Card>

        {/* Content Section */}
        {resource.loading ? (
          <div className="fm-row">
            <div style={{ flex: '1 1 280px' }}><SkeletonCard /></div>
            <div style={{ flex: '1 1 280px' }}><SkeletonCard /></div>
            <div style={{ flex: '1 1 280px' }}><SkeletonCard /></div>
          </div>
        ) : resource.error ? (
          <Banner
            action={
              <Button variant="ghost" className="fm-btn--sm" onClick={resource.reload}>
                Retry
              </Button>
            }
          >
            <strong>Could not load {viewMode === 'startups' ? 'startups' : 'startup jobs'}:</strong>{' '}
            {errorLabel(resource.error)}
          </Banner>
        ) : !resource.data?.items.length ? (
          <Card>
            <EmptyState
              icon="startupProfile"
              title="No matching hiring startups or jobs"
              description="Try adjusting your search or stage/sector filters."
              actionLabel={hasFilters ? 'Reset filters' : 'Browse All Jobs'}
              actionHref={hasFilters ? undefined : '/jobseeker/jobs'}
              onAction={hasFilters ? resetFilters : undefined}
            />
          </Card>
        ) : viewMode === 'startups' ? (
          <div className="fm-row">
            {filteredStartups.map((company) => (
              <div key={company.id} style={{ flex: '1 1 280px', minWidth: 0, display: 'flex' }}>
                <Card style={{ width: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}>
                  <div>
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10, marginBottom: 10 }}>
                      <span
                        aria-hidden="true"
                        style={{
                          width: 48,
                          height: 48,
                          borderRadius: 'var(--fm-r-sm)',
                          background: 'var(--fm-track)',
                          border: '1px solid var(--fm-border)',
                          display: 'grid',
                          placeItems: 'center',
                          fontWeight: 700,
                          fontSize: 18,
                          color: 'var(--fm-ink)',
                          flexShrink: 0,
                        }}
                      >
                        {company.logo || company.name[0]}
                      </span>
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 4 }}>
                        {company.verified && <Badge variant="soft">Verified</Badge>}
                        {company.stageLabel && <Badge variant="neutral">{company.stageLabel}</Badge>}
                      </div>
                    </div>

                    <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--fm-ink)', overflowWrap: 'anywhere' }}>
                      {company.name}
                    </h2>
                    <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--fm-muted)', lineHeight: 1.5, overflowWrap: 'anywhere' }}>
                      {company.summary || 'No summary provided.'}
                    </p>

                    <div
                      style={{
                        marginTop: 12,
                        paddingTop: 12,
                        borderTop: '1px solid var(--fm-border)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                        fontSize: 12,
                        color: 'var(--fm-muted)',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                        <span>Industry</span>
                        <strong style={{ color: 'var(--fm-ink)', textAlign: 'right', overflowWrap: 'anywhere' }}>{company.industry}</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                        <span>Location</span>
                        <span style={{ textAlign: 'right', overflowWrap: 'anywhere' }}>{company.location}</span>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
                        <span>Open Positions</span>
                        <strong style={{ color: 'var(--fm-green)' }}>{company.open_jobs_count ?? 0} roles</strong>
                      </div>
                    </div>
                  </div>

                  <div
                    style={{
                      paddingTop: 10,
                      borderTop: '1px solid var(--fm-border)',
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                    }}
                  >
                    <Link href={`/jobseeker/companies/${company.id}`} className="fm-btn fm-btn--ghost fm-btn--sm">
                      View Profile
                    </Link>
                    <span style={{ fontSize: 11, color: 'var(--fm-muted)' }}>Following unavailable</span>
                  </div>
                </Card>
              </div>
            ))}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {startupJobs.map((raw) => {
              const j = jobView(raw);
              return (
                <Card key={j.id}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
                    <span
                      aria-hidden="true"
                      style={{
                        width: 48,
                        height: 48,
                        borderRadius: 'var(--fm-r-sm)',
                        background: 'var(--fm-track)',
                        border: '1px solid var(--fm-border)',
                        display: 'grid',
                        placeItems: 'center',
                        fontWeight: 700,
                        fontSize: 18,
                        color: 'var(--fm-ink)',
                        flexShrink: 0,
                      }}
                    >
                      {j.logo}
                    </span>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                        <div>
                          <Link
                            href={`/jobseeker/jobs/${j.id}`}
                            style={{ fontSize: 16, fontWeight: 700, color: 'var(--fm-ink)', textDecoration: 'none' }}
                          >
                            {j.title}
                          </Link>
                          <div style={{ fontSize: 13, color: 'var(--fm-muted)', marginTop: 4 }}>
                            <strong style={{ color: 'var(--fm-ink)' }}>{j.company.name}</strong> · {j.loc}
                            {j.stage ? ` · ${j.stage}` : ''}
                          </div>
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {j.verified && <Badge variant="soft">Verified</Badge>}
                          <Badge variant="neutral">{j.type}</Badge>
                          <Badge variant="neutral">{j.mode}</Badge>
                        </div>
                      </div>
                      <div
                        style={{
                          marginTop: 12,
                          paddingTop: 10,
                          borderTop: '1px solid var(--fm-border)',
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                        }}
                      >
                        <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                          <strong style={{ color: 'var(--fm-ink)' }}>{j.salary}</strong> · Posted {j.posted}
                        </span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <Link href={`/jobseeker/jobs/${j.id}`} className="fm-btn fm-btn--ghost fm-btn--sm">
                            View role
                          </Link>
                          <JobActionButton job={raw} user={user} hasRole={hasRole} />
                        </div>
                      </div>
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}

        {pageData && pageData.total > pageData.limit && (
          <nav
            aria-label="Results pagination"
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, fontSize: 12, color: 'var(--fm-muted)' }}
          >
            <Button
              variant="ghost"
              className="fm-btn--sm"
              disabled={!pageData.offset}
              onClick={() => setPagination({ key: key + viewMode, offset: Math.max(0, pageData.offset - pageData.limit) })}
            >
              Previous
            </Button>
            <span>
              {pageData.offset + 1}–{Math.min(pageData.offset + pageData.limit, pageData.total)} of {pageData.total}
            </span>
            <Button
              variant="ghost"
              className="fm-btn--sm"
              disabled={!(pageData.has_more ?? pageData.offset + pageData.limit < pageData.total)}
              onClick={() => setPagination({ key: key + viewMode, offset: pageData.offset + pageData.limit })}
            >
              Next
            </Button>
          </nav>
        )}
      </div>
    </AppShell>
  );
}

export default function StartupsPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><StartupsSkeletonContent /></AppShell>}>
        <StartupsContent />
      </Suspense>
    </ToastProvider>
  );
}
