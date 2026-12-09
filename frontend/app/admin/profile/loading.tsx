import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow } from '@/components/ui/index';

export function AdminProfileSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={210} height={14} />
          <Skeleton width={380} height={38} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={132} height={38} radius={999} />
          <Skeleton width={140} height={38} radius={999} />
        </div>
      </div>

      <Card variant="hero">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <Skeleton width={72} height={72} radius={16} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: 1 }}>
              <Skeleton width={240} height={24} />
              <Skeleton width={180} height={14} />
              <Skeleton width={280} height={12} />
            </div>
          </div>
          <div className="fm-row">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="fm-col-3">
                <Skeleton width="100%" height={72} radius={12} />
              </div>
            ))}
          </div>
        </div>
      </Card>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Skeleton width={190} height={34} radius={999} />
        <Skeleton width={180} height={34} radius={999} />
        <Skeleton width={190} height={34} radius={999} />
      </div>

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

export default function AdminProfileLoading() {
  return (
    <AppShell role="admin">
      <AdminProfileSkeletonContent />
    </AppShell>
  );
}
