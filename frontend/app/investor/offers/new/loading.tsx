'use client';

import {
  AppShell,
  Skeleton,
  SkeletonText,
} from '@/components/ui/index';

export function NewOfferSkeleton() {
  return (
    <div aria-busy="true" className="fm-row" style={{ alignItems: 'flex-start' }}>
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
        Loading offer form…
      </span>

      <div style={{ flex: '1.6 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <div className="fm-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton style={{ width: 220, height: 20 }} />
          <Skeleton style={{ width: '100%', height: 44, borderRadius: 'var(--fm-r-sm)' }} />
        </div>
        <div className="fm-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton style={{ width: 240, height: 20 }} />
          <Skeleton style={{ width: '100%', height: 44, borderRadius: 'var(--fm-r-sm)' }} />
          <Skeleton style={{ width: '100%', height: 44, borderRadius: 'var(--fm-r-sm)' }} />
        </div>
        <div className="fm-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton style={{ width: 180, height: 20 }} />
          <Skeleton style={{ width: '100%', height: 88, borderRadius: 'var(--fm-r-sm)' }} />
        </div>
      </div>

      <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <div className="fm-card fm-card--hero" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton style={{ width: '50%', height: 14, opacity: 0.25 }} />
          <Skeleton style={{ width: '80%', height: 24, opacity: 0.25 }} />
          <SkeletonText lines={4} />
        </div>
        <div className="fm-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Skeleton style={{ width: 120, height: 18 }} />
          <SkeletonText lines={3} />
        </div>
      </div>
    </div>
  );
}

export default function InvestorNewOfferLoading() {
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
          <Skeleton style={{ width: 130, height: 44, borderRadius: 'var(--fm-r-pill)' }} />
        </div>

        <NewOfferSkeleton />
      </div>
    </AppShell>
  );
}
