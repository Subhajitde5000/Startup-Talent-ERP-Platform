import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow, SkeletonStat } from '@/components/ui/index';

export function AdminAnalyticsSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      {/* Header */}
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={150} height={14} />
          <Skeleton width={320} height={38} />
          <Skeleton width={400} height={16} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={105} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton width={135} height={44} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>

      {/* Hero Row (2:1) */}
      <div className="fm-row">
        <Card variant="lg" style={{ flex: '2 1 420px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <Skeleton width={170} height={14} />
            <Skeleton width={260} height={42} />
            <Skeleton width="72%" height={16} />
            <Skeleton width="100%" height={8} style={{ borderRadius: 'var(--fm-r-pill)' }} />
          </div>
        </Card>

        <Card style={{ flex: '1 1 300px', minWidth: 0 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={180} height={20} />
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </Card>
      </div>

      {/* 4 Stat Cards */}
      <div className="fm-row">
        <div style={{ flex: '1 1 200px', minWidth: 0 }}>
          <SkeletonStat />
        </div>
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

      {/* Range filter + Tabs */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        <Skeleton width={110} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={115} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={115} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
        <Skeleton width={110} height={36} style={{ borderRadius: 'var(--fm-r-pill)' }} />
      </div>

      {/* Content Card */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={220} height={20} />
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>
      </Card>

      {/* Funnel Table Card */}
      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={240} height={20} />
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>
      </Card>
    </div>
  );
}

export default function AdminAnalyticsLoading() {
  return (
    <AppShell role="admin">
      <AdminAnalyticsSkeletonContent />
    </AppShell>
  );
}
