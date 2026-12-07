'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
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
  StatCard,
  ToastProvider,
} from '@/components/ui/index';
import { api, ApiError, type OrganizationRead, type UserMeRead } from '@/lib/api/client';
import type { components } from '@/lib/api/schema';
import { useAuth } from '@/lib/auth-context';
import { EmployerDashboardSkeletonContent } from './loading';

type HiringDashboard = components['schemas']['HiringDashboard'];
type AuthUser = UserMeRead & {
  organizations?: Array<{ type?: string; membership_type?: string }>;
};

function formatShortDate(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
  } catch {
    return '';
  }
}

function formatError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 404) {
      return 'This organization is unavailable. It may have been archived, or you may not have access.';
    }
    if (error.status === 403) {
      return 'You do not have permission to access this organization’s hiring dashboard.';
    }
    return error.message;
  }
  return 'Could not connect. Please try again.';
}

function EmployerDashboardContent() {
  const { user, loading: authLoading, hasRole } = useAuth() as {
    user: AuthUser | null;
    loading: boolean;
    hasRole: (role: string) => boolean;
  };
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const selectedOrgId = params.get('org_id');

  const allowed =
    hasRole('employer') ||
    hasRole('startup') ||
    Boolean(
      user?.organizations?.some((o) =>
        ['employer', 'startup'].includes(String(o.type || o.membership_type || '')),
      ),
    );

  const [orgState, setOrgState] = useState<{
    loading: boolean;
    orgs: OrganizationRead[];
    error: string;
  }>({ loading: true, orgs: [], error: '' });
  const [orgRetry, setOrgRetry] = useState(0);

  const [dashState, setDashState] = useState<{
    loading: boolean;
    data: HiringDashboard | null;
    error: string;
  }>({ loading: false, data: null, error: '' });
  const [dashRetry, setDashRetry] = useState(0);

  useEffect(() => {
    if (authLoading) return;
    if (!user || !allowed) {
      setOrgState({ loading: false, orgs: [], error: '' });
      return;
    }
    const controller = new AbortController();
    setOrgState({ loading: true, orgs: [], error: '' });
    api.organizations
      .mine(controller.signal)
      .then((orgs) => {
        if (!controller.signal.aborted) {
          const active = orgs.filter(
            (o) => (o.type === 'employer' || o.type === 'startup') && o.status === 'active',
          );
          setOrgState({ loading: false, orgs: active, error: '' });
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setOrgState({ loading: false, orgs: [], error: formatError(err) });
        }
      });
    return () => controller.abort();
  }, [authLoading, user, allowed, orgRetry]);

  const org = useMemo(() => {
    if (selectedOrgId) {
      return orgState.orgs.find((o) => o.id === selectedOrgId) ?? null;
    }
    return orgState.orgs.length === 1 ? orgState.orgs[0] : null;
  }, [orgState.orgs, selectedOrgId]);

  const href = useCallback(
    (path: string) =>
      org ? `${path}${path.includes('?') ? '&' : '?'}org_id=${encodeURIComponent(org.id)}` : path,
    [org],
  );

  const canWrite = Boolean(org && ['owner', 'admin'].includes(org.my_role ?? ''));

  useEffect(() => {
    if (!org) {
      setDashState({ loading: false, data: null, error: '' });
      return;
    }
    const controller = new AbortController();
    setDashState({ loading: true, data: null, error: '' });
    api.hiringInsights
      .dashboard(org.id, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) {
          setDashState({ loading: false, data, error: '' });
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setDashState({ loading: false, data: null, error: formatError(err) });
        }
      });
    return () => controller.abort();
  }, [org, dashRetry]);

  if (authLoading || orgState.loading || (org && dashState.loading)) {
    return <EmployerDashboardSkeletonContent />;
  }

  if (orgState.error) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[{ label: 'Employer' }, { label: 'Hiring Dashboard' }]}
          title={`Welcome back, ${user?.display_name || 'there'}`}
          subtitle="Hiring dashboard and active pipeline overview."
        />
        <Banner
          action={
            <Button variant="sm" onClick={() => setOrgRetry((n) => n + 1)}>
              Retry
            </Button>
          }
        >
          <strong>Could not load your organizations.</strong> {orgState.error}
        </Banner>
      </div>
    );
  }

  if (!orgState.orgs.length) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[{ label: 'Employer' }, { label: 'Hiring Dashboard' }]}
          title={`Welcome back, ${user?.display_name || 'there'}`}
          subtitle="Hiring dashboard and active pipeline overview."
        />
        <Card variant="lg">
          <EmptyState
            icon="hiring"
            title="No active employer organization"
            description="You do not have an active employer organization yet. View or complete your organization profile to start hiring."
            actionLabel="View Organization Profile"
            actionHref="/employer/profile"
          />
        </Card>
      </div>
    );
  }

  if (!org) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[{ label: 'Employer' }, { label: 'Hiring Dashboard' }]}
          title={`Welcome back, ${user?.display_name || 'there'}`}
          subtitle="Select an organization to view its hiring pipeline."
        />
        <Card variant="lg">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 420 }}>
            <label htmlFor="employer-org-select" style={{ fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)' }}>
              Organization
            </label>
            <select
              id="employer-org-select"
              value=""
              onChange={(e) => router.push(`${pathname}?org_id=${encodeURIComponent(e.target.value)}`)}
              className="fm-input"
            >
              <option value="" disabled>
                Select an organization
              </option>
              {orgState.orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
            {selectedOrgId && (
              <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-amber-ink)' }}>
                The requested organization is not available to your account.
              </p>
            )}
          </div>
        </Card>
      </div>
    );
  }

  const data = dashState.data;
  const totalUnreviewed =
    data?.attention.reduce((sum, item) => sum + item.unreviewed_applicants, 0) ?? 0;
  const topAttention = data?.attention[0] ?? null;

  return (
    <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[{ label: 'Employer' }, { label: 'Hiring Dashboard' }]}
        title={`Welcome back, ${user?.display_name || 'there'}`}
        subtitle={`${org.name} · Hiring dashboard and active pipeline overview`}
        actions={
          <>
            {orgState.orgs.length > 1 && (
              <select
                aria-label="Switch organization"
                value={org.id}
                onChange={(e) => router.push(`${pathname}?org_id=${encodeURIComponent(e.target.value)}`)}
                className="fm-input"
                style={{ width: 'auto', minHeight: 44 }}
              >
                {orgState.orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            )}
            {canWrite && (
              <Link href={href('/employer/talent')} className="fm-btn fm-btn--ghost">
                <Icon name="team" size={16} />
                Source Talent
              </Link>
            )}
            {canWrite && (
              <Link
                href={href('/employer/jobs/new')}
                className="fm-btn fm-btn--primary"
                style={{ backgroundColor: 'var(--fm-green)', color: '#fff' }}
              >
                <Icon name="hiring" size={16} />
                Create Job Post
              </Link>
            )}
          </>
        }
      />

      {dashState.error && (
        <Banner
          action={
            <Button variant="sm" onClick={() => setDashRetry((n) => n + 1)}>
              Retry
            </Button>
          }
        >
          <strong>Could not load hiring dashboard.</strong> {dashState.error}
        </Banner>
      )}

      {data && (
        <>
          {/* Hero Row (2:1) */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
            <Card variant="hero" style={{ flex: '2 1 380px', minWidth: 0 }}>
              <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 16, height: '100%' }}>
                <div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <Avatar name={org.name} size={40} />
                      <div>
                        <span className="fm-eyebrow" style={{ display: 'block' }}>
                          {org.name}
                        </span>
                        {org.verified_at && (
                          <Badge variant="soft" style={{ marginTop: 4 }}>
                            <Icon name="done" size={12} />
                            Verified Employer
                          </Badge>
                        )}
                      </div>
                    </div>
                    <Badge variant={totalUnreviewed > 0 ? 'warn' : 'soft'}>
                      {totalUnreviewed > 0 ? `${totalUnreviewed} unreviewed` : 'Pipeline up to date'}
                    </Badge>
                  </div>

                  <div className="fm-hero-stat" style={{ marginTop: 14 }}>
                    {data.kpis.open_jobs} {data.kpis.open_jobs === 1 ? 'Open Role' : 'Open Roles'}
                  </div>
                  <p style={{ margin: '6px 0 0', fontSize: 14, color: 'rgba(246, 241, 231, 0.85)', maxWidth: 540 }}>
                    {topAttention
                      ? `Next up: ${topAttention.title} has ${topAttention.unreviewed_applicants} unreviewed ${topAttention.unreviewed_applicants === 1 ? 'applicant' : 'applicants'} waiting.`
                      : `${data.kpis.total_applicants} total applicants across your active hiring pipeline.`}
                  </p>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                  {topAttention ? (
                    <Link
                      href={href(`/employer/jobs/${topAttention.job_id}`)}
                      className="fm-btn fm-btn--light"
                      style={{ color: 'var(--fm-green-deep)' }}
                    >
                      <Icon name="hiring" size={16} />
                      Review {topAttention.title}
                    </Link>
                  ) : canWrite ? (
                    <Link
                      href={href('/employer/jobs/new')}
                      className="fm-btn fm-btn--light"
                      style={{ color: 'var(--fm-green-deep)' }}
                    >
                      <Icon name="hiring" size={16} />
                      Create Job Post
                    </Link>
                  ) : null}
                  <Link
                    href={href('/employer/hiring')}
                    className="fm-btn fm-btn--ghost"
                    style={{
                      background: 'transparent',
                      color: 'var(--fm-cream)',
                      borderColor: 'rgba(246, 241, 231, 0.28)',
                    }}
                  >
                    View All Jobs
                  </Link>
                </div>
              </div>
            </Card>

            <Card style={{ flex: '1 1 280px', minWidth: 0 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12, height: '100%' }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <h2 className="fm-card-title" style={{ margin: 0 }}>
                    Requires Your Attention
                  </h2>
                  {data.attention.length > 0 && (
                    <Badge variant="warn">{data.attention.length}</Badge>
                  )}
                </div>

                {data.attention.length === 0 ? (
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)', lineHeight: 1.5 }}>
                    No unreviewed applicants in your active jobs right now.
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {data.attention.slice(0, 4).map((item) => (
                      <Link
                        key={item.job_id}
                        href={href(`/employer/jobs/${item.job_id}`)}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                          padding: '10px 12px',
                          borderRadius: 'var(--fm-r-sm)',
                          border: '1px solid var(--fm-border)',
                          textDecoration: 'none',
                          color: 'var(--fm-ink)',
                        }}
                      >
                        <span style={{ fontSize: 13, fontWeight: 600, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {item.title}
                        </span>
                        <Badge variant="warn">{item.unreviewed_applicants} new</Badge>
                      </Link>
                    ))}
                  </div>
                )}
              </div>
            </Card>
          </div>

          {/* 4 KPI Stat Cards */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
            <StatCard
              className="fm-stat-flex"
              label="Open Jobs"
              value={data.kpis.open_jobs}
              icon="hiring"
              actionLabel="View all jobs"
              actionHref={href('/employer/hiring')}
            />
            <StatCard
              className="fm-stat-flex"
              label="Total Applicants"
              value={data.kpis.total_applicants}
              icon="candidates"
              actionLabel="View candidates"
              actionHref="/employer/candidates"
            />
            <StatCard
              className="fm-stat-flex"
              label="Hires"
              value={data.kpis.hires}
              icon="hires"
              actionLabel="View hires"
              actionHref="/employer/hires"
            />
            <StatCard
              className="fm-stat-flex"
              label="Avg. Time to Hire"
              value={
                data.kpis.avg_time_to_hire_days != null
                  ? `${data.kpis.avg_time_to_hire_days} days`
                  : null
              }
              icon="runway"
              hint="From opening to accepted offer"
            />
          </div>

          {/* Content Row (1.5:1) */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
            <Card style={{ flex: '1.5 1 360px', minWidth: 0 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <h2 className="fm-section-title" style={{ margin: 0 }}>
                    Active Job Listings
                  </h2>
                  <Link href={href('/employer/hiring')} className="fm-link" style={{ fontSize: 13 }}>
                    View all jobs
                  </Link>
                </div>

                {data.jobs.length === 0 ? (
                  <EmptyState
                    icon="hiring"
                    title="No active job listings"
                    description="Publish a role to start receiving applications and tracking candidates in your pipeline."
                    actionLabel={canWrite ? 'Create Job Post' : 'Open Hiring'}
                    actionHref={href(canWrite ? '/employer/jobs/new' : '/employer/hiring')}
                  />
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                    {data.jobs.slice(0, 5).map((job) => (
                      <div
                        key={job.job_id}
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 12,
                          padding: 14,
                          borderRadius: 'var(--fm-r-sm)',
                          border: '1px solid var(--fm-border)',
                        }}
                      >
                        <div style={{ minWidth: 0, flex: '1 1 220px' }}>
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                            <Link
                              href={href(`/employer/jobs/${job.job_id}`)}
                              style={{ fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)', textDecoration: 'none' }}
                            >
                              {job.title}
                            </Link>
                            <Badge variant={job.status === 'open' ? 'soft' : 'neutral'}>
                              {job.status === 'open' ? 'Active' : job.status}
                            </Badge>
                          </div>
                          <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                            {job.applicants} {job.applicants === 1 ? 'candidate' : 'candidates'} in pipeline · {job.hires} {job.hires === 1 ? 'hire' : 'hires'}
                          </p>
                        </div>

                        <Link href={href(`/employer/jobs/${job.job_id}`)} className="fm-btn fm-btn--sm">
                          Pipeline
                          <Icon name="chevronRight" size={14} />
                        </Link>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </Card>

            <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
              <Card>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <h2 className="fm-card-title" style={{ margin: 0 }}>
                      Recent Activity
                    </h2>
                    <Link href="/employer/activity" className="fm-link" style={{ fontSize: 13 }}>
                      Activity Log
                    </Link>
                  </div>

                  {data.recent_activity.length === 0 ? (
                    <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                      Recent hiring activity will appear here as candidates apply and move through stages.
                    </p>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {data.recent_activity.slice(0, 5).map((act, idx) => (
                        <div
                          key={`${act.created_at}-${idx}`}
                          style={{
                            display: 'flex',
                            alignItems: 'flex-start',
                            justifyContent: 'space-between',
                            gap: 10,
                            paddingBottom: 10,
                            borderBottom:
                              idx < Math.min(data.recent_activity.length, 5) - 1
                                ? '1px solid var(--fm-border)'
                                : 'none',
                          }}
                        >
                          <div style={{ minWidth: 0, flex: 1 }}>
                            <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-ink)', lineHeight: 1.4 }}>
                              {act.summary}
                            </p>
                            {act.actor_name && (
                              <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                                {act.actor_name}
                              </span>
                            )}
                          </div>
                          <span style={{ fontSize: 12, color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                            {formatShortDate(act.created_at)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </Card>

              <Card variant="soft">
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Icon name="trust" size={18} />
                    <h2 className="fm-card-title" style={{ margin: 0 }}>
                      Hiring Standards & Workflows
                    </h2>
                  </div>
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)', lineHeight: 1.5 }}>
                    Review verified employer compliance guidelines, or jump to interviews and offers.
                  </p>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, paddingTop: 4 }}>
                    <Link href="/employer/interviews" className="fm-btn fm-btn--sm">
                      <Icon name="calendar" size={14} />
                      Interviews
                    </Link>
                    <Link href="/employer/offers" className="fm-btn fm-btn--sm">
                      <Icon name="offers" size={14} />
                      Offers
                    </Link>
                    <Link href="/employer/trust" className="fm-btn fm-btn--sm">
                      <Icon name="trust" size={14} />
                      Trust & Safety
                    </Link>
                  </div>
                </div>
              </Card>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

export default function EmployerDashboardPage() {
  return (
    <ToastProvider>
      <AppShell role="employer">
        <Suspense fallback={<EmployerDashboardSkeletonContent />}>
          <EmployerDashboardContent />
        </Suspense>
      </AppShell>
    </ToastProvider>
  );
}
