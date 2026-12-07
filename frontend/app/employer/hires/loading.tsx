import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow, SkeletonStat } from '@/components/ui/index';

export function EmployerHiresSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      {/* Header */}
      <div className="fm-header">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={170} height={14} />
          <Skeleton width={260} height={38} />
          <Skeleton width={360} height={16} />
        </div>
        <div className="fm-header__actions">
          <Skeleton width={155} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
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

      {/* Filter Chips */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <Skeleton width={135} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={115} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={85} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={64} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
      </div>

      {/* Hires List */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>
      </Card>
    </div>
  );
}

export default function EmployerHiresLoading() {
  return (
    <AppShell role="employer">
      <EmployerHiresSkeletonContent />
    </AppShell>
  );
}
