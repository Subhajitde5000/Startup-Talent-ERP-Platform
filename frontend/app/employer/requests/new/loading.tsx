import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow } from '@/components/ui/index';

export function EmployerNewRequestSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      {/* Header */}
      <div className="fm-header">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={210} height={14} />
          <Skeleton width={340} height={38} />
          <Skeleton width={420} height={16} />
        </div>
        <div className="fm-header__actions">
          <Skeleton width={100} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      {/* Form 1.5:1 */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <div style={{ flex: '1.5 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Skeleton width={220} height={20} />
              <Skeleton height={44} />
              <Skeleton height={44} />
              <Skeleton height={90} />
            </div>
          </Card>
          <Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Skeleton width={200} height={20} />
              <Skeleton height={44} />
              <Skeleton height={44} />
            </div>
          </Card>
        </div>

        <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Skeleton width={180} height={20} />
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

export default function EmployerNewRequestLoading() {
  return (
    <AppShell role="employer">
      <EmployerNewRequestSkeletonContent />
    </AppShell>
  );
}
