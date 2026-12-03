import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonCircle,
  SkeletonStat,
  SkeletonTable,
  SkeletonText,
} from '@/components/ui/index';

export function StartupDashboardSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      {/* Header skeleton */}
      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={160} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={280} height={40} />
          <Skeleton width={320} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={200} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={164} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      {/* Hero row (2:1) */}
      <div className="fm-row" aria-hidden="true">
        <Card variant="lg" style={{ flex: '2 1 520px' }}>
          <Skeleton width={120} height={22} radius="var(--fm-r-pill)" />
          <Skeleton width={220} height={48} style={{ marginTop: 14 }} />
          <Skeleton width="60%" height={14} style={{ marginTop: 10, marginBottom: 20 }} />
          <Skeleton width="100%" height={8} radius={4} style={{ marginBottom: 24 }} />
          <div style={{ display: 'flex', gap: 16 }}>
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} style={{ flex: 1 }}>
                <SkeletonCircle size={30} />
                <Skeleton width="70%" height={12} style={{ marginTop: 10 }} />
              </div>
            ))}
          </div>
        </Card>
        <Card variant="lg" style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Skeleton width={150} height={18} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
            <SkeletonCircle size={150} />
            <div style={{ flex: 1 }}>
              <SkeletonText lines={3} />
            </div>
          </div>
          <Skeleton width={140} height={14} />
        </Card>
      </div>

      {/* 3 Stat cards */}
      <div className="fm-row" aria-hidden="true">
        <div style={{ flex: '1 1 240px' }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 240px' }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 240px' }}><SkeletonStat /></div>
      </div>

      {/* Content row (1.5:1) */}
      <div className="fm-row" aria-hidden="true">
        <div style={{ flex: '1.5 1 480px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <SkeletonTable rows={5} />
          <SkeletonTable rows={4} />
        </div>
        <div style={{ flex: '1 1 320px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <SkeletonCard lines={4} />
          <SkeletonCard lines={4} />
        </div>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <StartupDashboardSkeleton />
    </AppShell>
  );
}
