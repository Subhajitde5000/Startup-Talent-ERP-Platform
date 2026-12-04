import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonCircle,
  SkeletonRow,
  SkeletonText,
} from '@/components/ui/index';

export function MentorshipWorkspaceSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={210} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={280} height={40} />
          <Skeleton width={240} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={110} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={135} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={115} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      {/* Hero row (2:1) */}
      <div className="fm-row" aria-hidden="true">
        <Card variant="lg" style={{ flex: '2 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <SkeletonCircle size={48} />
            <div style={{ flex: 1 }}>
              <Skeleton width={180} height={22} />
              <Skeleton width={120} height={14} style={{ marginTop: 6 }} />
            </div>
          </div>
          <SkeletonText lines={2} />
          <div style={{ display: 'flex', gap: 10 }}>
            <Skeleton width={150} height={44} radius="var(--fm-r-pill)" />
            <Skeleton width={120} height={44} radius="var(--fm-r-pill)" />
          </div>
        </Card>

        <Card variant="lg" style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Skeleton width={140} height={14} />
          <Skeleton width={160} height={30} />
          <Skeleton width="80%" height={14} />
          <Skeleton width={130} height={14} />
        </Card>
      </div>

      {/* Content row (1.5:1) */}
      <div className="fm-row" aria-hidden="true" style={{ alignItems: 'flex-start' }}>
        <Card variant="lg" style={{ flex: '1.5 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Skeleton width={88} height={36} radius="var(--fm-r-pill)" />
            <Skeleton width={68} height={36} radius="var(--fm-r-pill)" />
            <Skeleton width={88} height={36} radius="var(--fm-r-pill)" />
            <Skeleton width={104} height={36} radius="var(--fm-r-pill)" />
          </div>
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </Card>

        <div style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <SkeletonCard lines={3} />
          <SkeletonCard lines={4} />
          <SkeletonCard lines={3} />
        </div>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <MentorshipWorkspaceSkeleton />
    </AppShell>
  );
}
