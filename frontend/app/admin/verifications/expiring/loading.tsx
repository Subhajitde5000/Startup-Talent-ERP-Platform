import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow, SkeletonTable } from '@/components/ui/index';

export function AdminExpiringVerificationsSkeletonContent() {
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
          <Skeleton width={400} height={16} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={130} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={180} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      {/* Expiring Table */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={260} height={22} />
          <SkeletonTable rows={6} />
          <SkeletonRow />
        </div>
      </Card>
    </div>
  );
}

export default function AdminExpiringVerificationsLoading() {
  return (
    <AppShell role="admin">
      <AdminExpiringVerificationsSkeletonContent />
    </AppShell>
  );
}
