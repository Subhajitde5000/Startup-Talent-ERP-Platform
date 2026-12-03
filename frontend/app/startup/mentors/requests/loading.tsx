import {
  AppShell,
  Skeleton,
  SkeletonStat,
  SkeletonTable,
} from '@/components/ui/index';

export function MentorshipRequestsSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={160} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={260} height={40} />
          <Skeleton width={280} height={14} style={{ marginTop: 8 }} />
        </div>
        <Skeleton width={140} height={44} radius="var(--fm-r-pill)" />
      </div>

      <div className="fm-row" aria-hidden="true">
        <div style={{ flex: '1 1 200px' }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 200px' }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 200px' }}><SkeletonStat /></div>
      </div>

      <div style={{ display: 'flex', gap: 8 }} aria-hidden="true">
        <Skeleton width={90} height={36} radius="var(--fm-r-pill)" />
        <Skeleton width={96} height={36} radius="var(--fm-r-pill)" />
        <Skeleton width={80} height={36} radius="var(--fm-r-pill)" />
      </div>

      <SkeletonTable rows={4} />
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <MentorshipRequestsSkeleton />
    </AppShell>
  );
}
