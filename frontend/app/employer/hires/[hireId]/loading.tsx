import React from 'react';
import { AppShell, Card, Skeleton, SkeletonCircle, SkeletonRow } from '@/components/ui/index';

export function EmployerHireDetailSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      {/* Header */}
      <div className="fm-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          <SkeletonCircle size={56} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Skeleton width={200} height={14} />
            <Skeleton width={280} height={36} />
            <Skeleton width={340} height={16} />
          </div>
        </div>
        <div className="fm-header__actions">
          <Skeleton width={145} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={155} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      {/* Content 1.5:1 */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <div style={{ flex: '1.5 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <Skeleton width={100} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={125} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={130} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          </div>
          <Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Skeleton width={170} height={20} />
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
            </div>
          </Card>
        </div>

        <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Skeleton width={120} height={20} />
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

export default function EmployerHireDetailLoading() {
  return (
    <AppShell role="employer">
      <EmployerHireDetailSkeletonContent />
    </AppShell>
  );
}
