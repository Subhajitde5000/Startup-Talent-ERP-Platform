import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonCircle,
} from '@/components/ui/index';

export function EditUserProfileSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={180} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={320} height={40} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={96} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={132} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      <Card aria-hidden="true">
        <Skeleton width={180} height={14} style={{ marginBottom: 10 }} />
        <Skeleton width="100%" height={8} radius={4} />
      </Card>

      <Card aria-hidden="true" style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
        <SkeletonCircle size={88} />
        <div style={{ flex: 1 }}>
          <Skeleton width={200} height={18} style={{ marginBottom: 10 }} />
          <Skeleton width={260} height={36} radius="var(--fm-r-pill)" />
        </div>
      </Card>

      <SkeletonCard lines={5} />
      <SkeletonCard lines={5} />
      <SkeletonCard lines={3} />
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <EditUserProfileSkeleton />
    </AppShell>
  );
}
