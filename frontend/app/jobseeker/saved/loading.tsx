'use client';

import React from 'react';
import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
} from '@/components/ui/index';

export function SavedJobsSkeletonContent() {
  return (
    <div className="space-y-6" style={{ maxWidth: 1040 }}>
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={32} width={280} />
          <Skeleton height={16} width={360} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={40} width={88} style={{ borderRadius: 12 }} />
          <Skeleton height={40} width={150} style={{ borderRadius: 12 }} />
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8 }}>
        <Skeleton height={34} width={84} style={{ borderRadius: 999 }} />
        <Skeleton height={34} width={76} style={{ borderRadius: 999 }} />
        <Skeleton height={34} width={116} style={{ borderRadius: 999 }} />
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <SkeletonCard />
        <SkeletonCard />
        <SkeletonCard />
      </div>
    </div>
  );
}

export default function SavedJobsLoading() {
  return (
    <AppShell role="jobseeker">
      <SavedJobsSkeletonContent />
    </AppShell>
  );
}
