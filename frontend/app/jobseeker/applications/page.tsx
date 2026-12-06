'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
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
  SkeletonCard,
  SkeletonTable,
  ToastProvider,
} from '@/components/ui/index';
import {
  api,
  useCareerSearch,
  useCareerResource,
  applicationView,
  stageLabels,
  errorLabel,
} from '@/components/career-data';
import type { UserMeRead } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { ApplicationsSkeletonContent } from './loading';

const STAGES = ['All', ...Object.values(stageLabels)];

function stageBadgeVariant(stageKey: string): 'soft' | 'warn' | 'neutral' {
  if (stageKey === 'interview' || stageKey === 'offered' || stageKey === 'hired') return 'soft';
  if (stageKey === 'shortlisted') return 'warn';
  return 'neutral';
}

function ApplicationTrackerContent() {
  const { user } = useAuth() as { user: UserMeRead | null };
  const [viewMode, setViewMode] = useState<'board' | 'list'>('board');
  const [stageFilter, setStageFilter] = useState('All');
  const [search, setSearch] = useState('');

  const searchQuery = useCareerSearch(search);
  const stageKey = Object.keys(stageLabels).find(
    (k) => stageLabels[k as keyof typeof stageLabels] === stageFilter
  ) as keyof typeof stageLabels | undefined;
  const query = {
    stage: stageKey,
    q: searchQuery || undefined,
    limit: 20,
  };
  const key = JSON.stringify(query);
  const [pagination, setPagination] = useState({ key: '', offset: 0 });
  const offset = pagination.key === key ? pagination.offset : 0;

  const resource = useCareerResource(`applications:${key}:${offset}`, (signal) =>
    api.careers.applications({ ...query, offset }, signal)
  );
  const filtered = (resource.data?.items || []).map(applicationView);

  const stageCounts: Record<string, number> = resource.data
    ? Object.fromEntries(
        Object.entries(resource.data.stage_counts || {}).map(([k, v]) => [
          stageLabels[k as keyof typeof stageLabels] || k,
          v as number,
        ])
      )
    : {};
  if (resource.data) {
    stageCounts.All = Object.values(resource.data.stage_counts || {}).reduce(
      (a: number, b) => a + Number(b),
      0
    );
  }

  const pageData = resource.data;
  const hasFilters = stageFilter !== 'All' || Boolean(search.trim());

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      <div className="space-y-6">
        <PageHeader
          title="Applications Pipeline"
          subtitle="Track your submitted applications and actual stage changes."
          actions={
            <>
              <Button
                variant={viewMode === 'board' ? 'dark' : 'ghost'}
                className="fm-btn--sm"
                aria-label="Kanban board view"
                aria-pressed={viewMode === 'board'}
                onClick={() => setViewMode('board')}
              >
                <Icon name="pipeline" size={14} />
                Board
              </Button>
              <Button
                variant={viewMode === 'list' ? 'dark' : 'ghost'}
                className="fm-btn--sm"
                aria-label="Table list view"
                aria-pressed={viewMode === 'list'}
                onClick={() => setViewMode('list')}
              >
                <Icon name="tasks" size={14} />
                List
              </Button>
              <Link
                href="/jobseeker/jobs"
                className="fm-btn fm-btn--primary fm-btn--sm"
                style={{ backgroundColor: 'var(--fm-green-soft)', color: 'var(--fm-green-deep)' }}
              >
                <Icon name="search" size={14} />
                Browse New Jobs
              </Link>
            </>
          }
        />

        {/* Filter bar */}
        <Card>
          <div style={{ overflowX: 'auto', minWidth: 0, paddingBottom: 4 }}>
            <FilterChips
              ariaLabel="Filter applications by stage"
              value={stageFilter}
              onChange={setStageFilter}
              options={STAGES.map((s) => ({
                value: s,
                label: `${s} (${resource.data ? stageCounts[s] || 0 : '—'})`,
              }))}
            />
          </div>

          <div
            style={{
              marginTop: 12,
              paddingTop: 12,
              borderTop: '1px solid var(--fm-border)',
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <div style={{ flex: '1 1 220px', maxWidth: 360, position: 'relative' }}>
              <span
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  left: 14,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--fm-muted)',
                  display: 'inline-flex',
                  pointerEvents: 'none',
                }}
              >
                <Icon name="search" size={15} />
              </span>
              <input
                type="text"
                aria-label="Search applications"
                maxLength={100}
                placeholder="Search by role or company..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="fm-input"
                style={{ paddingLeft: 40 }}
              />
            </div>

            <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
              Showing <strong style={{ color: 'var(--fm-ink)' }}>{filtered.length}</strong>{' '}
              {filtered.length === 1 ? 'application' : 'applications'}
            </span>
          </div>
        </Card>

        {resource.loading ? (
          viewMode === 'list' ? (
            <Card>
              <SkeletonTable rows={4} />
            </Card>
          ) : (
            <div className="fm-row">
              <div style={{ flex: '1 1 240px' }}><SkeletonCard /></div>
              <div style={{ flex: '1 1 240px' }}><SkeletonCard /></div>
              <div style={{ flex: '1 1 240px' }}><SkeletonCard /></div>
            </div>
          )
        ) : resource.error ? (
          <Banner
            action={
              <Button variant="ghost" className="fm-btn--sm" onClick={resource.reload}>
                Retry
              </Button>
            }
          >
            <strong>Could not load applications:</strong> {errorLabel(resource.error)}
          </Banner>
        ) : !filtered.length ? (
          <Card>
            <EmptyState
              icon="hiring"
              title="No matching applications"
              description={
                hasFilters
                  ? 'No applications match your current stage or search filter.'
                  : 'Browse open roles and submit an application to track your progress here.'
              }
              actionLabel={hasFilters ? 'Reset filters' : 'Browse jobs'}
              actionHref={hasFilters ? undefined : '/jobseeker/jobs'}
              onAction={
                hasFilters
                  ? () => {
                      setStageFilter('All');
                      setSearch('');
                    }
                  : undefined
              }
            />
          </Card>
        ) : viewMode === 'board' ? (
          <div style={{ overflowX: 'auto', minWidth: 0, paddingBottom: 8 }}>
            <div style={{ display: 'flex', gap: 14, minWidth: 920 }}>
              {(stageFilter === 'All' ? Object.values(stageLabels) : [stageFilter]).map((colStage) => {
                const colItems = filtered.filter((a) => a.stage === colStage);
                return (
                  <div
                    key={colStage}
                    style={{
                      flex: 1,
                      minWidth: 220,
                      display: 'flex',
                      flexDirection: 'column',
                      borderRadius: 'var(--fm-r-md)',
                      border: '1px solid var(--fm-border)',
                      background: 'var(--fm-bg)',
                      padding: 12,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10, padding: '0 4px' }}>
                      <h3 style={{ margin: 0, fontSize: 12, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: 'var(--fm-ink)' }}>
                        {colStage}
                      </h3>
                      <Badge variant="neutral">{colItems.length}</Badge>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1 }}>
                      {colItems.length === 0 ? (
                        <div
                          style={{
                            borderRadius: 'var(--fm-r-sm)',
                            border: '1px dashed var(--fm-border)',
                            padding: 16,
                            textAlign: 'center',
                            fontSize: 12,
                            color: 'var(--fm-muted)',
                          }}
                        >
                          No applications on this page in {colStage}
                        </div>
                      ) : (
                        colItems.map((app) => (
                          <Card key={app.id} style={{ padding: 14 }}>
                            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                              <span
                                aria-hidden="true"
                                style={{
                                  width: 36,
                                  height: 36,
                                  borderRadius: 10,
                                  background: 'var(--fm-track)',
                                  border: '1px solid var(--fm-border)',
                                  display: 'grid',
                                  placeItems: 'center',
                                  fontWeight: 700,
                                  fontSize: 12,
                                  color: 'var(--fm-ink)',
                                  flexShrink: 0,
                                }}
                              >
                                {app.logo || app.company?.[0] || 'A'}
                              </span>
                              <div style={{ minWidth: 0, flex: 1 }}>
                                <Link
                                  href={`/jobseeker/applications/${app.id}`}
                                  style={{ fontSize: 13, fontWeight: 700, color: 'var(--fm-ink)', textDecoration: 'none', display: 'block', overflowWrap: 'anywhere' }}
                                >
                                  {app.title}
                                </Link>
                                <span style={{ fontSize: 12, color: 'var(--fm-muted)', display: 'block', overflowWrap: 'anywhere' }}>
                                  {app.company}
                                </span>
                              </div>
                            </div>

                            <p style={{ margin: '10px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                              {app.salaryExpectation}
                            </p>

                            <div
                              style={{
                                marginTop: 10,
                                paddingTop: 8,
                                borderTop: '1px solid var(--fm-border)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 8,
                                fontSize: 12,
                                color: 'var(--fm-muted)',
                              }}
                            >
                              <span>Applied {app.appliedDate}</span>
                              <Link
                                href={`/jobseeker/applications/${app.id}`}
                                className="fm-btn fm-btn--ghost fm-btn--sm"
                              >
                                View
                                <Icon name="chevronRight" size={12} />
                              </Link>
                            </div>
                          </Card>
                        ))
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <Card>
            <div style={{ overflowX: 'auto', minWidth: 0 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--fm-border)', color: 'var(--fm-muted)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                    <th style={{ padding: '10px 12px' }}>Role & Company</th>
                    <th style={{ padding: '10px 12px' }}>Stage</th>
                    <th style={{ padding: '10px 12px' }}>Applied Date</th>
                    <th style={{ padding: '10px 12px' }}>Next Step</th>
                    <th style={{ padding: '10px 12px', textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((app) => (
                    <tr key={app.id} style={{ borderBottom: '1px solid var(--fm-border)' }}>
                      <td style={{ padding: '12px' }}>
                        <Link
                          href={`/jobseeker/applications/${app.id}`}
                          style={{ fontWeight: 700, color: 'var(--fm-ink)', textDecoration: 'none', display: 'block' }}
                        >
                          {app.title}
                        </Link>
                        <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                          {app.company}
                        </span>
                      </td>
                      <td style={{ padding: '12px' }}>
                        <Badge variant={stageBadgeVariant(app.stageKey)}>{app.stage}</Badge>
                      </td>
                      <td style={{ padding: '12px', color: 'var(--fm-muted)' }}>{app.appliedDate}</td>
                      <td style={{ padding: '12px', color: 'var(--fm-muted)' }}>Not available in this step</td>
                      <td style={{ padding: '12px', textAlign: 'right' }}>
                        <Link href={`/jobseeker/applications/${app.id}`} className="fm-btn fm-btn--ghost fm-btn--sm">
                          Details
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {pageData && pageData.total > pageData.limit && (
          <nav
            aria-label="Applications pagination"
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, fontSize: 12, color: 'var(--fm-muted)' }}
          >
            <Button
              variant="ghost"
              className="fm-btn--sm"
              disabled={!pageData.offset}
              onClick={() => setPagination({ key, offset: Math.max(0, pageData.offset - pageData.limit) })}
            >
              Previous
            </Button>
            <span>
              {pageData.offset + 1}–{Math.min(pageData.offset + pageData.limit, pageData.total)} of {pageData.total}
            </span>
            <Button
              variant="ghost"
              className="fm-btn--sm"
              disabled={!(pageData.has_more ?? pageData.offset + pageData.limit < pageData.total)}
              onClick={() => setPagination({ key, offset: pageData.offset + pageData.limit })}
            >
              Next
            </Button>
          </nav>
        )}
      </div>
    </AppShell>
  );
}

export default function ApplicationTrackerPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><ApplicationsSkeletonContent /></AppShell>}>
        <ApplicationTrackerContent />
      </Suspense>
    </ToastProvider>
  );
}
