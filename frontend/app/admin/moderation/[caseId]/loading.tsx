import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow } from '@/components/ui/index';

export function AdminModerationCaseSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      {/* Header */}
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={210} height={14} />
          <Skeleton width={360} height={38} />
          <Skeleton width={320} height={16} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={120} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={185} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      {/* Hero Row (2:1) */}
      <div className="fm-row">
        <Card variant="lg" style={{ flex: '2 1 420px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <Skeleton width={190} height={14} />
            <Skeleton width={260} height={30} />
            <Skeleton width="100%" height={120} style={{ borderRadius: 'var(--fm-r-md)' }} />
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

      {/* Content Row (1.5:1) */}
      <div className="fm-row">
        <Card style={{ flex: '1.5 1 420px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={210} height={20} />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </Card>

        <Card style={{ flex: '1 1 300px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={160} height={20} />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </Card>
      </div>
    </div>
  );
}

export default function AdminModerationCaseLoading() {
  return (
    <AppShell role="admin">
      <AdminModerationCaseSkeletonContent />
    </AppShell>
  );
}
