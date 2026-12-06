'use client';

import React from 'react';
import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
} from '@/components/ui/index';

export function TailorSkeletonContent() {
  return (
    <div className="space-y-6" style={{ maxWidth: 1040, paddingBottom: 40 }}>
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={14} width={180} />
          <Skeleton height={32} width={300} style={{ marginTop: 10 }} />
          <Skeleton height={16} width={360} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={30} width={96} style={{ borderRadius: 999 }} />
        </div>
      </div>

      <Card>
        <div className="fm-row" style={{ alignItems: 'center' }}>
          <Skeleton height={28} width="45%" style={{ borderRadius: 10 }} />
          <Skeleton height={28} width="45%" style={{ borderRadius: 10 }} />
        </div>
      </Card>

      <SkeletonCard />
    </div>
  );
}

export default function TailorLoading() {
  return (
    <AppShell role="jobseeker">
      <TailorSkeletonContent />
    </AppShell>
  );
}
