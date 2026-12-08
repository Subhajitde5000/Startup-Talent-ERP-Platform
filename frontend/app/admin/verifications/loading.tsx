import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow, SkeletonStat, SkeletonTable } from '@/components/ui/index';

export function AdminVerificationsSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      {/* Header */}
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={170} height={14} />
          <Skeleton width={340} height={38} />
          <Skeleton width={420} height={16} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={110} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={95} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={135} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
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

      {/* Filter & Search Bar */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Skeleton width={165} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={115} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={145} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={175} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          </div>
          <Skeleton width={320} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </Card>

      {/* Queue Table */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={210} height={22} />
          <SkeletonTable rows={6} />
          <SkeletonRow />
        </div>
      </Card>
    </div>
  );
}

export default function AdminVerificationsLoading() {
  return (
    <AppShell role="admin">
      <AdminVerificationsSkeletonContent />
    </AppShell>
  );
}
