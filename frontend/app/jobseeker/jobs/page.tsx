'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  Drawer,
  EmptyState,
  Icon,
  PageHeader,
  Skeleton,
  SkeletonCard,
  Switch,
  ToastProvider,
} from '@/components/ui/index';
import {
  api,
  useCareerSearch,
  useCareerResource,
  jobView,
  stageLabels,
  dateLabel,
  errorLabel,
} from '@/components/career-data';
import type { MarketplaceJob, UserMeRead } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { JobsSkeletonContent } from './loading';

const WORK_MODES = ['Remote', 'Hybrid', 'On-site'] as const;
const JOB_TYPES = ['Full-time', 'Part-time', 'Contract', 'Internship'] as const;
const COMPANY_STAGES = ['Idea', 'Prototype', 'Early revenue', 'Growth', 'Mature'] as const;

interface JobFilters {
  jobType: string[];
  workMode: string[];
  experience: string[];
  companyStage: string[];
  verifiedOnly: boolean;
}

interface InvitationItem {
  id: string;
  job_id: string;
  job_title: string;
  org_name: string;
  job_location?: string | null;
  job_work_mode?: string | null;
  applied?: boolean;
  application_id?: string | null;
  note?: string | null;
  sent_by_name?: string | null;
  created_at?: string | null;
}

function FilterSection({
  filters,
  toggleFilter,
  setFilters,
  resetFilters,
  activeFiltersCount,
}: {
  filters: JobFilters;
  toggleFilter: (category: 'jobType' | 'workMode' | 'companyStage', value: string) => void;
  setFilters: React.Dispatch<React.SetStateAction<JobFilters>>;
  resetFilters: () => void;
  activeFiltersCount: number;
}) {
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          borderBottom: '1px solid var(--fm-line)',
          paddingBottom: 10,
        }}
      >
        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontSize: 14, fontWeight: 700, color: 'var(--fm-ink)' }}>
          <Icon name="filter" size={16} />
          Filters
        </span>
        {activeFiltersCount > 0 && (
          <Button variant="ghost" className="fm-btn--sm" onClick={resetFilters}>
            Clear all
          </Button>
        )}
      </div>

      {/* Work Mode */}
      <div>
        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fm-muted)', marginBottom: 8 }}>
          Work Mode
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {WORK_MODES.map((mode) => {
            const active = filters.workMode.includes(mode);
            return (
              <button
                key={mode}
                type="button"
                aria-pressed={active}
                onClick={() => toggleFilter('workMode', mode)}
                className={`fm-chip ${active ? 'fm-chip--active' : ''}`}
              >
                {mode}
              </button>
            );
          })}
        </div>
      </div>

      {/* Job Type */}
      <div>
        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fm-muted)', marginBottom: 8 }}>
          Job Type
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {JOB_TYPES.map((type) => {
            const active = filters.jobType.includes(type);
            return (
              <button
                key={type}
                type="button"
                aria-pressed={active}
                onClick={() => toggleFilter('jobType', type)}
                className={`fm-chip ${active ? 'fm-chip--active' : ''}`}
              >
                {type}
              </button>
            );
          })}
        </div>
      </div>

      {/* Company Stage */}
      <div>
        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fm-muted)', marginBottom: 8 }}>
          Company Stage
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {COMPANY_STAGES.map((stage) => {
            const active = filters.companyStage.includes(stage);
            return (
              <button
                key={stage}
                type="button"
                aria-pressed={active}
                onClick={() => toggleFilter('companyStage', stage)}
                className={`fm-chip ${active ? 'fm-chip--active' : ''}`}
              >
                {stage}
              </button>
            );
          })}
        </div>
      </div>

      {/* Verified Only */}
      <div style={{ paddingTop: 12, borderTop: '1px solid var(--fm-line)' }}>
        <Switch
          checked={filters.verifiedOnly}
          onCheckedChange={(checked) => setFilters((prev) => ({ ...prev, verifiedOnly: checked }))}
          label="Verified Employers Only"
        />
      </div>
    </div>
  );
}

function JobAction({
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
      <Link href={`/jobseeker/applications/${job.own_application_id}`} className="fm-btn fm-btn--light fm-btn--sm">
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
      >
        Sign in to apply
      </Link>
    );
  }
  if (!hasRole('jobseeker')) {
    return <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Job-seeker role required to apply</span>;
  }
  if (!job.can_apply) {
    return <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Not eligible or not accepting applications</span>;
  }
  return (
    <Link href={`/jobseeker/jobs/${job.id}/apply`} className="fm-btn fm-btn--primary fm-btn--sm">
      Apply Now
      <Icon name="next" size={14} />
    </Link>
  );
}

function JobSearchContent() {
  const { user, hasRole } = useAuth() as {
    user: UserMeRead | null;
    hasRole: (role: string) => boolean;
  };
  const [query, setQuery] = useState('');
  const [location, setLocation] = useState('');
  const [filters, setFilters] = useState<JobFilters>({
    jobType: [],
    workMode: [],
    experience: [],
    companyStage: [],
    verifiedOnly: false,
  });
  const [sort, setSort] = useState<'best' | 'newest' | 'salary'>('best');
  const [showMobileFilters, setShowMobileFilters] = useState(false);

  const toggleFilter = (category: 'jobType' | 'workMode' | 'companyStage', value: string) => {
    setFilters((prev) => {
      const current = prev[category] || [];
      const updated = current.includes(value)
        ? current.filter((item) => item !== value)
        : [...current, value];
      return { ...prev, [category]: updated };
    });
  };

  const resetFilters = () => {
    setFilters({
      jobType: [],
      workMode: [],
      experience: [],
      companyStage: [],
      verifiedOnly: false,
    });
    setQuery('');
    setLocation('');
  };

  const activeFiltersCount = useMemo(() => {
    let count = 0;
    if (filters.jobType.length) count += filters.jobType.length;
    if (filters.workMode.length) count += filters.workMode.length;
    if (filters.companyStage.length) count += filters.companyStage.length;
    if (filters.verifiedOnly) count += 1;
    return count;
  }, [filters]);

  const [offset, setOffset] = useState(0);
  const searchQuery = useCareerSearch(query);
  const searchLocation = useCareerSearch(location);
  const workModeMap: Record<string, 'remote' | 'hybrid' | 'onsite'> = {
    Remote: 'remote',
    Hybrid: 'hybrid',
    'On-site': 'onsite',
  };
  const employmentTypeMap: Record<string, 'full_time' | 'part_time' | 'contract' | 'internship'> = {
    'Full-time': 'full_time',
    'Part-time': 'part_time',
    Contract: 'contract',
    Internship: 'internship',
  };
  const stageMap: Record<string, 'idea' | 'prototype' | 'early_revenue' | 'growth' | 'mature'> = {
    Idea: 'idea',
    Prototype: 'prototype',
    'Early revenue': 'early_revenue',
    Growth: 'growth',
    Mature: 'mature',
  };
  const search = {
    q: searchQuery || undefined,
    location: searchLocation || undefined,
    work_modes: filters.workMode.map((v) => workModeMap[v]).filter((v): v is 'remote' | 'hybrid' | 'onsite' => Boolean(v)),
    employment_types: filters.jobType
      .map((v) => employmentTypeMap[v])
      .filter((v): v is 'full_time' | 'part_time' | 'contract' | 'internship' => Boolean(v)),
    stages: filters.companyStage
      .map((v) => stageMap[v])
      .filter((v): v is 'idea' | 'prototype' | 'early_revenue' | 'growth' | 'mature' => Boolean(v)),
    verified_only: filters.verifiedOnly,
    sort: (sort === 'best' ? 'relevance' : sort) as 'relevance' | 'newest' | 'salary',
    limit: 20,
  };
  const searchKey = JSON.stringify(search);
  const [pageKey, setPageKey] = useState('');
  const pageOffset = pageKey === searchKey ? offset : 0;
  const resource = useCareerResource(searchKey + ':' + pageOffset, (signal) =>
    api.careers.jobs({ ...search, offset: pageOffset }, Boolean(user), signal)
  );
  const filtered = resource.data?.items || [];
  const changePage = (next: number) => {
    setPageKey(searchKey);
    setOffset(next);
  };

  const [invitations, setInvitations] = useState<{ items: InvitationItem[]; total: number }>({
    items: [],
    total: 0,
  });

  useEffect(() => {
    if (!user) return;
    let active = true;
    api.talent
      .myInvitations({ limit: 10 })
      .then((data) => {
        if (active && data) {
          setInvitations(data as { items: InvitationItem[]; total: number });
        }
      })
      .catch(() => {
        // Silent catch: candidate may not have outreach yet
      });
    return () => {
      active = false;
    };
  }, [user]);

  const pageData = resource.data;
  const hasFiltersOrSearch = activeFiltersCount > 0 || Boolean(query.trim()) || Boolean(location.trim());

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      <div className="space-y-6">
        <PageHeader
          title="Discover Startup & Employer Roles"
          subtitle="Explore current openings, published compensation, and company details."
          actions={
            <>
              <Button
                variant="light"
                className="lg:hidden"
                onClick={() => setShowMobileFilters(true)}
              >
                <Icon name="filter" size={16} />
                Filters{activeFiltersCount > 0 ? ` (${activeFiltersCount})` : ''}
              </Button>
              <Link href="/jobseeker/startups" className="fm-btn fm-btn--light">
                <Icon name="startupProfile" size={16} />
                Explore Startups
              </Link>
            </>
          }
        />

        {/* Search & sort toolbar */}
        <Card>
          <div className="fm-row" style={{ alignItems: 'center' }}>
            <div style={{ flex: '2 1 260px', position: 'relative' }}>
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
                aria-label="Job title, skill or company"
                maxLength={100}
                placeholder="Job title, skill, or keyword..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="fm-input"
                style={{ paddingLeft: 40 }}
              />
            </div>

            <div style={{ flex: '1 1 200px', position: 'relative' }}>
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
                <Icon name="info" size={16} />
              </span>
              <input
                type="text"
                aria-label="Location or remote"
                maxLength={200}
                placeholder="City, region, or 'Remote'..."
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                className="fm-input"
                style={{ paddingLeft: 40 }}
              />
            </div>

            <div style={{ flex: '0 0 auto', display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <Button variant="primary" onClick={resource.reload}>
                <Icon name="search" size={16} />
                Search
              </Button>
            </div>
          </div>
        </Card>

        {/* Direct Employer Invitations */}
        {user && invitations.items.length > 0 && (
          <Card variant="hero">
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                borderBottom: '1px solid var(--fm-line)',
                paddingBottom: 14,
                marginBottom: 14,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <span
                  aria-hidden="true"
                  style={{
                    width: 36,
                    height: 36,
                    borderRadius: 10,
                    background: 'var(--fm-surface)',
                    border: '1px solid var(--fm-line)',
                    display: 'grid',
                    placeItems: 'center',
                    color: 'var(--fm-green-deep)',
                  }}
                >
                  <Icon name="requests" size={18} />
                </span>
                <div>
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>
                    Invitations to Apply ({invitations.total})
                  </h2>
                  <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                    Employers and hiring founders who directly invited you to apply based on your talent profile.
                  </p>
                </div>
              </div>
              <Badge variant="soft">Direct Outreach</Badge>
            </div>

            <div className="fm-row">
              {invitations.items.map((inv) => (
                <div
                  key={inv.id}
                  style={{
                    flex: '1 1 320px',
                    minWidth: 0,
                    borderRadius: 'var(--fm-radius-md)',
                    border: '1px solid var(--fm-line)',
                    background: 'var(--fm-surface)',
                    padding: 16,
                    display: 'flex',
                    flexDirection: 'column',
                    justifyContent: 'space-between',
                    gap: 12,
                  }}
                >
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                      <div>
                        <Link
                          href={`/jobseeker/jobs/${inv.job_id}`}
                          style={{ fontSize: 14, fontWeight: 700, color: 'var(--fm-ink)', textDecoration: 'none' }}
                        >
                          {inv.job_title}
                        </Link>
                        <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                          <strong style={{ color: 'var(--fm-ink-soft)' }}>{inv.org_name}</strong>
                          {inv.job_location ? ` · ${inv.job_location}` : ''}
                          {inv.job_work_mode ? ` (${inv.job_work_mode})` : ''}
                        </div>
                      </div>
                      <Badge variant={inv.applied ? 'soft' : 'warn'}>
                        {inv.applied ? 'Applied' : 'Invited'}
                      </Badge>
                    </div>

                    {inv.note && (
                      <div
                        style={{
                          borderRadius: 10,
                          background: 'var(--fm-surface-soft)',
                          borderLeft: '3px solid var(--fm-green)',
                          padding: '8px 12px',
                          fontSize: 12,
                          color: 'var(--fm-ink-soft)',
                          fontStyle: 'italic',
                        }}
                      >
                        “{inv.note}”
                      </div>
                    )}

                    <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>
                      Invited {inv.sent_by_name ? `by ${inv.sent_by_name}` : ''} · {dateLabel(inv.created_at)}
                    </div>
                  </div>

                  <div
                    style={{
                      paddingTop: 10,
                      borderTop: '1px solid var(--fm-line)',
                      display: 'flex',
                      justifyContent: 'flex-end',
                      gap: 8,
                    }}
                  >
                    {inv.applied ? (
                      <Link
                        href={`/jobseeker/applications/${inv.application_id}`}
                        className="fm-btn fm-btn--light fm-btn--sm"
                      >
                        Track Application
                        <Icon name="next" size={14} />
                      </Link>
                    ) : (
                      <>
                        <Link href={`/jobseeker/jobs/${inv.job_id}`} className="fm-btn fm-btn--light fm-btn--sm">
                          View Job
                        </Link>
                        <Link href={`/jobseeker/jobs/${inv.job_id}/apply`} className="fm-btn fm-btn--primary fm-btn--sm">
                          Apply Now
                          <Icon name="next" size={14} />
                        </Link>
                      </>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        )}

        {/* Results Bar */}
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            {resource.loading ? (
              <Skeleton height={20} width={140} />
            ) : (
              <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                {pageData?.total ?? '—'} {pageData?.total === 1 ? 'job' : 'jobs'} available
              </h2>
            )}
            {activeFiltersCount > 0 && (
              <button
                type="button"
                onClick={resetFilters}
                className="fm-chip fm-chip--active"
                aria-label="Clear active filters"
              >
                <span>{activeFiltersCount} active</span>
                <Icon name="close" size={12} />
              </button>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <label htmlFor="sort-select" style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
              Sort by:
            </label>
            <select
              id="sort-select"
              value={sort}
              onChange={(e) => setSort(e.target.value as 'best' | 'newest' | 'salary')}
              className="fm-select"
              style={{ width: 'auto', minHeight: 36, paddingTop: 6, paddingBottom: 6 }}
            >
              <option value="best">Keyword relevance</option>
              <option value="newest">Recently Posted</option>
              <option value="salary">Compensation (High to Low)</option>
            </select>
            <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Saved searches unavailable</span>
          </div>
        </div>

        {/* Main 2-column directory */}
        <div className="fm-row" style={{ alignItems: 'flex-start' }}>
          {/* Desktop filter rail */}
          <aside className="hidden lg:flex" style={{ flex: '1 1 260px', minWidth: 0, flexDirection: 'column', gap: 16 }}>
            <Card>
              <FilterSection
                filters={filters}
                toggleFilter={toggleFilter}
                setFilters={setFilters}
                resetFilters={resetFilters}
                activeFiltersCount={activeFiltersCount}
              />
            </Card>

            <Card variant="soft">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                <Icon name="startupProfile" size={16} />
                <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--fm-ink)' }}>Looking for Startups?</span>
              </div>
              <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)', lineHeight: 1.5 }}>
                Browse startups with current openings.
              </p>
              <div style={{ marginTop: 12 }}>
                <Link href="/jobseeker/startups" className="fm-btn fm-btn--light fm-btn--sm">
                  Explore Startups
                  <Icon name="next" size={14} />
                </Link>
              </div>
            </Card>
          </aside>

          {/* Job listings column */}
          <div style={{ flex: '2 1 540px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
            {resource.loading ? (
              <>
                <SkeletonCard />
                <SkeletonCard />
                <SkeletonCard />
              </>
            ) : resource.error ? (
              <Banner
                action={
                  <Button variant="light" className="fm-btn--sm" onClick={resource.reload}>
                    Retry
                  </Button>
                }
              >
                <strong>Could not load jobs:</strong> {errorLabel(resource.error)}
              </Banner>
            ) : filtered.length === 0 ? (
              <Card>
                <EmptyState
                  icon="search"
                  title="No matching jobs found"
                  description="Try adjusting your keywords, location, or filters to see more open roles."
                  actionLabel={hasFiltersOrSearch ? 'Reset filters' : 'Explore Startups'}
                  actionHref={hasFiltersOrSearch ? undefined : '/jobseeker/startups'}
                  onAction={hasFiltersOrSearch ? resetFilters : undefined}
                />
              </Card>
            ) : (
              <>
                {filtered.map((raw) => {
                  const j = jobView(raw);
                  return (
                    <Card key={j.id}>
                      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
                        <span
                          aria-hidden="true"
                          style={{
                            width: 48,
                            height: 48,
                            borderRadius: 12,
                            background: 'var(--fm-surface-soft)',
                            border: '1px solid var(--fm-line)',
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
                              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 6, marginTop: 4, fontSize: 13, color: 'var(--fm-muted)' }}>
                                <span style={{ fontWeight: 600, color: 'var(--fm-ink-soft)' }}>{j.company.name}</span>
                                {j.verified && <Badge variant="soft">Verified</Badge>}
                                <span>·</span>
                                <span>{j.loc}</span>
                                {j.stage && (
                                  <>
                                    <span>·</span>
                                    <span>{j.stage}</span>
                                  </>
                                )}
                              </div>
                            </div>

                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                              <Badge variant="neutral">{j.type}</Badge>
                              <Badge variant="neutral">{j.mode}</Badge>
                            </div>
                          </div>

                          {j.skills && j.skills.length > 0 && (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
                              {j.skills.slice(0, 5).map((s) => (
                                <Badge key={s.name} variant={s.is_required ? 'soft' : 'neutral'}>
                                  {s.name}
                                </Badge>
                              ))}
                            </div>
                          )}

                          <div
                            style={{
                              marginTop: 14,
                              paddingTop: 12,
                              borderTop: '1px solid var(--fm-line)',
                              display: 'flex',
                              flexWrap: 'wrap',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 10,
                            }}
                          >
                            <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                              <strong style={{ color: 'var(--fm-ink)' }}>{j.salary}</strong>
                              <span> · Posted {j.posted}</span>
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <Link href={`/jobseeker/jobs/${j.id}`} className="fm-btn fm-btn--ghost fm-btn--sm">
                                View role
                              </Link>
                              <JobAction job={raw} user={user} hasRole={hasRole} />
                            </div>
                          </div>
                        </div>
                      </div>
                    </Card>
                  );
                })}

                {pageData && pageData.total > pageData.limit && (
                  <nav
                    aria-label="Results pagination"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      paddingTop: 8,
                      fontSize: 12,
                      color: 'var(--fm-muted)',
                    }}
                  >
                    <Button
                      variant="light"
                      className="fm-btn--sm"
                      disabled={!pageData.offset}
                      onClick={() => changePage(Math.max(0, pageData.offset - pageData.limit))}
                    >
                      Previous
                    </Button>
                    <span>
                      {pageData.offset + 1}–{Math.min(pageData.offset + pageData.limit, pageData.total)} of{' '}
                      {pageData.total}
                    </span>
                    <Button
                      variant="light"
                      className="fm-btn--sm"
                      disabled={!(pageData.has_more ?? pageData.offset + pageData.limit < pageData.total)}
                      onClick={() => changePage(pageData.offset + pageData.limit)}
                    >
                      Next
                    </Button>
                  </nav>
                )}
              </>
            )}
          </div>
        </div>

        {/* Mobile Filters Drawer */}
        <Drawer
          open={showMobileFilters}
          onOpenChange={setShowMobileFilters}
          title="Filter jobs"
          description="Narrow roles by work mode, job type, and company stage."
          footer={
            <Button variant="primary" onClick={() => setShowMobileFilters(false)}>
              Show results
            </Button>
          }
        >
          <FilterSection
            filters={filters}
            toggleFilter={toggleFilter}
            setFilters={setFilters}
            resetFilters={resetFilters}
            activeFiltersCount={activeFiltersCount}
          />
        </Drawer>
      </div>
    </AppShell>
  );
}

export default function JobSearchPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><JobsSkeletonContent /></AppShell>}>
        <JobSearchContent />
      </Suspense>
    </ToastProvider>
  );
}
