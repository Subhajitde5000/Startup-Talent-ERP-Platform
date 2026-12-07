import { AppShell, Card, Skeleton, SkeletonCircle, SkeletonText } from '@/components/ui/index';

export function MentorProfileEditSkeleton() {
  return (
    <div aria-busy="true" style={{ maxWidth: 920, width: '100%', marginInline: 'auto', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">
        Loading profile editor…
      </span>

      <div className="fm-page-header">
        <div>
          <Skeleton width={180} height={14} />
          <div style={{ marginTop: 10 }}>
            <Skeleton width={320} height={34} />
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

      {/* Section 1: Display Picture */}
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

      {/* Section 2: Bio & Identity */}
      <Card variant="lg">
        <Skeleton width={200} height={20} />
        <div style={{ marginTop: 16, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
          <Skeleton width="100%" height={44} />
          <Skeleton width="100%" height={44} />
          <Skeleton width="100%" height={44} />
          <Skeleton width="100%" height={44} />
        </div>
        <div style={{ marginTop: 14 }}>
          <Skeleton width="100%" height={110} />
        </div>
      </Card>

      {/* Section 3: Rates & Advisory Allocation */}
      <Card variant="lg">
        <Skeleton width={230} height={20} />
        <div style={{ marginTop: 16, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))', gap: 14 }}>
          <Skeleton width="100%" height={44} />
          <Skeleton width="100%" height={44} />
          <Skeleton width="100%" height={44} />
        </div>
        <div style={{ marginTop: 16 }}>
          <Skeleton width="100%" height={64} />
        </div>
      </Card>

      {/* Section 4: Expertise Domains */}
      <Card variant="lg">
        <Skeleton width={210} height={20} />
        <div style={{ marginTop: 14, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Skeleton width={110} height={28} radius={999} />
          <Skeleton width={130} height={28} radius={999} />
          <Skeleton width={95} height={28} radius={999} />
        </div>
        <div style={{ marginTop: 14, display: 'flex', gap: 8 }}>
          <Skeleton width={260} height={42} />
          <Skeleton width={88} height={42} radius={999} />
        </div>
      </Card>

      {/* Section 5: Social & Online Profiles */}
      <Card variant="lg">
        <Skeleton width={200} height={20} />
        <div style={{ marginTop: 16, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: 14 }}>
          <Skeleton width="100%" height={44} />
          <Skeleton width="100%" height={44} />
          <Skeleton width="100%" height={44} />
          <Skeleton width="100%" height={44} />
        </div>
      </Card>

      {/* Submit Footer */}
      <Card>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <Skeleton width={320} height={16} />
          <div style={{ display: 'flex', gap: 8 }}>
            <Skeleton width={96} height={44} radius={999} />
            <Skeleton width={132} height={44} radius={999} />
          </div>
        </div>
      </Card>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="mentor">
      <MentorProfileEditSkeleton />
    </AppShell>
  );
}
