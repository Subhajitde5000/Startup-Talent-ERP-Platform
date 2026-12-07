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
  SearchPill,
  SkeletonRow,
  ToastProvider,
} from '@/components/ui/index';
import { api, ApiError, type OrganizationRead, type UserMeRead } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { jobError } from '@/components/employer-jobs-workspace';
import { useCareerResource } from '@/components/career-data';
import { EmployerActivitySkeletonContent } from './loading';

type ActivityPage = Awaited<ReturnType<typeof api.hiringInsights.activity>>;
type ActivityItem = ActivityPage['items'][number];
type AuthUser = UserMeRead & {
  organizations?: Array<{ type?: string; membership_type?: string }>;
};

const TABS = [
  'All activity',
  'Candidate data access',
  'Hiring actions',
  'Offers and hires',
  'Security',
];

function EmployerActivityInner({
  org,
  orgs,
  onSwitchOrg,
}: {
  org: OrganizationRead;
  orgs: OrganizationRead[];
  onSwitchOrg: (orgId: string) => void;
}) {
  const [activeTab, setActiveTab] = useState('All activity');
  const [searchQuery, setSearchQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const limit = 20;

  const resource = useCareerResource(
    `hiring-activity:${org.id}:${offset}`,
    (signal: AbortSignal) => api.hiringInsights.activity(org.id, { limit, offset }, signal),
  );

  const page: ActivityPage | undefined = resource.data;
  const items: ActivityItem[] = page?.items || [];

  const filteredLogs = items.filter((item) => {
    const q = searchQuery.trim().toLowerCase();
    const matches = !q || `${item.summary} ${item.actor_name || ''}`.toLowerCase().includes(q);
    if (activeTab === 'Candidate data access' || activeTab === 'Security') return false;
    if (activeTab === 'Offers and hires') return matches && /^(offer|hire)_/.test(item.event_type);
    return matches;
  });

  const isUnavailableCategory =
    activeTab === 'Candidate data access' || activeTab === 'Security';

  return (
    <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Employer', href: '/employer/dashboard' },
          { label: 'Activity Log' },
        ]}
        title="Hiring Activity"
        subtitle={`${org.name} · Recent hiring events. Sensitive activity details are redacted; this is not a complete compliance audit.`}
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

      {/* Filter Bar */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <FilterChips
              options={TABS.map((tab) => ({ value: tab, label: tab }))}
              value={activeTab}
              onChange={setActiveTab}
              ariaLabel="Filter activity log"
            />
            <SearchPill
              label="Search audit trail"
              placeholder="Search audit trail..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ width: 230 }}
            />
          </div>
          <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
            Search and filters apply to the current page.
          </span>
        </div>
      </Card>

      {isUnavailableCategory && (
        <Banner>This category is not available in the hiring feed.</Banner>
      )}

      {/* Activity Feed */}
      <Card>
        {resource.loading ? (
          <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <span className="fm-sr-only" role="status">
              Loading…
            </span>
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        ) : resource.error ? (
          <Banner
            action={
              <Button variant="sm" onClick={resource.reload}>
                Retry
              </Button>
            }
          >
            <strong>Could not load activity log.</strong>{' '}
            {resource.error instanceof ApiError ? resource.error.message : 'Could not load activity log.'}
          </Banner>
        ) : filteredLogs.length === 0 ? (
          <EmptyState
            icon="activity"
            title="No activity found on this page"
            description={
              isUnavailableCategory
                ? 'Select “All activity” or “Offers and hires” to view recorded hiring events.'
                : 'Try clearing your search or switching back to all activity.'
            }
            actionLabel={activeTab !== 'All activity' || searchQuery ? 'Show All Activity' : 'Open Hiring Overview'}
            onAction={
              activeTab !== 'All activity' || searchQuery
                ? () => {
                    setActiveTab('All activity');
                    setSearchQuery('');
                  }
                : undefined
            }
            actionHref={activeTab === 'All activity' && !searchQuery ? '/employer/hiring' : undefined}
          />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              {filteredLogs.map((entry, idx) => (
                <div
                  key={`${entry.created_at}-${idx}`}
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
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0, flex: '1 1 260px' }}>
                    <Avatar name={entry.actor_name || 'S'} size={36} />
                    <div style={{ minWidth: 0 }}>
                      <p style={{ margin: 0, fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)' }}>
                        {entry.summary}
                      </p>
                      <div style={{ marginTop: 2, display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 12, color: 'var(--fm-muted)' }}>
                        <span>{entry.actor_name || 'System'}</span>
                        <span>· {new Date(entry.created_at).toLocaleString()}</span>
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Badge variant="neutral">{entry.event_type}</Badge>
                    {entry.link_url && (
                      <Link href={entry.link_url} className="fm-btn fm-btn--sm">
                        View
                        <Icon name="chevronRight" size={14} />
                      </Link>
                    )}
                  </div>
                </div>
              ))}
            </div>

            {page && page.total > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, fontSize: 13, color: 'var(--fm-muted)' }}>
                <span>
                  {offset + 1}–{offset + items.length} of {page.total}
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
                    disabled={!page.has_more}
                    onClick={() => setOffset((n) => n + limit)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </div>
        )}
      </Card>
    </div>
  );
}

function EmployerActivityContent() {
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
    return <EmployerActivitySkeletonContent />;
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
          icon="activity"
          title="No active employer organization"
          description="Create or activate an employer organization before viewing hiring activity."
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
          <label htmlFor="activity-org-select" style={{ fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)' }}>
            Organization
          </label>
          <select
            id="activity-org-select"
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
    <EmployerActivityInner
      key={org.id}
      org={org}
      orgs={orgState.orgs}
      onSwitchOrg={(id) => router.push(`${pathname}?org_id=${encodeURIComponent(id)}`)}
    />
  );
}

export default function EmployerActivityPage() {
  return (
    <ToastProvider>
      <AppShell role="employer">
        <Suspense fallback={<EmployerActivitySkeletonContent />}>
          <EmployerActivityContent />
        </Suspense>
      </AppShell>
    </ToastProvider>
  );
}
