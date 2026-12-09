import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow } from '@/components/ui/index';

export function AdminNotificationsSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={200} height={14} />
          <Skeleton width={380} height={38} />
          <Skeleton width={480} height={16} />
        </div>
        <div className="fm-page-header__actions" style={{ display: 'flex', gap: 8 }}>
          <Skeleton width={125} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={95} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={140} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Skeleton width={140} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={145} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={135} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={150} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
      </div>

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

export default function AdminNotificationsLoading() {
  return (
    <AppShell role="admin">
      <AdminNotificationsSkeletonContent />
    </AppShell>
  );
}
