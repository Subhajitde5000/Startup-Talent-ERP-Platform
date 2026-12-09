import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonCircle,
} from '@/components/ui/index';

export function PostThreadSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      {/* Header skeleton */}
      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={220} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width="72%" height={36} />
          <Skeleton width={260} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={140} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      {/* Main 2-column layout (1.8:1) */}
      <div className="fm-row" aria-hidden="true">
        <div style={{ flex: '1.8 1 560px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <Card variant="lg" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
              <SkeletonCircle size={40} />
              <div style={{ flex: 1 }}>
                <Skeleton width={160} height={15} />
                <Skeleton width={210} height={12} style={{ marginTop: 6 }} />
              </div>
            </div>
            <Skeleton width="88%" height={24} />
            <Skeleton width="100%" height={14} />
            <Skeleton width="94%" height={14} />
            <Skeleton width="76%" height={14} />
            <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <Skeleton width={110} height={36} radius="var(--fm-r-pill)" />
              <Skeleton width={110} height={36} radius="var(--fm-r-pill)" />
            </div>
          </Card>

          <SkeletonCard lines={4} />
          <SkeletonCard lines={3} />
        </div>

        <div style={{ flex: '1 1 320px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <SkeletonCard lines={4} />
          <SkeletonCard lines={3} />
          <SkeletonCard lines={3} />
        </div>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <PostThreadSkeleton />
    </AppShell>
  );
}
