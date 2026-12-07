import React from 'react';
import { AppShell, Card, Skeleton } from '@/components/ui/index';

export function EmployerJobFormSkeletonContent() {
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
          <Skeleton width={390} height={16} />
        </div>
        <div className="fm-header__actions">
          <Skeleton width={100} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      {/* Role Details */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Skeleton width={210} height={20} />
          <Skeleton width="100%" height={44} />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
            <Skeleton height={44} style={{ flex: '1 1 220px' }} />
            <Skeleton height={44} style={{ flex: '1 1 220px' }} />
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
            <Skeleton height={44} style={{ flex: '1 1 220px' }} />
            <Skeleton height={44} style={{ flex: '1 1 220px' }} />
          </div>
        </div>
      </Card>

      {/* Compensation */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Skeleton width={200} height={20} />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
            <Skeleton height={44} style={{ flex: '1 1 220px' }} />
            <Skeleton height={44} style={{ flex: '1 1 220px' }} />
          </div>
        </div>
      </Card>

      {/* Scope */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Skeleton width={190} height={20} />
          <Skeleton width="100%" height={100} />
          <Skeleton width="100%" height={80} />
        </div>
      </Card>
    </div>
  );
}

export default function EmployerNewJobLoading() {
  return (
    <AppShell role="employer">
      <EmployerJobFormSkeletonContent />
    </AppShell>
  );
}
