import { AppShell, Card, Skeleton, SkeletonCircle, SkeletonText } from '@/components/ui/index';

export function InvestorDiscoverSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">
        Loading discoverable startups…
      </span>

      <div className="fm-page-header">
        <div>
          <Skeleton width={170} height={14} />
          <div style={{ marginTop: 10 }}>
            <Skeleton width={250} height={36} />
          </div>
          <div style={{ marginTop: 8 }}>
            <Skeleton width={340} height={14} />
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <Skeleton width={150} height={44} radius={999} />
          <Skeleton width={132} height={44} radius={999} />
        </div>
      </div>

      <div className="fm-row">
        {/* Filters Sidebar */}
        <div style={{ flex: '0 1 260px', minWidth: 230, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="lg">
            <Skeleton width={140} height={18} />
            <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Skeleton width="100%" height={40} />
              <Skeleton width="100%" height={40} />
              <Skeleton width="100%" height={40} />
              <Skeleton width="100%" height={40} />
            </div>
          </Card>
          <Card>
            <Skeleton width={130} height={18} />
            <div style={{ marginTop: 10 }}>
              <SkeletonText lines={2} />
            </div>
          </Card>
        </div>

        {/* Results */}
        <div style={{ flex: '2 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
          {[0, 1, 2].map((i) => (
            <Card key={i}>
              <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                <SkeletonCircle size={46} />
                <div style={{ flex: 1 }}>
                  <Skeleton width="55%" height={18} />
                  <div style={{ marginTop: 6 }}>
                    <Skeleton width="80%" height={12} />
                  </div>
                </div>
              </div>
              <div style={{ marginTop: 14 }}>
                <SkeletonText lines={2} />
              </div>
              <div style={{ marginTop: 14, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <Skeleton width={100} height={34} radius={999} />
                <Skeleton width={110} height={34} radius={999} />
              </div>
            </Card>
          ))}
        </div>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="investor">
      <InvestorDiscoverSkeleton />
    </AppShell>
  );
}
