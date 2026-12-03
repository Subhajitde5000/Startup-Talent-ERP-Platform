import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonStat,
  SkeletonTable,
} from '@/components/ui/index';

export function TeamDirectorySkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      {/* Header skeleton */}
      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={160} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={180} height={40} />
          <Skeleton width={290} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={132} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={156} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      {/* 3 Stat tiles */}
      <div className="fm-row" aria-hidden="true">
        <div style={{ flex: '1 1 220px' }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 220px' }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 220px' }}><SkeletonStat /></div>
      </div>

      {/* Content row (1.5:1) */}
      <div className="fm-row" aria-hidden="true" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '1.5 1 560px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <Card>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <Skeleton width={220} height={44} radius="var(--fm-r-pill)" />
              <Skeleton width={120} height={44} radius="var(--fm-r-pill)" />
              <Skeleton width={120} height={44} radius="var(--fm-r-pill)" />
            </div>
          </Card>
          <SkeletonTable rows={6} />
        </div>
        <div style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <SkeletonCard lines={4} />
          <SkeletonCard lines={4} />
          <SkeletonCard lines={3} />
        </div>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <TeamDirectorySkeleton />
    </AppShell>
  );
}
