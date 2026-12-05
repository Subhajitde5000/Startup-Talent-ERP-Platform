import { AppShell, Card, Skeleton, SkeletonCircle, SkeletonText } from '@/components/ui/index';

export function MentorProfileEditSkeleton() {
  return (
    <div aria-busy="true" className="fm-stack" style={{ maxWidth: 920 }}>
      <span className="fm-sr-only" role="status">
        Loading profile editor…
      </span>

      <div className="fm-page-head">
        <div>
          <Skeleton width={180} height={14} />
          <div style={{ marginTop: 10 }}>
            <Skeleton width={320} height={34} />
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <Skeleton width={96} height={44} radius={999} />
          <Skeleton width={132} height={44} radius={999} />
        </div>
      </div>

      <Card variant="lg">
        <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
          <SkeletonCircle size={88} />
          <div style={{ flex: 1 }}>
            <Skeleton width={220} height={18} />
            <div style={{ marginTop: 8 }}>
              <SkeletonText lines={2} />
            </div>
          </div>
        </div>
      </Card>

      <Card variant="lg">
        <Skeleton width={200} height={20} />
        <div style={{ marginTop: 16, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
          <Skeleton width="100%" height={44} />
          <Skeleton width="100%" height={44} />
          <Skeleton width="100%" height={44} />
          <Skeleton width="100%" height={44} />
        </div>
        <div style={{ marginTop: 14 }}>
          <Skeleton width="100%" height={100} />
        </div>
      </Card>

      <Card variant="lg">
        <Skeleton width={220} height={20} />
        <div style={{ marginTop: 16 }}>
          <SkeletonText lines={3} />
        </div>
      </Card>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="mentor">
      <MentorProfileEditSkeleton />
    </AppShell>
  );
}
