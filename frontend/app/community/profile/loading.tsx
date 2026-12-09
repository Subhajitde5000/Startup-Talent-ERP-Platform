import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonCircle,
  SkeletonStat,
} from '@/components/ui/index';

export function CommunityProfileSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      {/* Header skeleton */}
      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={210} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={300} height={40} />
          <Skeleton width={340} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={170} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      {/* Hero row (2:1) */}
      <div className="fm-row" aria-hidden="true">
        <Card variant="lg" style={{ flex: '2 1 520px', display: 'flex', alignItems: 'center', gap: 16 }}>
          <SkeletonCircle size={64} />
          <div style={{ flex: 1 }}>
            <Skeleton width={220} height={26} />
            <Skeleton width="60%" height={14} style={{ marginTop: 8 }} />
            <Skeleton width={180} height={12} style={{ marginTop: 8 }} />
          </div>
        </Card>

        <Card variant="lg" style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={140} height={16} />
          <div style={{ display: 'flex', gap: 10 }}>
            <div style={{ flex: 1 }}><Skeleton width="100%" height={56} radius="var(--fm-r-sm)" /></div>
            <div style={{ flex: 1 }}><Skeleton width="100%" height={56} radius="var(--fm-r-sm)" /></div>
          </div>
        </Card>
      </div>

      {/* 3 Stat cards */}
      <div className="fm-row" aria-hidden="true">
        <div style={{ flex: '1 1 220px' }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 220px' }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 220px' }}><SkeletonStat /></div>
      </div>

      {/* Tabs + list card */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }} aria-hidden="true">
        <Skeleton width={88} height={36} radius="var(--fm-r-pill)" />
        <Skeleton width={88} height={36} radius="var(--fm-r-pill)" />
        <Skeleton width={88} height={36} radius="var(--fm-r-pill)" />
        <Skeleton width={104} height={36} radius="var(--fm-r-pill)" />
        <Skeleton width={104} height={36} radius="var(--fm-r-pill)" />
      </div>

      <div aria-hidden="true">
        <SkeletonCard lines={6} />
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <CommunityProfileSkeleton />
    </AppShell>
  );
}
