import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonCircle,
  SkeletonStat,
} from '@/components/ui/index';

export function StartupCommunitySkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      {/* Header skeleton */}
      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={150} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={280} height={40} />
          <Skeleton width={320} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={220} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={44} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={172} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      {/* Hero row (2:1) */}
      <div className="fm-row" aria-hidden="true">
        <Card variant="lg" style={{ flex: '2 1 520px' }}>
          <Skeleton width={130} height={22} radius="var(--fm-r-pill)" />
          <Skeleton width="70%" height={32} style={{ marginTop: 14 }} />
          <Skeleton width="88%" height={14} style={{ marginTop: 10, marginBottom: 20 }} />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <Skeleton width={104} height={36} radius="var(--fm-r-pill)" />
            <Skeleton width={82} height={36} radius="var(--fm-r-pill)" />
            <Skeleton width={110} height={36} radius="var(--fm-r-pill)" />
            <Skeleton width={116} height={36} radius="var(--fm-r-pill)" />
          </div>
        </Card>

        <Card variant="lg" style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <SkeletonCircle size={44} />
            <div style={{ flex: 1 }}>
              <Skeleton width="65%" height={16} />
              <Skeleton width="45%" height={12} style={{ marginTop: 6 }} />
            </div>
          </div>
          <div style={{ display: 'flex', gap: 12 }}>
            <div style={{ flex: 1 }}><Skeleton width="100%" height={56} radius="var(--fm-r-sm)" /></div>
            <div style={{ flex: 1 }}><Skeleton width="100%" height={56} radius="var(--fm-r-sm)" /></div>
          </div>
          <Skeleton width="100%" height={36} radius="var(--fm-r-pill)" />
        </Card>
      </div>

      {/* 3 Stat cards */}
      <div className="fm-row" aria-hidden="true">
        <div style={{ flex: '1 1 220px' }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 220px' }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 220px' }}><SkeletonStat /></div>
      </div>

      {/* Content row (1.8:1) */}
      <div className="fm-row" aria-hidden="true">
        <div style={{ flex: '1.8 1 560px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ display: 'flex', gap: 8 }}>
              <Skeleton width={86} height={36} radius="var(--fm-r-pill)" />
              <Skeleton width={140} height={36} radius="var(--fm-r-pill)" />
              <Skeleton width={132} height={36} radius="var(--fm-r-pill)" />
              <Skeleton width={116} height={36} radius="var(--fm-r-pill)" />
            </div>
            <Skeleton width={130} height={36} radius="var(--fm-r-sm)" />
          </div>
          <SkeletonCard lines={4} />
          <SkeletonCard lines={4} />
          <SkeletonCard lines={3} />
        </div>

        <div style={{ flex: '1 1 320px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <SkeletonCard lines={5} />
          <SkeletonCard lines={3} />
        </div>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <StartupCommunitySkeleton />
    </AppShell>
  );
}
