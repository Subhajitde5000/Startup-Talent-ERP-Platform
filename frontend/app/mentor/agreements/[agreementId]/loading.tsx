import { AppShell, Card, Skeleton, SkeletonText } from '@/components/ui/index';

export function MentorAgreementDetailSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">
        Loading agreement…
      </span>

      <div className="fm-page-header">
        <div>
          <Skeleton width={220} height={14} />
          <div style={{ marginTop: 10 }}>
            <Skeleton width={290} height={36} />
          </div>
          <div style={{ marginTop: 8 }}>
            <Skeleton width={240} height={14} />
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Skeleton width={116} height={44} radius={999} />
          <Skeleton width={140} height={44} radius={999} />
        </div>
      </div>

      {/* Content 1.5 : 1 */}
      <div className="fm-row">
        <div style={{ flex: '1.5 1 400px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="lg">
            <Skeleton width={170} height={20} />
            <div style={{ marginTop: 14, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <Skeleton key={i} width="100%" height={58} />
              ))}
            </div>
          </Card>
          <Card variant="lg">
            <Skeleton width={160} height={20} />
            <div style={{ marginTop: 14 }}>
              <SkeletonText lines={4} />
            </div>
          </Card>
          <Card variant="lg">
            <Skeleton width={180} height={20} />
            <div style={{ marginTop: 12 }}>
              <SkeletonText lines={3} />
            </div>
          </Card>
        </div>

        <div style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="lg">
            <Skeleton width={150} height={18} />
            <div style={{ marginTop: 12 }}>
              <SkeletonText lines={3} />
            </div>
          </Card>
          <Card variant="lg">
            <Skeleton width={130} height={18} />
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
      <MentorAgreementDetailSkeleton />
    </AppShell>
  );
}
