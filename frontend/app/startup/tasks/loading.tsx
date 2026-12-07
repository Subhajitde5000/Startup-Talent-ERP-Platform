import { AppShell, Card, Skeleton, SkeletonCard, SkeletonStat } from '@/components/ui/index';

export function TasksPageSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={160} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={260} height={40} />
          <Skeleton width={220} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={116} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={96} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={124} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      {/* 4 Stat cards */}
      <div className="fm-row" aria-hidden="true">
        <div style={{ flex: '1 1 200px' }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 200px' }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 200px' }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 200px' }}><SkeletonStat /></div>
      </div>

      {/* Progress bar */}
      <Card aria-hidden="true" style={{ padding: '14px 20px' }}>
        <Skeleton width={140} height={12} style={{ marginBottom: 8 }} />
        <Skeleton width="100%" height={8} radius={4} />
      </Card>

      {/* View chips */}
      <div style={{ display: 'flex', gap: 8 }} aria-hidden="true">
        <Skeleton width={80} height={36} radius="var(--fm-r-pill)" />
        <Skeleton width={70} height={36} radius="var(--fm-r-pill)" />
        <Skeleton width={104} height={36} radius="var(--fm-r-pill)" />
        <Skeleton width={96} height={36} radius="var(--fm-r-pill)" />
      </div>

      {/* Board columns */}
      <div className="fm-row" aria-hidden="true">
        <div style={{ flex: '1 1 220px' }}><SkeletonCard lines={4} /></div>
        <div style={{ flex: '1 1 220px' }}><SkeletonCard lines={4} /></div>
        <div style={{ flex: '1 1 220px' }}><SkeletonCard lines={4} /></div>
        <div style={{ flex: '1 1 220px' }}><SkeletonCard lines={4} /></div>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <TasksPageSkeleton />
    </AppShell>
  );
}
