import { AppShell, Card, Skeleton, SkeletonCircle, SkeletonText } from '@/components/ui/index';

export function MentorshipWorkspaceSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">
        Loading mentorship workspace…
      </span>

      <div className="fm-page-header">
        <div>
          <Skeleton width={210} height={14} />
          <div style={{ marginTop: 10 }}>
            <Skeleton width={280} height={36} />
          </div>
          <div style={{ marginTop: 8 }}>
            <Skeleton width={300} height={14} />
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Skeleton width={120} height={44} radius={999} />
          <Skeleton width={110} height={44} radius={999} />
          <Skeleton width={116} height={44} radius={999} />
        </div>
      </div>

      {/* Tabs */}
      <Card>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {[90, 72, 86, 104, 96, 76, 70].map((w, i) => (
            <Skeleton key={i} width={w} height={36} radius={999} />
          ))}
        </div>
      </Card>

      {/* Main 1.5 : 1 row */}
      <div className="fm-row">
        <Card variant="lg" style={{ flex: '1.5 1 400px', minWidth: 0 }}>
          <Skeleton width={140} height={22} />
          <div style={{ marginTop: 14, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
            <Skeleton width="100%" height={92} />
            <Skeleton width="100%" height={92} />
          </div>
          <div style={{ marginTop: 16 }}>
            <SkeletonText lines={4} />
          </div>
        </Card>

        <div style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="lg">
            <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
              <SkeletonCircle size={44} />
              <div style={{ flex: 1 }}>
                <Skeleton width="70%" height={16} />
                <div style={{ marginTop: 6 }}>
                  <Skeleton width="50%" height={12} />
                </div>
              </div>
            </div>
            <div style={{ marginTop: 14 }}>
              <SkeletonText lines={3} />
            </div>
          </Card>
          <Card variant="lg">
            <Skeleton width={150} height={18} />
            <div style={{ marginTop: 12 }}>
              <SkeletonText lines={3} />
            </div>
            <div style={{ marginTop: 14 }}>
              <Skeleton width="100%" height={40} radius={999} />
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
      <MentorshipWorkspaceSkeleton />
    </AppShell>
  );
}
