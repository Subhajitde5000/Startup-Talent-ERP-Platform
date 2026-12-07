import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
} from '@/components/ui/index';

export function TalentSearchSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={190} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={210} height={40} />
          <Skeleton width={320} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={135} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      <Skeleton width="100%" height={48} radius="var(--fm-r-md)" />

      <div className="fm-row" aria-hidden="true" style={{ alignItems: 'flex-start' }}>
        <Card style={{ flex: '1 1 250px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Skeleton width={90} height={18} />
          <Skeleton width="100%" height={40} />
          <Skeleton width="100%" height={40} />
          <Skeleton width="100%" height={40} />
          <Skeleton width="100%" height={40} />
        </Card>

        <div style={{ flex: '3 1 560px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
            <Skeleton width={220} height={16} />
            <Skeleton width={150} height={36} radius="var(--fm-r-sm)" />
          </div>
          <SkeletonCard lines={4} />
          <SkeletonCard lines={4} />
          <SkeletonCard lines={4} />
        </div>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <TalentSearchSkeleton />
    </AppShell>
  );
}
