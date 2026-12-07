'use client';

import React from 'react';
import {
  AppShell,
  Card,
  Skeleton,
  SkeletonTable,
} from '@/components/ui/index';

export function OfferCompareSkeletonContent() {
  return (
    <div className="space-y-6">
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={14} width={160} />
          <Skeleton height={32} width={280} style={{ marginTop: 10 }} />
          <Skeleton height={16} width={380} style={{ marginTop: 8 }} />
        </div>
      </div>

      <Card>
        <SkeletonTable rows={6} />
      </Card>
    </div>
  );
}

export default function OfferCompareLoading() {
  return (
    <AppShell role="jobseeker">
      <OfferCompareSkeletonContent />
    </AppShell>
  );
}
