import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonText,
} from '@/components/ui/index';

export function EmployerPageSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={200} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={210} height={40} />
          <Skeleton width={340} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={125} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={180} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      <Skeleton width="100%" height={110} radius="var(--fm-r-md)" />

      <div className="fm-row" aria-hidden="true" style={{ alignItems: 'flex-start' }}>
        <Card variant="lg" style={{ flex: '1 1 380px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Skeleton width={180} height={20} />
          <Skeleton width="100%" height={42} />
          <Skeleton width="100%" height={110} />
          <Skeleton width="100%" height={42} />
          <Skeleton width={160} height={44} radius="var(--fm-r-pill)" />
        </Card>

        <Card variant="lg" style={{ flex: '1 1 380px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Skeleton width={160} height={20} />
          <Skeleton width="100%" height={90} radius="var(--fm-r-sm)" />
          <SkeletonText lines={4} />
        </Card>
      </div>

      <div className="fm-row" aria-hidden="true">
        <div style={{ flex: '1 1 320px', minWidth: 0 }}><SkeletonCard lines={3} /></div>
        <div style={{ flex: '1 1 320px', minWidth: 0 }}><SkeletonCard lines={3} /></div>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <EmployerPageSkeleton />
    </AppShell>
  );
}
