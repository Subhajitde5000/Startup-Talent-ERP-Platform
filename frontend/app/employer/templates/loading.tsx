import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow, SkeletonStat } from '@/components/ui/index';

export function EmployerTemplatesSkeletonContent() {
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
          <Skeleton width={400} height={16} />
        </div>
        <div className="fm-header__actions">
          <Skeleton width={150} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      {/* Stat Cards */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <div style={{ flex: '1 1 170px', minWidth: 0 }}>
          <SkeletonStat />
        </div>
        <div style={{ flex: '1 1 170px', minWidth: 0 }}>
          <SkeletonStat />
        </div>
        <div style={{ flex: '1 1 170px', minWidth: 0 }}>
          <SkeletonStat />
        </div>
        <div style={{ flex: '1 1 170px', minWidth: 0 }}>
          <SkeletonStat />
        </div>
        <div style={{ flex: '1 1 170px', minWidth: 0 }}>
          <SkeletonStat />
        </div>
      </div>

      {/* Filter Bar */}
      <Card>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <Skeleton width={80} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={110} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={110} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          </div>
          <Skeleton width={220} height={40} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </Card>

      {/* Grid Cards */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <Card style={{ flex: '1 1 280px', minWidth: 0 }}>
          <SkeletonRow />
        </Card>
        <Card style={{ flex: '1 1 280px', minWidth: 0 }}>
          <SkeletonRow />
        </Card>
        <Card style={{ flex: '1 1 280px', minWidth: 0 }}>
          <SkeletonRow />
        </Card>
      </div>
    </div>
  );
}

export default function EmployerTemplatesLoading() {
  return (
    <AppShell role="employer">
      <EmployerTemplatesSkeletonContent />
    </AppShell>
  );
}
