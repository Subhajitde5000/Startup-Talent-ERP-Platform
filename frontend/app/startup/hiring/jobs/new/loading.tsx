import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonText,
} from '@/components/ui/index';

export function JobEditorSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading…</span>

      <div className="fm-page-header" aria-hidden="true">
        <div className="fm-page-header__left">
          <Skeleton width={200} height={12} style={{ marginBottom: 8 }} />
          <Skeleton width={240} height={40} />
          <Skeleton width={340} height={14} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={125} height={44} radius="var(--fm-r-pill)" />
          <Skeleton width={115} height={44} radius="var(--fm-r-pill)" />
        </div>
      </div>

      <div className="fm-row" aria-hidden="true" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '1.5 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <Card variant="lg" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={120} height={20} />
            <Skeleton width="100%" height={42} />
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <Skeleton width="100%" height={42} />
              <Skeleton width="100%" height={42} />
            </div>
          </Card>
          <SkeletonCard lines={5} />
          <SkeletonCard lines={4} />
        </div>

        <div style={{ flex: '1 1 320px', minWidth: 0 }}>
          <Card variant="lg" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width={140} height={18} />
            <Skeleton width="70%" height={28} />
            <SkeletonText lines={4} />
            <Skeleton width="100%" height={44} radius="var(--fm-r-pill)" />
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="startup">
      <JobEditorSkeleton />
    </AppShell>
  );
}
