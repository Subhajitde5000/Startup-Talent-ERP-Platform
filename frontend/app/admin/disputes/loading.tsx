import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow, SkeletonStat, SkeletonTable } from '@/components/ui/index';

export function AdminDisputesSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={210} height={14} />
          <Skeleton width={360} height={38} />
          <Skeleton width={420} height={16} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={95} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={155} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      <div className="fm-row">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} style={{ flex: '1 1 200px', minWidth: 0 }}>
            <SkeletonStat />
          </div>
        ))}
      </div>

      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Skeleton width={95} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={80} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={115} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={115} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          </div>
          <Skeleton width={320} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </Card>

      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={240} height={22} />
          <SkeletonTable rows={6} />
          <SkeletonRow />
        </div>
      </Card>
    </div>
  );
}

export default function AdminDisputesLoading() {
  return (
    <AppShell role="admin">
      <AdminDisputesSkeletonContent />
    </AppShell>
  );
}
