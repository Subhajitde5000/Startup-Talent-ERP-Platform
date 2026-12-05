'use client';

import { AppShell, Skeleton, SkeletonCircle, SkeletonText } from '@/components/ui/index';

export default function InvestorStartupDetailLoading() {
  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <div className="fm-page-header">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Skeleton style={{ width: 180, height: 14 }} />
            <Skeleton style={{ width: 280, height: 32 }} />
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <Skeleton style={{ width: 90, height: 36, borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton style={{ width: 130, height: 36, borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton style={{ width: 120, height: 36, borderRadius: 'var(--fm-r-pill)' }} />
          </div>
        </div>

        <div className="fm-row">
          <div className="fm-card fm-card--hero" style={{ flex: '2 1 380px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
              <SkeletonCircle size={56} />
              <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
                <Skeleton style={{ width: '48%', height: 22 }} />
                <Skeleton style={{ width: '75%', height: 14 }} />
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Skeleton style={{ width: 88, height: 24, borderRadius: 'var(--fm-r-pill)' }} />
              <Skeleton style={{ width: 110, height: 24, borderRadius: 'var(--fm-r-pill)' }} />
              <Skeleton style={{ width: 140, height: 24, borderRadius: 'var(--fm-r-pill)' }} />
            </div>
          </div>
          <div className="fm-card fm-card--lg" style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton style={{ width: '55%', height: 16 }} />
            <Skeleton style={{ width: '42%', height: 32 }} />
            <Skeleton style={{ width: '100%', height: 8, borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton style={{ width: '70%', height: 13 }} />
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {Array.from({ length: 7 }).map((_, idx) => (
            <Skeleton key={idx} style={{ width: 100, height: 34, borderRadius: 'var(--fm-r-pill)' }} />
          ))}
        </div>

        <div className="fm-row" style={{ alignItems: 'flex-start' }}>
          <div className="fm-card" style={{ flex: '1.5 1 380px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
            <Skeleton style={{ width: 160, height: 20 }} />
            <SkeletonText lines={4} />
            <Skeleton style={{ width: '100%', height: 140, borderRadius: 'var(--fm-r-md)' }} />
          </div>
          <div style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
            <div className="fm-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Skeleton style={{ width: 140, height: 18 }} />
              <SkeletonText lines={4} />
            </div>
            <div className="fm-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Skeleton style={{ width: 120, height: 18 }} />
              <SkeletonText lines={3} />
            </div>
          </div>
        </div>
      </div>
    </AppShell>
  );
}
