'use client';

import { AppShell, Skeleton, SkeletonText } from '@/components/ui/index';

export default function InvestorStartupDiligenceLoading() {
  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <div className="fm-page-header">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Skeleton style={{ width: 200, height: 14 }} />
            <Skeleton style={{ width: 320, height: 32 }} />
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <Skeleton style={{ width: 100, height: 36, borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton style={{ width: 130, height: 36, borderRadius: 'var(--fm-r-pill)' }} />
          </div>
        </div>

        <div className="fm-row">
          <div className="fm-card fm-card--hero" style={{ flex: '2 1 380px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <Skeleton style={{ width: '50%', height: 22 }} />
              <Skeleton style={{ width: 150, height: 34, borderRadius: 'var(--fm-r-pill)' }} />
            </div>
            <Skeleton style={{ width: '100%', height: 10, borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton style={{ width: '40%', height: 14 }} />
          </div>
          <div className="fm-card fm-card--lg" style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton style={{ width: '55%', height: 16 }} />
            <Skeleton style={{ width: '45%', height: 34 }} />
            <Skeleton style={{ width: '100%', height: 36, borderRadius: 'var(--fm-r-pill)' }} />
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {Array.from({ length: 7 }).map((_, idx) => (
            <Skeleton key={idx} style={{ width: 105, height: 34, borderRadius: 'var(--fm-r-pill)' }} />
          ))}
        </div>

        <div className="fm-row">
          <div className="fm-card" style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton style={{ width: 160, height: 20 }} />
            <SkeletonText lines={4} />
          </div>
          <div className="fm-card" style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton style={{ width: 160, height: 20 }} />
            <SkeletonText lines={4} />
          </div>
        </div>
      </div>
    </AppShell>
  );
}
