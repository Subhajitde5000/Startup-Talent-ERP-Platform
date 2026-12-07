import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow, SkeletonStat } from '@/components/ui/index';

export function AdminDashboardSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      {/* Header */}
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={150} height={14} />
          <Skeleton width={290} height={38} />
          <Skeleton width={380} height={16} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={115} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={135} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      {/* Hero Row (2:1) */}
      <div className="fm-row">
        <Card variant="lg" style={{ flex: '2 1 420px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <Skeleton width={160} height={14} />
            <Skeleton width={280} height={36} />
            <Skeleton width="76%" height={16} />
            <div style={{ display: 'flex', gap: 10, paddingTop: 8 }}>
              <Skeleton width={150} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
              <Skeleton width={120} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            </div>
          </div>
        </Card>

        <Card style={{ flex: '1 1 300px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={180} height={20} />
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </Card>
      </div>

      {/* 4 Stat Cards */}
      <div className="fm-row">
        <div style={{ flex: '1 1 200px', minWidth: 0 }}>
          <SkeletonStat />
        </div>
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

      {/* Operational Queues */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <Skeleton width={210} height={20} />
            <Skeleton width={110} height={14} />
          </div>
          <div className="fm-row">
            {[0, 1, 2, 3].map((idx) => (
              <div key={idx} style={{ flex: '1 1 210px', minWidth: 0 }}>
                <SkeletonStat />
              </div>
            ))}
          </div>
        </div>
      </Card>

      {/* Content Row (1.5:1) */}
      <div className="fm-row">
        <Card style={{ flex: '1.5 1 420px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={200} height={20} />
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </Card>

        <Card style={{ flex: '1 1 320px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={190} height={20} />
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </Card>
      </div>

      {/* Audit Stream */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={220} height={20} />
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>
      </Card>
    </div>
  );
}

export default function AdminDashboardLoading() {
  return (
    <AppShell role="admin">
      <AdminDashboardSkeletonContent />
    </AppShell>
  );
}
