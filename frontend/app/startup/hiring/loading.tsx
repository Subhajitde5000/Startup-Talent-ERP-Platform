import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonRow,
  SkeletonStat,
} from '@/components/ui/index';

export function HiringOverviewSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={160} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={160} height={40} />
          <Skeleton width={310} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={125} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={135} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={115} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      {/* 5 Stat tiles */}
      <div className="fm-row" aria-hidden="true">
        <div style={{ flex: '1 1 180px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 180px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 180px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 180px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 180px', minWidth: 0 }}><SkeletonStat /></div>
      </div>

      {/* Content row (1.5:1) */}
      <div className="fm-row" aria-hidden="true" style={{ alignItems: 'flex-start' }}>
        <Card variant="lg" style={{ flex: '1.5 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <Skeleton width={80} height={36} radius="var(--fm-r-pill)" />
            <Skeleton width={95} height={36} radius="var(--fm-r-pill)" />
            <Skeleton width={130} height={36} radius="var(--fm-r-pill)" />
          </div>
          <Skeleton width="100%" height={44} radius="var(--fm-r-pill)" />
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </Card>

        <div style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <SkeletonCard lines={4} />
          <SkeletonCard lines={2} />
          <SkeletonCard lines={2} />
        </div>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <HiringOverviewSkeleton />
    </AppShell>
  );
}
