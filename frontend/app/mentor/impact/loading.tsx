import { AppShell, Card, Skeleton, SkeletonStat, SkeletonText } from '@/components/ui/index';

export function MentorImpactSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">
        Loading impact and reviews…
      </span>

      <div className="fm-page-header">
        <div>
          <Skeleton width={180} height={14} />
          <div style={{ marginTop: 10 }}>
            <Skeleton width={260} height={36} />
          </div>
          <div style={{ marginTop: 8 }}>
            <Skeleton width={340} height={14} />
          </div>
        </div>
      </div>

      {/* Tabs */}
      <Card>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Skeleton width={96} height={36} radius={999} />
          <Skeleton width={82} height={36} radius={999} />
          <Skeleton width={98} height={36} radius={999} />
        </div>
      </Card>

      {/* Stat row */}
      <div className="fm-row">
        <div style={{ flex: '1 1 180px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 180px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 180px', minWidth: 0 }}><SkeletonStat /></div>
        <div style={{ flex: '1 1 180px', minWidth: 0 }}><SkeletonStat /></div>
      </div>

      {/* Content 1.5 : 1 */}
      <div className="fm-row">
        <div style={{ flex: '1.5 1 380px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="lg">
            <Skeleton width={160} height={18} />
            <div style={{ marginTop: 10 }}>
              <SkeletonText lines={2} />
            </div>
          </Card>
          <Card variant="lg">
            <Skeleton width={170} height={18} />
            <div style={{ marginTop: 10 }}>
              <SkeletonText lines={2} />
            </div>
          </Card>
        </div>
        <div style={{ flex: '1 1 250px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="lg">
            <Skeleton width={170} height={18} />
            <div style={{ marginTop: 10 }}>
              <SkeletonText lines={2} />
            </div>
          </Card>
          <Card variant="lg">
            <Skeleton width={130} height={18} />
            <div style={{ marginTop: 10 }}>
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
      <MentorImpactSkeleton />
    </AppShell>
  );
}
