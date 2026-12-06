'use client';

import React from 'react';
import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
} from '@/components/ui/index';

export function StartupsSkeletonContent() {
  return (
    <div className="space-y-6">
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={32} width={260} />
          <Skeleton height={16} width={360} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={40} width={140} style={{ borderRadius: 12 }} />
        </div>
      </div>

      <Card variant="hero">
        <Skeleton height={22} width={180} />
        <Skeleton height={28} width={260} style={{ marginTop: 10 }} />
        <Skeleton height={16} width="60%" style={{ marginTop: 8 }} />
        <div style={{ display: 'flex', gap: 8, marginTop: 16 }}>
          <Skeleton height={36} width={170} style={{ borderRadius: 10 }} />
          <Skeleton height={36} width={140} style={{ borderRadius: 10 }} />
        </div>
      </Card>

      <Card>
        <div className="fm-row" style={{ alignItems: 'center' }}>
          <div style={{ flex: '2 1 240px' }}>
            <Skeleton height={40} width="100%" style={{ borderRadius: 12 }} />
          </div>
          <div style={{ flex: '1 1 150px' }}>
            <Skeleton height={40} width="100%" style={{ borderRadius: 12 }} />
          </div>
          <div style={{ flex: '1 1 150px' }}>
            <Skeleton height={40} width="100%" style={{ borderRadius: 12 }} />
          </div>
        </div>
      </Card>

      <div className="fm-row">
        <div style={{ flex: '1 1 280px' }}><SkeletonCard /></div>
        <div style={{ flex: '1 1 280px' }}><SkeletonCard /></div>
        <div style={{ flex: '1 1 280px' }}><SkeletonCard /></div>
      </div>
    </div>
  );
}

export default function StartupsLoading() {
  return (
    <AppShell role="jobseeker">
      <StartupsSkeletonContent />
    </AppShell>
  );
}
