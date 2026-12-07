import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonStat,
} from '@/components/ui/index';

export function RoundsSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={160} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={220} height={40} />
          <Skeleton width={320} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={145} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={130} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      <div className="fm-row" aria-hidden="true">
        <div style={{ flex: '1 1 220px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 220px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 220px', minWidth: 0 }}><SkeletonStat /></div>
      </div>

      <div className="fm-row" aria-hidden="true" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '1.5 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <SkeletonCard lines={4} />
          <SkeletonCard lines={4} />
        </div>
        <div style={{ flex: '1 1 300px', minWidth: 0 }}>
          <Card variant="lg" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={130} height={16} />
            <Skeleton width="90%" height={14} />
            <Skeleton width="70%" height={14} />
            <Skeleton width={140} height={36} radius="var(--fm-r-pill)" />
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <RoundsSkeleton />
    </AppShell>
  );
}
