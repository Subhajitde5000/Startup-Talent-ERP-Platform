'use client';

import React from 'react';
import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonRow,
} from '@/components/ui/index';

export function ApplicationDetailSkeletonContent() {
  return (
    <div className="space-y-6" style={{ maxWidth: 1040 }}>
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={14} width={180} />
          <Skeleton height={32} width={320} style={{ marginTop: 10 }} />
          <Skeleton height={16} width={200} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={36} width={100} style={{ borderRadius: 12 }} />
        </div>
      </div>

      <Card>
        <SkeletonRow />
        <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--fm-border)' }}>
          <Skeleton height={14} width={180} style={{ marginBottom: 10 }} />
          <SkeletonRow />
        </div>
      </Card>

      <div style={{ display: 'flex', gap: 8 }}>
        <Skeleton height={36} width={100} style={{ borderRadius: 999 }} />
        <Skeleton height={36} width={130} style={{ borderRadius: 999 }} />
        <Skeleton height={36} width={100} style={{ borderRadius: 999 }} />
        <Skeleton height={36} width={80} style={{ borderRadius: 999 }} />
      </div>

      <div className="fm-row" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '2 1 520px' }}>
          <SkeletonCard />
        </div>
        <div style={{ flex: '1 1 280px' }}>
          <SkeletonCard />
        </div>
      </div>
    </div>
  );
}

export default function ApplicationDetailLoading() {
  return (
    <AppShell role="jobseeker">
      <ApplicationDetailSkeletonContent />
    </AppShell>
  );
}
