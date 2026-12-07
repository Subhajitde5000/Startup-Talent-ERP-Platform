'use client';

import React from 'react';
import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonRow,
} from '@/components/ui/index';

export function AtsSkeletonContent() {
  return (
    <div className="space-y-6" style={{ maxWidth: 1040, paddingBottom: 40 }}>
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={14} width={160} />
          <Skeleton height={32} width={300} style={{ marginTop: 10 }} />
          <Skeleton height={16} width={340} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={38} width={140} style={{ borderRadius: 12 }} />
          <Skeleton height={38} width={100} style={{ borderRadius: 12 }} />
        </div>
      </div>

      <Card>
        <Skeleton height={38} width={300} style={{ borderRadius: 10 }} />
        <Skeleton height={64} width="100%" style={{ marginTop: 12, borderRadius: 12 }} />
      </Card>

      <div className="fm-row" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '1 1 280px' }}>
          <Card>
            <div style={{ display: 'flex', justifyContent: 'center', padding: 14 }}>
              <Skeleton height={136} width={136} style={{ borderRadius: '50%' }} />
            </div>
            <SkeletonRow className="mt-3" />
            <SkeletonRow className="mt-2" />
          </Card>
        </div>
        <div style={{ flex: '2 1 480px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          <SkeletonCard />
          <SkeletonCard />
        </div>
      </div>
    </div>
  );
}

export default function AtsLoading() {
  return (
    <AppShell role="jobseeker">
      <AtsSkeletonContent />
    </AppShell>
  );
}
