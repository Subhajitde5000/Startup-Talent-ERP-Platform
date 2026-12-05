import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonRow,
  SkeletonStat,
} from '@/components/ui/index';

export function AnalyticsSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={160} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={180} height={40} />
          <Skeleton width={320} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={130} height={44} radius="var(--fm-r-sm)" />
          <Skeleton width={110} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={140} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      <Card aria-hidden="true" style={{ display: 'flex', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', gap: 8 }}>
          <Skeleton width={95} height={36} radius="var(--fm-r-pill)" />
          <Skeleton width={85} height={36} radius="var(--fm-r-pill)" />
          <Skeleton width={95} height={36} radius="var(--fm-r-pill)" />
          <Skeleton width={85} height={36} radius="var(--fm-r-pill)" />
        </div>
        <Skeleton width={220} height={36} radius="var(--fm-r-sm)" />
      </Card>

      {/* 4 KPI StatCards */}
      <div className="fm-row" aria-hidden="true">
        <div style={{ flex: '1 1 200px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}><SkeletonStat /></div>
      </div>

      {/* Content row (1.5:1) */}
      <div className="fm-row" aria-hidden="true" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '1.5 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <div className="fm-row">
            <div style={{ flex: '1 1 240px', minWidth: 0 }}><SkeletonCard lines={5} /></div>
            <div style={{ flex: '1 1 240px', minWidth: 0 }}><SkeletonCard lines={5} /></div>
          </div>
          <SkeletonRow />
        </div>

        <div style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <SkeletonCard lines={4} />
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
      <AnalyticsSkeleton />
    </AppShell>
  );
}
