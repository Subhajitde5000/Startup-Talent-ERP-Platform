import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow } from '@/components/ui/index';

export function AdminSupportDetailSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={240} height={14} />
          <Skeleton width={400} height={38} />
          <Skeleton width={320} height={16} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={145} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      <div className="fm-row">
        <div style={{ flex: '2 1 460px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="hero">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Skeleton width={160} height={14} />
              <Skeleton width="80%" height={24} />
              <Skeleton width="100%" height={70} />
            </div>
          </Card>
          <Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Skeleton width={220} height={20} />
              <SkeletonRow />
              <SkeletonRow />
              <Skeleton width="100%" height={90} />
            </div>
          </Card>
        </div>
        <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Skeleton width={190} height={20} />
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
            </div>
          </Card>
          <Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Skeleton width={150} height={20} />
              <SkeletonRow />
              <SkeletonRow />
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function AdminSupportDetailLoading() {
  return (
    <AppShell role="admin">
      <AdminSupportDetailSkeletonContent />
    </AppShell>
  );
}
