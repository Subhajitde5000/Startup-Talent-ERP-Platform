import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow } from '@/components/ui/index';

export function AdminMatchingSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={220} height={14} />
          <Skeleton width={400} height={38} />
          <Skeleton width={480} height={16} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={165} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      <div className="fm-row">
        {[0, 1, 2, 3].map((i) => (
          <Card key={i} style={{ flex: '1 1 200px', minWidth: 0 }}>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Skeleton width={140} height={14} />
              <Skeleton width={70} height={34} />
              <Skeleton width={170} height={13} />
            </div>
          </Card>
        ))}
      </div>

      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={260} height={20} />
          <SkeletonRow />
        </div>
      </Card>

      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={280} height={20} />
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>
      </Card>
    </div>
  );
}

export default function AdminMatchingLoading() {
  return (
    <AppShell role="admin">
      <AdminMatchingSkeletonContent />
    </AppShell>
  );
}
