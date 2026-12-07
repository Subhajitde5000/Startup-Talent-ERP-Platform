import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow, SkeletonStat } from '@/components/ui/index';

export function EmployerHiringSkeletonContent() {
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
          <Skeleton width={340} height={16} />
        </div>
        <div className="fm-header__actions">
          <Skeleton width={170} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={160} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      {/* 4 Stat Cards */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <div style={{ flex: '1 1 180px', minWidth: 0 }}>
          <SkeletonStat />
        </div>
        <div style={{ flex: '1 1 180px', minWidth: 0 }}>
          <SkeletonStat />
        </div>
        <div style={{ flex: '1 1 180px', minWidth: 0 }}>
          <SkeletonStat />
        </div>
        <div style={{ flex: '1 1 180px', minWidth: 0 }}>
          <SkeletonStat />
        </div>
      </div>

      {/* Job Postings Card */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 }}>
            <Skeleton width={240} height={40} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <div style={{ display: 'flex', gap: 8 }}>
              <Skeleton width={64} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
              <Skeleton width={76} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
              <Skeleton width={70} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            </div>
          </div>
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>
      </Card>

      {/* Hiring Requests Card */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Skeleton width={180} height={22} />
          <SkeletonRow />
          <SkeletonRow />
        </div>
      </Card>
    </div>
  );
}

export default function EmployerHiringLoading() {
  return (
    <AppShell role="employer">
      <EmployerHiringSkeletonContent />
    </AppShell>
  );
}
