'use client';

import {
  AppShell,
  Skeleton,
  SkeletonStat,
  SkeletonText,
} from '@/components/ui/index';

export function RoundDetailSkeleton() {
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
        Loading round…
      </span>

      <div className="fm-row" style={{ alignItems: 'stretch' }}>
        <div
          className="fm-card fm-card--hero"
          style={{ flex: '1.6 1 380px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}
        >
          <Skeleton style={{ width: '40%', height: 14, opacity: 0.25 }} />
          <Skeleton style={{ width: '75%', height: 28, opacity: 0.25 }} />
          <Skeleton style={{ width: '100%', height: 8, borderRadius: 'var(--fm-r-pill)', opacity: 0.25 }} />
          <Skeleton style={{ width: '50%', height: 13, opacity: 0.25 }} />
        </div>
        <div
          className="fm-card"
          style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          <Skeleton style={{ width: 140, height: 18 }} />
          <SkeletonText lines={4} />
        </div>
      </div>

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
          <div key={idx} style={{ flex: '1 1 180px', minWidth: 0 }}>
            <SkeletonStat />
          </div>
        ))}
      </div>
    </div>
  );
}

export default function StartupRoundDetailLoading() {
  return (
    <AppShell role="startup">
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
            <Skeleton style={{ width: 160, height: 12 }} />
            <Skeleton style={{ width: 240, height: 34 }} />
            <Skeleton style={{ width: 320, height: 14 }} />
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <Skeleton style={{ width: 130, height: 44, borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton style={{ width: 120, height: 44, borderRadius: 'var(--fm-r-pill)' }} />
          </div>
        </div>

        <RoundDetailSkeleton />
      </div>
    </AppShell>
  );
}
