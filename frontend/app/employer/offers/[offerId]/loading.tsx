import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow } from '@/components/ui/index';

export function EmployerOfferDetailSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      {/* Header */}
      <div className="fm-header">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={210} height={14} />
          <Skeleton width={320} height={38} />
          <Skeleton width={350} height={16} />
        </div>
        <div className="fm-header__actions">
          <Skeleton width={130} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={130} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      {/* Tabs + 1.5:1 Grid */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <div style={{ flex: '1.5 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <Skeleton width={90} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={120} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={115} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={95} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          </div>
          <Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Skeleton width={220} height={22} />
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
            </div>
          </Card>
        </div>

        <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Skeleton width={140} height={20} />
              <SkeletonRow />
              <SkeletonRow />
            </div>
          </Card>
          <Card>
            <Skeleton width="85%" height={16} />
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function EmployerOfferDetailLoading() {
  return (
    <AppShell role="employer">
      <EmployerOfferDetailSkeletonContent />
    </AppShell>
  );
}
