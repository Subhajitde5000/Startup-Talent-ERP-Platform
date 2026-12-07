'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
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
  StatCard,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, ApiError, fileFieldErrors, type OrganizationRead, type UserMeRead } from '@/lib/api/client';
import type { components } from '@/lib/api/schema';
import { useAuth } from '@/lib/auth-context';
import { jobError, jobLabel, jobSalary } from '@/components/employer-jobs-workspace';
import { dateLabel, stageLabels, useCareerResource } from '@/components/career-data';
import { EmployerJobDetailSkeletonContent } from './loading';

type JobRead = components['schemas']['JobRead'];
type ApplicantItem = Awaited<ReturnType<typeof api.applicants.list>>['items'][number];
type AuthUser = UserMeRead & {
  organizations?: Array<{ type?: string; membership_type?: string }>;
};

const PIPELINE_STAGES = [
  { value: '', label: 'All' },
  { value: 'applied', label: 'Applied' },
  { value: 'review', label: 'Review' },
  { value: 'shortlisted', label: 'Shortlisted' },
  { value: 'interview', label: 'Interview' },
  { value: 'offered', label: 'Offered' },
  { value: 'hired', label: 'Hired' },
  { value: 'rejected', label: 'Declined' },
];

function statusBadgeVariant(status: string): 'soft' | 'warn' | 'neutral' {
  if (status === 'open' || status === 'shortlisted' || status === 'offered' || status === 'hired') {
    return 'soft';
  }
  if (status === 'paused' || status === 'interview' || status === 'rejected') return 'warn';
  return 'neutral';
}

function JobPipelineSection({
  org,
  jobId,
  href,
}: {
  org: OrganizationRead;
  jobId: string;
  href: (path: string) => string;
}) {
  const isViewer = org.my_role === 'viewer';
  const [stage, setStage] = useState('');
  const [search, setSearch] = useState('');

  const applicantsRes = useCareerResource(
    `job-applicants:${org.id}:${jobId}:${stage}`,
    (signal: AbortSignal) =>
      isViewer
        ? Promise.resolve(null)
        : api.applicants.list(
            org.id,
            jobId,
            {
              stage: (stage || undefined) as NonNullable<Parameters<typeof api.applicants.list>[2]>['stage'],
              limit: 50,
            },
            signal,
          ),
  );

  if (isViewer) {
    return <Banner>Viewers cannot access applicant records for this job.</Banner>;
  }

  const items: ApplicantItem[] = (applicantsRes.data?.items || []).filter((app) => {
    const q = search.trim().toLowerCase();
    if (!q) return true;
    const name = app.is_blind ? 'candidate' : app.label || '';
    return `${name} ${app.profile?.headline || ''}`.toLowerCase().includes(q);
  });

  return (
    <Card>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <h2 className="fm-card-title" style={{ margin: 0 }}>
              Applicant Pipeline
            </h2>
            <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
              Review candidates, inspect resumes, or manage stages in the workbench.
            </p>
          </div>
          <Link href={href(`/employer/candidates?jobId=${jobId}`)} className="fm-btn fm-btn--ghost">
            <Icon name="candidates" size={16} />
            Open Workbench
          </Link>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <FilterChips
            options={PIPELINE_STAGES}
            value={stage}
            onChange={setStage}
            ariaLabel="Filter applicants by stage"
          />
          <SearchPill
            label="Search applicants"
            placeholder="Search applicants..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ width: 220 }}
          />
        </div>

        {applicantsRes.loading ? (
          <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <SkeletonRow />
            <SkeletonRow />
          </div>
        ) : applicantsRes.error ? (
          <Banner
            action={
              <Button variant="sm" onClick={applicantsRes.reload}>
                Retry
              </Button>
            }
          >
            <strong>Could not load applicants.</strong>{' '}
            {applicantsRes.error instanceof ApiError
              ? applicantsRes.error.message
              : 'Could not load applicants.'}
          </Banner>
        ) : items.length === 0 ? (
          <EmptyState
            icon="candidates"
            title={stage || search ? 'No matching applicants' : 'No applicants yet'}
            description={
              stage || search
                ? 'Try clearing your filter or search query.'
                : 'Candidates who apply or are invited to this role will appear here.'
            }
            actionLabel={stage || search ? 'Clear Filters' : 'Source Talent'}
            onAction={
              stage || search
                ? () => {
                    setStage('');
                    setSearch('');
                  }
                : undefined
            }
            actionHref={stage || search ? undefined : href('/employer/talent')}
          />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {items.map((app, idx) => {
              const name = app.is_blind ? 'Candidate (Blind Review)' : app.label || 'Candidate';
              const stageText =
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
                    padding: '12px 0',
                    borderTop: idx === 0 ? '1px solid var(--fm-border)' : 'none',
                    borderBottom: '1px solid var(--fm-border)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: '1 1 240px' }}>
                    <Avatar name={app.is_blind ? '?' : name} size={40} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                        <Link
                          href={href(`/employer/jobs/${jobId}/applicants/${app.id}`)}
                          style={{ fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)', textDecoration: 'none' }}
                        >
                          {name}
                        </Link>
                        <Badge variant={statusBadgeVariant(app.stage)}>{stageText}</Badge>
                      </div>
                      <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                        {app.profile?.headline || jobLabel(app.source)} · Applied {dateLabel(app.created_at)}
                      </p>
                    </div>
                  </div>

                  <Link
                    href={href(`/employer/jobs/${jobId}/applicants/${app.id}`)}
                    className="fm-btn fm-btn--sm"
                  >
                    Review
                    <Icon name="chevronRight" size={14} />
                  </Link>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </Card>
  );
}

function JobDetailInner({
  org,
  jobId,
  canWrite,
  href,
}: {
  org: OrganizationRead;
  jobId: string;
  canWrite: boolean;
  href: (path: string) => string;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const { toast } = useToast();
  const isViewer = org.my_role === 'viewer';

  const [tab, setTab] = useState(params.get('tab') === 'pipeline' ? 'Pipeline' : 'Job Details');
  const [revision, setRevision] = useState(0);
  const [jobState, setJobState] = useState<{
    loading: boolean;
    job: JobRead | null;
    error: string;
    errorStatus?: number;
  }>({ loading: true, job: null, error: '' });
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [fields, setFields] = useState<Record<string, string>>({});

  useEffect(() => {
    const controller = new AbortController();
    setJobState({ loading: true, job: null, error: '' });
    api.jobs
      .get(org.id, jobId, controller.signal)
      .then((job) => {
        if (!controller.signal.aborted) setJobState({ loading: false, job, error: '' });
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          const status = err instanceof ApiError ? err.status : undefined;
          setJobState({ loading: false, job: null, error: jobError(err), errorStatus: status });
        }
      });
    return () => controller.abort();
  }, [org.id, jobId, revision]);

  const countRes = useCareerResource(`applicant-count:${org.id}:${jobId}`, (signal: AbortSignal) =>
    isViewer ? Promise.resolve(null) : api.applicants.list(org.id, jobId, { limit: 1 }, signal),
  );

  async function changeStatus(action: 'publish' | 'pause' | 'close' | 'archive') {
    if (busy || !canWrite || !jobState.job) return;
    if (
      ['close', 'archive'].includes(action) &&
      !window.confirm(
        action === 'close'
          ? 'Close this job? Closed jobs cannot be reopened.'
          : 'Archive this job? It will no longer appear in your jobs list.',
      )
    ) {
      return;
    }
    setBusy(true);
    setActionError('');
    setFields({});
    try {
      await api.jobs[action](org.id, jobState.job.id);
      if (action === 'archive') {
        toast({ title: 'Job archived.' });
        router.replace(href('/employer/hiring'));
      } else {
        toast({
          title: `Job ${action === 'publish' ? 'published' : action === 'pause' ? 'paused' : 'closed'} successfully.`,
        });
        setRevision((n) => n + 1);
      }
    } catch (failure) {
      setActionError(jobError(failure));
      setFields(fileFieldErrors(failure) as Record<string, string>);
    } finally {
      setBusy(false);
    }
  }

  if (jobState.loading) {
    return <EmployerJobDetailSkeletonContent />;
  }

  if (jobState.error && jobState.errorStatus === 404) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Employer', href: '/employer/dashboard' },
            { label: 'Job Openings', href: href('/employer/hiring') },
            { label: 'Pipeline' },
          ]}
          title="Job Pipeline"
          subtitle={`${org.name} · Applicant pipeline`}
        />
        <JobPipelineSection org={org} jobId={jobId} href={href} />
      </div>
    );
  }

  if (jobState.error || !jobState.job) {
    return (
      <Banner
        action={
          <Button variant="sm" onClick={() => setRevision((n) => n + 1)}>
            Retry
          </Button>
        }
      >
        <strong>Could not load job.</strong> {jobState.error || 'Job not found.'}
      </Banner>
    );
  }

  const job = jobState.job;
  const actions: Array<['publish' | 'pause' | 'close' | 'archive', string]> =
    job.status === 'draft'
      ? [
          ['publish', 'Publish'],
          ['archive', 'Archive'],
        ]
      : job.status === 'open'
        ? [
            ['pause', 'Pause'],
            ['close', 'Close'],
          ]
        : job.status === 'paused'
          ? [
              ['publish', 'Resume'],
              ['close', 'Close'],
            ]
          : [['archive', 'Archive']];

  const applicantCountDisplay = isViewer
    ? 'Not permitted'
    : countRes.loading
      ? '…'
      : countRes.error
        ? 'Unavailable'
        : countRes.data?.total ?? 0;

  return (
    <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Employer', href: '/employer/dashboard' },
          { label: 'Job Openings', href: href('/employer/hiring') },
          { label: job.title },
        ]}
        title={job.title}
        subtitle={`${jobLabel(job.department)} · ${job.location || 'Not specified'} (${jobLabel(job.work_mode)}) · ${jobSalary(job)}`}
        actions={
          <>
            <Badge variant={statusBadgeVariant(job.status)}>{jobLabel(job.status)}</Badge>
            <Link href={href(`/employer/jobs/${job.id}/compare`)} className="fm-btn fm-btn--ghost">
              Compare Candidates
            </Link>
            {canWrite && (
              <Link href={href(`/employer/jobs/${job.id}/edit`)} className="fm-btn fm-btn--ghost">
                <Icon name="edit" size={16} />
                Edit Job
              </Link>
            )}
            <Link href={href('/employer/talent')} className="fm-btn fm-btn--primary" style={{ color: '#fff' }}>
              <Icon name="team" size={16} />
              Source Talent
            </Link>
            {canWrite &&
              actions.map(([action, label]) => (
                <Button key={action} variant="sm" loading={busy} onClick={() => changeStatus(action)}>
                  {label}
                </Button>
              ))}
          </>
        }
      />

      {!canWrite && (
        <Banner>Read-only access. Only an owner or admin can change this job.</Banner>
      )}

      {actionError && (
        <Banner
          action={
            canWrite ? (
              <Link href={href(`/employer/jobs/${job.id}/edit`)} className="fm-btn fm-btn--sm">
                Edit Job
              </Link>
            ) : undefined
          }
        >
          <div>
            <strong>{actionError}</strong>
            {Object.entries(fields).length > 0 && (
              <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
                {Object.entries(fields).map(([field, text]) => (
                  <li key={field}>
                    {jobLabel(field)}: {text}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </Banner>
      )}

      {/* 3 Stat Cards */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <StatCard
          className="fm-stat-flex"
          label="Permitted Applicants"
          value={applicantCountDisplay}
          icon="candidates"
          hint="In this role's pipeline"
        />
        <StatCard
          className="fm-stat-flex"
          label="Openings"
          value={job.openings}
          icon="hiring"
          hint={jobLabel(job.employment_type)}
        />
        <StatCard
          className="fm-stat-flex"
          label="Status"
          value={jobLabel(job.status)}
          icon="readiness"
          hint={job.posted_at ? `Posted ${new Date(job.posted_at).toLocaleDateString()}` : 'Not published yet'}
        />
      </div>

      {/* Tabs */}
      <Tabs
        value={tab}
        onValueChange={setTab}
        items={[
          {
            value: 'Pipeline',
            label: 'Pipeline',
            content: (
              <div style={{ marginTop: 12 }}>
                <JobPipelineSection org={org} jobId={jobId} href={href} />
              </div>
            ),
          },
          {
            value: 'Job Details',
            label: 'Job Details',
            content: (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 12 }}>
                <Card>
                  <h2 className="fm-card-title" style={{ margin: '0 0 10px' }}>
                    Job Posting Overview
                  </h2>
                  <p style={{ margin: 0, fontSize: 14, color: 'var(--fm-ink)', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
                    {job.description || 'No description has been added to this draft.'}
                  </p>

                  <div
                    style={{
                      marginTop: 16,
                      paddingTop: 16,
                      borderTop: '1px solid var(--fm-border)',
                      display: 'flex',
                      flexWrap: 'wrap',
                      gap: 14,
                    }}
                  >
                    {[
                      ['Department', jobLabel(job.department)],
                      ['Location', `${job.location || 'Not specified'} (${jobLabel(job.work_mode)})`],
                      ['Compensation', jobSalary(job)],
                      ['Employment Type', jobLabel(job.employment_type)],
                      ['Visibility', jobLabel(job.visibility)],
                      ['Salary Publicly Visible', job.show_salary_publicly ? 'Yes' : 'No'],
                      [
                        'Equity',
                        job.equity_min_pct == null && job.equity_max_pct == null
                          ? 'Not specified'
                          : `${job.equity_min_pct ?? 'Not specified'}% – ${job.equity_max_pct ?? 'Not specified'}%`,
                      ],
                      [
                        'Experience',
                        job.experience_min_yrs == null && job.experience_max_yrs == null
                          ? 'Not specified'
                          : `${job.experience_min_yrs ?? 'Not specified'} – ${job.experience_max_yrs ?? 'Not specified'} years`,
                      ],
                      ['Fair-hiring Confirmation', job.fair_hiring_confirmed ? 'Confirmed' : 'Not confirmed'],
                    ].map(([label, value]) => (
                      <div
                        key={label}
                        style={{
                          flex: '1 1 200px',
                          minWidth: 0,
                          borderRadius: 'var(--fm-r-sm)',
                          border: '1px solid var(--fm-border)',
                          background: 'var(--fm-bg)',
                          padding: 12,
                        }}
                      >
                        <span style={{ display: 'block', fontSize: 12, color: 'var(--fm-muted)' }}>{label}</span>
                        <strong style={{ display: 'block', marginTop: 4, fontSize: 13, color: 'var(--fm-ink)' }}>
                          {value}
                        </strong>
                      </div>
                    ))}
                  </div>
                </Card>

                <Card>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    {(
                      [
                        ['Responsibilities', job.responsibilities],
                        ['Must-have Skills & Qualifications', job.requirements],
                        ['What We Offer', job.what_we_offer],
                      ] as Array<[string, string | null | undefined]>
                    ).map(([label, value]) => (
                      <div key={label}>
                        <h3 className="fm-card-title" style={{ margin: '0 0 6px' }}>
                          {label}
                        </h3>
                        <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)', lineHeight: 1.55, whiteSpace: 'pre-wrap' }}>
                          {value || 'Not specified'}
                        </p>
                      </div>
                    ))}

                    <div style={{ borderTop: '1px solid var(--fm-border)', paddingTop: 14 }}>
                      <h3 className="fm-card-title" style={{ margin: '0 0 8px' }}>
                        Skills
                      </h3>
                      {job.skills.length ? (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                          {job.skills.map((skill) => (
                            <Badge key={skill.skill_id} variant={skill.is_required ? 'soft' : 'neutral'}>
                              {skill.name} ({skill.is_required ? 'Required' : 'Nice to have'})
                            </Badge>
                          ))}
                        </div>
                      ) : (
                        <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                          No catalogue skills specified.
                        </p>
                      )}
                    </div>

                    <div style={{ borderTop: '1px solid var(--fm-border)', paddingTop: 14 }}>
                      <h3 className="fm-card-title" style={{ margin: '0 0 8px' }}>
                        Benefits
                      </h3>
                      {job.benefits.length ? (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                          {job.benefits.map((benefit) => (
                            <Badge key={benefit.id} variant="neutral">
                              {benefit.label}
                            </Badge>
                          ))}
                        </div>
                      ) : (
                        <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                          No benefits specified.
                        </p>
                      )}
                    </div>
                  </div>
                </Card>
              </div>
            ),
          },
        ]}
      />
    </div>
  );
}

function JobDetailContent() {
  const params = useParams();
  const jobId = String(params?.jobId || '');
  const { user, loading: authLoading, hasRole } = useAuth() as {
    user: AuthUser | null;
    loading: boolean;
    hasRole: (role: string) => boolean;
  };
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const selectedOrgId = searchParams.get('org_id');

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

  if (authLoading || orgState.loading) {
    return <EmployerJobDetailSkeletonContent />;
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
          icon="hiring"
          title="No active employer organization"
          description="Create or activate an employer organization before viewing jobs."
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
          <label htmlFor="job-detail-org-select" style={{ fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)' }}>
            Organization
          </label>
          <select
            id="job-detail-org-select"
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

  return <JobDetailInner org={org} jobId={jobId} canWrite={canWrite} href={href} />;
}

export default function JobDetailPage() {
  return (
    <ToastProvider>
      <AppShell role="employer">
        <Suspense fallback={<EmployerJobDetailSkeletonContent />}>
          <JobDetailContent />
        </Suspense>
      </AppShell>
    </ToastProvider>
  );
}
