import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow } from '@/components/ui/index';

export function AdminAiReviewDetailSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={240} height={14} />
          <Skeleton width={380} height={38} />
          <Skeleton width={440} height={16} />
        </div>
        <div className="fm-page-header__actions" style={{ display: 'flex', gap: 8 }}>
          <Skeleton width={130} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={100} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      <div className="fm-row">
        <Card variant="hero" style={{ flex: '2 1 460px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={200} height={18} />
            <Skeleton width="85%" height={24} />
            <Skeleton width="100%" height={120} />
            <Skeleton width="100%" height={90} />
          </div>
        </Card>
        <Card style={{ flex: '1 1 280px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={160} height={18} />
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </Card>
      </div>

      <div className="fm-row">
        <Card style={{ flex: '1.5 1 400px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={220} height={20} />
            <SkeletonRow />
            <Skeleton width="100%" height={80} />
          </div>
        </Card>
        <Card style={{ flex: '1 1 280px', minWidth: 0 }}>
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

export default function AdminAiReviewDetailLoading() {
  return (
    <AppShell role="admin">
      <AdminAiReviewDetailSkeletonContent />
    </AppShell>
  );
}
