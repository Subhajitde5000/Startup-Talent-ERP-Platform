import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow } from '@/components/ui/index';

export function EmployerActivitySkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      {/* Header */}
      <div className="fm-header">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={170} height={14} />
          <Skeleton width={260} height={38} />
          <Skeleton width={420} height={16} />
        </div>
      </div>

      {/* Filter Bar */}
      <Card>
        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <Skeleton width={95} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={125} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={115} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          </div>
          <Skeleton width={220} height={40} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </Card>

      {/* Activity Feed */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>
      </Card>
    </div>
  );
}

export default function EmployerActivityLoading() {
  return (
    <AppShell role="employer">
      <EmployerActivitySkeletonContent />
    </AppShell>
  );
}
