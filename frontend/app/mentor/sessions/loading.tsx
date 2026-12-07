import { AppShell, Card, Skeleton, SkeletonCircle, SkeletonStat, SkeletonText } from '@/components/ui/index';

export function MentorSessionsSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">
        Loading sessions…
      </span>

      <div className="fm-page-header">
        <div>
          <Skeleton width={200} height={14} />
          <div style={{ marginTop: 10 }}>
            <Skeleton width={180} height={36} />
          </div>
          <div style={{ marginTop: 8 }}>
            <Skeleton width={340} height={14} />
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

      {/* Tabs + search */}
      <Card>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <Skeleton width={90} height={36} radius={999} />
            <Skeleton width={120} height={36} radius={999} />
            <Skeleton width={68} height={36} radius={999} />
          </div>
          <Skeleton width={240} height={40} radius={999} />
        </div>
      </Card>

      {/* Main 1.5 : 1 */}
      <div className="fm-row">
        <div style={{ flex: '1.5 1 400px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          {[0, 1, 2].map((i) => (
            <Card key={i}>
              <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
                <Skeleton width={110} height={58} />
                <SkeletonCircle size={40} />
                <div style={{ flex: 1 }}>
                  <Skeleton width="55%" height={16} />
                  <div style={{ marginTop: 6 }}>
                    <Skeleton width="80%" height={12} />
                  </div>
                </div>
                <Skeleton width={96} height={36} radius={999} />
              </div>
            </Card>
          ))}
        </div>

        <div style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="lg">
            <Skeleton width={140} height={18} />
            <div style={{ marginTop: 12 }}>
              <SkeletonText lines={3} />
            </div>
          </Card>
          <Card variant="lg">
            <Skeleton width={130} height={18} />
            <div style={{ marginTop: 12 }}>
              <SkeletonText lines={4} />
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
      <MentorSessionsSkeleton />
    </AppShell>
  );
}
