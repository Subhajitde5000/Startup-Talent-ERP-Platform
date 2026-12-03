import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
} from '@/components/ui/index';

export function FindMentorsSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={160} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={220} height={40} />
          <Skeleton width={320} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={132} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={124} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      <Card aria-hidden="true" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Skeleton width="100%" height={44} radius="var(--fm-r-pill)" />
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {[0, 1, 2, 3, 4].map((i) => (
            <Skeleton key={i} width={96} height={36} radius="var(--fm-r-pill)" />
          ))}
        </div>
      </Card>

      <div className="fm-row" aria-hidden="true">
        <div style={{ flex: '1 1 300px' }}><SkeletonCard lines={4} /></div>
        <div style={{ flex: '1 1 300px' }}><SkeletonCard lines={4} /></div>
        <div style={{ flex: '1 1 300px' }}><SkeletonCard lines={4} /></div>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <FindMentorsSkeleton />
    </AppShell>
  );
}
