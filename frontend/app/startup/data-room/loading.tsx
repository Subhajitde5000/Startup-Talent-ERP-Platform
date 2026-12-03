import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonTable,
} from '@/components/ui/index';

export function DataRoomSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={180} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={220} height={40} />
          <Skeleton width={320} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={104} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={148} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      {/* Hero row (2:1) */}
      <div className="fm-row" aria-hidden="true">
        <Card variant="lg" style={{ flex: '2 1 520px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Skeleton width={120} height={12} />
          <Skeleton width={240} height={32} />
          <Skeleton width="70%" height={14} />
          <Skeleton width={180} height={40} radius="var(--fm-r-pill)" />
        </Card>
        <Card variant="lg" style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={140} height={18} />
          <Skeleton width="60%" height={28} />
          <Skeleton width={140} height={40} radius="var(--fm-r-pill)" />
        </Card>
      </div>

      {/* Content row (1:2.5) */}
      <div className="fm-row" aria-hidden="true" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '1 1 240px' }}>
          <SkeletonCard lines={5} />
        </div>
        <div style={{ flex: '2.5 1 560px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <SkeletonTable rows={5} />
          <SkeletonTable rows={4} />
        </div>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <DataRoomSkeleton />
    </AppShell>
  );
}
