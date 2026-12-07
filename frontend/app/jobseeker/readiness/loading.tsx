import React from 'react';
import { AppShell, Card, Skeleton, SkeletonCircle, SkeletonRow, SkeletonStat } from '@/components/ui/index';

export function ReadinessSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      {/* Header */}
      <div className="fm-header">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={190} height={14} />
          <Skeleton width={320} height={38} />
          <Skeleton width={400} height={16} />
        </div>
        <div className="fm-header__actions">
          <Skeleton width={190} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      {/* Hero Row (2:1) */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <Card variant="lg" style={{ flex: '2 1 380px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <Skeleton width={140} height={14} />
            <Skeleton width={260} height={42} />
            <Skeleton width="100%" height={8} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton width="75%" height={16} />
            <div style={{ display: 'flex', gap: 12, paddingTop: 8 }}>
              <Skeleton width={160} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
              <Skeleton width={140} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
            </div>
          </div>
        </Card>

        <Card style={{ flex: '1 1 280px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16 }}>
            <SkeletonCircle size={150} />
            <div style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <Skeleton width="65%" height={16} />
              <Skeleton width="90%" height={14} />
            </div>
          </div>
        </Card>
      </div>

      {/* 3 Stat Cards */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}>
          <SkeletonStat />
        </div>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}>
          <SkeletonStat />
        </div>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}>
          <SkeletonStat />
        </div>
      </div>

      {/* Content Row (1.5:1) */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <Card style={{ flex: '1.5 1 360px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={210} height={22} />
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </Card>

        <Card style={{ flex: '1 1 260px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={170} height={22} />
            <Skeleton width="100%" height={14} />
            <Skeleton width="85%" height={14} />
            <Skeleton width={160} height={44} style={{ borderRadius: 'var(--fm-r-pill)', marginTop: 8 }} />
          </div>
        </Card>
      </div>

      {/* Disclaimer */}
      <Card>
        <Skeleton width="88%" height={14} />
      </Card>
    </div>
  );
}

export default function ReadinessLoading() {
  return (
    <AppShell role="jobseeker">
      <ReadinessSkeletonContent />
    </AppShell>
  );
}
