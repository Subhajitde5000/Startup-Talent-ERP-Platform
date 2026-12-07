import { AppShell, Card, Skeleton, SkeletonText } from '@/components/ui/index';

export function MentorSessionDetailSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">
        Loading session…
      </span>

      <div className="fm-page-header">
        <div>
          <Skeleton width={210} height={14} />
          <div style={{ marginTop: 10 }}>
            <Skeleton width={280} height={36} />
          </div>
          <div style={{ marginTop: 8 }}>
            <Skeleton width={320} height={14} />
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Skeleton width={116} height={44} radius={999} />
          <Skeleton width={132} height={44} radius={999} />
        </div>
      </div>

      {/* Tabs */}
      <Card>
        <div style={{ display: 'flex', gap: 8 }}>
          <Skeleton width={80} height={36} radius={999} />
          <Skeleton width={160} height={36} radius={999} />
        </div>
      </Card>

      {/* Content 1.5:1 */}
      <div className="fm-row">
        <div style={{ flex: '1.5 1 400px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="lg">
            <Skeleton width={140} height={20} />
            <div style={{ marginTop: 14 }}>
              <Skeleton width="100%" height={180} />
            </div>
          </Card>
          <Card variant="lg">
            <Skeleton width={150} height={18} />
            <div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Skeleton width={130} height={40} radius={999} />
              <Skeleton width={110} height={40} radius={999} />
              <Skeleton width={120} height={40} radius={999} />
            </div>
          </Card>
        </div>

        <div style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="lg">
            <Skeleton width={160} height={18} />
            <div style={{ marginTop: 12 }}>
              <SkeletonText lines={4} />
            </div>
          </Card>
          <Card variant="lg">
            <Skeleton width={120} height={18} />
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
    <AppShell role="mentor">
      <MentorSessionDetailSkeleton />
    </AppShell>
  );
}
