import { AppShell, Card, Skeleton, SkeletonCircle, SkeletonStat, SkeletonText } from '@/components/ui/index';

export function MentorRequestsSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">
        Loading startup requests…
      </span>

      <div className="fm-page-header">
        <div>
          <Skeleton width={160} height={14} />
          <div style={{ marginTop: 10 }}>
            <Skeleton width={240} height={36} />
          </div>
          <div style={{ marginTop: 8 }}>
            <Skeleton width={320} height={14} />
          </div>
        </div>
        <Skeleton width={160} height={44} radius={999} />
      </div>

      {/* Stat row */}
      <div className="fm-row">
        <div style={{ flex: '1 1 200px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 200px', minWidth: 0 }}><SkeletonStat /></div>
      </div>

      {/* Filter & search bar */}
      <Card>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <Skeleton width={90} height={36} radius={999} />
            <Skeleton width={80} height={36} radius={999} />
            <Skeleton width={70} height={36} radius={999} />
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Skeleton width={220} height={40} radius={999} />
            <Skeleton width={120} height={40} radius={10} />
            <Skeleton width={130} height={40} radius={10} />
          </div>
        </div>
      </Card>

      {/* Main 1.5 : 1 row */}
      <div className="fm-row">
        <div style={{ flex: '1.5 1 380px', minWidth: 0, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 16 }}>
          {[0, 1, 2, 3].map((i) => (
            <Card key={i}>
              <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                <SkeletonCircle size={44} />
                <div style={{ flex: 1 }}>
                  <Skeleton width="60%" height={16} />
                  <div style={{ marginTop: 6 }}>
                    <Skeleton width="80%" height={12} />
                  </div>
                </div>
              </div>
              <div style={{ marginTop: 14 }}>
                <SkeletonText lines={2} />
              </div>
              <div style={{ marginTop: 14, display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <Skeleton width={90} height={36} radius={999} />
                <Skeleton width={84} height={36} radius={999} />
              </div>
            </Card>
          ))}
        </div>
        <div style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="lg">
            <Skeleton width={140} height={16} />
            <div style={{ marginTop: 12 }}>
              <Skeleton width={90} height={40} />
            </div>
            <div style={{ marginTop: 12 }}>
              <SkeletonText lines={2} />
            </div>
          </Card>
          <Card>
            <Skeleton width={150} height={16} />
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
      <MentorRequestsSkeleton />
    </AppShell>
  );
}
