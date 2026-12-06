'use client';

import React from 'react';
import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
} from '@/components/ui/index';

export function ApplicationsSkeletonContent() {
  return (
    <div className="space-y-6">
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={32} width={260} />
          <Skeleton height={16} width={340} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={36} width={86} style={{ borderRadius: 12 }} />
          <Skeleton height={36} width={80} style={{ borderRadius: 12 }} />
          <Skeleton height={36} width={150} style={{ borderRadius: 12 }} />
        </div>
      </div>

      <Card>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
          <Skeleton height={32} width={72} style={{ borderRadius: 999 }} />
          <Skeleton height={32} width={88} style={{ borderRadius: 999 }} />
          <Skeleton height={32} width={96} style={{ borderRadius: 999 }} />
          <Skeleton height={32} width={86} style={{ borderRadius: 999 }} />
        </div>
        <Skeleton height={40} width={320} style={{ borderRadius: 12 }} />
      </Card>

      <div className="fm-row">
        <div style={{ flex: '1 1 240px' }}><SkeletonCard /></div>
        <div style={{ flex: '1 1 240px' }}><SkeletonCard /></div>
        <div style={{ flex: '1 1 240px' }}><SkeletonCard /></div>
      </div>
    </div>
  );
}

export default function ApplicationsLoading() {
  return (
    <AppShell role="jobseeker">
      <ApplicationsSkeletonContent />
    </AppShell>
  );
}
