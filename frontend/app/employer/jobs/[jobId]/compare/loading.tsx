import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow } from '@/components/ui/index';

export function CompareCandidatesSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      {/* Header */}
      <div className="fm-header">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={210} height={14} />
          <Skeleton width={360} height={38} />
          <Skeleton width={420} height={16} />
        </div>
        <div className="fm-header__actions">
          <Skeleton width={145} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      {/* Picker Card */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={240} height={18} />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <Skeleton width={130} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={145} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={125} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          </div>
        </div>
      </Card>

      {/* Matrix Card */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>
      </Card>
    </div>
  );
}

export default function CompareCandidatesLoading() {
  return (
    <AppShell role="employer">
      <CompareCandidatesSkeletonContent />
    </AppShell>
  );
}
