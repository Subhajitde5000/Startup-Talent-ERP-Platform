'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  ProgressBar,
  StatCard,
  Tabs,
  ToastProvider,
} from '@/components/ui/index';
import { api, ApiError, type OrganizationRead, type UserMeRead } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { jobError } from '@/components/employer-jobs-workspace';
import { useCareerResource } from '@/components/career-data';
import { EmployerAnalyticsSkeletonContent } from './loading';

type AnalyticsData = Awaited<ReturnType<typeof api.hiringInsights.analytics>>;
type AuthUser = UserMeRead & {
  organizations?: Array<{ type?: string; membership_type?: string }>;
};

function EmployerAnalyticsInner({
  org,
  orgs,
  onSwitchOrg,
}: {
  org: OrganizationRead;
  orgs: OrganizationRead[];
  onSwitchOrg: (orgId: string) => void;
}) {
  const [activeTab, setActiveTab] = useState('Overview');
  const resource = useCareerResource(`hiring-analytics:${org.id}`, (signal: AbortSignal) =>
    api.hiringInsights.analytics(org.id, signal),
  );

  if (resource.loading) {
    return <EmployerAnalyticsSkeletonContent />;
  }

  if (resource.error || !resource.data) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[{ label: 'Employer', href: '/employer/dashboard' }, { label: 'Analytics' }]}
          title="Hiring Analytics & Insights"
          subtitle={`${org.name} · Current hiring stage distribution and time-to-hire velocity.`}
        />
        <Banner
          action={
            <Button variant="sm" onClick={resource.reload}>
              Retry
            </Button>
          }
        >
          <strong>Could not load analytics.</strong>{' '}
          {resource.error instanceof ApiError ? resource.error.message : 'Could not load analytics.'}
        </Banner>
      </div>
    );
  }

  const data: AnalyticsData = resource.data;
  const funnelStages = data.funnel.map((f) => ({
    ...f,
    pct: data.total_applicants ? Math.round((f.count * 100) / data.total_applicants) : 0,
  }));
  const speedByJob = data.by_job.map((j) => ({
    job: j.title,
    applicants: j.applicants,
    days: j.avg_time_to_hire_days,
    status: j.status,
  }));

  return (
    <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Employer', href: '/employer/dashboard' },
          { label: 'Analytics' },
        ]}
        title="Hiring Analytics & Insights"
        subtitle={`${org.name} · Current hiring stage distribution and time-to-hire velocity.`}
        actions={
          orgs.length > 1 ? (
            <select
              aria-label="Switch organization"
              value={org.id}
              onChange={(e) => onSwitchOrg(e.target.value)}
              className="fm-input"
              style={{ width: 'auto', minHeight: 44 }}
            >
              {orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          ) : undefined
        }
      />

      {/* 4 KPI Stat Cards */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <StatCard
          className="fm-stat-flex"
          label="Applicants"
          value={data.total_applicants}
          icon="candidates"
          hint="Across all roles"
        />
        <StatCard
          className="fm-stat-flex"
          label="Hires"
          value={data.hires}
          icon="hires"
          hint="Accepted & onboarded"
        />
        <StatCard
          className="fm-stat-flex"
          label="Avg Time to First Interview"
          value={
            data.avg_time_to_first_interview_days == null
              ? null
              : `${data.avg_time_to_first_interview_days} days`
          }
          icon="calendar"
          hint="From application to first interview"
        />
        <StatCard
          className="fm-stat-flex"
          label="Avg Time to Hire"
          value={data.avg_time_to_hire_days == null ? null : `${data.avg_time_to_hire_days} days`}
          icon="runway"
          hint="From opening to hire"
        />
      </div>

      {/* Tabs */}
      <Tabs
        value={activeTab}
        onValueChange={setActiveTab}
        items={[
          {
            value: 'Overview',
            label: 'Overview',
            content: (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginTop: 12 }}>
                <div style={{ flex: '1.5 1 400px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <Card>
                    <h2 className="fm-card-title" style={{ margin: '0 0 6px' }}>
                      Recruiting Pipeline Health
                    </h2>
                    <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--fm-muted)' }}>
                      Current application stage distribution across all jobs; percentages are shares of total applicants.
                    </p>
                    {funnelStages.length === 0 ? (
                      <EmptyState
                        icon="analytics"
                        title="No pipeline data yet"
                        description="Stage distribution appears once candidates apply to your job postings."
                        actionLabel="View Hiring Overview"
                        actionHref="/employer/hiring"
                      />
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                        {funnelStages.map((st) => (
                          <div key={st.stage} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                              <strong style={{ color: 'var(--fm-ink)' }}>{st.stage}</strong>
                              <span style={{ color: 'var(--fm-muted)' }}>
                                {st.count} candidates ({st.pct}%)
                              </span>
                            </div>
                            <ProgressBar value={st.pct} label={st.stage} />
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>

                  <Card>
                    <h2 className="fm-card-title" style={{ margin: '0 0 12px' }}>
                      Velocity by Position
                    </h2>
                    {speedByJob.length === 0 ? (
                      <EmptyState
                        icon="hiring"
                        title="No job velocity data yet"
                        description="Publish roles and review candidates to see per-position hiring velocity."
                        actionLabel="View Hiring Overview"
                        actionHref="/employer/hiring"
                      />
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column' }}>
                        {speedByJob.map((item, idx) => (
                          <div
                            key={`${item.job}-${idx}`}
                            style={{
                              display: 'flex',
                              flexWrap: 'wrap',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 10,
                              padding: '12px 0',
                              borderTop: idx === 0 ? '1px solid var(--fm-border)' : 'none',
                              borderBottom: '1px solid var(--fm-border)',
                              fontSize: 13,
                            }}
                          >
                            <div style={{ minWidth: 0, flex: '1 1 200px' }}>
                              <strong style={{ color: 'var(--fm-ink)' }}>{item.job}</strong>
                              <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                                {item.applicants} applicants ·{' '}
                                {item.days == null ? 'Avg time to hire: —' : `${item.days} days avg`}
                              </div>
                            </div>
                            <Badge variant={item.status === 'open' ? 'soft' : 'neutral'}>{item.status}</Badge>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                </div>

                <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <Card>
                    <h2 className="fm-card-title" style={{ margin: '0 0 8px' }}>
                      AI Velocity Insights
                    </h2>
                    <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)', lineHeight: 1.5 }}>
                      Automated velocity recommendations are not available yet.
                    </p>
                  </Card>

                  <Card variant="soft">
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 13, color: 'var(--fm-muted)' }}>
                      <Icon name="trust" size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                      <div>
                        <p style={{ margin: 0, lineHeight: 1.5 }}>
                          Analytics aggregate anonymized stage counts in accordance with Forma fair-hiring standards.
                        </p>
                        <Link href="/employer/trust" className="fm-link" style={{ display: 'inline-block', marginTop: 6, fontSize: 13 }}>
                          Trust & Safety Guidelines
                        </Link>
                      </div>
                    </div>
                  </Card>
                </div>
              </div>
            ),
          },
          {
            value: 'Funnel',
            label: 'Funnel',
            content: (
              <Card style={{ marginTop: 12 }}>
                <h2 className="fm-card-title" style={{ margin: '0 0 6px' }}>
                  Stage-by-Stage Funnel Distribution
                </h2>
                <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--fm-muted)' }}>
                  Current stage distribution across your active pipeline.
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
                  {funnelStages.map((f) => (
                    <StatCard
                      key={f.stage}
                      className="fm-stat-flex"
                      label={f.stage}
                      value={f.count}
                      icon="pipeline"
                      hint={`${f.pct}% of applicants`}
                    />
                  ))}
                </div>
              </Card>
            ),
          },
          {
            value: 'Speed',
            label: 'Speed',
            content: (
              <Card style={{ marginTop: 12 }}>
                <h2 className="fm-card-title" style={{ margin: '0 0 10px' }}>
                  Hiring Speed & Response Latency
                </h2>
                <p style={{ margin: 0, fontSize: 14, color: 'var(--fm-muted)', lineHeight: 1.6 }}>
                  Average time to first interview:{' '}
                  <strong style={{ color: 'var(--fm-ink)' }}>
                    {data.avg_time_to_first_interview_days == null
                      ? 'Not enough data'
                      : `${data.avg_time_to_first_interview_days} days`}
                  </strong>
                  . Average time to hire:{' '}
                  <strong style={{ color: 'var(--fm-ink)' }}>
                    {data.avg_time_to_hire_days == null ? 'Not enough data' : `${data.avg_time_to_hire_days} days`}
                  </strong>
                  .
                </p>
              </Card>
            ),
          },
          {
            value: 'Sources',
            label: 'Sources',
            content: (
              <Card style={{ marginTop: 12 }}>
                <EmptyState
                  icon="analytics"
                  title="Source analytics are not available yet"
                  description="Channel attribution will appear here once source tracking is enabled."
                  actionLabel="Back to Overview"
                  onAction={() => setActiveTab('Overview')}
                />
              </Card>
            ),
          },
          {
            value: 'Offers',
            label: 'Offers',
            content: (
              <Card style={{ marginTop: 12 }}>
                <EmptyState
                  icon="offers"
                  title="Offer outcome analytics are not available yet"
                  description="View live offer acceptance rates and pending offers in the Offers Hub."
                  actionLabel="Open Offers Hub"
                  actionHref="/employer/offers"
                />
              </Card>
            ),
          },
        ]}
      />
    </div>
  );
}

function EmployerAnalyticsContent() {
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
          setOrgState({
            loading: false,
            orgs: orgs.filter(
              (o) => (o.type === 'employer' || o.type === 'startup') && o.status === 'active',
            ),
            error: '',
          });
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setOrgState({ loading: false, orgs: [], error: jobError(err) });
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

  if (authLoading || orgState.loading) {
    return <EmployerAnalyticsSkeletonContent />;
  }

  if (orgState.error) {
    return (
      <Banner
        action={
          <Button variant="sm" onClick={() => setOrgRetry((n) => n + 1)}>
            Retry
          </Button>
        }
      >
        <strong>Could not load your organizations.</strong> {orgState.error}
      </Banner>
    );
  }

  if (!orgState.orgs.length) {
    return (
      <Card variant="lg">
        <EmptyState
          icon="analytics"
          title="No active employer organization"
          description="Create or activate an employer organization before viewing analytics."
          actionLabel="View Organization Profile"
          actionHref="/employer/profile"
        />
      </Card>
    );
  }

  if (!org) {
    return (
      <Card variant="lg">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 420 }}>
          <label htmlFor="analytics-org-select" style={{ fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)' }}>
            Organization
          </label>
          <select
            id="analytics-org-select"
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
        </div>
      </Card>
    );
  }

  return (
    <EmployerAnalyticsInner
      key={org.id}
      org={org}
      orgs={orgState.orgs}
      onSwitchOrg={(id) => router.push(`${pathname}?org_id=${encodeURIComponent(id)}`)}
    />
  );
}

export default function EmployerAnalyticsPage() {
  return (
    <ToastProvider>
      <AppShell role="employer">
        <Suspense fallback={<EmployerAnalyticsSkeletonContent />}>
          <EmployerAnalyticsContent />
        </Suspense>
      </AppShell>
    </ToastProvider>
  );
}
