import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
} from '@/components/ui/index';

export function DiscoverInvestorsSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={200} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={220} height={40} />
          <Skeleton width={340} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={120} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={150} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      <Skeleton width="100%" height={48} radius="var(--fm-r-md)" />

      <div className="fm-row" aria-hidden="true" style={{ alignItems: 'flex-start' }}>
        <Card style={{ flex: '1 1 240px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Skeleton width={130} height={18} />
          <Skeleton width="80%" height={14} />
          <Skeleton width="70%" height={14} />
          <Skeleton width="75%" height={14} />
          <Skeleton width="65%" height={14} />
        </Card>

        <div style={{ flex: '3 1 560px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <Skeleton width="100%" height={44} radius="var(--fm-r-pill)" />
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))',
              gap: 'var(--fm-gap)',
            }}
          >
            <SkeletonCard lines={4} />
            <SkeletonCard lines={4} />
            <SkeletonCard lines={4} />
          </div>
        </div>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <DiscoverInvestorsSkeleton />
    </AppShell>
  );
}
