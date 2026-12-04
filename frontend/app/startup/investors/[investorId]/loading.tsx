import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonCircle,
  SkeletonText,
} from '@/components/ui/index';

export function InvestorDetailSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={200} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={250} height={40} />
          <Skeleton width={220} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={135} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={120} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      {/* Hero row (2:1) */}
      <div className="fm-row" aria-hidden="true">
        <Card variant="lg" style={{ flex: '2 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <SkeletonCircle size={56} />
            <div style={{ flex: 1 }}>
              <Skeleton width={190} height={22} />
              <Skeleton width={150} height={14} style={{ marginTop: 6 }} />
            </div>
          </div>
          <SkeletonText lines={3} />
        </Card>
        <Card variant="lg" style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={140} height={16} />
          <SkeletonText lines={2} />
          <Skeleton width={135} height={40} radius="var(--fm-r-pill)" />
        </Card>
      </div>

      {/* Content row */}
      <div className="fm-row" aria-hidden="true" style={{ alignItems: 'flex-start' }}>
        <Card variant="lg" style={{ flex: '1.5 1 520px', minWidth: 0 }}>
          <SkeletonText lines={4} />
        </Card>
        <div style={{ flex: '1 1 300px', minWidth: 0 }}>
          <SkeletonCard lines={3} />
        </div>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <InvestorDetailSkeleton />
    </AppShell>
  );
}
