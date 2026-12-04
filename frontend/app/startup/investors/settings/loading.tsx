import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonRow,
} from '@/components/ui/index';

export function VisibilitySettingsSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={210} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={240} height={40} />
          <Skeleton width={340} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={120} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={140} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      <div className="fm-row" aria-hidden="true" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '1.5 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <Card variant="lg" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={180} height={20} />
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </Card>
          <Card variant="lg" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={180} height={20} />
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </Card>
        </div>

        <div style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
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
      <VisibilitySettingsSkeleton />
    </AppShell>
  );
}
