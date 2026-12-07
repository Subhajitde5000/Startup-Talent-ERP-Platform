'use client';

import React from 'react';
import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonStat,
} from '@/components/ui/index';

export function ResumesSkeletonContent() {
  return (
    <div className="space-y-6" style={{ maxWidth: 1040 }}>
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={32} width={320} />
          <Skeleton height={16} width={400} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={40} width={140} style={{ borderRadius: 12 }} />
        </div>
      </div>

      <div className="fm-row">
        <div style={{ flex: '1 1 200px' }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 200px' }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 200px' }}><SkeletonStat /></div>
      </div>

      <Card>
        <div className="fm-row" style={{ alignItems: 'center' }}>
          <div style={{ flex: '2 1 240px' }}>
            <Skeleton height={40} width="100%" style={{ borderRadius: 12 }} />
          </div>
          <div style={{ flex: '1 1 180px' }}>
            <Skeleton height={40} width="100%" style={{ borderRadius: 12 }} />
          </div>
        </div>
      </Card>

      <div className="fm-row">
        <div style={{ flex: '1 1 280px' }}><SkeletonCard /></div>
        <div style={{ flex: '1 1 280px' }}><SkeletonCard /></div>
        <div style={{ flex: '1 1 280px' }}><SkeletonCard /></div>
      </div>
    </div>
  );
}

export default function ResumesLoading() {
  return (
    <AppShell role="jobseeker">
      <ResumesSkeletonContent />
    </AppShell>
  );
}
