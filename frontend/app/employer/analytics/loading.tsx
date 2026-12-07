import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow, SkeletonStat } from '@/components/ui/index';

export function EmployerAnalyticsSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      {/* Header */}
      <div className="fm-header">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={170} height={14} />
          <Skeleton width={320} height={38} />
          <Skeleton width={380} height={16} />
        </div>
      </div>

      {/* 4 Stat Cards */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <div style={{ flex: '1 1 180px', minWidth: 0 }}>
          <SkeletonStat />
        </div>
        <div style={{ flex: '1 1 180px', minWidth: 0 }}>
          <SkeletonStat />
        </div>
        <div style={{ flex: '1 1 180px', minWidth: 0 }}>
          <SkeletonStat />
        </div>
        <div style={{ flex: '1 1 180px', minWidth: 0 }}>
          <SkeletonStat />
        </div>
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 8 }}>
        <Skeleton width={95} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={85} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={85} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={95} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
      </div>

      {/* Content 1.5:1 */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <Card style={{ flex: '1.5 1 380px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={210} height={22} />
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </Card>
        <Card style={{ flex: '1 1 280px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Skeleton width={170} height={20} />
            <Skeleton width="90%" height={14} />
          </div>
        </Card>
      </div>
    </div>
  );
}

export default function EmployerAnalyticsLoading() {
  return (
    <AppShell role="employer">
      <EmployerAnalyticsSkeletonContent />
    </AppShell>
  );
}
