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
  Icon,
  PageHeader,
  SkeletonRow,
  ToastProvider,
} from '@/components/ui/index';
import { api, ApiError, type OrganizationRead, type UserMeRead } from '@/lib/api/client';
import type { components } from '@/lib/api/schema';
import { useAuth } from '@/lib/auth-context';
import { jobError } from '@/components/employer-jobs-workspace';
import { useCareerResource } from '@/components/career-data';
import { CompareCandidatesSkeletonContent } from './loading';

type JobRead = components['schemas']['JobRead'];
type ApplicantItem = Awaited<ReturnType<typeof api.applicants.list>>['items'][number];
type CompareData = Awaited<ReturnType<typeof api.scorecards.compare>>;
type AuthUser = UserMeRead & {
  organizations?: Array<{ type?: string; membership_type?: string }>;
};

function money(row: { salary_expectation?: number | string | null; currency?: string | null }): string {
  if (row.salary_expectation == null) return 'Not provided';
  return `${row.currency || 'INR'} ${String(row.salary_expectation).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

function CompareInner({
  org,
  jobId,
  href,
}: {
  org: OrganizationRead;
  jobId: string;
  href: (path: string) => string;
}) {
  const [selected, setSelected] = useState<string[]>([]);
  const [pickerError, setPickerError] = useState('');
  const [jobState, setJobState] = useState<{
    loading: boolean;
    job: JobRead | null;
    error: string;
  }>({ loading: true, job: null, error: '' });
  const [jobRetry, setJobRetry] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setJobState({ loading: true, job: null, error: '' });
    api.jobs
      .get(org.id, jobId, controller.signal)
      .then((job) => {
        if (!controller.signal.aborted) setJobState({ loading: false, job, error: '' });
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setJobState({ loading: false, job: null, error: jobError(err) });
        }
      });
    return () => controller.abort();
  }, [org.id, jobId, jobRetry]);

  const applicantsRes = useCareerResource(`compare-applicants:${org.id}:${jobId}`, (signal: AbortSignal) =>
    api.applicants.list(org.id, jobId, { limit: 100 }, signal),
  );

  useEffect(() => {
    if (selected.length === 0 && applicantsRes.data?.items) {
      setSelected((applicantsRes.data.items as ApplicantItem[]).slice(0, 3).map((a) => a.id));
    }
  }, [applicantsRes.data, selected.length]);

  const compareRes = useCareerResource(
    `compare:${org.id}:${jobId}:${[...selected].sort().join(',')}`,
    (signal: AbortSignal) =>
      selected.length >= 2
        ? api.scorecards.compare(org.id, jobId, selected, signal)
        : Promise.resolve(null),
  );

  const toggle = (id: string) => {
    setPickerError('');
    setSelected((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 5) {
        setPickerError('Compare up to five applicants at a time.');
        return prev;
      }
      return [...prev, id];
    });
  };

  const applicants: ApplicantItem[] = applicantsRes.data?.items || [];
  const compare: CompareData | null | undefined = compareRes.data;
  const job = jobState.job;

  if (jobState.loading || applicantsRes.loading) {
    return <CompareCandidatesSkeletonContent />;
  }

  return (
    <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Employer', href: '/employer/dashboard' },
          { label: job?.title || 'Job Pipeline', href: href(`/employer/jobs/${jobId}`) },
          { label: 'Compare Candidates' },
        ]}
        title={`Comparing Applicants for ${job?.title || 'this role'}`}
        subtitle="Side-by-side evaluation of scorecard totals, stage, salary expectations, and skills."
        actions={
          <Link href={href(`/employer/jobs/${jobId}`)} className="fm-btn fm-btn--ghost">
            Back to Pipeline
          </Link>
        }
      />

      {jobState.error || applicantsRes.error ? (
        <Banner
          action={
            <Button
              variant="sm"
              onClick={() => {
                if (jobState.error) setJobRetry((n) => n + 1);
                if (applicantsRes.error) applicantsRes.reload();
              }}
            >
              Retry
            </Button>
          }
        >
          <strong>Could not load this comparison.</strong>{' '}
          {jobState.error ||
            (applicantsRes.error instanceof ApiError ? applicantsRes.error.message : 'Please try again.')}
        </Banner>
      ) : applicants.length < 2 ? (
        <Card>
          <EmptyState
            icon="candidates"
            title="Not enough applicants to compare"
            description="Comparison needs at least two applicants on this job’s pipeline."
            actionLabel="Back to Pipeline"
            actionHref={href(`/employer/jobs/${jobId}`)}
          />
        </Card>
      ) : (
        <>
          {/* Applicant Picker */}
          <Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                <strong style={{ fontSize: 13, color: 'var(--fm-ink)' }}>
                  Select two to five applicants ({selected.length} selected)
                </strong>
                {pickerError && (
                  <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                    {pickerError}
                  </span>
                )}
              </div>

              <div className="fm-chips" role="group" aria-label="Select applicants to compare">
                {applicants.map((a) => {
                  const checked = selected.includes(a.id);
                  return (
                    <button
                      key={a.id}
                      type="button"
                      className="fm-chip"
                      aria-pressed={checked}
                      onClick={() => toggle(a.id)}
                    >
                      {checked && <Icon name="done" size={14} />}
                      <span>{a.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </Card>

          {/* Comparison Matrix */}
          {selected.length < 2 ? (
            <Card>
              <EmptyState
                icon="candidates"
                title="Pick at least two applicants"
                description="Use the selection above to build the side-by-side comparison table."
              />
            </Card>
          ) : compareRes.loading ? (
            <Card>
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
            </Card>
          ) : compareRes.error ? (
            <Banner
              action={
                <Button variant="sm" onClick={compareRes.reload}>
                  Retry
                </Button>
              }
            >
              <strong>Could not load the comparison.</strong>{' '}
              {compareRes.error instanceof ApiError ? compareRes.error.message : 'Please try again.'}
            </Banner>
          ) : compare ? (
            <Card>
              <div style={{ overflowX: 'auto' }}>
                <table className="fm-table" style={{ minWidth: 640 }}>
                  <thead>
                    <tr>
                      <th style={{ width: '24%' }}>Evaluation Criteria</th>
                      {compare.items.map((cand) => (
                        <th key={cand.application_id}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                            <Avatar name={cand.label} size={34} />
                            <div>
                              <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--fm-ink)' }}>
                                {cand.label}
                              </div>
                              <div style={{ fontSize: 12, fontWeight: 400, color: 'var(--fm-muted)' }}>
                                {cand.experience_years
                                  ? `${cand.experience_years} yrs experience`
                                  : 'Experience not provided'}
                              </div>
                            </div>
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <tr>
                      <td>
                        <strong>Scorecard Total</strong>
                      </td>
                      {compare.items.map((cand) => (
                        <td key={cand.application_id}>
                          {cand.weighted_total == null ? (
                            <span style={{ color: 'var(--fm-muted)' }}>Not scored yet</span>
                          ) : (
                            <Badge variant="soft">
                              <Icon name="done" size={12} />
                              {cand.weighted_total.toFixed(1)} / 5 · {cand.scored_count} scored
                            </Badge>
                          )}
                        </td>
                      ))}
                    </tr>

                    {compare.criteria.map((criterion) => (
                      <tr key={criterion.criterion_id}>
                        <td>
                          <strong>{criterion.name}</strong>{' '}
                          <span style={{ color: 'var(--fm-muted)' }}>({criterion.weight}%)</span>
                        </td>
                        {compare.items.map((cand) => {
                          const cell = cand.scores.find((s) => s.criterion_id === criterion.criterion_id);
                          return (
                            <td key={cand.application_id}>
                              {cell && cell.average != null ? (
                                <span>
                                  {cell.average.toFixed(1)} avg
                                  {cell.my_score != null && (
                                    <span style={{ color: 'var(--fm-muted)' }}> · you: {cell.my_score}</span>
                                  )}
                                </span>
                              ) : (
                                <span style={{ color: 'var(--fm-muted)' }}>Not scored</span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}

                    <tr>
                      <td>
                        <strong>Current Pipeline Stage</strong>
                      </td>
                      {compare.items.map((cand) => (
                        <td key={cand.application_id}>
                          <Badge variant="neutral">
                            {cand.stage.charAt(0).toUpperCase() + cand.stage.slice(1)}
                          </Badge>
                        </td>
                      ))}
                    </tr>

                    <tr>
                      <td>
                        <strong>Expected CTC</strong>
                      </td>
                      {compare.items.map((cand) => (
                        <td key={cand.application_id}>{money(cand)}</td>
                      ))}
                    </tr>

                    <tr>
                      <td>
                        <strong>Key Core Skills</strong>
                      </td>
                      {compare.items.map((cand) => (
                        <td key={cand.application_id}>
                          {cand.skills && cand.skills.length > 0 ? (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                              {cand.skills.map((s) => (
                                <Badge key={s} variant="neutral">
                                  {s}
                                </Badge>
                              ))}
                            </div>
                          ) : (
                            <span style={{ color: 'var(--fm-muted)' }}>
                              {cand.is_blind ? 'Hidden during blind review' : 'Not provided'}
                            </span>
                          )}
                        </td>
                      ))}
                    </tr>

                    <tr>
                      <td>
                        <strong>Action</strong>
                      </td>
                      {compare.items.map((cand) => (
                        <td key={cand.application_id}>
                          <Link
                            href={href(`/employer/jobs/${jobId}/applicants/${cand.application_id}`)}
                            className="fm-btn fm-btn--primary"
                            style={{ color: '#fff' }}
                          >
                            Full Profile
                          </Link>
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
            </Card>
          ) : null}
        </>
      )}
    </div>
  );
}

function CompareCandidatesContent() {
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

  if (authLoading || orgState.loading) {
    return <CompareCandidatesSkeletonContent />;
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
          icon="candidates"
          title="No active employer organization"
          description="Create or activate an employer organization before comparing candidates."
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
          <label htmlFor="compare-org-select" style={{ fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)' }}>
            Organization
          </label>
          <select
            id="compare-org-select"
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

  return <CompareInner org={org} jobId={jobId} href={href} />;
}

export default function CompareCandidatesPage() {
  return (
    <ToastProvider>
      <AppShell role="employer">
        <Suspense fallback={<CompareCandidatesSkeletonContent />}>
          <CompareCandidatesContent />
        </Suspense>
      </AppShell>
    </ToastProvider>
  );
}
