import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonCircle,
  SkeletonText,
} from '@/components/ui/index';

export function MentorDetailSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={200} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={260} height={40} />
          <Skeleton width={320} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={132} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={160} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      <div className="fm-row" aria-hidden="true">
        <Card variant="lg" style={{ flex: '2 1 520px', display: 'flex', gap: 16, alignItems: 'flex-start' }}>
          <SkeletonCircle size={68} />
          <div style={{ flex: 1 }}>
            <Skeleton width={220} height={26} />
            <Skeleton width="70%" height={14} style={{ marginTop: 8 }} />
            <SkeletonText lines={3} />
          </div>
        </Card>
        <Card variant="lg" style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={140} height={28} />
          <SkeletonText lines={2} />
          <Skeleton width="100%" height={44} radius="var(--fm-r-pill)" />
          <Skeleton width="100%" height={44} radius="var(--fm-r-pill)" />
        </Card>
      </div>

      <div className="fm-row" aria-hidden="true" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '1.5 1 520px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <SkeletonCard lines={4} />
          <SkeletonCard lines={3} />
          <SkeletonCard lines={4} />
        </div>
        <div style={{ flex: '1 1 300px' }}>
          <SkeletonCard lines={4} />
        </div>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <MentorDetailSkeleton />
    </AppShell>
  );
}
