'use client';

import React from 'react';
import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonRow,
} from '@/components/ui/index';

export function PracticeSessionSkeletonContent() {
  return (
    <div className="space-y-6" style={{ maxWidth: 880, paddingBottom: 40 }}>
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={14} width={160} />
          <Skeleton height={30} width={280} style={{ marginTop: 10 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={36} width={100} style={{ borderRadius: 12 }} />
        </div>
      </div>

      <Card variant="hero">
        <Skeleton height={16} width={160} />
        <Skeleton height={24} width={260} style={{ marginTop: 8 }} />
        <Skeleton height={14} width={180} style={{ marginTop: 6 }} />
      </Card>

      <Card>
        <Skeleton height={18} width={180} style={{ marginBottom: 14 }} />
        <SkeletonRow />
        <SkeletonRow className="mt-3" />
        <Skeleton height={96} width="100%" style={{ marginTop: 16, borderRadius: 12 }} />
      </Card>
    </div>
  );
}

export default function PracticeSessionLoading() {
  return (
    <AppShell role="jobseeker">
      <PracticeSessionSkeletonContent />
    </AppShell>
  );
}
