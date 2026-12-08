import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow, SkeletonTable } from '@/components/ui/index';

export function AdminOrganizationDetailSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      {/* Header */}
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={220} height={14} />
          <Skeleton width={280} height={38} />
          <Skeleton width={320} height={16} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={165} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={185} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      {/* Hero Row (2:1) */}
      <div className="fm-row">
        <Card variant="lg" style={{ flex: '2 1 420px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <Skeleton width={190} height={14} />
            <Skeleton width={260} height={32} />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </Card>

        <Card style={{ flex: '1 1 300px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={180} height={20} />
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </Card>
      </div>

      {/* Team Members Card */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={250} height={22} />
          <SkeletonTable rows={5} />
        </div>
      </Card>
    </div>
  );
}

export default function AdminOrganizationDetailLoading() {
  return (
    <AppShell role="admin">
      <AdminOrganizationDetailSkeletonContent />
    </AppShell>
  );
}
