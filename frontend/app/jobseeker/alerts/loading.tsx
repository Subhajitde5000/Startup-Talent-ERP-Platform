'use client';

import React from 'react';
import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
} from '@/components/ui/index';

export function AlertsSkeletonContent() {
  return (
    <div className="space-y-6" style={{ maxWidth: 1040 }}>
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={32} width={280} />
          <Skeleton height={16} width={360} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={40} width={160} style={{ borderRadius: 12 }} />
        </div>
      </div>

      <Card>
        <Skeleton height={18} width="70%" />
      </Card>

      <div style={{ display: 'flex', gap: 8 }}>
        <Skeleton height={36} width={120} style={{ borderRadius: 999 }} />
        <Skeleton height={36} width={140} style={{ borderRadius: 999 }} />
        <Skeleton height={36} width={110} style={{ borderRadius: 999 }} />
        <Skeleton height={36} width={110} style={{ borderRadius: 999 }} />
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <SkeletonCard />
        <SkeletonCard />
      </div>
    </div>
  );
}

export default function AlertsLoading() {
  return (
    <AppShell role="jobseeker">
      <AlertsSkeletonContent />
    </AppShell>
  );
}
