'use client';

import React from 'react';
import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
} from '@/components/ui/index';

export function InterviewsSkeletonContent() {
  return (
    <div className="space-y-6" style={{ maxWidth: 1040 }}>
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={32} width={320} />
          <Skeleton height={16} width={380} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={40} width={150} style={{ borderRadius: 12 }} />
        </div>
      </div>

      <Card>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
          <Skeleton height={34} width={110} style={{ borderRadius: 999 }} />
          <Skeleton height={34} width={125} style={{ borderRadius: 999 }} />
          <Skeleton height={34} width={86} style={{ borderRadius: 999 }} />
        </div>
        <Skeleton height={40} width={320} style={{ borderRadius: 12 }} />
      </Card>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <SkeletonCard />
        <SkeletonCard />
      </div>
    </div>
  );
}

export default function InterviewsLoading() {
  return (
    <AppShell role="jobseeker">
      <InterviewsSkeletonContent />
    </AppShell>
  );
}
