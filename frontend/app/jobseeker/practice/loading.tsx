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

export function PracticeHomeSkeletonContent() {
  return (
    <div className="space-y-6" style={{ maxWidth: 1040, paddingBottom: 40 }}>
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={32} width={260} />
          <Skeleton height={16} width={400} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={40} width={160} style={{ borderRadius: 12 }} />
          <Skeleton height={40} width={115} style={{ borderRadius: 12 }} />
        </div>
      </div>

      <div className="fm-row">
        <div style={{ flex: '1 1 180px' }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 180px' }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 180px' }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 180px' }}><SkeletonStat /></div>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <Skeleton height={34} width={110} style={{ borderRadius: 999 }} />
        <Skeleton height={34} width={100} style={{ borderRadius: 999 }} />
        <Skeleton height={34} width={120} style={{ borderRadius: 999 }} />
        <Skeleton height={34} width={125} style={{ borderRadius: 999 }} />
      </div>

      <div className="fm-row" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '2 1 520px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <SkeletonCard />
          <SkeletonCard />
        </div>
        <aside style={{ flex: '1 1 280px' }}>
          <Card>
            <Skeleton height={16} width={140} style={{ marginBottom: 12 }} />
            <SkeletonRow />
            <SkeletonRow className="mt-3" />
            <SkeletonRow className="mt-3" />
          </Card>
        </aside>
      </div>
    </div>
  );
}

export default function PracticeHomeLoading() {
  return (
    <AppShell role="jobseeker">
      <PracticeHomeSkeletonContent />
    </AppShell>
  );
}
