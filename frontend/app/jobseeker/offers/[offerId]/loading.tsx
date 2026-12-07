'use client';

import React from 'react';
import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonRow,
} from '@/components/ui/index';

export function OfferDetailSkeletonContent() {
  return (
    <div className="space-y-6" style={{ maxWidth: 1040 }}>
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={14} width={180} />
          <Skeleton height={32} width={300} style={{ marginTop: 10 }} />
          <Skeleton height={16} width={240} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={38} width={115} style={{ borderRadius: 12 }} />
          <Skeleton height={38} width={90} style={{ borderRadius: 12 }} />
          <Skeleton height={38} width={135} style={{ borderRadius: 12 }} />
        </div>
      </div>

      <Card>
        <SkeletonRow />
        <div className="fm-row" style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--fm-border)' }}>
          {[1, 2, 3, 4].map((i) => (
            <div key={i} style={{ flex: '1 1 160px', minWidth: 0 }}>
              <Skeleton height={12} width={90} />
              <Skeleton height={18} width="75%" style={{ marginTop: 8 }} />
            </div>
          ))}
        </div>
      </Card>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <Skeleton height={36} width={90} style={{ borderRadius: 999 }} />
        <Skeleton height={36} width={150} style={{ borderRadius: 999 }} />
        <Skeleton height={36} width={120} style={{ borderRadius: 999 }} />
        <Skeleton height={36} width={130} style={{ borderRadius: 999 }} />
      </div>

      <SkeletonCard />
      <SkeletonCard />
    </div>
  );
}

export default function OfferDetailLoading() {
  return (
    <AppShell role="jobseeker">
      <OfferDetailSkeletonContent />
    </AppShell>
  );
}
