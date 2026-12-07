import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow, SkeletonStat } from '@/components/ui/index';

export function EmployerDashboardSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      {/* Header */}
      <div className="fm-header">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={170} height={14} />
          <Skeleton width={300} height={38} />
          <Skeleton width={360} height={16} />
        </div>
        <div className="fm-header__actions">
          <Skeleton width={135} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={165} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      {/* Hero Row (2:1) */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <Card variant="lg" style={{ flex: '2 1 380px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <Skeleton width={150} height={14} />
            <Skeleton width={240} height={42} />
            <Skeleton width="78%" height={16} />
            <div style={{ display: 'flex', gap: 10, paddingTop: 8 }}>
              <Skeleton width={165} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
              <Skeleton width={135} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            </div>
          </div>
        </Card>

        <Card style={{ flex: '1 1 280px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={190} height={20} />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </Card>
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

      {/* Content Row (1.5:1) */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <Card style={{ flex: '1.5 1 360px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={180} height={22} />
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </Card>

        <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Skeleton width={150} height={20} />
              <SkeletonRow />
              <SkeletonRow />
            </div>
          </Card>
          <Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Skeleton width={140} height={18} />
              <Skeleton width="90%" height={14} />
              <Skeleton width={190} height={14} />
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function EmployerDashboardLoading() {
  return (
    <AppShell role="employer">
      <EmployerDashboardSkeletonContent />
    </AppShell>
  );
}
