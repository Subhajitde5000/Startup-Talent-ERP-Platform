import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow, SkeletonStat, SkeletonTable } from '@/components/ui/index';

export function AdminReportsSkeletonContent() {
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
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
          <Skeleton width={280} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={180} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={140} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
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

export default function AdminReportsLoading() {
  return (
    <AppShell role="admin">
      <AdminReportsSkeletonContent />
    </AppShell>
  );
}
