'use client';

import React from 'react';
import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonRow,
} from '@/components/ui/index';

export function JobsSkeletonContent() {
  return (
    <div className="space-y-6">
      {/* PageHeader skeleton */}
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={32} width={320} />
          <Skeleton height={16} width={380} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={40} width={140} style={{ borderRadius: 12 }} />
        </div>
      </div>

      {/* Search & sort toolbar skeleton */}
      <Card>
        <div className="fm-row" style={{ alignItems: 'center' }}>
          <div style={{ flex: '2 1 260px' }}>
            <Skeleton height={42} width="100%" style={{ borderRadius: 12 }} />
          </div>
          <div style={{ flex: '1 1 200px' }}>
            <Skeleton height={42} width="100%" style={{ borderRadius: 12 }} />
          </div>
          <div style={{ flex: '0 0 auto' }}>
            <Skeleton height={42} width={110} style={{ borderRadius: 12 }} />
          </div>
        </div>
      </Card>

      {/* Main 2-column directory skeleton */}
      <div className="fm-row" style={{ alignItems: 'flex-start' }}>
        <aside style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <Skeleton height={18} width={100} style={{ marginBottom: 14 }} />
            <SkeletonRow />
            <SkeletonRow className="mt-3" />
            <SkeletonRow className="mt-3" />
          </Card>
          <Card variant="soft">
            <Skeleton height={16} width={140} />
            <Skeleton height={14} width="85%" style={{ marginTop: 8 }} />
            <Skeleton height={32} width={130} style={{ marginTop: 12, borderRadius: 10 }} />
          </Card>
        </aside>

        <div style={{ flex: '2 1 540px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <SkeletonCard />
          <SkeletonCard />
          <SkeletonCard />
        </div>
      </div>
    </div>
  );
}

export default function JobSeekerJobsLoading() {
  return (
    <AppShell role="jobseeker">
      <JobsSkeletonContent />
    </AppShell>
  );
}
