import { AppShell, Card, Skeleton, SkeletonText } from '@/components/ui/index';

export function MentorSettingsSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">
        Loading settings…
      </span>

      <div className="fm-page-header">
        <div>
          <Skeleton width={180} height={14} />
          <div style={{ marginTop: 10 }}>
            <Skeleton width={160} height={36} />
          </div>
          <div style={{ marginTop: 8 }}>
            <Skeleton width={320} height={14} />
          </div>
        </div>
      </div>

      <Card>
        <Skeleton width="80%" height={18} />
      </Card>

      <div className="fm-row">
        <Card style={{ flex: '0 1 230px', minWidth: 200 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {[0, 1, 2, 3, 4, 5, 6].map((i) => (
              <Skeleton key={i} width="100%" height={36} />
            ))}
          </div>
        </Card>
        <Card variant="lg" style={{ flex: '2 1 360px', minWidth: 0 }}>
          <Skeleton width={140} height={22} />
          <div style={{ marginTop: 10 }}>
            <Skeleton width="70%" height={14} />
          </div>
          <div style={{ marginTop: 18, display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 14 }}>
            <Skeleton width="100%" height={44} />
            <Skeleton width="100%" height={44} />
            <Skeleton width="100%" height={44} />
            <Skeleton width="100%" height={44} />
          </div>
          <div style={{ marginTop: 18 }}>
            <Skeleton width={130} height={44} radius={999} />
          </div>
        </Card>
      </div>
    </div>
  );
}

export default function Loading() {
  return (
    <AppShell role="mentor">
      <MentorSettingsSkeleton />
    </AppShell>
  );
}
