import { AppShell, Card, Skeleton, SkeletonCircle, SkeletonStat, SkeletonText } from '@/components/ui/index';

export function MentorDashboardSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">
        Loading mentor dashboard…
      </span>

      <div className="fm-page-header">
        <div>
          <Skeleton width={160} height={14} />
          <div style={{ marginTop: 10 }}>
            <Skeleton width={280} height={36} />
          </div>
          <div style={{ marginTop: 8 }}>
            <Skeleton width={360} height={14} />
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Skeleton width={140} height={44} radius={999} />
          <Skeleton width={120} height={44} radius={999} />
          <Skeleton width={136} height={44} radius={999} />
        </div>
      </div>

      {/* Hero row 2:1 */}
      <div className="fm-row">
        <Card variant="lg" style={{ flex: '2 1 360px', minWidth: 0 }}>
          <Skeleton width={150} height={14} />
          <div style={{ marginTop: 12 }}>
            <Skeleton width="65%" height={28} />
          </div>
          <div style={{ marginTop: 14 }}>
            <SkeletonText lines={2} />
          </div>
          <div style={{ marginTop: 18 }}>
            <Skeleton width={160} height={44} radius={999} />
          </div>
        </Card>
        <Card variant="lg" style={{ flex: '1 1 240px', minWidth: 0 }}>
          <Skeleton width={140} height={16} />
          <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton width="100%" height={18} />
            <Skeleton width="100%" height={18} />
            <Skeleton width="100%" height={22} />
          </div>
          <div style={{ marginTop: 16 }}>
            <Skeleton width="100%" height={40} radius={999} />
          </div>
        </Card>
      </div>

      {/* Stat row */}
      <div className="fm-row">
        <div style={{ flex: '1 1 200px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}><SkeletonStat /></div>
      </div>

      {/* Queue banner */}
      <Card>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
          <SkeletonCircle size={36} />
          <div style={{ flex: 1 }}>
            <Skeleton width={220} height={16} />
            <div style={{ marginTop: 6 }}>
              <Skeleton width={300} height={12} />
            </div>
          </div>
        </div>
      </Card>

      {/* Content row 1.5:1 */}
      <div className="fm-row">
        <div style={{ flex: '1.5 1 360px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="lg">
            <Skeleton width={180} height={20} />
            <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Skeleton width="100%" height={56} />
              <Skeleton width="100%" height={56} />
            </div>
          </Card>
          <Card variant="lg">
            <Skeleton width={160} height={20} />
            <div style={{ marginTop: 16, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
              <Skeleton width="100%" height={130} />
              <Skeleton width="100%" height={130} />
            </div>
          </Card>
        </div>
        <div style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <Skeleton width={160} height={18} />
            <div style={{ marginTop: 12 }}>
              <SkeletonText lines={3} />
            </div>
          </Card>
          <Card>
            <Skeleton width={140} height={18} />
            <div style={{ marginTop: 12 }}>
              <SkeletonText lines={2} />
            </div>
          </Card>
        </div>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="mentor">
      <MentorDashboardSkeleton />
    </AppShell>
  );
}
