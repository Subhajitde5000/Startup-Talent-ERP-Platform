import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow, SkeletonStat } from '@/components/ui/index';

export function AdminStaffSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={220} height={14} />
          <Skeleton width={380} height={38} />
          <Skeleton width={420} height={16} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={116} height={38} radius={999} />
          <Skeleton width={150} height={38} radius={999} />
        </div>
      </div>

      <div className="fm-row">
        <div className="fm-col-4">
          <SkeletonStat />
        </div>
        <div className="fm-col-4">
          <SkeletonStat />
        </div>
        <div className="fm-col-4">
          <SkeletonStat />
        </div>
      </div>

      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={220} height={20} />
          <div className="fm-row">
            <div className="fm-col-4">
              <Skeleton width="100%" height={64} radius={12} />
            </div>
            <div className="fm-col-4">
              <Skeleton width="100%" height={64} radius={12} />
            </div>
            <div className="fm-col-4">
              <Skeleton width="100%" height={64} radius={12} />
            </div>
          </div>
        </div>
      </Card>

      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={240} height={20} />
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>
      </Card>

      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={210} height={20} />
          <Skeleton width="100%" height={84} radius={12} />
        </div>
      </Card>
    </div>
  );
}

export default function AdminStaffLoading() {
  return (
    <AppShell role="admin">
      <AdminStaffSkeletonContent />
    </AppShell>
  );
}
