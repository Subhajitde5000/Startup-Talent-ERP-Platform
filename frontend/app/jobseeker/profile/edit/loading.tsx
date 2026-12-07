'use client';

import React from 'react';
import {
  AppShell,
  Skeleton,
  SkeletonCard,
} from '@/components/ui/index';

export function ProfileEditSkeletonContent() {
  return (
    <div className="space-y-6" style={{ maxWidth: 880, paddingBottom: 40 }}>
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={14} width={160} />
          <Skeleton height={32} width={320} style={{ marginTop: 10 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={38} width={90} style={{ borderRadius: 12 }} />
          <Skeleton height={38} width={120} style={{ borderRadius: 12 }} />
        </div>
      </div>

      <SkeletonCard />
      <SkeletonCard />
      <SkeletonCard />
    </div>
  );
}

export default function ProfileEditLoading() {
  return (
    <AppShell role="jobseeker">
      <ProfileEditSkeletonContent />
    </AppShell>
  );
}
