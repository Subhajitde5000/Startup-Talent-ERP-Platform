'use client';

import {
  AppShell,
  Skeleton,
  SkeletonStat,
  SkeletonText,
} from '@/components/ui/index';

export function InsightsSkeleton() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
      <span
        role="status"
        style={{
          position: 'absolute',
          width: 1,
          height: 1,
          padding: 0,
          margin: -1,
          overflow: 'hidden',
          clip: 'rect(0, 0, 0, 0)',
          whiteSpace: 'nowrap',
          border: 0,
        }}
      >
        Loading insights…
      </span>

      <Skeleton style={{ width: '100%', height: 42, borderRadius: 'var(--fm-r-md)' }} />

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {Array.from({ length: 6 }).map((_, idx) => (
          <Skeleton
            key={idx}
            style={{ width: 120, height: 36, borderRadius: 'var(--fm-r-pill)' }}
          />
        ))}
      </div>

      <div className="fm-row">
        {Array.from({ length: 4 }).map((_, idx) => (
          <div key={idx} style={{ flex: '1 1 200px', minWidth: 0 }}>
            <SkeletonStat />
          </div>
        ))}
      </div>

      <div className="fm-row" style={{ alignItems: 'flex-start' }}>
        <div className="fm-card" style={{ flex: '1.5 1 380px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton style={{ width: 220, height: 20 }} />
          <SkeletonText lines={5} />
        </div>
        <div className="fm-card fm-card--hero" style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton style={{ width: '48%', height: 14, opacity: 0.25 }} />
          <Skeleton style={{ width: '75%', height: 24, opacity: 0.25 }} />
          <SkeletonText lines={3} />
        </div>
      </div>
    </div>
  );
}

export default function InvestorInsightsLoading() {
  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'flex-end',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Skeleton style={{ width: 130, height: 12 }} />
            <Skeleton style={{ width: 280, height: 34 }} />
            <Skeleton style={{ width: 360, height: 14 }} />
          </div>
          <Skeleton style={{ width: 145, height: 44, borderRadius: 'var(--fm-r-pill)' }} />
        </div>

        <InsightsSkeleton />
      </div>
    </AppShell>
  );
}
