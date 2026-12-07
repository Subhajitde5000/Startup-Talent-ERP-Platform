'use client';

import React from 'react';
import {
  AppShell,
  Skeleton,
  SkeletonCard,
} from '@/components/ui/index';

export function DrillsSkeletonContent() {
  return (
    <div className="space-y-6" style={{ maxWidth: 1040, paddingBottom: 40 }}>
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={14} width={180} />
          <Skeleton height={32} width={260} style={{ marginTop: 10 }} />
          <Skeleton height={16} width={360} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={40} width={190} style={{ borderRadius: 12 }} />
        </div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <Skeleton height={34} width={72} style={{ borderRadius: 999 }} />
        <Skeleton height={34} width={120} style={{ borderRadius: 999 }} />
        <Skeleton height={34} width={140} style={{ borderRadius: 999 }} />
      </div>

      <div className="fm-row">
        <div style={{ flex: '1 1 280px' }}><SkeletonCard /></div>
        <div style={{ flex: '1 1 280px' }}><SkeletonCard /></div>
        <div style={{ flex: '1 1 280px' }}><SkeletonCard /></div>
      </div>
    </div>
  );
}

export default function DrillsLoading() {
  return (
    <AppShell role="jobseeker">
      <DrillsSkeletonContent />
    </AppShell>
  );
}
