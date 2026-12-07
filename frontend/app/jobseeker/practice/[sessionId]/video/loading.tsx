'use client';

import React from 'react';
import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonRow,
} from '@/components/ui/index';

export function VideoStudioSkeletonContent() {
  return (
    <div className="space-y-6" style={{ paddingBottom: 40 }}>
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={14} width={200} />
          <Skeleton height={30} width={280} style={{ marginTop: 10 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={36} width={100} style={{ borderRadius: 12 }} />
        </div>
      </div>

      <Card variant="hero">
        <Skeleton height={16} width={180} />
        <Skeleton height={24} width={240} style={{ marginTop: 8 }} />
      </Card>

      <div className="fm-row" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '1 1 340px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton height={240} width="100%" style={{ borderRadius: 16 }} />
          <div className="fm-row" style={{ gap: 10 }}>
            <Skeleton height={68} width="30%" style={{ borderRadius: 12 }} />
            <Skeleton height={68} width="30%" style={{ borderRadius: 12 }} />
            <Skeleton height={68} width="30%" style={{ borderRadius: 12 }} />
          </div>
        </div>
        <div style={{ flex: '2 1 460px' }}>
          <Card>
            <Skeleton height={20} width={220} style={{ marginBottom: 14 }} />
            <SkeletonRow />
            <SkeletonRow className="mt-3" />
            <Skeleton height={110} width="100%" style={{ marginTop: 16, borderRadius: 12 }} />
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function VideoStudioLoading() {
  return (
    <AppShell role="jobseeker">
      <VideoStudioSkeletonContent />
    </AppShell>
  );
}
