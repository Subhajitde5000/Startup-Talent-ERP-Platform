import React from 'react';
import { AppShell, Card, Skeleton, SkeletonCircle, SkeletonRow, SkeletonStat } from '@/components/ui/index';

export function EmployerProfileSkeletonContent() {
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
        </div>
        <div className="fm-header__actions">
          <Skeleton width={130} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={130} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      {/* Hero Row (2:1) */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <Card variant="lg" style={{ flex: '2 1 380px', minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <SkeletonCircle size={64} />
            <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
              <Skeleton width={220} height={24} />
              <Skeleton width={260} height={14} />
              <Skeleton width={180} height={14} />
            </div>
          </div>
          <div style={{ marginTop: 18 }}>
            <Skeleton width={160} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          </div>
        </Card>

        <Card style={{ flex: '1 1 280px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Skeleton width={140} height={18} />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </Card>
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

      {/* Tabs + Content */}
      <div style={{ display: 'flex', gap: 8 }}>
        <Skeleton width={170} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={170} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={150} height={38} style={{ borderRadius: 'var(--fm-r-pill)' }} />
      </div>

      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Skeleton width={200} height={20} />
          <Skeleton width="100%" height={14} />
          <Skeleton width="90%" height={14} />
          <Skeleton width="70%" height={14} />
        </div>
      </Card>
    </div>
  );
}

export default function EmployerProfileLoading() {
  return (
    <AppShell role="employer">
      <EmployerProfileSkeletonContent />
    </AppShell>
  );
}
