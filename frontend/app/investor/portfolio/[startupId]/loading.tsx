'use client';

import {
  AppShell,
  Skeleton,
  SkeletonRow,
  SkeletonText,
} from '@/components/ui/index';

export function PortfolioCompanySkeleton() {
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
        Loading company view…
      </span>

      <Skeleton style={{ width: '100%', height: 42, borderRadius: 'var(--fm-r-md)' }} />

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
        {Array.from({ length: 6 }).map((_, idx) => (
          <Skeleton
            key={idx}
            style={{ width: 125, height: 36, borderRadius: 'var(--fm-r-pill)' }}
          />
        ))}
      </div>

      <div className="fm-row" style={{ alignItems: 'flex-start' }}>
        <div style={{ flex: '1.6 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <div className="fm-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton style={{ width: 190, height: 20 }} />
            <SkeletonText lines={3} />
          </div>
          <div className="fm-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton style={{ width: 180, height: 20 }} />
            <SkeletonRow />
          </div>
        </div>

        <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <div className="fm-card fm-card--hero" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton style={{ width: '48%', height: 14, opacity: 0.25 }} />
            <Skeleton style={{ width: '65%', height: 24, opacity: 0.25 }} />
            <SkeletonText lines={4} />
          </div>
          <div className="fm-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <Skeleton style={{ width: 150, height: 18 }} />
            <SkeletonText lines={2} />
          </div>
        </div>
      </div>
    </div>
  );
}

export default function InvestorPortfolioCompanyLoading() {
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
            <Skeleton style={{ width: 160, height: 12 }} />
            <Skeleton style={{ width: 260, height: 34 }} />
            <Skeleton style={{ width: 340, height: 14 }} />
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <Skeleton style={{ width: 120, height: 44, borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton style={{ width: 135, height: 44, borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton style={{ width: 145, height: 44, borderRadius: 'var(--fm-r-pill)' }} />
          </div>
        </div>

        <PortfolioCompanySkeleton />
      </div>
    </AppShell>
  );
}
