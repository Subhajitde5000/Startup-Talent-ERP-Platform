import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonCircle,
  SkeletonText,
} from '@/components/ui/index';

export function MentorshipWorkspaceSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={180} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={280} height={40} />
          <Skeleton width={220} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={132} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={116} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      <div className="fm-row" aria-hidden="true">
        <Card variant="lg" style={{ flex: '2 1 520px', display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Skeleton width={120} height={12} />
          <Skeleton width={260} height={32} />
          <Skeleton width="65%" height={14} />
        </Card>
        <Card variant="lg" style={{ flex: '1 1 300px', display: 'flex', alignItems: 'center', gap: 16 }}>
          <SkeletonCircle size={116} />
          <div style={{ flex: 1 }}>
            <SkeletonText lines={3} />
          </div>
        </Card>
      </div>

      <Skeleton width={460} height={44} radius="var(--fm-r-pill)" />

      <div className="fm-row" aria-hidden="true" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '1.5 1 520px' }}>
          <SkeletonCard lines={6} />
        </div>
        <div style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <SkeletonCard lines={4} />
          <SkeletonCard lines={4} />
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
