import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonCircle,
  SkeletonRow,
  SkeletonText,
} from '@/components/ui/index';

export function ApplicantDetailSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={240} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={230} height={40} />
          <Skeleton width={320} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={110} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={155} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={110} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      {/* Hero row (2:1) */}
      <div className="fm-row" aria-hidden="true">
        <Card variant="lg" style={{ flex: '2 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <SkeletonCircle size={52} />
            <div style={{ flex: 1 }}>
              <Skeleton width={190} height={24} />
              <Skeleton width={150} height={14} style={{ marginTop: 6 }} />
            </div>
          </div>
          <Skeleton width={155} height={44} radius="var(--fm-r-pill)" />
        </Card>
        <Card variant="lg" style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={120} height={14} />
          <Skeleton width="100%" height={42} />
        </Card>
      </div>

      {/* Content row (1.5:1) */}
      <div className="fm-row" aria-hidden="true" style={{ alignItems: 'flex-start' }}>
        <Card variant="lg" style={{ flex: '1.5 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Skeleton width={88} height={36} radius="var(--fm-r-pill)" />
            <Skeleton width={82} height={36} radius="var(--fm-r-pill)" />
            <Skeleton width={150} height={36} radius="var(--fm-r-pill)" />
            <Skeleton width={76} height={36} radius="var(--fm-r-pill)" />
          </div>
          <SkeletonText lines={4} />
          <SkeletonRow />
        </Card>

        <div style={{ flex: '1 1 300px', minWidth: 0 }}>
          <SkeletonCard lines={4} />
        </div>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <ApplicantDetailSkeleton />
    </AppShell>
  );
}
