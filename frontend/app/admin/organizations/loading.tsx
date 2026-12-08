import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow, SkeletonStat, SkeletonTable } from '@/components/ui/index';

export function AdminOrganizationsSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      {/* Header */}
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={170} height={14} />
          <Skeleton width={310} height={38} />
          <Skeleton width={410} height={16} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={105} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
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
            <Skeleton width={135} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={95} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={105} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={100} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', gap: 10 }}>
              <Skeleton width={150} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
              <Skeleton width={150} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            </div>
            <Skeleton width={280} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          </div>
        </div>
      </Card>

      {/* Organization Table */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={200} height={22} />
          <SkeletonTable rows={6} />
          <SkeletonRow />
        </div>
      </Card>
    </div>
  );
}

export default function AdminOrganizationsLoading() {
  return (
    <AppShell role="admin">
      <AdminOrganizationsSkeletonContent />
    </AppShell>
  );
}
