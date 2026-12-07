import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow, SkeletonStat } from '@/components/ui/index';

export function EmployerTrustSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      {/* Header */}
      <div className="fm-header">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={190} height={14} />
          <Skeleton width={360} height={38} />
          <Skeleton width={440} height={16} />
        </div>
        <div className="fm-header__actions">
          <Skeleton width={145} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <Skeleton width={95} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={195} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={145} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={120} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
      </div>

      {/* Content 1.5:1 */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <div style={{ flex: '1.5 1 400px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Skeleton width={240} height={22} />
              <Skeleton width="100%" height={72} />
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                <div style={{ flex: '1 1 140px' }}>
                  <SkeletonStat />
                </div>
                <div style={{ flex: '1 1 140px' }}>
                  <SkeletonStat />
                </div>
                <div style={{ flex: '1 1 140px' }}>
                  <SkeletonStat />
                </div>
              </div>
            </div>
          </Card>
          <Card>
            <SkeletonRow />
          </Card>
        </div>

        <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <SkeletonRow />
            <SkeletonRow />
          </Card>
          <Card>
            <Skeleton width="85%" height={16} />
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function EmployerTrustLoading() {
  return (
    <AppShell role="employer">
      <EmployerTrustSkeletonContent />
    </AppShell>
  );
}
