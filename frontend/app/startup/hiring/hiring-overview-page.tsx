'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { api } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import {
  DEPARTMENT_OPTIONS,
  EMPLOYMENT_TYPE_OPTIONS,
  JOB_STATUS_LABELS,
  WORK_MODE_OPTIONS,
  errorMessage,
  formatDate,
  formatDateTime,
  labelFor,
} from './startup-hiring-shared';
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
import { HiringOverviewSkeleton } from './loading';

const DEPARTMENT_LABELS: Record<string, string> = {
  engineering: 'Engineering',
  product: 'Product',
  design: 'Design',
  sales: 'Sales',
  marketing: 'Marketing',
  operations: 'Operations',
  finance: 'Finance',
  hr: 'HR',
  other: 'Other',
};

const URGENCY_LABELS: Record<string, string> = {
  immediate: 'Immediate',
  this_quarter: 'This quarter',
  next_quarter: 'Next quarter',
  flexible: 'Flexible',
};

const REQUEST_STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  pending: 'Pending approval',
  approved: 'Approved',
  rejected: 'Rejected',
  fulfilled: 'Job created',
};

function jobStatusVariant(status: string): 'soft' | 'warn' | 'neutral' {
  if (status === 'open') return 'soft';
  if (status === 'paused' || status === 'closed') return 'warn';
  return 'neutral';
}

function requestStatusVariant(status: string): 'soft' | 'warn' | 'neutral' {
  if (status === 'approved' || status === 'fulfilled') return 'soft';
  if (status === 'pending' || status === 'rejected') return 'warn';
  return 'neutral';
}

function HiringOverviewContent() {
  const router = useRouter();
  const { user } = useAuth() as { user: { id?: string; display_name?: string; avatar_url?: string } | null };
  const { toast } = useToast();

  const [org, setOrg] = useState<any>(null);
  const [orgState, setOrgState] = useState<'loading' | 'ready' | 'error' | 'empty'>('loading');
  const [orgError, setOrgError] = useState('');
  const [orgReloadKey, setOrgReloadKey] = useState(0);

  const [tab, setTab] = useState<'Jobs' | 'Requests' | 'Needs attention'>('Jobs');
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [dataState, setDataState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [dataErr, setDataErr] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const [dashboard, setDashboard] = useState<any>(null);
  const [jobsPage, setJobsPage] = useState<{ items: any[]; total: number }>({ items: [], total: 0 });
  const [upcomingInterviews, setUpcomingInterviews] = useState<{ items: any[]; total: number }>({ items: [], total: 0 });
  const [sentOffersTotal, setSentOffersTotal] = useState<number | null>(null);

  const [requests, setRequests] = useState<any[]>([]);
  const [reqState, setReqState] = useState<'loading' | 'ready' | 'error' | 'denied'>('loading');
  const [reqErr, setReqErr] = useState('');
  const [reqBusyId, setReqBusyId] = useState('');
  const [reqReloadKey, setReqReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setOrgState('loading');
    setOrgError('');
    api.organizations
      .mine(controller.signal)
      .then((orgs) => {
        if (controller.signal.aborted) return;
        const found = (orgs || []).find((o) => o.type === 'startup') || null;
        setOrg(found);
        setOrgState(found ? 'ready' : 'empty');
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setOrgError(errorMessage(e, 'Could not load your startup organization.'));
        setOrgState('error');
      });
    return () => controller.abort();
  }, [orgReloadKey]);

  const myRole = org?.my_role || 'viewer';
  const isReviewer = myRole === 'owner' || myRole === 'admin' || myRole === 'member';
  const isAdmin = myRole === 'owner' || myRole === 'admin';
  const verified = org?.verification_status === 'verified';

  useEffect(() => {
    if (!org?.id) return undefined;
    const controller = new AbortController();
    setDataState('loading');
    setDataErr('');

    (async () => {
      try {
        const [dashRes, jobsRes, ivRes, offersRes] = await Promise.all([
          api.hiringInsights.dashboard(org.id, controller.signal),
          api.jobs.list(
            org.id,
            {
              limit: 50,
              q: search.trim() || undefined,
              status: (statusFilter === 'all' ? undefined : statusFilter) as
                | 'draft'
                | 'open'
                | 'paused'
                | 'closed'
                | undefined,
            },
            controller.signal
          ),
          isReviewer
            ? api.interviews.list(org.id, { window: 'upcoming', limit: 5 }, controller.signal)
            : Promise.resolve({ items: [], total: 0 }),
          isReviewer
            ? api.jobOffers.list(org.id, { status: 'sent', limit: 1 }, controller.signal)
            : Promise.resolve(null),
        ]);
        if (controller.signal.aborted) return;
        setDashboard(dashRes);
        setJobsPage(jobsRes);
        setUpcomingInterviews(ivRes);
        setSentOffersTotal(offersRes ? offersRes.total : null);
        setDataState('ready');
      } catch (e) {
        if (controller.signal.aborted) return;
        setDataErr(errorMessage(e, 'Could not load hiring overview.'));
        setDataState('error');
      }
    })();

    return () => controller.abort();
  }, [org?.id, isReviewer, search, statusFilter, reloadKey]);

  useEffect(() => {
    if (!org?.id || !isReviewer) return undefined;
    const controller = new AbortController();
    setReqState('loading');
    setReqErr('');
    api.hiringRequests
      .list(org.id, { limit: 50 }, controller.signal)
      .then((page) => {
        if (controller.signal.aborted) return;
        setRequests(page.items || []);
        setReqState('ready');
      })
      .catch((e: any) => {
        if (controller.signal.aborted) return;
        setReqErr(errorMessage(e, 'Could not load hiring requests.'));
        setReqState(e?.status === 403 ? 'denied' : 'error');
      });
    return () => controller.abort();
  }, [org?.id, isReviewer, reqReloadKey]);

  const applicantCountByJob = useMemo(() => {
    const map: Record<string, number> = {};
    for (const j of dashboard?.jobs || []) {
      map[j.job_id] = j.applicants;
    }
    return map;
  }, [dashboard]);

  const runRequestAction = async (row: any, action: string) => {
    setReqBusyId(row.id);
    try {
      if (action === 'convert') {
        const job = await api.hiringRequests.convert(row.id);
        toast({ title: `Draft job created for ${row.role_title}.` });
        router.push(`/startup/hiring/jobs/new?jobId=${job.id}`);
        return;
      }
      if (action === 'approve') await api.hiringRequests.approve(row.id);
      if (action === 'reject') await api.hiringRequests.reject(row.id);
      if (action === 'submit') await api.hiringRequests.patch(row.id, { status: 'pending' });
      toast({
        title:
          action === 'approve'
            ? 'Request approved.'
            : action === 'reject'
              ? 'Request rejected.'
              : 'Request submitted for approval.',
      });
      setReqReloadKey((k) => k + 1);
    } catch (e) {
      toast({ title: errorMessage(e, 'Could not update the request.'), variant: 'warn' });
    } finally {
      setReqBusyId('');
    }
  };

  const actionsForRequest = (row: any): Array<[string, string]> => {
    const out: Array<[string, string]> = [];
    if (row.status === 'approved' && isAdmin) out.push(['convert', 'Create job post']);
    if (row.status === 'pending' && (row.approver_id ? row.approver_id === user?.id : isAdmin)) {
      out.push(['approve', 'Approve'], ['reject', 'Reject']);
    }
    if (row.status === 'draft' && (isAdmin || row.requested_by === user?.id)) {
      out.push(['submit', 'Submit']);
    }
    return out;
  };

  const kpis = dashboard?.kpis;

  return (
    <AppShell
      role="startup"
      userName={user?.display_name || undefined}
      userAvatarUrl={user?.avatar_url || undefined}
    >
      {orgState === 'loading' ? (
        <HiringOverviewSkeleton />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Startup', href: '/startup/dashboard' },
              { label: 'Hiring' },
            ]}
            title="Hiring"
            subtitle="Find the people who will build what's next."
            actions={
              <>
                <Link href="/startup/hiring/talent" className="fm-btn fm-btn--ghost">
                  <Icon name="search" size={16} />
                  <span>Talent search</span>
                </Link>
                <Link href="/startup/hiring/requests/new" className="fm-btn fm-btn--ghost">
                  <Icon name="add" size={16} />
                  <span>Hiring request</span>
                </Link>
                {isAdmin && (
                  <Link href="/startup/hiring/jobs/new" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
                    <Icon name="add" size={16} />
                    <span>Job post</span>
                  </Link>
                )}
              </>
            }
          />

          {orgState === 'error' ? (
            <Card variant="warn">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Icon name="warning" size={18} />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>Could not load your startup organization</div>
                    <div style={{ fontSize: 13, color: 'var(--fm-amber-ink)', marginTop: 2 }}>{orgError}</div>
                  </div>
                </div>
                <Button variant="dark" onClick={() => setOrgReloadKey((k) => k + 1)}>
                  Retry
                </Button>
              </div>
            </Card>
          ) : orgState === 'empty' || !org ? (
            <Card variant="lg">
              <EmptyState
                icon="hiring"
                title="No startup workspace yet"
                description="Create or join a startup organization to post jobs and manage applicants."
                actionLabel="Set up your startup"
                actionHref="/onboarding"
              />
            </Card>
          ) : (
            <>
              {!verified && (
                <Banner
                  action={
                    <Link href="/startup/hiring/employer-page" className="fm-btn fm-btn--sm-outline">
                      Employer page
                    </Link>
                  }
                >
                  <strong>Verify your startup</strong> to show the verified badge on your job posts. Current status:{' '}
                  {org.verification_status || 'unverified'}.
                </Banner>
              )}

              {/* Stat Row */}
              <div className="fm-row">
                <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                  <StatCard icon="hiring" label="Open jobs" value={kpis ? kpis.open_jobs : undefined} />
                </div>
                <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                  <StatCard icon="candidates" label="Total applicants" value={kpis ? kpis.total_applicants : undefined} />
                </div>
                <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                  <StatCard
                    icon="calendar"
                    label="Upcoming interviews"
                    value={isReviewer ? upcomingInterviews.total : undefined}
                    actionLabel={isReviewer ? 'View' : undefined}
                    actionHref={isReviewer ? '/startup/hiring/interviews' : undefined}
                  />
                </div>
                <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                  <StatCard
                    icon="offers"
                    label="Offers out"
                    value={isReviewer && sentOffersTotal !== null ? sentOffersTotal : undefined}
                    actionLabel={isReviewer ? 'View' : undefined}
                    actionHref={isReviewer ? '/startup/hiring/offers' : undefined}
                  />
                </div>
                <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                  <StatCard
                    icon="runway"
                    label="Avg time to hire"
                    value={kpis?.avg_time_to_hire_days != null ? `${kpis.avg_time_to_hire_days}d` : undefined}
                  />
                </div>
              </div>

              {/* Content Row (1.5 : 1) */}
              <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                <Card variant="lg" style={{ flex: '1.5 1 520px', minWidth: 0 }}>
                  <div style={{ marginBottom: 16 }}>
                    <FilterChips
                      ariaLabel="Hiring sections"
                      value={tab}
                      onChange={(v) => setTab(v as typeof tab)}
                      options={[
                        { value: 'Jobs', label: 'Jobs', count: jobsPage.items.length },
                        { value: 'Requests', label: 'Requests', count: isReviewer ? requests.length : undefined },
                        { value: 'Needs attention', label: 'Needs attention', count: (dashboard?.attention || []).length },
                      ]}
                    />
                  </div>

                  {tab === 'Jobs' ? (
                    <>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 16 }}>
                        <SearchPill
                          value={search}
                          onChange={(e) => setSearch(e.target.value)}
                          placeholder="Search job title"
                          label="Search job title"
                        />
                        <FilterChips
                          ariaLabel="Job status filter"
                          value={statusFilter}
                          onChange={setStatusFilter}
                          options={[
                            { value: 'all', label: 'All' },
                            { value: 'open', label: 'Open' },
                            { value: 'draft', label: 'Draft' },
                            { value: 'paused', label: 'Paused' },
                            { value: 'closed', label: 'Closed' },
                          ]}
                        />
                      </div>

                      {dataState === 'loading' ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                          <SkeletonRow />
                          <SkeletonRow />
                          <SkeletonRow />
                        </div>
                      ) : dataState === 'error' ? (
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                          <span className="fm-muted" style={{ fontSize: 13 }}>{dataErr}</span>
                          <Button variant="dark" onClick={() => setReloadKey((k) => k + 1)}>
                            Retry
                          </Button>
                        </div>
                      ) : jobsPage.items.length === 0 ? (
                        <EmptyState
                          icon="hiring"
                          title="No jobs found"
                          description={
                            search || statusFilter !== 'all'
                              ? 'Try clearing your search or status filter.'
                              : 'Create your first job post to start receiving applications.'
                          }
                          actionLabel={isAdmin ? 'Create job post' : undefined}
                          actionHref={isAdmin ? '/startup/hiring/jobs/new' : undefined}
                        />
                      ) : (
                        <div className="fm-list">
                          {jobsPage.items.map((j) => {
                            const applicantCount = applicantCountByJob[j.id] ?? 0;
                            const statusLabel = (JOB_STATUS_LABELS as Record<string, string>)[j.status] || j.status;
                            return (
                              <div key={j.id} className="fm-list-row" style={{ padding: '16px 0' }}>
                                <div className="fm-list-row__left" style={{ alignItems: 'flex-start' }}>
                                  <div style={{ minWidth: 0 }}>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                                      <Link
                                        href={`/startup/hiring/${j.id}`}
                                        style={{ fontWeight: 700, fontSize: 15, color: 'inherit', textDecoration: 'none' }}
                                      >
                                        {j.title}
                                      </Link>
                                      <Badge variant={jobStatusVariant(j.status)}>{statusLabel}</Badge>
                                    </div>
                                    <div className="fm-muted" style={{ fontSize: 12, marginTop: 4 }}>
                                      {[
                                        j.department ? labelFor(DEPARTMENT_OPTIONS, j.department) : null,
                                        j.location || labelFor(WORK_MODE_OPTIONS, j.work_mode),
                                        labelFor(EMPLOYMENT_TYPE_OPTIONS, j.employment_type),
                                        j.posted_at ? `Posted ${formatDate(j.posted_at)}` : `Created ${formatDate(j.created_at)}`,
                                      ]
                                        .filter(Boolean)
                                        .join(' · ')}
                                    </div>
                                    <div style={{ fontSize: 13, fontWeight: 600, marginTop: 6 }}>
                                      {applicantCount} {applicantCount === 1 ? 'applicant' : 'applicants'}
                                    </div>
                                  </div>
                                </div>
                                <div className="fm-list-row__right">
                                  <Link href={`/startup/hiring/${j.id}`} className="fm-btn fm-btn--sm-outline">
                                    <span>View pipeline</span>
                                    <Icon name="next" size={14} />
                                  </Link>
                                  {isAdmin && (
                                    <Link
                                      href={`/startup/hiring/jobs/new?jobId=${j.id}`}
                                      className="fm-btn fm-btn--sm-outline"
                                    >
                                      Edit
                                    </Link>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  ) : tab === 'Requests' ? (
                    !isReviewer || reqState === 'denied' ? (
                      <EmptyState
                        icon="requests"
                        title="Restricted"
                        description="Viewers cannot see hiring requests. Ask an owner or admin for access."
                      />
                    ) : reqState === 'loading' ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                        <SkeletonRow />
                        <SkeletonRow />
                      </div>
                    ) : reqState === 'error' ? (
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                        <span className="fm-muted" style={{ fontSize: 13 }}>{reqErr}</span>
                        <Button variant="dark" onClick={() => setReqReloadKey((k) => k + 1)}>
                          Retry
                        </Button>
                      </div>
                    ) : requests.length === 0 ? (
                      <EmptyState
                        icon="requests"
                        title="No hiring requests yet"
                        description="Capture a hiring need and route it for approval before drafting a job post."
                        actionLabel="New request"
                        actionHref="/startup/hiring/requests/new"
                      />
                    ) : (
                      <div className="fm-list">
                        {requests.map((r) => (
                          <div key={r.id} className="fm-list-row" style={{ padding: '14px 0' }}>
                            <div className="fm-list-row__left">
                              <div style={{ minWidth: 0 }}>
                                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                                  <span style={{ fontWeight: 700, fontSize: 14 }}>{r.role_title}</span>
                                  <Badge variant={requestStatusVariant(r.status)}>
                                    {REQUEST_STATUS_LABELS[r.status] || r.status}
                                  </Badge>
                                </div>
                                <div className="fm-muted" style={{ fontSize: 12, marginTop: 3 }}>
                                  {DEPARTMENT_LABELS[r.department] || '—'} · {URGENCY_LABELS[r.urgency] || r.urgency} · Headcount{' '}
                                  {r.headcount}
                                </div>
                              </div>
                            </div>
                            <div className="fm-list-row__right">
                              {r.status === 'fulfilled' && r.job_id ? (
                                <Link href={`/startup/hiring/${r.job_id}`} className="fm-btn fm-btn--sm-outline">
                                  View job
                                </Link>
                              ) : (
                                actionsForRequest(r).map(([action, label]) => (
                                  <Button
                                    key={action}
                                    variant={action === 'approve' || action === 'convert' ? 'primary' : 'sm'}
                                    loading={reqBusyId === r.id}
                                    onClick={() => runRequestAction(r, action)}
                                    style={{ minHeight: 34, padding: '0 12px', fontSize: 12 }}
                                  >
                                    {label}
                                  </Button>
                                ))
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )
                  ) : dataState === 'loading' ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <SkeletonRow />
                      <SkeletonRow />
                    </div>
                  ) : dataState === 'error' ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                      <span className="fm-muted" style={{ fontSize: 13 }}>{dataErr}</span>
                      <Button variant="dark" onClick={() => setReloadKey((k) => k + 1)}>
                        Retry
                      </Button>
                    </div>
                  ) : (dashboard?.attention || []).length === 0 ? (
                    <EmptyState
                      icon="done"
                      title="Nothing needs attention"
                      description="All active jobs are up to date with no unreviewed applicants."
                    />
                  ) : (
                    <div className="fm-list">
                      {dashboard.attention.map((item: any) => (
                        <div key={item.job_id} className="fm-list-row" style={{ padding: '14px 0' }}>
                          <div className="fm-list-row__left">
                            <Icon name="warning" size={18} />
                            <div>
                              <div style={{ fontWeight: 700, fontSize: 14 }}>
                                {item.unreviewed_applicants} unreviewed{' '}
                                {item.unreviewed_applicants === 1 ? 'applicant' : 'applicants'}
                              </div>
                              <div className="fm-muted" style={{ fontSize: 12, marginTop: 2 }}>{item.title}</div>
                            </div>
                          </div>
                          <div className="fm-list-row__right">
                            <Link href={`/startup/hiring/${item.job_id}`} className="fm-btn fm-btn--sm-outline">
                              <span>Review</span>
                              <Icon name="next" size={14} />
                            </Link>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>

                <aside style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
                  <Card variant={isReviewer && upcomingInterviews.items.length > 0 ? 'hero' : 'lg'}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <div
                        className="fm-eyebrow"
                        style={
                          isReviewer && upcomingInterviews.items.length > 0
                            ? { color: 'rgba(246,241,231,0.72)' }
                            : undefined
                        }
                      >
                        Upcoming interviews
                      </div>
                      {isReviewer && (
                        <Link
                          href="/startup/hiring/interviews"
                          style={{
                            fontSize: 12,
                            fontWeight: 600,
                            color: upcomingInterviews.items.length > 0 ? 'var(--fm-cream)' : 'var(--fm-green)',
                            textDecoration: 'none',
                          }}
                        >
                          View all
                        </Link>
                      )}
                    </div>

                    {!isReviewer ? (
                      <p className="fm-muted" style={{ fontSize: 13, margin: '10px 0 0' }}>
                        Viewers do not have access to interview schedules.
                      </p>
                    ) : upcomingInterviews.items.length === 0 ? (
                      <p className="fm-muted" style={{ fontSize: 13, margin: '10px 0 0' }}>
                        No upcoming interviews scheduled.
                      </p>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12 }}>
                        {upcomingInterviews.items.map((iv) => (
                          <div
                            key={iv.id}
                            style={{
                              paddingTop: 10,
                              borderTop: '1px solid rgba(246,241,231,0.16)',
                            }}
                          >
                            <div style={{ fontWeight: 700, fontSize: 14 }}>{iv.candidate_label}</div>
                            <div style={{ fontSize: 12, opacity: 0.85, marginTop: 2 }}>
                              {formatDateTime(iv.scheduled_at)} · {iv.job_title}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>

                  <Card>
                    <div className="fm-eyebrow">Quick links</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                      <Link href="/startup/hiring/interviews" className="fm-btn fm-btn--sm-outline">
                        Interviews
                      </Link>
                      <Link href="/startup/hiring/offers" className="fm-btn fm-btn--sm-outline">
                        Offers
                      </Link>
                      <Link href="/startup/hiring/employer-page" className="fm-btn fm-btn--sm-outline">
                        Employer page
                      </Link>
                    </div>
                  </Card>
                </aside>
              </div>
            </>
          )}
        </div>
      )}
    </AppShell>
  );
}

export default function StartupHiringOverviewPage() {
  return (
    <ToastProvider>
      <HiringOverviewContent />
    </ToastProvider>
  );
}
