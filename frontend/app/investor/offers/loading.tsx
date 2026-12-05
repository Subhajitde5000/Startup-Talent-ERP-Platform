'use client';

import {
  AppShell,
  Skeleton,
  SkeletonRow,
  SkeletonStat,
  SkeletonText,
} from '@/components/ui/index';

export function OffersSkeleton() {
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
        Loading offers…
      </span>

      <div className="fm-row">
        {Array.from({ length: 5 }).map((_, idx) => (
          <div key={idx} style={{ flex: '1 1 180px', minWidth: 0 }}>
            <SkeletonStat />
          </div>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {Array.from({ length: 7 }).map((_, idx) => (
          <Skeleton
            key={idx}
            style={{ width: 105, height: 36, borderRadius: 'var(--fm-r-pill)' }}
          />
        ))}
      </div>

      <div className="fm-row" style={{ alignItems: 'flex-start' }}>
        <div
          className="fm-card"
          style={{ flex: '1.6 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <Skeleton style={{ width: 180, height: 20 }} />
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>

        <div
          style={{
            flex: '1 1 280px',
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: 'var(--fm-gap)',
          }}
        >
          <div
            className="fm-card fm-card--hero"
            style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
          >
            <Skeleton style={{ width: '48%', height: 14, opacity: 0.25 }} />
            <Skeleton style={{ width: '75%', height: 26, opacity: 0.25 }} />
            <SkeletonText lines={2} />
            <Skeleton style={{ width: 150, height: 40, borderRadius: 'var(--fm-r-pill)', opacity: 0.25 }} />
          </div>
          <div className="fm-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton style={{ width: 150, height: 18 }} />
            <SkeletonText lines={3} />
          </div>
        </div>
      </div>
    </div>
  );
}

export default function InvestorOffersLoading() {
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
            <Skeleton style={{ width: 260, height: 34 }} />
            <Skeleton style={{ width: 340, height: 14 }} />
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <Skeleton style={{ width: 140, height: 38, borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton style={{ width: 130, height: 44, borderRadius: 'var(--fm-r-pill)' }} />
          </div>
        </div>

        <OffersSkeleton />
      </div>
    </AppShell>
  );
}
