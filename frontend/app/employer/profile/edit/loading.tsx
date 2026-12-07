import React from 'react';
import { AppShell, Card, Skeleton, SkeletonCircle } from '@/components/ui/index';

export function EmployerProfileEditSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      {/* Header */}
      <div className="fm-header">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={220} height={14} />
          <Skeleton width={320} height={38} />
        </div>
        <div className="fm-header__actions">
          <Skeleton width={100} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={140} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      {/* Logo / DP Card */}
      <Card>
        <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
          <SkeletonCircle size={88} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Skeleton width={160} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={220} height={14} />
          </div>
        </div>
      </Card>

      {/* Details Card */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Skeleton width={210} height={20} />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
            <Skeleton height={44} style={{ flex: '1 1 240px' }} />
            <Skeleton height={44} style={{ flex: '1 1 240px' }} />
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
            <Skeleton height={44} style={{ flex: '1 1 240px' }} />
            <Skeleton height={44} style={{ flex: '1 1 240px' }} />
          </div>
        </div>
      </Card>

      {/* Bio Card */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={180} height={20} />
          <Skeleton width="100%" height={100} />
        </div>
      </Card>
    </div>
  );
}

export default function EmployerProfileEditLoading() {
  return (
    <AppShell role="employer">
      <EmployerProfileEditSkeletonContent />
    </AppShell>
  );
}
