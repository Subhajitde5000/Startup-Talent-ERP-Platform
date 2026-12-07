import { AppShell, Card, Skeleton, SkeletonCircle, SkeletonStat, SkeletonText } from '@/components/ui/index';

export function InvestorDashboardSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">
        Loading investor dashboard…
      </span>

      <div className="fm-page-header">
        <div>
          <Skeleton width={170} height={14} />
          <div style={{ marginTop: 10 }}>
            <Skeleton width={280} height={36} />
          </div>
          <div style={{ marginTop: 8 }}>
            <Skeleton width={320} height={14} />
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <Skeleton width={130} height={36} radius={999} />
          <Skeleton width={150} height={44} radius={999} />
        </div>
      </div>

      {/* Hero row 2:1 */}
      <div className="fm-row">
        <Card variant="lg" style={{ flex: '2 1 360px', minWidth: 0 }}>
          <Skeleton width={140} height={14} />
          <div style={{ marginTop: 12 }}>
            <Skeleton width="65%" height={28} />
          </div>
          <div style={{ marginTop: 12 }}>
            <SkeletonText lines={2} />
          </div>
          <div style={{ marginTop: 16 }}>
            <Skeleton width={170} height={44} radius={999} />
          </div>
        </Card>
        <Card variant="lg" style={{ flex: '1 1 250px', minWidth: 0 }}>
          <Skeleton width={140} height={18} />
          <div style={{ marginTop: 12 }}>
            <Skeleton width={120} height={32} />
          </div>
          <div style={{ marginTop: 10 }}>
            <SkeletonText lines={2} />
          </div>
        </Card>
      </div>

      {/* Stat row */}
      <div className="fm-row">
        <div style={{ flex: '1 1 180px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 180px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 180px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 180px', minWidth: 0 }}><SkeletonStat /></div>
      </div>

      {/* Main 1.5:1 */}
      <div className="fm-row">
        <div style={{ flex: '1.5 1 400px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="lg">
            <Skeleton width={220} height={20} />
            <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
              {[0, 1].map((i) => (
                <Card key={i}>
                  <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                    <SkeletonCircle size={46} />
                    <div style={{ flex: 1 }}>
                      <Skeleton width="55%" height={16} />
                      <div style={{ marginTop: 6 }}>
                        <Skeleton width="80%" height={12} />
                      </div>
                    </div>
                  </div>
                  <div style={{ marginTop: 12 }}>
                    <SkeletonText lines={2} />
                  </div>
                </Card>
              ))}
            </div>
          </Card>
          <Card variant="lg">
            <Skeleton width={160} height={20} />
            <div style={{ marginTop: 14, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(90px, 1fr))', gap: 8 }}>
              {[0, 1, 2, 3, 4].map((i) => (
                <Skeleton key={i} width="100%" height={56} />
              ))}
            </div>
          </Card>
        </div>

        <div style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="lg">
            <Skeleton width={140} height={18} />
            <div style={{ marginTop: 12 }}>
              <SkeletonText lines={3} />
            </div>
          </Card>
          <Card variant="lg">
            <Skeleton width={170} height={18} />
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
    <AppShell role="investor">
      <InvestorDashboardSkeleton />
    </AppShell>
  );
}
