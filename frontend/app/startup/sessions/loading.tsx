import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonRow,
  SkeletonStat,
} from '@/components/ui/index';

export function SessionsPageSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={190} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={160} height={40} />
          <Skeleton width={320} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={120} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={150} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      {/* 3 Stat tiles */}
      <div className="fm-row" aria-hidden="true">
        <div style={{ flex: '1 1 220px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 220px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 220px', minWidth: 0 }}><SkeletonStat /></div>
      </div>

      {/* Content row (1.5 : 1) */}
      <div className="fm-row" aria-hidden="true" style={{ alignItems: 'flex-start' }}>
        <Card variant="lg" style={{ flex: '1.5 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <Skeleton width={110} height={36} radius="var(--fm-r-pill)" />
            <Skeleton width={90} height={36} radius="var(--fm-r-pill)" />
          </div>
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </Card>

        <div style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <Card variant="lg" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={100} height={12} />
            <Skeleton width="75%" height={24} />
            <Skeleton width="55%" height={14} />
            <Skeleton width={140} height={44} radius="var(--fm-r-pill)" />
          </Card>
          <SkeletonCard lines={3} />
        </div>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <SessionsPageSkeleton />
    </AppShell>
  );
}
