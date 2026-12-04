import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonCircle,
  SkeletonRow,
  SkeletonText,
} from '@/components/ui/index';

export function ReadinessPageSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={160} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={260} height={40} />
          <Skeleton width={340} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={120} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={145} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      {/* Hero row (2:1) */}
      <div className="fm-row" aria-hidden="true">
        <Card variant="lg" style={{ flex: '2 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Skeleton width={120} height={12} />
          <Skeleton width={220} height={32} />
          <Skeleton width="72%" height={14} />
          <Skeleton width="100%" height={8} radius="var(--fm-r-pill)" />
          <Skeleton width={190} height={44} radius="var(--fm-r-pill)" />
        </Card>

        <Card variant="lg" style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', alignItems: 'center', gap: 18 }}>
          <SkeletonCircle size={136} />
          <div style={{ flex: 1 }}>
            <SkeletonText lines={3} />
          </div>
        </Card>
      </div>

      {/* Content row (1.5:1) */}
      <div className="fm-row" aria-hidden="true" style={{ alignItems: 'flex-start' }}>
        <Card variant="lg" style={{ flex: '1.5 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Skeleton width={76} height={36} radius="var(--fm-r-pill)" />
            <Skeleton width={116} height={36} radius="var(--fm-r-pill)" />
            <Skeleton width={96} height={36} radius="var(--fm-r-pill)" />
          </div>
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </Card>

        <div style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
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
      <ReadinessPageSkeleton />
    </AppShell>
  );
}
