import { AppShell, Card, Skeleton, SkeletonCircle, SkeletonStat, SkeletonText } from '@/components/ui/index';

export function InvestorProfileSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">
        Loading investor profile…
      </span>

      <div className="fm-page-header">
        <div>
          <Skeleton width={180} height={14} />
          <div style={{ marginTop: 10 }}>
            <Skeleton width={310} height={36} />
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <Skeleton width={130} height={44} radius={999} />
          <Skeleton width={130} height={44} radius={999} />
        </div>
      </div>

      {/* Hero row 2:1 */}
      <div className="fm-row">
        <Card variant="lg" style={{ flex: '2 1 360px', minWidth: 0 }}>
          <div style={{ display: 'flex', gap: 16, alignItems: 'center' }}>
            <SkeletonCircle size={72} />
            <div style={{ flex: 1 }}>
              <Skeleton width={220} height={24} />
              <div style={{ marginTop: 8 }}>
                <Skeleton width={260} height={14} />
              </div>
              <div style={{ marginTop: 8 }}>
                <Skeleton width={190} height={12} />
              </div>
            </div>
          </div>
          <div style={{ marginTop: 18 }}>
            <Skeleton width={200} height={40} radius={999} />
          </div>
        </Card>
        <Card variant="lg" style={{ flex: '1 1 250px', minWidth: 0 }}>
          <Skeleton width={140} height={14} />
          <div style={{ marginTop: 12 }}>
            <Skeleton width={180} height={28} />
          </div>
          <div style={{ marginTop: 10 }}>
            <SkeletonText lines={2} />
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

      {/* Tabs */}
      <Card>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Skeleton width={180} height={36} radius={999} />
          <Skeleton width={170} height={36} radius={999} />
          <Skeleton width={180} height={36} radius={999} />
          <Skeleton width={190} height={36} radius={999} />
        </div>
      </Card>

      {/* Content 1.5:1 */}
      <div className="fm-row">
        <Card variant="lg" style={{ flex: '1.5 1 380px', minWidth: 0 }}>
          <Skeleton width={220} height={20} />
          <div style={{ marginTop: 12 }}>
            <SkeletonText lines={4} />
          </div>
        </Card>
        <Card variant="lg" style={{ flex: '1 1 250px', minWidth: 0 }}>
          <Skeleton width={180} height={18} />
          <div style={{ marginTop: 12 }}>
            <SkeletonText lines={3} />
          </div>
        </Card>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="investor">
      <InvestorProfileSkeleton />
    </AppShell>
  );
}
