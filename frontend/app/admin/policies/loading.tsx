import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow } from '@/components/ui/index';

export function AdminPoliciesSkeletonContent() {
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
          <Skeleton width={135} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Skeleton width={115} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={145} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={175} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={145} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
      </div>

      <Card>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
          <Skeleton width={320} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={200} height={16} />
        </div>
      </Card>

      <div className="fm-row">
        {[0, 1, 2, 3].map((i) => (
          <Card key={i} style={{ flex: '1 1 360px', minWidth: 0 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Skeleton width={140} height={20} />
              <Skeleton width="75%" height={20} />
              <SkeletonRow />
              <SkeletonRow />
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}

export default function AdminPoliciesLoading() {
  return (
    <AppShell role="admin">
      <AdminPoliciesSkeletonContent />
    </AppShell>
  );
}
