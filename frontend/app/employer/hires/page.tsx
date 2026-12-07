'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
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
  ProgressBar,
  SkeletonRow,
  StatCard,
  ToastProvider,
} from '@/components/ui/index';
import { api, ApiError, type OrganizationRead, type UserMeRead } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { jobError } from '@/components/employer-jobs-workspace';
import { useCareerResource } from '@/components/career-data';
import { formatDate } from '@/lib/mentorship-labels';
import { EmployerHiresSkeletonContent } from './loading';

type HireItem = Awaited<ReturnType<typeof api.hires.list>>['items'][number];
type MemberItem = Awaited<ReturnType<typeof api.organizations.members>>['items'][number];
type AuthUser = UserMeRead & {
  organizations?: Array<{ type?: string; membership_type?: string }>;
};

const HIRE_LABEL: Record<string, string> = {
  pending_onboarding: 'Pending onboarding',
  onboarding: 'Onboarding',
  active: 'Active',
  no_show: 'No show',
  cancelled: 'Cancelled',
};

const TABS = ['All', 'Upcoming starts', 'Needs action', 'Started'];

function hireLabel(status: string): string {
  return HIRE_LABEL[status] || status;
}

function statusBadgeVariant(status: string): 'soft' | 'warn' | 'neutral' {
  if (status === 'active' || status === 'onboarding') return 'soft';
  if (status === 'pending_onboarding' || status === 'no_show') return 'warn';
  return 'neutral';
}

function daysUntil(iso?: string | null): number | null {
  if (!iso) return null;
  const target = new Date(`${iso}T00:00:00`);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return Math.round((target.getTime() - today.getTime()) / 86400000);
}

function startsInLabel(iso?: string | null): string {
  const days = daysUntil(iso);
  if (days === null) return '';
  if (days > 1) return `in ${days} days`;
  if (days === 1) return 'tomorrow';
  if (days === 0) return 'today';
  const ago = Math.abs(days);
  return `${ago} day${ago === 1 ? '' : 's'} ago`;
}

function EmployerHiresInner({
  org,
  orgs,
  onSwitchOrg,
}: {
  org: OrganizationRead;
  orgs: OrganizationRead[];
  onSwitchOrg: (orgId: string) => void;
}) {
  const isViewer = org.my_role === 'viewer';
  const [activeTab, setActiveTab] = useState('Upcoming starts');

  const hiresRes = useCareerResource(`hires:${org.id}`, (signal: AbortSignal) =>
    isViewer ? Promise.resolve(null) : api.hires.list(org.id, { limit: 100 }, signal),
  );
  const membersRes = useCareerResource(`hires-members:${org.id}`, (signal: AbortSignal) =>
    isViewer
      ? Promise.resolve(null)
      : api.organizations.members(org.id, { limit: 100, status: 'active' }, signal),
  );

  const hires: HireItem[] = useMemo(() => hiresRes.data?.items || [], [hiresRes.data]);

  const memberName = (userId?: string | null): string => {
    if (!userId) return '—';
    const match = ((membersRes.data?.items || []) as MemberItem[]).find((m) => m.user_id === userId);
    return match ? match.display_name : '—';
  };

  const upcoming = useMemo(
    () =>
      hires.filter(
        (h) =>
          ['pending_onboarding', 'onboarding'].includes(h.status) &&
          daysUntil(h.start_date) !== null &&
          daysUntil(h.start_date)! >= 0,
      ),
    [hires],
  );
  const needsAction = useMemo(
    () => hires.filter((h) => ['pending_onboarding', 'onboarding'].includes(h.status)),
    [hires],
  );
  const started = useMemo(() => hires.filter((h) => h.status === 'active'), [hires]);

  const visible =
    activeTab === 'Upcoming starts'
      ? upcoming
      : activeTab === 'Needs action'
        ? needsAction
        : activeTab === 'Started'
          ? started
          : hires;

  const in30 = hires.filter((h) => {
    const days = daysUntil(h.start_date);
    return days !== null && days >= 0 && days <= 30 && h.status !== 'cancelled' && h.status !== 'no_show';
  }).length;
  const inOnboarding = hires.filter((h) =>
    ['pending_onboarding', 'onboarding'].includes(h.status),
  ).length;
  const dropped = hires.filter((h) => h.status === 'cancelled' || h.status === 'no_show').length;

  if (isViewer) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[{ label: 'Employer', href: '/employer/dashboard' }, { label: 'Hires' }]}
          title="Hires Directory"
          subtitle={`${org.name} · Hires & onboarding`}
        />
        <Banner>Viewers cannot access hires.</Banner>
      </div>
    );
  }

  return (
    <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Employer', href: '/employer/dashboard' },
          { label: 'Hires' },
        ]}
        title="Hires Directory"
        subtitle={`${org.name} · Directory of accepted hires and upcoming team members.`}
        actions={
          <>
            {orgs.length > 1 && (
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
            )}
            <Link href="/employer/templates" className="fm-btn fm-btn--ghost">
              <Icon name="documents" size={16} />
              Manage Templates
            </Link>
          </>
        }
      />

      {/* 4 Stat Cards */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <StatCard
          className="fm-stat-flex"
          label="Total Hires"
          value={hires.length}
          icon="hires"
          hint="In this organization"
        />
        <StatCard
          className="fm-stat-flex"
          label="Upcoming Starts (30d)"
          value={in30}
          icon="calendar"
          hint="Confirmed start dates"
        />
        <StatCard
          className="fm-stat-flex"
          label="In Onboarding"
          value={inOnboarding}
          icon="runway"
          hint="Pending or in progress"
        />
        <StatCard
          className="fm-stat-flex"
          label="Cancelled / No-show"
          value={dropped}
          icon="warning"
          hint="Did not join"
        />
      </div>

      {/* Filter Chips */}
      <FilterChips
        options={TABS.map((tab) => ({ value: tab, label: tab }))}
        value={activeTab}
        onChange={setActiveTab}
        ariaLabel="Filter hires"
      />

      {/* Hires List */}
      {hiresRes.loading ? (
        <Card>
          <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <span className="fm-sr-only" role="status">
              Loading…
            </span>
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </Card>
      ) : hiresRes.error ? (
        <Banner
          action={
            <Button variant="sm" onClick={hiresRes.reload}>
              Retry
            </Button>
          }
        >
          <strong>Could not load hires.</strong>{' '}
          {hiresRes.error instanceof ApiError ? hiresRes.error.message : 'Could not load hires.'}
        </Banner>
      ) : visible.length === 0 ? (
        <Card>
          <EmptyState
            icon="hires"
            title={`No hires in “${activeTab}”`}
            description="Turn an accepted offer into a hire from the offer’s detail page — they will show up here."
            actionLabel="View Offers"
            actionHref="/employer/offers"
          />
        </Card>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {visible.map((hire) => {
            const pct =
              hire.checklist_total > 0
                ? Math.round((hire.checklist_done / hire.checklist_total) * 100)
                : null;
            return (
              <Card key={hire.id}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: '1 1 280px' }}>
                      <Avatar name={hire.name || 'H'} size={46} />
                      <div style={{ minWidth: 0 }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                          <h2 className="fm-card-title" style={{ margin: 0 }}>
                            {hire.name || 'Candidate'}
                          </h2>
                          <Badge variant={statusBadgeVariant(hire.status)}>
                            {hireLabel(hire.status)}
                          </Badge>
                        </div>
                        <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                          {hire.job_title || 'Role'} ·{' '}
                          <strong style={{ color: 'var(--fm-ink)' }}>
                            {hire.department
                              ? hire.department.charAt(0).toUpperCase() + hire.department.slice(1)
                              : 'Team'}
                          </strong>
                        </p>
                        <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                          Manager: <strong style={{ color: 'var(--fm-ink)' }}>{memberName(hire.manager_id)}</strong> · Starting{' '}
                          <strong style={{ color: 'var(--fm-green)' }}>{formatDate(hire.start_date)}</strong>
                          {hire.status !== 'cancelled' && hire.status !== 'no_show' && startsInLabel(hire.start_date) && (
                            <span> ({startsInLabel(hire.start_date)})</span>
                          )}
                        </p>
                      </div>
                    </div>

                    <Link href={`/employer/hires/${hire.id}`} className="fm-btn fm-btn--primary" style={{ color: '#fff' }}>
                      View Details
                      <Icon name="next" size={16} />
                    </Link>
                  </div>

                  {/* Checklist Progress */}
                  <div
                    style={{
                      borderRadius: 'var(--fm-r-sm)',
                      border: '1px solid var(--fm-border)',
                      background: 'var(--fm-bg)',
                      padding: 12,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                    }}
                  >
                    {pct === null ? (
                      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, fontSize: 12 }}>
                        <strong style={{ color: 'var(--fm-ink)' }}>No onboarding checklist yet</strong>
                        <span style={{ color: 'var(--fm-muted)' }}>Attach a template when creating the hire</span>
                      </div>
                    ) : (
                      <>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 12 }}>
                          <strong style={{ color: 'var(--fm-ink)' }}>
                            Checklist Progress: {hire.checklist_done} of {hire.checklist_total} items complete
                          </strong>
                          <strong style={{ color: 'var(--fm-green)' }}>{pct}%</strong>
                        </div>
                        <ProgressBar value={pct} label="Onboarding checklist progress" />
                      </>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}

function EmployerHiresContent() {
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

  if (authLoading || orgState.loading) {
    return <EmployerHiresSkeletonContent />;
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
          icon="hires"
          title="No active employer organization"
          description="Create or activate an employer organization before viewing hires."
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
          <label htmlFor="hires-org-select" style={{ fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)' }}>
            Organization
          </label>
          <select
            id="hires-org-select"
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
    <EmployerHiresInner
      key={org.id}
      org={org}
      orgs={orgState.orgs}
      onSwitchOrg={(id) => router.push(`${pathname}?org_id=${encodeURIComponent(id)}`)}
    />
  );
}

export default function EmployerHiresPage() {
  return (
    <ToastProvider>
      <AppShell role="employer">
        <Suspense fallback={<EmployerHiresSkeletonContent />}>
          <EmployerHiresContent />
        </Suspense>
      </AppShell>
    </ToastProvider>
  );
}
