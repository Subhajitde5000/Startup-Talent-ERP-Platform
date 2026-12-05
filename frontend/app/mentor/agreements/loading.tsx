import { AppShell, Card, Skeleton, SkeletonTable } from '@/components/ui/index';

export function MentorAgreementsSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">
        Loading agreements…
      </span>

      <div className="fm-page-header">
        <div>
          <Skeleton width={200} height={14} />
          <div style={{ marginTop: 10 }}>
            <Skeleton width={200} height={36} />
          </div>
          <div style={{ marginTop: 8 }}>
            <Skeleton width={310} height={14} />
          </div>
        </div>
        <Skeleton width={150} height={44} radius={999} />
      </div>

      {/* Tabs */}
      <Card>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {[74, 108, 128, 70, 52].map((w, i) => (
            <Skeleton key={i} width={w} height={36} radius={999} />
          ))}
        </div>
      </Card>

      {/* Table */}
      <Card variant="lg">
        <Skeleton width={180} height={20} />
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
      <MentorAgreementsSkeleton />
    </AppShell>
  );
}
