import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonRow,
  SkeletonStat,
} from '@/components/ui/index';

export function PipelineSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={190} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={220} height={40} />
          <Skeleton width={340} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={120} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={145} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      <div className="fm-row" aria-hidden="true">
        <div style={{ flex: '1 1 220px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 220px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 220px', minWidth: 0 }}><SkeletonStat /></div>
      </div>

      <Card variant="lg" aria-hidden="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, justifyContent: 'space-between' }}>
          <Skeleton width={260} height={44} radius="var(--fm-r-pill)" />
          <div style={{ display: 'flex', gap: 8 }}>
            <Skeleton width={76} height={36} radius="var(--fm-r-pill)" />
            <Skeleton width={76} height={36} radius="var(--fm-r-pill)" />
            <Skeleton width={76} height={36} radius="var(--fm-r-pill)" />
          </div>
        </div>
        <div className="fm-row">
          <div style={{ flex: '1 1 220px', minWidth: 0 }}><SkeletonCard lines={3} /></div>
          <div style={{ flex: '1 1 220px', minWidth: 0 }}><SkeletonCard lines={3} /></div>
          <div style={{ flex: '1 1 220px', minWidth: 0 }}><SkeletonCard lines={3} /></div>
        </div>
        <SkeletonRow />
      </Card>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <PipelineSkeleton />
    </AppShell>
  );
}
