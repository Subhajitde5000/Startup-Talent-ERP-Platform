'use client';

import {
  AppShell,
  Skeleton,
  SkeletonRow,
  SkeletonStat,
  SkeletonTable,
  SkeletonText,
} from '@/components/ui/index';

export function PipelineSkeleton({ view = 'Board' }: { view?: string }) {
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
        Loading deal pipeline…
      </span>

      <div className="fm-row">
        {Array.from({ length: 5 }).map((_, idx) => (
          <div key={idx} style={{ flex: '1 1 180px', minWidth: 0 }}>
            <SkeletonStat />
          </div>
        ))}
      </div>

      <div className="fm-row" style={{ alignItems: 'stretch' }}>
        <div
          className="fm-card"
          style={{ flex: '1.6 1 420px', minWidth: 0, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}
        >
          <Skeleton style={{ width: 220, height: 40, borderRadius: 'var(--fm-r-pill)' }} />
          <Skeleton style={{ width: 150, height: 40, borderRadius: 'var(--fm-r-sm)' }} />
          <Skeleton style={{ width: 130, height: 40, borderRadius: 'var(--fm-r-pill)' }} />
        </div>
        <div
          className="fm-card fm-card--hero"
          style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          <Skeleton style={{ width: '45%', height: 14, opacity: 0.25 }} />
          <Skeleton style={{ width: '75%', height: 22, opacity: 0.25 }} />
          <SkeletonText lines={2} />
        </div>
      </div>

      {view === 'Table' ? (
        <div className="fm-card">
          <SkeletonTable rows={5} />
        </div>
      ) : view === 'Funnel' ? (
        <div className="fm-row" style={{ alignItems: 'flex-start' }}>
          <div
            className="fm-card"
            style={{ flex: '1.2 1 360px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}
          >
            <Skeleton style={{ width: 200, height: 20 }} />
            <SkeletonText lines={5} />
          </div>
          <div
            className="fm-card"
            style={{ flex: '1 1 320px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}
          >
            <Skeleton style={{ width: 220, height: 20 }} />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </div>
      ) : (
        <div className="fm-row">
          {Array.from({ length: 4 }).map((_, idx) => (
            <div
              key={idx}
              className="fm-card"
              style={{ flex: '1 1 240px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}
            >
              <Skeleton style={{ width: '60%', height: 16 }} />
              <Skeleton style={{ width: '100%', height: 90, borderRadius: 'var(--fm-r-md)' }} />
              <Skeleton style={{ width: '100%', height: 90, borderRadius: 'var(--fm-r-md)' }} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function InvestorPipelineLoading() {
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
            <Skeleton style={{ width: 120, height: 12 }} />
            <Skeleton style={{ width: 220, height: 34 }} />
            <Skeleton style={{ width: 340, height: 14 }} />
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Skeleton style={{ width: 130, height: 44, borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton style={{ width: 190, height: 40, borderRadius: 'var(--fm-r-pill)' }} />
          </div>
        </div>

        <PipelineSkeleton />
      </div>
    </AppShell>
  );
}
