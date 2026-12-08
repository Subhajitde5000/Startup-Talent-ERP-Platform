import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow } from '@/components/ui/index';

export function AdminComplianceSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={200} height={14} />
          <Skeleton width={340} height={38} />
          <Skeleton width={520} height={16} />
        </div>
        <div className="fm-page-header__actions" style={{ display: 'flex', gap: 8 }}>
          <Skeleton width={140} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={110} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      <Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <Skeleton width={300} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={150} height={16} />
        </div>
      </Card>

      <div className="fm-row">
        {[0, 1, 2, 3].map((i) => (
          <Card key={i} style={{ flex: '1 1 200px', minWidth: 0 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Skeleton width={140} height={14} />
              <Skeleton width={65} height={34} />
              <Skeleton width={180} height={13} />
            </div>
          </Card>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Skeleton width={110} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={150} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={160} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={155} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={120} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={150} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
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

export default function AdminComplianceLoading() {
  return (
    <AppShell role="admin">
      <AdminComplianceSkeletonContent />
    </AppShell>
  );
}
