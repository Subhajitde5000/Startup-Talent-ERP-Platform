import { AppShell, Card, Skeleton, SkeletonCircle, SkeletonText } from '@/components/ui/index';

export function MentorDiscoverSkeleton() {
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
        <Skeleton width={185} height={44} radius={999} />
      </div>

      <Card>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
          <Skeleton width={280} height={42} radius={999} />
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Skeleton width={84} height={36} radius={999} />
            <Skeleton width={76} height={36} radius={999} />
            <Skeleton width={90} height={36} radius={999} />
            <Skeleton width={104} height={36} radius={999} />
          </div>
        </div>
      </Card>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(290px, 1fr))', gap: 16 }}>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <Card key={i}>
            <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
              <SkeletonCircle size={46} />
              <div style={{ flex: 1 }}>
                <Skeleton width="62%" height={18} />
                <div style={{ marginTop: 6 }}>
                  <Skeleton width="85%" height={12} />
                </div>
              </div>
            </div>
            <div style={{ marginTop: 14 }}>
              <SkeletonText lines={2} />
            </div>
            <div style={{ marginTop: 14, display: 'flex', justifyContent: 'space-between', gap: 8 }}>
              <Skeleton width={110} height={36} radius={999} />
              <Skeleton width={132} height={36} radius={999} />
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
      <MentorDiscoverSkeleton />
    </AppShell>
  );
}
