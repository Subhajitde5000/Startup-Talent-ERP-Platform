import { AppShell, Card, Skeleton, SkeletonStat, SkeletonText } from '@/components/ui/index';

export function MentorEarningsSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">
        Loading earnings…
      </span>

      <div className="fm-page-header">
        <div>
          <Skeleton width={160} height={14} />
          <div style={{ marginTop: 10 }}>
            <Skeleton width={180} height={36} />
          </div>
          <div style={{ marginTop: 8 }}>
            <Skeleton width={300} height={14} />
          </div>
        </div>
        <Skeleton width={128} height={44} radius={999} />
      </div>

      {/* Tabs */}
      <Card>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {[88, 92, 82, 130, 120].map((w, i) => (
            <Skeleton key={i} width={w} height={36} radius={999} />
          ))}
        </div>
      </Card>

      {/* Hero row 2:1 */}
      <div className="fm-row">
        <Card variant="lg" style={{ flex: '2 1 360px', minWidth: 0 }}>
          <Skeleton width={140} height={14} />
          <div style={{ marginTop: 12 }}>
            <Skeleton width={200} height={42} />
          </div>
          <div style={{ marginTop: 12 }}>
            <Skeleton width={240} height={14} />
          </div>
        </Card>
        <Card variant="lg" style={{ flex: '1 1 250px', minWidth: 0 }}>
          <Skeleton width={130} height={18} />
          <div style={{ marginTop: 14 }}>
            <SkeletonText lines={3} />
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

      {/* Chart card */}
      <Card variant="lg">
        <Skeleton width={180} height={20} />
        <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width="100%" height={20} />
          <Skeleton width="100%" height={20} />
          <Skeleton width="100%" height={20} />
        </div>
      </Card>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="mentor">
      <MentorEarningsSkeleton />
    </AppShell>
  );
}
