import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow } from '@/components/ui/index';

export function AdminOpportunitiesSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={200} height={14} />
          <Skeleton width={420} height={38} />
          <Skeleton width={480} height={16} />
        </div>
        <div className="fm-page-header__actions" style={{ display: 'flex', gap: 8 }}>
          <Skeleton width={150} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={200} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      <Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <Skeleton width={320} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={220} height={16} />
        </div>
      </Card>

      <div className="fm-row">
        {[0, 1, 2, 3].map((i) => (
          <Card key={i} style={{ flex: '1 1 420px', minWidth: 0 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Skeleton width={150} height={20} />
              <Skeleton width="75%" height={22} />
              <SkeletonRow />
              <SkeletonRow />
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}

export default function AdminOpportunitiesLoading() {
  return (
    <AppShell role="admin">
      <AdminOpportunitiesSkeletonContent />
    </AppShell>
  );
}
