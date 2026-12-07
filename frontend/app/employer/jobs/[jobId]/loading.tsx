import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow, SkeletonStat } from '@/components/ui/index';

export function EmployerJobDetailSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      {/* Header */}
      <div className="fm-header">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={210} height={14} />
          <Skeleton width={320} height={38} />
          <Skeleton width={360} height={16} />
        </div>
        <div className="fm-header__actions">
          <Skeleton width={155} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={115} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      {/* Stat Cards */}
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
      </div>

      {/* Tabs + Content */}
      <div style={{ display: 'flex', gap: 8 }}>
        <Skeleton width={110} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={115} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
      </div>

      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={200} height={22} />
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>
      </Card>
    </div>
  );
}

export default function EmployerJobDetailLoading() {
  return (
    <AppShell role="employer">
      <EmployerJobDetailSkeletonContent />
    </AppShell>
  );
}
