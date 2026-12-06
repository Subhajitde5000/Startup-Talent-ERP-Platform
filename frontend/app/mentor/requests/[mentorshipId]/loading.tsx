import { AppShell, Card, Skeleton, SkeletonCircle, SkeletonText } from '@/components/ui/index';

export function MentorRequestDetailSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span className="fm-sr-only" role="status">Loading mentorship request…</span>
      <div className="fm-row" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '1.5 1 460px', display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card><div style={{ display: 'flex', gap: 14, alignItems: 'center' }}><SkeletonCircle size={58} /><div><Skeleton width={220} height={28} /><div style={{ marginTop: 8 }}><Skeleton width={160} height={14} /></div></div></div></Card>
          <Card><Skeleton width={180} height={20} /><div style={{ marginTop: 14 }}><SkeletonText lines={4} /></div></Card>
        </div>
        <div style={{ flex: '1 1 280px' }}><Card><Skeleton width={150} height={20} /><div style={{ marginTop: 14 }}><SkeletonText lines={5} /></div></Card></div>
      </div>
    </div>
  );
}

export default function Loading() {
  return <AppShell role="mentor"><MentorRequestDetailSkeleton /></AppShell>;
}
