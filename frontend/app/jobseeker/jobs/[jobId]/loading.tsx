'use client';

import React from 'react';
import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonRow,
} from '@/components/ui/index';

export function JobDetailSkeletonContent() {
  return (
    <div className="space-y-6" style={{ maxWidth: 1040 }}>
      {/* Breadcrumb + PageHeader skeleton */}
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={14} width={160} />
          <Skeleton height={32} width={320} style={{ marginTop: 10 }} />
          <Skeleton height={16} width={280} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={40} width={96} style={{ borderRadius: 12 }} />
          <Skeleton height={40} width={96} style={{ borderRadius: 12 }} />
          <Skeleton height={40} width={120} style={{ borderRadius: 12 }} />
        </div>
      </div>

      {/* Quick metrics strip skeleton */}
      <Card>
        <div className="fm-row">
          {[1, 2, 3, 4].map((i) => (
            <div
              key={i}
              style={{
                flex: '1 1 180px',
                minWidth: 0,
                padding: 12,
                borderRadius: 'var(--fm-r-sm)',
                background: 'var(--fm-bg)',
                border: '1px solid var(--fm-border)',
              }}
            >
              <Skeleton height={12} width={90} />
              <Skeleton height={18} width="80%" style={{ marginTop: 8 }} />
            </div>
          ))}
        </div>
      </Card>

      {/* 2-column Bento skeleton */}
      <div className="fm-row" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '2 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <SkeletonCard />
          <SkeletonCard />
          <Card>
            <Skeleton height={18} width={180} style={{ marginBottom: 14 }} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <SkeletonRow />
              <SkeletonRow />
            </div>
          </Card>
        </div>

        <aside style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <Skeleton height={16} width={140} style={{ marginBottom: 12 }} />
            <SkeletonRow />
            <SkeletonRow className="mt-3" />
            <Skeleton height={36} width="100%" style={{ marginTop: 14, borderRadius: 10 }} />
          </Card>
          <Card variant="soft">
            <Skeleton height={18} width={130} />
            <Skeleton height={14} width="90%" style={{ marginTop: 8 }} />
            <Skeleton height={38} width={140} style={{ marginTop: 14, borderRadius: 10 }} />
          </Card>
        </aside>
      </div>
    </div>
  );
}

export default function JobDetailLoading() {
  return (
    <AppShell role="jobseeker">
      <JobDetailSkeletonContent />
    </AppShell>
  );
}
