'use client';

import React from 'react';
import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonCircle,
  SkeletonRow,
} from '@/components/ui/index';

export function ProfileSkeletonContent() {
  return (
    <div className="space-y-6" style={{ maxWidth: 1040, paddingBottom: 40 }}>
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={14} width={180} />
          <Skeleton height={32} width={280} style={{ marginTop: 10 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={38} width={120} style={{ borderRadius: 12 }} />
          <Skeleton height={38} width={120} style={{ borderRadius: 12 }} />
        </div>
      </div>

      <Card>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <SkeletonCircle size={72} />
          <div style={{ flex: 1 }}>
            <Skeleton height={24} width={220} />
            <Skeleton height={16} width={300} style={{ marginTop: 8 }} />
            <Skeleton height={14} width={240} style={{ marginTop: 8 }} />
          </div>
        </div>
        <SkeletonRow className="mt-4" />
      </Card>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <Skeleton height={36} width={130} style={{ borderRadius: 999 }} />
        <Skeleton height={36} width={150} style={{ borderRadius: 999 }} />
        <Skeleton height={36} width={160} style={{ borderRadius: 999 }} />
        <Skeleton height={36} width={180} style={{ borderRadius: 999 }} />
      </div>

      <SkeletonCard />
    </div>
  );
}

export default function ProfileLoading() {
  return (
    <AppShell role="jobseeker">
      <ProfileSkeletonContent />
    </AppShell>
  );
}
