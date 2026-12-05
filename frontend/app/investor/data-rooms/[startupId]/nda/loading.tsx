'use client';

import {
  AppShell,
  Skeleton,
  SkeletonText,
} from '@/components/ui/index';

export function NdaSkeleton() {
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
        Loading NDA…
      </span>

      <div className="fm-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {Array.from({ length: 4 }).map((_, idx) => (
            <Skeleton
              key={idx}
              style={{ width: 150, height: 28, borderRadius: 'var(--fm-r-pill)' }}
            />
          ))}
        </div>
        <Skeleton style={{ width: '100%', height: 8, borderRadius: 'var(--fm-r-pill)' }} />
      </div>

      <div className="fm-card" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <Skeleton style={{ width: 190, height: 20 }} />
        <SkeletonText lines={3} />
      </div>

      <div className="fm-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Skeleton style={{ width: 220, height: 20 }} />
        <Skeleton style={{ width: '100%', height: 340, borderRadius: 'var(--fm-r-md)' }} />
      </div>

      <div className="fm-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <Skeleton style={{ width: 180, height: 20 }} />
        <SkeletonText lines={2} />
        <Skeleton style={{ width: '100%', height: 44, borderRadius: 'var(--fm-r-sm)' }} />
      </div>
    </div>
  );
}

export default function InvestorNdaLoading() {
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
            <Skeleton style={{ width: 240, height: 34 }} />
            <Skeleton style={{ width: 340, height: 14 }} />
          </div>
          <Skeleton style={{ width: 150, height: 44, borderRadius: 'var(--fm-r-pill)' }} />
        </div>

        <NdaSkeleton />
      </div>
    </AppShell>
  );
}
