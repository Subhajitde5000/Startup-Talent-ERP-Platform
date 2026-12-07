import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonCircle,
  SkeletonRow,
  SkeletonText,
} from '@/components/ui/index';

export function StartupProfileSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      {/* Header skeleton */}
      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={160} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={240} height={40} />
          <Skeleton width={310} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={180} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={140} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      {/* Hero row (2:1) */}
      <div className="fm-row" aria-hidden="true">
        <Card variant="lg" style={{ flex: '2 1 520px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <Skeleton width={84} height={84} radius="var(--fm-r-md)" />
            <div style={{ flex: 1 }}>
              <Skeleton width={220} height={32} />
              <Skeleton width="75%" height={14} style={{ marginTop: 10 }} />
            </div>
          </div>
          <Skeleton width="60%" height={14} />
        </Card>
        <Card variant="lg" style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Skeleton width={160} height={18} />
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <SkeletonCircle size={120} />
            <div style={{ flex: 1 }}>
              <SkeletonText lines={3} />
            </div>
          </div>
          <SkeletonRow withAction={false} />
          <SkeletonRow withAction={false} />
        </Card>
      </div>

      {/* Content row (1.5:1) */}
      <div className="fm-row" aria-hidden="true" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '1.5 1 520px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <SkeletonCard lines={4} />
          <SkeletonCard lines={4} />
          <SkeletonCard lines={3} />
        </div>
        <div style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <SkeletonCard lines={5} />
          <SkeletonCard lines={4} />
        </div>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <StartupProfileSkeleton />
    </AppShell>
  );
}
