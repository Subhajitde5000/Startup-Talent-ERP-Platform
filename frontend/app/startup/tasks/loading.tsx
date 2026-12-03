import { AppShell, Skeleton, SkeletonStat, SkeletonTable } from '@/components/ui/index';

export default function Loading() {
  return (
    <AppShell role="startup">
      <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <span className="fm-sr-only" role="status">Loading…</span>
        <div className="fm-page-header" aria-hidden="true">
          <div className="fm-page-header__left">
            <Skeleton width={140} height={12} style={{ marginBottom: 8 }} />
            <Skeleton width={240} height={38} />
          </div>
          <Skeleton width={132} height={44} radius="var(--fm-r-pill)" />
        </div>
        <div className="fm-row" aria-hidden="true">
          <div style={{ flex: '1 1 200px' }}><SkeletonStat /></div>
          <div style={{ flex: '1 1 200px' }}><SkeletonStat /></div>
          <div style={{ flex: '1 1 200px' }}><SkeletonStat /></div>
        </div>
        <SkeletonTable rows={6} />
      </div>
    </AppShell>
  );
}
