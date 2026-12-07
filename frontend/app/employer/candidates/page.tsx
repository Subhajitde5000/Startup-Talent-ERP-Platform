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
  FilterChips,
  Icon,
  PageHeader,
  SearchPill,
  SkeletonRow,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, ApiError, type OrganizationRead, type UserMeRead } from '@/lib/api/client';
import type { components } from '@/lib/api/schema';
import { useAuth } from '@/lib/auth-context';
import { jobError, jobLabel } from '@/components/employer-jobs-workspace';
import {
  ScheduleInterviewModal,
  CreateOfferModal,
} from '@/components/employer-applicant-pipeline';
import { dateLabel, stageLabels } from '@/components/career-data';
import { CandidatesWorkbenchSkeletonContent } from './loading';

type JobRead = components['schemas']['JobRead'];
type OrgApplicantsPage = Awaited<ReturnType<typeof api.applicants.listOrg>>;
type ApplicantSummary = OrgApplicantsPage['items'][number];
type AuthUser = UserMeRead & {
  organizations?: Array<{ type?: string; membership_type?: string }>;
};

const STAGE_TABS = [
  { id: 'shortlisted', label: 'Shortlisted' },
  { id: 'interview', label: 'Interviewing' },
  { id: 'offered', label: 'Offered' },
  { id: 'all_active', label: 'All Active' },
  { id: 'rejected', label: 'Declined / Withdrawn' },
];

function stageBadgeVariant(stage: string): 'soft' | 'warn' | 'neutral' {
  if (stage === 'shortlisted' || stage === 'offered' || stage === 'hired') return 'soft';
  if (stage === 'interview' || stage === 'rejected' || stage === 'withdrawn') return 'warn';
  return 'neutral';
}

function CandidatesWorkbenchContent() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { toast } = useToast();
  const { user, loading: authLoading, hasRole } = useAuth() as {
    user: AuthUser | null;
    loading: boolean;
    hasRole: (role: string) => boolean;
  };
  const selectedOrgId = searchParams?.get('org_id');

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

  const [selectedJob, setSelectedJob] = useState(searchParams?.get('jobId') || '');
  const [activeTab, setActiveTab] = useState(searchParams?.get('stage') || 'shortlisted');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState('newest');
  const [offset, setOffset] = useState(0);
  const [actionBusyId, setActionBusyId] = useState('');

  const [jobs, setJobs] = useState<JobRead[]>([]);
  const [applicantsState, setApplicantsState] = useState<{
    loading: boolean;
    items: ApplicantSummary[];
    stageCounts: Record<string, number>;
    total: number;
    error: string;
  }>({ loading: true, items: [], stageCounts: {}, total: 0, error: '' });
  const [reloadTick, setReloadTick] = useState(0);

  const [scheduleTarget, setScheduleTarget] = useState<ApplicantSummary | null>(null);
  const [offerTarget, setOfferTarget] = useState<ApplicantSummary | null>(null);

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
  const isViewer = org?.my_role === 'viewer';

  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(search.trim());
      setOffset(0);
    }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (!org || isViewer) return;
    const controller = new AbortController();
    api.jobs
      .list(org.id, { limit: 100 }, controller.signal)
      .then((res) => {
        if (!controller.signal.aborted) setJobs(res.items || []);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [org, isViewer]);

  const apiStage = useMemo(() => {
    if (activeTab === 'all_active') return undefined;
    return activeTab;
  }, [activeTab]);

  useEffect(() => {
    if (!org || isViewer) return;
    const controller = new AbortController();
    setApplicantsState((prev) => ({ ...prev, loading: true, error: '' }));
    api.applicants
      .listOrg(
        org.id,
        {
          job_id: selectedJob || undefined,
          stage: apiStage as NonNullable<Parameters<typeof api.applicants.listOrg>[1]>['stage'],
          q: query || undefined,
          sort: sort as NonNullable<Parameters<typeof api.applicants.listOrg>[1]>['sort'],
          limit: 25,
          offset,
        },
        controller.signal,
      )
      .then((res) => {
        if (!controller.signal.aborted) {
          setApplicantsState({
            loading: false,
            items: res.items || [],
            stageCounts: (res.stage_counts as Record<string, number>) || {},
            total: res.total || 0,
            error: '',
          });
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setApplicantsState((prev) => ({
            ...prev,
            loading: false,
            error: err instanceof ApiError ? err.message : 'Please check your connection.',
          }));
        }
      });
    return () => controller.abort();
  }, [org, isViewer, selectedJob, apiStage, query, sort, offset, reloadTick]);

  const quickMoveStage = async (app: ApplicantSummary, targetStage: string) => {
    if (!org) return;
    setActionBusyId(app.id);
    try {
      await api.applicants.update(org.id, app.job_id, app.id, {
        stage: targetStage as Parameters<typeof api.applicants.update>[3]['stage'],
        expected_stage: app.stage,
      });
      toast({
        title: `Candidate moved to ${(stageLabels as Record<string, string>)[targetStage] || targetStage}.`,
      });
      setReloadTick((n) => n + 1);
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not update candidate stage.',
        variant: 'warn',
      });
    } finally {
      setActionBusyId('');
    }
  };

  if (authLoading || orgState.loading) {
    return <CandidatesWorkbenchSkeletonContent />;
  }

  if (orgState.error) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[{ label: 'Employer', href: '/employer/dashboard' }, { label: 'Candidates' }]}
          title="Candidates Pipeline Workbench"
          subtitle="Review shortlisted candidates, schedule interviews, and extend offers across all job openings."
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
          breadcrumbs={[{ label: 'Employer', href: '/employer/dashboard' }, { label: 'Candidates' }]}
          title="Candidates Pipeline Workbench"
          subtitle="Review shortlisted candidates, schedule interviews, and extend offers across all job openings."
        />
        <Card variant="lg">
          <EmptyState
            icon="candidates"
            title="No active employer organization"
            description="Create or activate an employer organization before reviewing candidates."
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
          breadcrumbs={[{ label: 'Employer', href: '/employer/dashboard' }, { label: 'Candidates' }]}
          title="Candidates Pipeline Workbench"
          subtitle="Select an organization to review its candidate pipeline."
        />
        <Card variant="lg">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 420 }}>
            <label htmlFor="candidates-org-select" style={{ fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)' }}>
              Organization
            </label>
            <select
              id="candidates-org-select"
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

  if (isViewer) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[{ label: 'Employer', href: '/employer/dashboard' }, { label: 'Candidates' }]}
          title="Candidates Pipeline Workbench"
          subtitle={`${org.name} · Applicant pipeline access`}
        />
        <Banner>Viewers cannot access candidate records or applicant pipelines.</Banner>
      </div>
    );
  }

  const stageChipOptions = STAGE_TABS.map((tab) => {
    const count =
      tab.id === 'all_active'
        ? Object.entries(applicantsState.stageCounts)
            .filter(([st]) => !['rejected', 'withdrawn', 'hired'].includes(st))
            .reduce((sum, [, c]) => sum + c, 0)
        : applicantsState.stageCounts[tab.id] ?? 0;
    return {
      value: tab.id,
      label: tab.label,
      count,
    };
  });

  return (
    <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Employer', href: '/employer/dashboard' },
          { label: 'Candidates Workbench' },
        ]}
        title="Candidates Pipeline Workbench"
        subtitle={`${org.name} · Review shortlisted candidates, schedule interviews, and extend offers across all job openings.`}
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
            <Link href={href('/employer/interviews')} className="fm-btn fm-btn--ghost">
              <Icon name="calendar" size={16} />
              Interview Calendar
            </Link>
            <Link href={href('/employer/offers')} className="fm-btn fm-btn--primary" style={{ color: '#fff' }}>
              <Icon name="offers" size={16} />
              Offers Hub
            </Link>
          </>
        }
      />

      {/* Filter & Stage Bar */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12 }}>
            <div style={{ flex: '1 1 220px', minWidth: 0 }}>
              <label htmlFor="workbench-job-select" className="fm-sr-only">
                Filter by job opening
              </label>
              <select
                id="workbench-job-select"
                value={selectedJob}
                onChange={(e) => {
                  setSelectedJob(e.target.value);
                  setOffset(0);
                }}
                className="fm-input"
              >
                <option value="">All Job Openings ({jobs.length} roles)</option>
                {jobs.map((job) => (
                  <option key={job.id} value={job.id}>
                    {job.title} · {jobLabel(job.status)}
                  </option>
                ))}
              </select>
            </div>

            <SearchPill
              label="Search candidate name or keyword"
              placeholder="Search candidate name or keyword…"
              maxLength={100}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              style={{ flex: '1 1 260px', minWidth: 0 }}
            />

            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <label htmlFor="workbench-sort" style={{ fontSize: 12, color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                Sort:
              </label>
              <select
                id="workbench-sort"
                value={sort}
                onChange={(e) => {
                  setSort(e.target.value);
                  setOffset(0);
                }}
                className="fm-input"
                style={{ width: 'auto' }}
              >
                <option value="newest">Newest applied</option>
                <option value="stage_changed">Stage changed recently</option>
                <option value="oldest">Oldest</option>
              </select>
            </div>
          </div>

          <div style={{ borderTop: '1px solid var(--fm-border)', paddingTop: 12 }}>
            <FilterChips
              options={stageChipOptions}
              value={activeTab}
              onChange={(val) => {
                setActiveTab(val);
                setOffset(0);
              }}
              ariaLabel="Filter candidates by stage"
            />
          </div>
        </div>
      </Card>

      {/* Candidates List */}
      <Card>
        {applicantsState.loading ? (
          <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <span className="fm-sr-only" role="status">
              Loading…
            </span>
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        ) : applicantsState.error ? (
          <Banner
            action={
              <Button variant="sm" onClick={() => setReloadTick((n) => n + 1)}>
                Retry
              </Button>
            }
          >
            <strong>Could not load candidate workbench.</strong> {applicantsState.error}
          </Banner>
        ) : applicantsState.items.length === 0 ? (
          <EmptyState
            icon="candidates"
            title={`No Candidates in “${STAGE_TABS.find((t) => t.id === activeTab)?.label ?? 'Pipeline'}”`}
            description={
              selectedJob
                ? 'No candidates found for this specific job opening and filter.'
                : 'Candidates will appear here as they are shortlisted or progress through interview rounds.'
            }
            actionLabel={activeTab !== 'all_active' ? 'View All Active' : 'Open Hiring Overview'}
            onAction={
              activeTab !== 'all_active'
                ? () => {
                    setActiveTab('all_active');
                    setOffset(0);
                  }
                : undefined
            }
            actionHref={activeTab !== 'all_active' ? undefined : href('/employer/hiring')}
          />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {applicantsState.items.map((app, idx) => {
                const isBusy = actionBusyId === app.id;
                const candidateName = app.is_blind
                  ? 'Candidate (Blind Review)'
                  : app.label || 'Candidate';
                const expText =
                  app.experience_years != null ? `${app.experience_years} yrs` : 'Experience not shared';
                const jobTitle = app.context?.title || 'Open Role';
                const stageLabel =
                  (stageLabels as Record<string, string>)[app.stage] || jobLabel(app.stage);

                return (
                  <div
                    key={app.id}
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
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: '1 1 280px' }}>
                      <Avatar name={app.is_blind ? '?' : candidateName} size={42} />
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                          <Link
                            href={href(`/employer/jobs/${app.job_id}/applicants/${app.id}`)}
                            style={{ fontSize: 15, fontWeight: 600, color: 'var(--fm-ink)', textDecoration: 'none' }}
                          >
                            {candidateName}
                          </Link>
                          <Badge variant={stageBadgeVariant(app.stage)}>{stageLabel}</Badge>
                        </div>

                        <div style={{ marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 12, color: 'var(--fm-muted)' }}>
                          <span>{app.profile?.headline || jobLabel(app.source)}</span>
                          <span>·</span>
                          <Link href={href(`/employer/jobs/${app.job_id}`)} className="fm-link" style={{ fontSize: 12 }}>
                            {jobTitle}
                          </Link>
                          <span>· {expText}</span>
                          <span>· Applied {dateLabel(app.created_at)}</span>
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                      {app.stage === 'shortlisted' && (
                        <Button
                          variant="primary"
                          disabled={!canWrite || isBusy}
                          onClick={() => setScheduleTarget(app)}
                        >
                          <Icon name="calendar" size={14} />
                          Schedule Interview
                        </Button>
                      )}

                      {app.stage === 'interview' && (
                        <>
                          <Button
                            variant="sm"
                            disabled={!canWrite || isBusy}
                            onClick={() => setScheduleTarget(app)}
                          >
                            <Icon name="calendar" size={14} />
                            Interview
                          </Button>
                          <Button
                            variant="primary"
                            disabled={!canWrite || isBusy}
                            onClick={() => setOfferTarget(app)}
                          >
                            <Icon name="offers" size={14} />
                            Make Offer
                          </Button>
                        </>
                      )}

                      {['applied', 'review'].includes(app.stage) && (
                        <Button
                          variant="sm"
                          loading={isBusy}
                          disabled={!canWrite}
                          onClick={() => quickMoveStage(app, 'shortlisted')}
                        >
                          <Icon name="candidates" size={14} />
                          Shortlist
                        </Button>
                      )}

                      {app.stage === 'offered' && (
                        <Link href={href('/employer/offers')} className="fm-btn fm-btn--sm">
                          <Icon name="offers" size={14} />
                          View Offer
                        </Link>
                      )}

                      <Link
                        href={href(`/employer/jobs/${app.job_id}/applicants/${app.id}`)}
                        className="fm-btn fm-btn--sm"
                      >
                        Profile
                        <Icon name="chevronRight" size={14} />
                      </Link>
                    </div>
                  </div>
                );
              })}
            </div>

            {applicantsState.total > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, fontSize: 13, color: 'var(--fm-muted)' }}>
                <span>
                  Showing {offset + 1}–{Math.min(offset + applicantsState.items.length, applicantsState.total)} of {applicantsState.total} candidates
                </span>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Button
                    variant="sm"
                    disabled={offset === 0}
                    onClick={() => setOffset((n) => Math.max(0, n - 25))}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="sm"
                    disabled={offset + applicantsState.items.length >= applicantsState.total}
                    onClick={() => setOffset((n) => n + 25)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </Card>

      {/* Safety strip */}
      <Card variant="soft">
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12, fontSize: 13, color: 'var(--fm-muted)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Icon name="trust" size={18} />
            <span>
              All candidate data is governed by Forma fair-hiring and DPDP privacy standards.
            </span>
          </div>
          <Link href="/employer/trust" className="fm-link" style={{ fontSize: 13 }}>
            Trust & Safety Guidelines
          </Link>
        </div>
      </Card>

      {scheduleTarget && (
        <ScheduleInterviewModal
          open={Boolean(scheduleTarget)}
          onClose={() => setScheduleTarget(null)}
          orgId={org.id}
          jobId={scheduleTarget.job_id}
          applicationId={scheduleTarget.id}
          candidateLabel={scheduleTarget.label}
          onSuccess={() => {
            setScheduleTarget(null);
            toast({ title: 'Interview scheduled successfully. Candidate moved to Interviewing.' });
            setReloadTick((n) => n + 1);
          }}
        />
      )}

      {offerTarget && (
        <CreateOfferModal
          open={Boolean(offerTarget)}
          onClose={() => setOfferTarget(null)}
          orgId={org.id}
          jobId={offerTarget.job_id}
          jobTitle={offerTarget.context?.title || 'Job Offer'}
          applicationId={offerTarget.id}
          candidateLabel={offerTarget.label}
          defaultCurrency={(offerTarget as ApplicantSummary & { currency?: string }).currency || 'INR'}
          defaultExpectedSalary={offerTarget.salary_expectation}
          onSuccess={(createdOffer: { id: string }) => {
            setOfferTarget(null);
            toast({ title: 'Draft offer created successfully.' });
            setReloadTick((n) => n + 1);
            router.push(`/employer/offers/${createdOffer.id}`);
          }}
        />
      )}
    </div>
  );
}

export default function CandidatesWorkbenchPage() {
  return (
    <ToastProvider>
      <AppShell role="employer">
        <Suspense fallback={<CandidatesWorkbenchSkeletonContent />}>
          <CandidatesWorkbenchContent />
        </Suspense>
      </AppShell>
    </ToastProvider>
  );
}
