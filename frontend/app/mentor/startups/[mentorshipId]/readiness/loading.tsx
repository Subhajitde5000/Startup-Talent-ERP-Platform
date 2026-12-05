import { AppShell, Card, Skeleton, SkeletonCircle, SkeletonText } from '@/components/ui/index';

export function StartupReadinessSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">
        Loading readiness review…
      </span>

      <div className="fm-page-header">
        <div>
          <Skeleton width={220} height={14} />
          <div style={{ marginTop: 10 }}>
            <Skeleton width={250} height={36} />
          </div>
          <div style={{ marginTop: 8 }}>
            <Skeleton width={320} height={14} />
          </div>
        </div>
        <Skeleton width={120} height={44} radius={999} />
      </div>

      {/* Hero row 1:2 */}
      <div className="fm-row">
        <Card variant="lg" style={{ flex: '1 1 260px', minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
            <SkeletonCircle size={96} />
            <div style={{ flex: 1 }}>
              <Skeleton width={100} height={14} />
              <div style={{ marginTop: 8 }}>
                <Skeleton width={140} height={16} />
              </div>
              <div style={{ marginTop: 8 }}>
                <Skeleton width={120} height={24} radius={999} />
              </div>
            </div>
          </div>
        </Card>
        <Card variant="lg" style={{ flex: '2 1 360px', minWidth: 0 }}>
          <Skeleton width={160} height={20} />
          <div style={{ marginTop: 14 }}>
            <Skeleton width="100%" height={10} radius={999} />
          </div>
          <div style={{ marginTop: 14 }}>
            <SkeletonText lines={2} />
          </div>
        </Card>
      </div>

      {/* Content row 1.5:1 */}
      <div className="fm-row">
        <div style={{ flex: '1.5 1 400px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {[0, 1, 2, 3].map((i) => (
            <Card key={i}>
              <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                <SkeletonCircle size={32} />
                <div style={{ flex: 1 }}>
                  <Skeleton width="55%" height={16} />
                  <div style={{ marginTop: 6 }}>
                    <Skeleton width="85%" height={12} />
                  </div>
                </div>
              </div>
            </Card>
          ))}
        </div>
        <div style={{ flex: '1 1 250px', minWidth: 0 }}>
          <Card variant="lg">
            <Skeleton width={140} height={18} />
            <div style={{ marginTop: 12 }}>
              <SkeletonText lines={3} />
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
      <StartupReadinessSkeleton />
    </AppShell>
  );
}
