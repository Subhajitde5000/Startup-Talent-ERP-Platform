import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow, SkeletonStat } from '@/components/ui/index';

export function EmployerInterviewsSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      {/* Header */}
      <div className="fm-header">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={190} height={14} />
          <Skeleton width={310} height={38} />
          <Skeleton width={380} height={16} />
        </div>
        <div className="fm-header__actions">
          <Skeleton width={170} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      {/* 3 Stat Cards */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}>
          <SkeletonStat />
        </div>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}>
          <SkeletonStat />
        </div>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}>
          <SkeletonStat />
        </div>
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 8 }}>
        <Skeleton width={110} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={150} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={90} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={130} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
      </div>

      {/* Interview List Card */}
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

export default function EmployerInterviewsLoading() {
  return (
    <AppShell role="employer">
      <EmployerInterviewsSkeletonContent />
    </AppShell>
  );
}
