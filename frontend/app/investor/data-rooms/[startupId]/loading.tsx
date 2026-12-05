'use client';

import {
  AppShell,
  Skeleton,
  SkeletonRow,
  SkeletonText,
} from '@/components/ui/index';

export function DataRoomViewerSkeleton({ showBanner = true }: { showBanner?: boolean }) {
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
        Loading data room…
      </span>

      {showBanner && (
        <Skeleton style={{ width: '100%', height: 48, borderRadius: 'var(--fm-r-md)' }} />
      )}

      <div className="fm-row" style={{ alignItems: 'stretch' }}>
        <div
          className="fm-card"
          style={{ flex: '1 1 200px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 10 }}
        >
          <Skeleton style={{ width: 90, height: 18 }} />
          <Skeleton style={{ width: '100%', height: 36, borderRadius: 'var(--fm-r-sm)' }} />
          <Skeleton style={{ width: '100%', height: 36, borderRadius: 'var(--fm-r-sm)' }} />
          <Skeleton style={{ width: '100%', height: 36, borderRadius: 'var(--fm-r-sm)' }} />
        </div>

        <div
          className="fm-card"
          style={{ flex: '1.2 1 240px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}
        >
          <Skeleton style={{ width: 120, height: 18 }} />
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>

        <div
          className="fm-card"
          style={{ flex: '2 1 380px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}
        >
          <Skeleton style={{ width: 180, height: 20 }} />
          <Skeleton style={{ width: '100%', height: 360, borderRadius: 'var(--fm-r-md)' }} />
          <SkeletonText lines={2} />
        </div>
      </div>
    </div>
  );
}

export default function InvestorDataRoomViewerLoading() {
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
            <Skeleton style={{ width: 170, height: 12 }} />
            <Skeleton style={{ width: 280, height: 34 }} />
            <Skeleton style={{ width: 320, height: 14 }} />
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <Skeleton style={{ width: 150, height: 44, borderRadius: 'var(--fm-r-pill)' }} />
            <Skeleton style={{ width: 130, height: 44, borderRadius: 'var(--fm-r-pill)' }} />
          </div>
        </div>

        <DataRoomViewerSkeleton />
      </div>
    </AppShell>
  );
}
