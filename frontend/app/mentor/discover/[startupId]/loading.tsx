import { AppShell, Card, Skeleton, SkeletonCircle, SkeletonText } from '@/components/ui/index';

export function MentorDiscoverDetailSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">
        Loading startup profile…
      </span>

      <div className="fm-page-header">
        <div>
          <Skeleton width={210} height={14} />
          <div style={{ marginTop: 10 }}>
            <Skeleton width={280} height={36} />
          </div>
        </div>
        <Skeleton width={160} height={44} radius={999} />
      </div>

      {/* Hero row 2:1 */}
      <div className="fm-row">
        <Card variant="lg" style={{ flex: '2 1 380px', minWidth: 0 }}>
          <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
            <SkeletonCircle size={68} />
            <div style={{ flex: 1 }}>
              <Skeleton width={220} height={26} />
              <div style={{ marginTop: 8 }}>
                <Skeleton width="80%" height={14} />
              </div>
              <div style={{ marginTop: 8 }}>
                <Skeleton width="55%" height={12} />
              </div>
            </div>
          </div>
        </Card>
        <Card variant="lg" style={{ flex: '1 1 250px', minWidth: 0 }}>
          <Skeleton width={160} height={18} />
          <div style={{ marginTop: 12 }}>
            <SkeletonText lines={3} />
          </div>
        </Card>
      </div>

      {/* Content row 1.5:1 */}
      <div className="fm-row">
        <div style={{ flex: '1.5 1 380px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="lg">
            <Skeleton width={180} height={20} />
            <div style={{ marginTop: 12 }}>
              <SkeletonText lines={4} />
            </div>
          </Card>
          <div className="fm-row">
            <Card style={{ flex: '1 1 220px', minWidth: 0 }}>
              <Skeleton width={120} height={18} />
              <div style={{ marginTop: 10 }}>
                <SkeletonText lines={3} />
              </div>
            </Card>
            <Card style={{ flex: '1 1 220px', minWidth: 0 }}>
              <Skeleton width={120} height={18} />
              <div style={{ marginTop: 10 }}>
                <SkeletonText lines={3} />
              </div>
            </Card>
          </div>
        </div>
        <div style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <Skeleton width={150} height={18} />
            <div style={{ marginTop: 12 }}>
              <SkeletonText lines={2} />
            </div>
          </Card>
          <Card>
            <Skeleton width={160} height={18} />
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
      <MentorDiscoverDetailSkeleton />
    </AppShell>
  );
}
