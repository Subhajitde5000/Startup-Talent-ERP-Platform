import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow } from '@/components/ui/index';

export function AdminAiQualitySkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={220} height={14} />
          <Skeleton width={380} height={38} />
          <Skeleton width={460} height={16} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={100} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      <div className="fm-row">
        {[0, 1, 2, 3].map((i) => (
          <Card key={i} style={{ flex: '1 1 200px', minWidth: 0 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Skeleton width={120} height={14} />
              <Skeleton width={70} height={34} />
              <Skeleton width={150} height={13} />
            </div>
          </Card>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Skeleton width={180} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={190} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={210} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
      </div>

      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <Skeleton width={220} height={22} />
            <div style={{ display: 'flex', gap: 8 }}>
              <Skeleton width={150} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
              <Skeleton width={140} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            </div>
          </div>
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>
      </Card>
    </div>
  );
}

export default function AdminAiQualityLoading() {
  return (
    <AppShell role="admin">
      <AdminAiQualitySkeletonContent />
    </AppShell>
  );
}
