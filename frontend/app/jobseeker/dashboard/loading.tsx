'use client';

import React from 'react';
import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonRow,
  SkeletonStat,
} from '@/components/ui/index';

export function DashboardSkeletonContent() {
  return (
    <div className="space-y-6">
      {/* PageHeader skeleton */}
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={32} width={280} />
          <Skeleton height={16} width={360} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={40} width={150} style={{ borderRadius: 12 }} />
          <Skeleton height={40} width={130} style={{ borderRadius: 12 }} />
        </div>
      </div>

      {/* 3-card StatCard row skeleton */}
      <div className="fm-row">
        <div style={{ flex: '1 1 220px' }}>
          <SkeletonStat />
        </div>
        <div style={{ flex: '1 1 220px' }}>
          <SkeletonStat />
        </div>
        <div style={{ flex: '1 1 220px' }}>
          <SkeletonStat />
        </div>
      </div>

      {/* Main 2-column Bento layout skeleton */}
      <div className="fm-row" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '2 1 540px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="hero">
            <Skeleton height={18} width={180} />
            <Skeleton height={22} width="65%" style={{ marginTop: 12 }} />
            <Skeleton height={14} width="45%" style={{ marginTop: 8 }} />
            <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
              <Skeleton height={36} width={150} style={{ borderRadius: 10 }} />
              <Skeleton height={36} width={120} style={{ borderRadius: 10 }} />
            </div>
          </Card>

          <Card>
            <Skeleton height={18} width={140} style={{ marginBottom: 14 }} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <SkeletonCard />
              <SkeletonCard />
              <SkeletonCard />
            </div>
          </Card>

          <Card>
            <Skeleton height={18} width={160} style={{ marginBottom: 14 }} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
            </div>
          </Card>
        </div>

        <aside style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <Skeleton height={18} width={160} style={{ marginBottom: 14 }} />
            <div style={{ display: 'flex', justifyContent: 'center', padding: '12px 0' }}>
              <Skeleton height={136} width={136} style={{ borderRadius: '50%' }} />
            </div>
            <SkeletonRow className="mt-3" />
            <SkeletonRow className="mt-2" />
          </Card>

          <Card>
            <Skeleton height={18} width={130} style={{ marginBottom: 12 }} />
            <SkeletonRow />
            <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
              <Skeleton height={34} width={100} style={{ borderRadius: 10 }} />
              <Skeleton height={34} width={110} style={{ borderRadius: 10 }} />
            </div>
          </Card>

          <Card variant="soft">
            <Skeleton height={18} width={150} />
            <Skeleton height={14} width="90%" style={{ marginTop: 10 }} />
            <Skeleton height={14} width="70%" style={{ marginTop: 6 }} />
            <Skeleton height={38} width={190} style={{ marginTop: 14, borderRadius: 10 }} />
          </Card>
        </aside>
      </div>
    </div>
  );
}

export default function JobSeekerDashboardLoading() {
  return (
    <AppShell role="jobseeker">
      <DashboardSkeletonContent />
    </AppShell>
  );
}
