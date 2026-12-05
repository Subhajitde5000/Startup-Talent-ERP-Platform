import { AppShell, Card, Skeleton, SkeletonStat, SkeletonTable } from '@/components/ui/index';

export function MentorDeliverablesSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">
        Loading deliverables…
      </span>

      <div className="fm-page-header">
        <div>
          <Skeleton width={200} height={14} />
          <div style={{ marginTop: 10 }}>
            <Skeleton width={250} height={36} />
          </div>
          <div style={{ marginTop: 8 }}>
            <Skeleton width={320} height={14} />
          </div>
        </div>
        <Skeleton width={156} height={44} radius={999} />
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
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Skeleton width={120} height={36} radius={999} />
            <Skeleton width={136} height={36} radius={999} />
            <Skeleton width={88} height={36} radius={999} />
            <Skeleton width={56} height={36} radius={999} />
          </div>
          <Skeleton width={240} height={40} radius={999} />
        </div>
      </Card>

      {/* Table */}
      <Card variant="lg">
        <Skeleton width={160} height={20} />
        <div style={{ marginTop: 16 }}>
          <SkeletonTable rows={5} />
        </div>
      </Card>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="mentor">
      <MentorDeliverablesSkeleton />
    </AppShell>
  );
}
