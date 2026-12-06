'use client';

import React from 'react';
import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
} from '@/components/ui/index';

export function NewResumeSkeletonContent() {
  return (
    <div className="space-y-6" style={{ maxWidth: 880 }}>
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={14} width={160} />
          <Skeleton height={32} width={260} style={{ marginTop: 10 }} />
          <Skeleton height={16} width={380} style={{ marginTop: 8 }} />
        </div>
      </div>

      <Card>
        <Skeleton height={20} width={280} style={{ marginBottom: 16 }} />
        <div className="fm-row">
          <div style={{ flex: '1 1 220px' }}><SkeletonCard /></div>
          <div style={{ flex: '1 1 220px' }}><SkeletonCard /></div>
          <div style={{ flex: '1 1 220px' }}><SkeletonCard /></div>
        </div>
      </Card>
    </div>
  );
}

export default function NewResumeLoading() {
  return (
    <AppShell role="jobseeker">
      <NewResumeSkeletonContent />
    </AppShell>
  );
}
