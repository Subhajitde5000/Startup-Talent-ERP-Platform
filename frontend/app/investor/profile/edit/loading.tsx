import { AppShell, Card, Skeleton, SkeletonCircle, SkeletonText } from '@/components/ui/index';

export function InvestorProfileEditSkeleton() {
  return (
    <div aria-busy="true" style={{ maxWidth: 920, width: '100%', marginInline: 'auto', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">
        Loading profile editor…
      </span>

      <div className="fm-page-header">
        <div>
          <Skeleton width={190} height={14} />
          <div style={{ marginTop: 10 }}>
            <Skeleton width={320} height={36} />
          </div>
          <div style={{ marginTop: 8 }}>
            <Skeleton width={280} height={14} />
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          <Skeleton width={96} height={44} radius={999} />
          <Skeleton width={132} height={44} radius={999} />
        </div>
      </div>

      {/* Display Picture */}
      <Card variant="lg">
        <div style={{ display: 'flex', alignItems: 'center', gap: 18, flexWrap: 'wrap' }}>
          <SkeletonCircle size={88} />
          <div style={{ flex: '1 1 240px' }}>
            <Skeleton width={220} height={18} />
            <div style={{ marginTop: 8 }}>
              <SkeletonText lines={2} />
            </div>
          </div>
        </div>
      </Card>

      {/* Identity */}
      <Card variant="lg">
        <Skeleton width={220} height={20} />
        <div style={{ marginTop: 16, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
          <Skeleton width="100%" height={44} />
          <Skeleton width="100%" height={44} />
          <Skeleton width="100%" height={44} />
          <Skeleton width="100%" height={44} />
        </div>
      </Card>

      {/* Mandate & Ticket Sizes */}
      <Card variant="lg">
        <Skeleton width={240} height={20} />
        <div style={{ marginTop: 16, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
          <Skeleton width="100%" height={44} />
          <Skeleton width="100%" height={44} />
        </div>
        <div style={{ marginTop: 14 }}>
          <Skeleton width="100%" height={100} />
        </div>
      </Card>

      {/* Sectors & Social */}
      <Card variant="lg">
        <Skeleton width={200} height={20} />
        <div style={{ marginTop: 14 }}>
          <SkeletonText lines={2} />
        </div>
      </Card>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="investor">
      <InvestorProfileEditSkeleton />
    </AppShell>
  );
}
