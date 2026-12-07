import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow } from '@/components/ui/index';

export function EmployerTalentSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      {/* Header */}
      <div className="fm-header">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={190} height={14} />
          <Skeleton width={340} height={38} />
          <Skeleton width={420} height={16} />
        </div>
        <div className="fm-header__actions">
          <Skeleton width={150} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      {/* Tabs */}
      <div style={{ display: 'flex', gap: 8 }}>
        <Skeleton width={150} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={150} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={170} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
      </div>

      {/* Filter + Results */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <Card style={{ flex: '1 1 280px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <Skeleton width={140} height={20} />
            <Skeleton width="100%" height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width="100%" height={44} />
            <Skeleton width="100%" height={80} />
          </div>
        </Card>

        <div style={{ flex: '2 1 460px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Card>
            <SkeletonRow />
          </Card>
          <Card>
            <SkeletonRow />
          </Card>
          <Card>
            <SkeletonRow />
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function EmployerTalentLoading() {
  return (
    <AppShell role="employer">
      <EmployerTalentSkeletonContent />
    </AppShell>
  );
}
