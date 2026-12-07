'use client';

import React from 'react';
import {
  AppShell,
  Skeleton,
  SkeletonCard,
} from '@/components/ui/index';

export function RubricSkeletonContent() {
  return (
    <div className="space-y-6" style={{ maxWidth: 1040, paddingBottom: 40 }}>
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={14} width={180} />
          <Skeleton height={32} width={280} style={{ marginTop: 10 }} />
          <Skeleton height={16} width={380} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={40} width={200} style={{ borderRadius: 12 }} />
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <SkeletonCard />
        <SkeletonCard />
        <SkeletonCard />
      </div>
    </div>
  );
}

export default function RubricLoading() {
  return (
    <AppShell role="jobseeker">
      <RubricSkeletonContent />
    </AppShell>
  );
}
