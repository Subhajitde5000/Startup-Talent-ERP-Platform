import React from 'react';
import { AppShell, Card, Skeleton, SkeletonCircle, SkeletonRow } from '@/components/ui/index';

export function ApplicantDetailSkeletonContent() {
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
            <Skeleton width={210} height={14} />
            <Skeleton width={280} height={36} />
            <Skeleton width={360} height={16} />
          </div>
        </div>
        <div className="fm-header__actions">
          <Skeleton width={115} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={155} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={125} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      {/* Content 1.5:1 */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <div style={{ flex: '1.5 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <Skeleton width={95} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={85} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={140} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width={80} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          </div>
          <Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Skeleton width={200} height={22} />
              <Skeleton width="100%" height={70} />
              <SkeletonRow />
            </div>
          </Card>
        </div>

        <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Skeleton width={140} height={20} />
              <Skeleton width="100%" height={44} />
              <SkeletonRow />
            </div>
          </Card>
          <Card>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <Skeleton width={160} height={20} />
              <SkeletonRow />
              <SkeletonRow />
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function ApplicantDetailLoading() {
  return (
    <AppShell role="employer">
      <ApplicantDetailSkeletonContent />
    </AppShell>
  );
}
