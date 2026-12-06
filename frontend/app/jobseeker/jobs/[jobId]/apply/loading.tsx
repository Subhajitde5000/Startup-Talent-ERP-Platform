'use client';

import React from 'react';
import {
  AppShell,
  Card,
  Skeleton,
  SkeletonRow,
} from '@/components/ui/index';

export function ApplySkeletonContent() {
  return (
    <div className="space-y-6" style={{ maxWidth: 880 }}>
      {/* PageHeader skeleton */}
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={14} width={180} />
          <Skeleton height={30} width={300} style={{ marginTop: 10 }} />
          <Skeleton height={16} width={260} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={36} width={100} style={{ borderRadius: 12 }} />
        </div>
      </div>

      {/* Stepper card skeleton */}
      <Card>
        <div className="fm-row" style={{ alignItems: 'center' }}>
          <Skeleton height={28} width="22%" style={{ borderRadius: 10 }} />
          <Skeleton height={28} width="22%" style={{ borderRadius: 10 }} />
          <Skeleton height={28} width="22%" style={{ borderRadius: 10 }} />
          <Skeleton height={28} width="22%" style={{ borderRadius: 10 }} />
        </div>
      </Card>

      {/* Form card skeleton */}
      <Card>
        <Skeleton height={20} width={240} />
        <Skeleton height={14} width="65%" style={{ marginTop: 8, marginBottom: 16 }} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 20 }}>
          <Skeleton height={40} width={96} style={{ borderRadius: 12 }} />
          <Skeleton height={40} width={120} style={{ borderRadius: 12 }} />
        </div>
      </Card>
    </div>
  );
}

export default function JobApplyLoading() {
  return (
    <AppShell role="jobseeker">
      <ApplySkeletonContent />
    </AppShell>
  );
}
