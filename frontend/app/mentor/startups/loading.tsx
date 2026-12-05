import { AppShell, Card, Skeleton, SkeletonCircle, SkeletonStat, SkeletonText } from '@/components/ui/index';

export function MentorStartupsSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">
        Loading your startups…
      </span>

      <div className="fm-page-header">
        <div>
          <Skeleton width={170} height={14} />
          <div style={{ marginTop: 10 }}>
            <Skeleton width={220} height={36} />
          </div>
          <div style={{ marginTop: 8 }}>
            <Skeleton width={320} height={14} />
          </div>
        </div>
        <Skeleton width={160} height={44} radius={999} />
      </div>

      {/* Stat row */}
      <div className="fm-row">
        <div style={{ flex: '1 1 180px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 180px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 180px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 180px', minWidth: 0 }}><SkeletonStat /></div>
      </div>

      {/* Filter & search bar */}
      <Card>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <Skeleton width={76} height={36} radius={999} />
            <Skeleton width={76} height={36} radius={999} />
            <Skeleton width={68} height={36} radius={999} />
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <Skeleton width={220} height={40} radius={999} />
            <Skeleton width={42} height={42} radius={999} />
          </div>
        </div>
      </Card>

      {/* Cards grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
        {[0, 1, 2, 3].map((i) => (
          <Card key={i}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
              <SkeletonCircle size={46} />
              <div style={{ flex: 1 }}>
                <Skeleton width="60%" height={18} />
                <div style={{ marginTop: 6 }}>
                  <Skeleton width="80%" height={12} />
                </div>
              </div>
            </div>
            <div style={{ marginTop: 14 }}>
              <SkeletonText lines={2} />
            </div>
            <div style={{ marginTop: 14, display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <Skeleton width={120} height={14} />
              <Skeleton width={128} height={36} radius={999} />
            </div>
          </Card>
        ))}
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="mentor">
      <MentorStartupsSkeleton />
    </AppShell>
  );
}
