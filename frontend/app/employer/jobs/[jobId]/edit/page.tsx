'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import { AppShell, Banner, Button, Card, EmptyState, ToastProvider } from '@/components/ui/index';
import { JobForm } from '@/components/ui/JobForm';
import { api, type OrganizationRead, type UserMeRead } from '@/lib/api/client';
import type { components } from '@/lib/api/schema';
import { useAuth } from '@/lib/auth-context';
import { jobError } from '@/components/employer-jobs-workspace';
import { EmployerJobFormSkeletonContent } from '../../new/loading';

type JobRead = components['schemas']['JobRead'];
type AuthUser = UserMeRead & {
  organizations?: Array<{ type?: string; membership_type?: string }>;
};

function EditJobInner({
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
  const [revision, setRevision] = useState(0);
  const [state, setState] = useState<{
    loading: boolean;
    job: JobRead | null;
    error: string;
  }>({ loading: true, job: null, error: '' });

  useEffect(() => {
    const controller = new AbortController();
    setState({ loading: true, job: null, error: '' });
    api.jobs
      .get(org.id, jobId, controller.signal)
      .then((job) => {
        if (!controller.signal.aborted) setState({ loading: false, job, error: '' });
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setState({ loading: false, job: null, error: jobError(err) });
        }
      });
    return () => controller.abort();
  }, [org.id, jobId, revision]);

  if (state.loading) {
    return <EmployerJobFormSkeletonContent />;
  }

  if (state.error || !state.job) {
    return (
      <Banner
        action={
          <Button variant="sm" onClick={() => setRevision((n) => n + 1)}>
            Retry
          </Button>
        }
      >
        <strong>Could not load job.</strong> {state.error || 'Job not found.'}
      </Banner>
    );
  }

  return <JobForm key={state.job.id} org={org} canWrite={canWrite} href={href} job={state.job} />;
}

function EditJobContent() {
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
    return <EmployerJobFormSkeletonContent />;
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
          description="Create or activate an employer organization before editing jobs."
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
          <label htmlFor="edit-job-org-select" style={{ fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)' }}>
            Organization
          </label>
          <select
            id="edit-job-org-select"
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

  return <EditJobInner org={org} jobId={jobId} canWrite={canWrite} href={href} />;
}

export default function EditJobPage() {
  return (
    <ToastProvider>
      <AppShell role="employer">
        <Suspense fallback={<EmployerJobFormSkeletonContent />}>
          <EditJobContent />
        </Suspense>
      </AppShell>
    </ToastProvider>
  );
}
