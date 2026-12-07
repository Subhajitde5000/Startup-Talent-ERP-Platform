'use client';

import {
  AppShell,
  Skeleton,
  SkeletonText,
} from '@/components/ui/index';

export function SettingsSkeleton() {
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
        Loading settings…
      </span>

      <Skeleton style={{ width: '100%', height: 44, borderRadius: 'var(--fm-r-md)' }} />

      <div className="fm-row" style={{ alignItems: 'flex-start' }}>
        <div
          className="fm-card"
          style={{ flex: '1 1 220px', maxWidth: 260, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 8 }}
        >
          {Array.from({ length: 9 }).map((_, idx) => (
            <Skeleton
              key={idx}
              style={{ width: '100%', height: 36, borderRadius: 'var(--fm-r-sm)' }}
            />
          ))}
        </div>

        <div
          className="fm-card"
          style={{ flex: '3 1 420px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}
        >
          <Skeleton style={{ width: 220, height: 22 }} />
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12 }}>
            <Skeleton style={{ width: '100%', height: 44, borderRadius: 'var(--fm-r-sm)' }} />
            <Skeleton style={{ width: '100%', height: 44, borderRadius: 'var(--fm-r-sm)' }} />
            <Skeleton style={{ width: '100%', height: 44, borderRadius: 'var(--fm-r-sm)' }} />
            <Skeleton style={{ width: '100%', height: 44, borderRadius: 'var(--fm-r-sm)' }} />
          </div>
          <SkeletonText lines={2} />
          <Skeleton style={{ width: 170, height: 44, borderRadius: 'var(--fm-r-pill)' }} />
        </div>
      </div>
    </div>
  );
}

export default function InvestorSettingsLoading() {
  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton style={{ width: 130, height: 12 }} />
          <Skeleton style={{ width: 280, height: 34 }} />
          <Skeleton style={{ width: 380, height: 14 }} />
        </div>

        <SettingsSkeleton />
      </div>
    </AppShell>
  );
}
