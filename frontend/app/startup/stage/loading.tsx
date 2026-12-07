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

export function StagePageSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={180} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={240} height={40} />
          <Skeleton width={300} height={14} style={{ marginTop: 8 }} />
        </div>
        <Skeleton width={160} height={44} radius="var(--fm-r-pill)" />
      </div>

      {/* Hero row (2:1) */}
      <div className="fm-row" aria-hidden="true">
        <Card variant="lg" style={{ flex: '2 1 520px', display: 'flex', flexDirection: 'column', gap: 18 }}>
          <Skeleton width={110} height={14} />
          <Skeleton width={260} height={36} />
          <Skeleton width="100%" height={8} radius={4} />
          <div style={{ display: 'flex', gap: 16 }}>
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} style={{ flex: 1 }}>
                <SkeletonCircle size={30} />
                <Skeleton width="70%" height={12} style={{ marginTop: 8 }} />
              </div>
            ))}
          </div>
        </Card>
        <Card variant="lg" style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Skeleton width={140} height={18} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <SkeletonCircle size={120} />
            <div style={{ flex: 1 }}>
              <SkeletonText lines={3} />
            </div>
          </div>
        </Card>
      </div>

      {/* 3 Stat tiles */}
      <div className="fm-row" aria-hidden="true">
        <div style={{ flex: '1 1 220px' }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 220px' }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 220px' }}><SkeletonStat /></div>
      </div>

      {/* Content row (1.5:1) */}
      <div className="fm-row" aria-hidden="true" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '1.5 1 520px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <SkeletonTable rows={5} />
          <SkeletonCard lines={4} />
        </div>
        <div style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <SkeletonCard lines={3} />
          <SkeletonCard lines={4} />
        </div>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <StagePageSkeleton />
    </AppShell>
  );
}
