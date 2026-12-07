'use client';

import React from 'react';
import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonRow,
} from '@/components/ui/index';

export function PracticeReportSkeletonContent() {
  return (
    <div className="space-y-6" style={{ maxWidth: 1040, paddingBottom: 40 }}>
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={14} width={180} />
          <Skeleton height={32} width={300} style={{ marginTop: 10 }} />
          <Skeleton height={16} width={340} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={36} width={130} style={{ borderRadius: 12 }} />
          <Skeleton height={36} width={130} style={{ borderRadius: 12 }} />
        </div>
      </div>

      <Card>
        <SkeletonRow />
      </Card>

      <div style={{ display: 'flex', gap: 8 }}>
        <Skeleton height={36} width={140} style={{ borderRadius: 999 }} />
        <Skeleton height={36} width={120} style={{ borderRadius: 999 }} />
      </div>

      <div className="fm-row">
        <div style={{ flex: '1 1 280px' }}><SkeletonCard /></div>
        <div style={{ flex: '1 1 280px' }}><SkeletonCard /></div>
      </div>
    </div>
  );
}

export default function PracticeReportLoading() {
  return (
    <AppShell role="jobseeker">
      <PracticeReportSkeletonContent />
    </AppShell>
  );
}
