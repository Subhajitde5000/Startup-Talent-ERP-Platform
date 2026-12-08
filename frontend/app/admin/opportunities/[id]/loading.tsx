import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow } from '@/components/ui/index';

export function AdminOpportunityDetailSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={240} height={14} />
          <Skeleton width={400} height={38} />
          <Skeleton width={300} height={16} />
        </div>
        <div className="fm-page-header__actions" style={{ display: 'flex', gap: 8 }}>
          <Skeleton width={120} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={145} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      <div className="fm-row">
        <Card style={{ flex: '2 1 460px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <Skeleton width={220} height={20} />
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
            <Skeleton width="100%" height={100} />
          </div>
        </Card>
        <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="hero">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Skeleton width={170} height={16} />
              <SkeletonRow />
              <SkeletonRow />
            </div>
          </Card>
          <Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Skeleton width={160} height={20} />
              <SkeletonRow />
              <SkeletonRow />
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function AdminOpportunityDetailLoading() {
  return (
    <AppShell role="admin">
      <AdminOpportunityDetailSkeletonContent />
    </AppShell>
  );
}
