import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonRow,
  SkeletonStat,
} from '@/components/ui/index';

export function InvestorsHubSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={160} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={180} height={40} />
          <Skeleton width={340} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={110} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={140} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={150} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      {/* Hero row (2:1) */}
      <div className="fm-row" aria-hidden="true">
        <Card variant="lg" style={{ flex: '2 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Skeleton width={130} height={12} />
          <Skeleton width={260} height={32} />
          <Skeleton width="100%" height={8} radius="var(--fm-r-pill)" />
          <Skeleton width="60%" height={14} />
          <Skeleton width={140} height={44} radius="var(--fm-r-pill)" />
        </Card>
        <Card variant="lg" style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={130} height={14} />
          <Skeleton width={160} height={24} />
          <Skeleton width="85%" height={14} />
          <Skeleton width={120} height={14} />
        </Card>
      </div>

      {/* Stat strip */}
      <div className="fm-row" aria-hidden="true">
        <div style={{ flex: '1 1 170px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 170px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 170px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 170px', minWidth: 0 }}><SkeletonStat /></div>
      </div>

      {/* Content row (1.5:1) */}
      <div className="fm-row" aria-hidden="true" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '1.5 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <Card variant="lg" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={160} height={20} />
            <SkeletonRow />
            <SkeletonRow />
          </Card>
          <Card variant="lg" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={180} height={20} />
            <SkeletonRow />
            <SkeletonRow />
          </Card>
        </div>
        <div style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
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
      <InvestorsHubSkeleton />
    </AppShell>
  );
}
