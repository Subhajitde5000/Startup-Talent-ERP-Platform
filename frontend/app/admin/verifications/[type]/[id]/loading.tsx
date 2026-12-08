import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow } from '@/components/ui/index';

export function AdminVerificationDetailSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      {/* Header */}
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={220} height={14} />
          <Skeleton width={360} height={38} />
          <Skeleton width={240} height={16} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={210} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      {/* Hero Row (2:1) */}
      <div className="fm-row">
        <Card variant="lg" style={{ flex: '2 1 420px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <Skeleton width={180} height={14} />
            <Skeleton width={260} height={32} />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </Card>

        <Card style={{ flex: '1 1 300px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={190} height={20} />
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </Card>
      </div>

      {/* Content Row (1:1.2) */}
      <div className="fm-row">
        <Card style={{ flex: '1 1 360px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={200} height={20} />
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </Card>

        <Card style={{ flex: '1.2 1 420px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={220} height={20} />
            <Skeleton width="100%" height={260} style={{ borderRadius: 'var(--fm-r-md)' }} />
          </div>
        </Card>
      </div>
    </div>
  );
}

export default function AdminVerificationDetailLoading() {
  return (
    <AppShell role="admin">
      <AdminVerificationDetailSkeletonContent />
    </AppShell>
  );
}
