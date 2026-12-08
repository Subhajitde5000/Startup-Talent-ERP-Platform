import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow } from '@/components/ui/index';

export function AdminSettingsSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={180} height={14} />
          <Skeleton width={320} height={38} />
          <Skeleton width={440} height={16} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={136} height={38} radius={999} />
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Skeleton width={130} height={34} radius={999} />
        <Skeleton width={90} height={34} radius={999} />
        <Skeleton width={104} height={34} radius={999} />
        <Skeleton width={120} height={34} radius={999} />
        <Skeleton width={170} height={34} radius={999} />
      </div>

      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={220} height={20} />
          <Skeleton width="100%" height={68} radius={12} />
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
    </div>
  );
}

export default function AdminSettingsLoading() {
  return (
    <AppShell role="admin">
      <AdminSettingsSkeletonContent />
    </AppShell>
  );
}
