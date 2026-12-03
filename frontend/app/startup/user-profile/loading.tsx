import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonCircle,
  SkeletonText,
} from '@/components/ui/index';

export function UserProfileSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      {/* Header skeleton */}
      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={180} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={280} height={40} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={140} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={100} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={132} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      {/* Hero row (2:1) */}
      <div className="fm-row" aria-hidden="true">
        <Card variant="lg" style={{ flex: '2 1 520px', display: 'flex', gap: 18, alignItems: 'center' }}>
          <SkeletonCircle size={72} />
          <div style={{ flex: 1 }}>
            <Skeleton width={220} height={28} />
            <Skeleton width="55%" height={14} style={{ marginTop: 10 }} />
            <Skeleton width="40%" height={12} style={{ marginTop: 8 }} />
          </div>
        </Card>
        <Card variant="lg" style={{ flex: '1 1 300px' }}>
          <Skeleton width={160} height={18} style={{ marginBottom: 10 }} />
          <SkeletonText lines={3} />
        </Card>
      </div>

      {/* Tabs skeleton */}
      <Skeleton width={420} height={44} radius="var(--fm-r-pill)" />

      {/* Content row (1.5:1) */}
      <div className="fm-row" aria-hidden="true" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '1.5 1 520px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <SkeletonCard lines={4} />
          <SkeletonCard lines={4} />
        </div>
        <div style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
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
      <UserProfileSkeleton />
    </AppShell>
  );
}
