'use client';

import React from 'react';
import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
} from '@/components/ui/index';

export function OffersSkeletonContent() {
  return (
    <div className="space-y-6" style={{ maxWidth: 1040 }}>
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={32} width={300} />
          <Skeleton height={16} width={380} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={40} width={140} style={{ borderRadius: 12 }} />
        </div>
      </div>

      <Card>
        <Skeleton height={18} width="80%" />
      </Card>

      <div style={{ display: 'flex', gap: 8 }}>
        <Skeleton height={36} width={100} style={{ borderRadius: 999 }} />
        <Skeleton height={36} width={110} style={{ borderRadius: 999 }} />
        <Skeleton height={36} width={160} style={{ borderRadius: 999 }} />
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <SkeletonCard />
        <SkeletonCard />
      </div>
    </div>
  );
}

export default function OffersLoading() {
  return (
    <AppShell role="jobseeker">
      <OffersSkeletonContent />
    </AppShell>
  );
}
