'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  SearchPill,
  SkeletonRow,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, ApiError, type OrganizationRead, type UserMeRead } from '@/lib/api/client';
import type { components } from '@/lib/api/schema';
import { useAuth } from '@/lib/auth-context';
import { jobError, jobLabel, jobSalary } from '@/components/employer-jobs-workspace';
import { formatDate, formatMoney } from '@/lib/mentorship-labels';
import { EmployerHiringSkeletonContent } from './loading';

type JobPage = components['schemas']['JobPage'];
type JobSummary = components['schemas']['JobSummary'];
type HiringRequestPage = components['schemas']['HiringRequestPage'];
type HiringRequestRead = components['schemas']['HiringRequestRead'];
type AuthUser = UserMeRead & {
  organizations?: Array<{ type?: string; membership_type?: string }>;
};

const REQUEST_STATUS: Record<string, string> = {
  draft: 'Draft',
  pending: 'Pending approval',
  approved: 'Approved',
  rejected: 'Rejected',
  fulfilled: 'Fulfilled',
  cancelled: 'Cancelled',
};

const URGENCY: Record<string, string> = {
  low: 'Low',
  normal: 'Medium',
  high: 'High',
  urgent: 'Urgent',
};

const REQUEST_FILTERS = [
  { value: '', label: 'All' },
  { value: 'draft', label: 'Draft' },
  { value: 'pending', label: 'Pending' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'fulfilled', label: 'Fulfilled' },
  { value: 'cancelled', label: 'Cancelled' },
];

const JOB_STATUS_FILTERS = [
  { value: '', label: 'All' },
  { value: 'open', label: 'Active' },
  { value: 'draft', label: 'Draft' },
  { value: 'paused', label: 'Paused' },
  { value: 'closed', label: 'Closed' },
];

function statusBadgeVariant(status: string): 'soft' | 'warn' | 'neutral' {
  if (status === 'open' || status === 'approved' || status === 'fulfilled') return 'soft';
  if (status === 'pending' || status === 'paused' || status === 'rejected') return 'warn';
  return 'neutral';
}

function requestActionError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 404) return 'This request is no longer available.';
    return error.message;
  }
  return 'Could not connect. Please try again.';
}

function HiringRequestsSection({
  org,
  user,
  canWrite,
  href,
}: {
  org: OrganizationRead;
  user: AuthUser | null;
  canWrite: boolean;
  href: (path: string) => string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [status, setStatus] = useState('');
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{
    loading: boolean;
    page: HiringRequestPage | null;
    error: string;
  }>({ loading: true, page: null, error: '' });
  const [busyId, setBusyId] = useState('');
  const [actionError, setActionError] = useState('');
  const limit = 10;

  useEffect(() => {
    const controller = new AbortController();
    setState({ loading: true, page: null, error: '' });
    api.hiringRequests
      .list(
        org.id,
        {
          status: (status || undefined) as NonNullable<Parameters<typeof api.hiringRequests.list>[1]>['status'],
          limit,
          offset,
        },
        controller.signal,
      )
      .then((page) => {
        if (!controller.signal.aborted) setState({ loading: false, page, error: '' });
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setState({ loading: false, page: null, error: requestActionError(err) });
        }
      });
    return () => controller.abort();
  }, [org.id, status, offset, revision]);

  const act = async <T,>(request: HiringRequestRead, run: () => Promise<T>, after?: (res: T) => void) => {
    setBusyId(request.id);
    setActionError('');
    try {
      const result = await run();
      if (after) after(result);
      else {
        toast({ title: 'Hiring request updated.' });
        setRevision((n) => n + 1);
      }
    } catch (err) {
      const msg = requestActionError(err);
      setActionError(msg);
      toast({ title: msg, variant: 'warn' });
      setRevision((n) => n + 1);
    } finally {
      setBusyId('');
    }
  };

  const canDecide = (r: HiringRequestRead) =>
    r.status === 'pending' && (r.approver_id ? r.approver_id === user?.id : canWrite);
  const canCancel = (r: HiringRequestRead) =>
    ['draft', 'pending'].includes(r.status) && (canWrite || r.requested_by === user?.id);

  return (
    <Card>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <h2 className="fm-section-title" style={{ margin: 0 }}>
              Hiring Requests
            </h2>
            <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
              Internal headcount requests awaiting approval or conversion into a job.
            </p>
          </div>
          <FilterChips
            options={REQUEST_FILTERS}
            value={status}
            onChange={(val) => {
              setStatus(val);
              setOffset(0);
            }}
            ariaLabel="Filter hiring requests"
          />
        </div>

        {actionError && (
          <Banner>
            <strong>Action failed.</strong> {actionError}
          </Banner>
        )}

        {state.loading && (
          <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <SkeletonRow />
            <SkeletonRow />
          </div>
        )}

        {!state.loading && state.error && (
          <Banner
            action={
              <Button variant="sm" onClick={() => setRevision((n) => n + 1)}>
                Retry
              </Button>
            }
          >
            <strong>Could not load hiring requests.</strong> {state.error}
          </Banner>
        )}

        {!state.loading && !state.error && state.page && (
          <>
            {state.page.items.length === 0 ? (
              <EmptyState
                icon="requests"
                title={status ? 'No hiring requests with this status' : 'No hiring requests yet'}
                description={
                  status
                    ? 'Try another status filter or create a new hiring request.'
                    : 'Use “New Hiring Request” to propose a role for approval.'
                }
                actionLabel={status ? 'Show all requests' : 'New Hiring Request'}
                onAction={status ? () => { setStatus(''); setOffset(0); } : undefined}
                actionHref={status ? undefined : href('/employer/requests/new')}
              />
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column' }}>
                {state.page.items.map((r, idx) => {
                  const busy = busyId === r.id;
                  return (
                    <div
                      key={r.id}
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        padding: '14px 0',
                        borderTop: idx === 0 ? '1px solid var(--fm-border)' : 'none',
                        borderBottom: '1px solid var(--fm-border)',
                      }}
                    >
                      <div style={{ minWidth: 0, flex: '1 1 260px' }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                          <span style={{ fontSize: 15, fontWeight: 600, color: 'var(--fm-ink)' }}>
                            {r.role_title}
                          </span>
                          <Badge variant={statusBadgeVariant(r.status)}>
                            {REQUEST_STATUS[r.status] || r.status}
                          </Badge>
                          <Badge variant="neutral">
                            {URGENCY[r.urgency] || jobLabel(r.urgency)}
                          </Badge>
                        </div>

                        <div style={{ marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 12, color: 'var(--fm-muted)' }}>
                          <span>
                            {jobLabel(r.department)} · {jobLabel(r.employment_type)} · {jobLabel(r.work_mode)}
                          </span>
                          <span>· Headcount: {r.headcount}</span>
                          <span>
                            · Budget: {r.budget_amount != null ? `Up to ${formatMoney(r.budget_amount, r.currency)}` : 'Not set'}
                          </span>
                          <span>· Target: {formatDate(r.target_start) || 'Not set'}</span>
                          <span>· Requested by: {r.requested_by_name || '—'}</span>
                          <span>· Approver: {r.approver_name || 'Any owner or admin'}</span>
                        </div>
                      </div>

                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                        {r.status === 'draft' && (
                          <Button
                            variant="primary"
                            loading={busy}
                            onClick={() => act(r, () => api.hiringRequests.patch(r.id, { status: 'pending' }))}
                          >
                            Submit
                          </Button>
                        )}
                        {canDecide(r) && (
                          <Button
                            variant="primary"
                            loading={busy}
                            onClick={() => act(r, () => api.hiringRequests.approve(r.id))}
                          >
                            Approve
                          </Button>
                        )}
                        {canDecide(r) && (
                          <Button
                            variant="sm"
                            disabled={busy}
                            onClick={() => act(r, () => api.hiringRequests.reject(r.id))}
                          >
                            Reject
                          </Button>
                        )}
                        {r.status === 'approved' && canWrite && (
                          <Button
                            variant="primary"
                            loading={busy}
                            onClick={() =>
                              act(
                                r,
                                () => api.hiringRequests.convert(r.id),
                                (job) => router.push(href(`/employer/jobs/${job.id}/edit`)),
                              )
                            }
                          >
                            Convert to job
                          </Button>
                        )}
                        {r.job_id && (
                          <Link href={href(`/employer/jobs/${r.job_id}`)} className="fm-btn fm-btn--sm">
                            View Job
                          </Link>
                        )}
                        {canCancel(r) && (
                          <Button
                            variant="sm"
                            disabled={busy}
                            onClick={() => act(r, () => api.hiringRequests.patch(r.id, { status: 'cancelled' }))}
                          >
                            Cancel
                          </Button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {state.page.total > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, fontSize: 13, color: 'var(--fm-muted)' }}>
                <span>
                  {offset + 1}–{offset + state.page.items.length} of {state.page.total}
                </span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Button
                    variant="sm"
                    disabled={!offset}
                    onClick={() => setOffset((n) => Math.max(0, n - limit))}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="sm"
                    disabled={!state.page.has_more}
                    onClick={() => setOffset((n) => n + limit)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </Card>
  );
}

function HiringOverviewContent() {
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
    Boolean(
      user?.organizations?.some((o) =>
        ['employer'].includes(String(o.type || o.membership_type || '')),
      ),
    );

  const [orgState, setOrgState] = useState<{
    loading: boolean;
    orgs: OrganizationRead[];
    error: string;
  }>({ loading: true, orgs: [], error: '' });
  const [orgRetry, setOrgRetry] = useState(0);

  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [revision, setRevision] = useState(0);
  const [jobsState, setJobsState] = useState<{
    loading: boolean;
    page: JobPage | null;
    error: string;
  }>({ loading: true, page: null, error: '' });
  const [summary, setSummary] = useState<JobSummary | null>(null);
  const [summaryError, setSummaryError] = useState('');
  const limit = 20;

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
            orgs: orgs.filter((o) => o.type === 'employer' && o.status === 'active'),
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

  const href = useCallback(
    (path: string) =>
      org ? `${path}${path.includes('?') ? '&' : '?'}org_id=${encodeURIComponent(org.id)}` : path,
    [org],
  );

  const canWrite = Boolean(org && ['owner', 'admin'].includes(org.my_role ?? ''));

  useEffect(() => {
    if (search.trim() === query) return;
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setOffset(0);
    }, 250);
    return () => clearTimeout(timer);
  }, [search, query]);

  useEffect(() => {
    if (!org) return;
    const controller = new AbortController();
    setJobsState({ loading: true, page: null, error: '' });
    api.jobs
      .list(
        org.id,
        {
          status: (status || undefined) as NonNullable<Parameters<typeof api.jobs.list>[1]>['status'],
          q: query || undefined,
          limit,
          offset,
        },
        controller.signal,
      )
      .then((page) => {
        if (!controller.signal.aborted) setJobsState({ loading: false, page, error: '' });
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setJobsState({ loading: false, page: null, error: jobError(err) });
        }
      });
    return () => controller.abort();
  }, [org, status, query, offset, revision]);

  useEffect(() => {
    if (!org) return;
    const controller = new AbortController();
    setSummary(null);
    setSummaryError('');
    api.jobs
      .summary(org.id, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setSummary(value);
      })
      .catch((err) => {
        if (!controller.signal.aborted) setSummaryError(jobError(err));
      });
    return () => controller.abort();
  }, [org, revision]);

  if (authLoading || orgState.loading) {
    return <EmployerHiringSkeletonContent />;
  }

  if (orgState.error) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[{ label: 'Employer', href: '/employer/dashboard' }, { label: 'Hiring Overview' }]}
          title="Hiring Overview & Job Postings"
          subtitle="Manage your organization’s job postings and internal hiring requests."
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
          breadcrumbs={[{ label: 'Employer', href: '/employer/dashboard' }, { label: 'Hiring Overview' }]}
          title="Hiring Overview & Job Postings"
          subtitle="Manage your organization’s job postings and internal hiring requests."
        />
        <Card variant="lg">
          <EmptyState
            icon="hiring"
            title="No active employer organization"
            description="Create or activate an employer organization profile before posting jobs."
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
          breadcrumbs={[{ label: 'Employer', href: '/employer/dashboard' }, { label: 'Hiring Overview' }]}
          title="Hiring Overview & Job Postings"
          subtitle="Select an organization to manage its job postings."
        />
        <Card variant="lg">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 420 }}>
            <label htmlFor="hiring-org-select" style={{ fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)' }}>
              Organization
            </label>
            <select
              id="hiring-org-select"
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
      </div>
    );
  }

  return (
    <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Employer', href: '/employer/dashboard' },
          { label: 'Hiring Overview' },
        ]}
        title="Hiring Overview & Job Postings"
        subtitle={`${org.name} · Manage your organization’s job postings and hiring requests.`}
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
            <Link href={href('/employer/candidates')} className="fm-btn fm-btn--ghost">
              <Icon name="candidates" size={16} />
              Candidates Workbench
            </Link>
            {org.my_role !== 'viewer' && (
              <Link href={href('/employer/requests/new')} className="fm-btn fm-btn--ghost">
                <Icon name="requests" size={16} />
                New Hiring Request
              </Link>
            )}
            {canWrite && (
              <Link href={href('/employer/jobs/new')} className="fm-btn fm-btn--primary" style={{ color: '#fff' }}>
                <Icon name="add" size={16} />
                Create Job Post
              </Link>
            )}
          </>
        }
      />

      {!canWrite && (
        <Banner>
          Read-only access. Only an owner or admin can create or change jobs.
        </Banner>
      )}

      {summaryError && (
        <Banner
          action={
            <Button variant="sm" onClick={() => setRevision((n) => n + 1)}>
              Retry
            </Button>
          }
        >
          <strong>Job counts unavailable.</strong> {summaryError}
        </Banner>
      )}

      {/* 4 Stat Cards from real api.jobs.summary */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <StatCard
          className="fm-stat-flex"
          label="Active Openings"
          value={summary ? summary.by_status.open : null}
          icon="hiring"
          hint={summary ? `${summary.total} job posts in total` : 'Loading counts…'}
        />
        <StatCard
          className="fm-stat-flex"
          label="Drafts"
          value={summary ? summary.by_status.draft : null}
          icon="edit"
          hint="Unpublished job drafts"
        />
        <StatCard
          className="fm-stat-flex"
          label="Paused"
          value={summary ? summary.by_status.paused : null}
          icon="runway"
          hint="Temporarily paused roles"
        />
        <StatCard
          className="fm-stat-flex"
          label="Closed"
          value={summary ? summary.by_status.closed : null}
          icon="done"
          hint="Completed or archived roles"
        />
      </div>

      {/* Job Postings Card */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <SearchPill
              label="Search job openings"
              placeholder="Search by job title..."
              maxLength={100}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ flex: '1 1 240px', maxWidth: 360 }}
            />
            <FilterChips
              options={JOB_STATUS_FILTERS}
              value={status}
              onChange={(val) => {
                setStatus(val);
                setOffset(0);
              }}
              ariaLabel="Filter jobs by status"
            />
          </div>

          {jobsState.loading && (
            <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
            </div>
          )}

          {!jobsState.loading && jobsState.error && (
            <Banner
              action={
                <Button variant="sm" onClick={() => setRevision((n) => n + 1)}>
                  Retry
                </Button>
              }
            >
              <strong>Could not load jobs.</strong> {jobsState.error}
            </Banner>
          )}

          {!jobsState.loading && !jobsState.error && jobsState.page && (
            <>
              {jobsState.page.items.length === 0 ? (
                <EmptyState
                  icon="hiring"
                  title={query || status ? 'No matching job listings' : 'No jobs yet'}
                  description={
                    query || status
                      ? 'No job listings match your current search or status filter.'
                      : 'An owner or admin can create the first job draft.'
                  }
                  actionLabel={query || status ? 'Clear filters' : canWrite ? 'Create Job Post' : 'Open Candidates'}
                  onAction={
                    query || status
                      ? () => {
                          setSearch('');
                          setQuery('');
                          setStatus('');
                          setOffset(0);
                        }
                      : undefined
                  }
                  actionHref={
                    query || status
                      ? undefined
                      : href(canWrite ? '/employer/jobs/new' : '/employer/candidates')
                  }
                />
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column' }}>
                  {jobsState.page.items.map((job, idx) => (
                    <div
                      key={job.id}
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        padding: '14px 0',
                        borderTop: idx === 0 ? '1px solid var(--fm-border)' : 'none',
                        borderBottom: '1px solid var(--fm-border)',
                      }}
                    >
                      <div style={{ minWidth: 0, flex: '1 1 260px' }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                          <Link
                            href={href(`/employer/jobs/${job.id}`)}
                            style={{ fontSize: 15, fontWeight: 600, color: 'var(--fm-ink)', textDecoration: 'none' }}
                          >
                            {job.title}
                          </Link>
                          <Badge variant={statusBadgeVariant(job.status)}>{jobLabel(job.status)}</Badge>
                        </div>

                        <div style={{ marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 12, color: 'var(--fm-muted)' }}>
                          <span>{jobLabel(job.department)}</span>
                          <span>· {job.location || 'Location not specified'} ({jobLabel(job.work_mode)})</span>
                          <span>· {jobSalary(job)}</span>
                          <span>
                            · {job.posted_at ? `Posted ${new Date(job.posted_at).toLocaleDateString()}` : 'Not published'}
                          </span>
                        </div>
                      </div>

                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                        <Link href={href(`/employer/jobs/${job.id}`)} className="fm-btn fm-btn--primary" style={{ color: '#fff' }}>
                          View Job
                        </Link>
                        {canWrite && (
                          <Link href={href(`/employer/jobs/${job.id}/edit`)} className="fm-btn fm-btn--sm">
                            Edit
                          </Link>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {jobsState.page.total > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, fontSize: 13, color: 'var(--fm-muted)' }}>
                  <span>
                    {offset + 1}–{offset + jobsState.page.items.length} of {jobsState.page.total}
                  </span>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <Button
                      variant="sm"
                      disabled={!offset}
                      onClick={() => setOffset((n) => Math.max(0, n - limit))}
                    >
                      Previous
                    </Button>
                    <Button
                      variant="sm"
                      disabled={!jobsState.page.has_more}
                      onClick={() => setOffset((n) => n + limit)}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </Card>

      {org.my_role === 'viewer' ? (
        <Banner>Hiring requests are not available to viewers.</Banner>
      ) : (
        <HiringRequestsSection org={org} user={user} canWrite={canWrite} href={href} />
      )}
    </div>
  );
}

export default function HiringOverviewPage() {
  return (
    <ToastProvider>
      <AppShell role="employer">
        <Suspense fallback={<EmployerHiringSkeletonContent />}>
          <HiringOverviewContent />
        </Suspense>
      </AppShell>
    </ToastProvider>
  );
}
