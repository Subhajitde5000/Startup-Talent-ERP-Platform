import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonRow,
  SkeletonText,
} from '@/components/ui/index';

export function JobDetailSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={210} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={280} height={40} />
          <Skeleton width={320} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={110} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={100} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={115} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      {/* Hero row (2:1) */}
      <div className="fm-row" aria-hidden="true">
        <Card variant="lg" style={{ flex: '2 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Skeleton width={90} height={24} radius="var(--fm-r-pill)" />
          <Skeleton width={240} height={28} />
          <SkeletonText lines={2} />
        </Card>
        <Card variant="lg" style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={130} height={14} />
          <Skeleton width={90} height={32} />
          <Skeleton width="80%" height={14} />
        </Card>
      </div>

      {/* Main card */}
      <Card variant="lg" aria-hidden="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Skeleton width={88} height={36} radius="var(--fm-r-pill)" />
          <Skeleton width={96} height={36} radius="var(--fm-r-pill)" />
          <Skeleton width={88} height={36} radius="var(--fm-r-pill)" />
          <Skeleton width={88} height={36} radius="var(--fm-r-pill)" />
        </div>
        <div className="fm-row">
          <div style={{ flex: '1 1 200px', minWidth: 0 }}><SkeletonCard lines={3} /></div>
          <div style={{ flex: '1 1 200px', minWidth: 0 }}><SkeletonCard lines={3} /></div>
          <div style={{ flex: '1 1 200px', minWidth: 0 }}><SkeletonCard lines={3} /></div>
        </div>
        <SkeletonRow />
      </Card>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <JobDetailSkeleton />
    </AppShell>
  );
}
