import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow } from '@/components/ui/index';

export function CandidatesWorkbenchSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      {/* Header */}
      <div className="fm-header">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={200} height={14} />
          <Skeleton width={340} height={38} />
          <Skeleton width={420} height={16} />
        </div>
        <div className="fm-header__actions">
          <Skeleton width={160} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={130} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      {/* Filter Bar Card */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            <Skeleton height={44} style={{ flex: '1 1 220px' }} />
            <Skeleton height={44} style={{ flex: '1 1 260px', borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={180} height={44} />
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, paddingTop: 10, borderTop: '1px solid var(--fm-border)' }}>
            <Skeleton width={110} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={115} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={95} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={100} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={145} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          </div>
        </div>
      </Card>

      {/* Candidates List Card */}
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

export default function CandidatesWorkbenchLoading() {
  return (
    <AppShell role="employer">
      <CandidatesWorkbenchSkeletonContent />
    </AppShell>
  );
}
