import {
  AppShell,
  Skeleton,
  SkeletonCard,
  SkeletonTable,
} from '@/components/ui/index';

export function AccessRequestsSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={200} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={240} height={40} />
          <Skeleton width={320} height={14} style={{ marginTop: 8 }} />
        </div>
        <Skeleton width={156} height={44} radius="var(--fm-r-pill)" />
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }} aria-hidden="true">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} width={92} height={36} radius="var(--fm-r-pill)" />
        ))}
      </div>

      <div className="fm-row" aria-hidden="true" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '1.5 1 560px' }}>
          <SkeletonTable rows={5} />
        </div>
        <div style={{ flex: '1 1 300px' }}>
          <SkeletonCard lines={5} />
        </div>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <AccessRequestsSkeleton />
    </AppShell>
  );
}
