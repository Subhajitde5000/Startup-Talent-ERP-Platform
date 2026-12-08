import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow } from '@/components/ui/index';

export function AdminComplianceDetailSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={240} height={14} />
          <Skeleton width={380} height={38} />
          <Skeleton width={260} height={16} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={190} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      <div className="fm-row">
        <div style={{ flex: '2 1 460px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="hero">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Skeleton width={160} height={16} />
              <SkeletonRow />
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
        <Card style={{ flex: '1 1 280px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Skeleton width={180} height={20} />
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </Card>
      </div>
    </div>
  );
}

export default function AdminComplianceDetailLoading() {
  return (
    <AppShell role="admin">
      <AdminComplianceDetailSkeletonContent />
    </AppShell>
  );
}
