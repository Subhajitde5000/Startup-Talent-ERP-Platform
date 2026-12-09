import React from 'react';
import { AppShell, Card, Skeleton, SkeletonRow } from '@/components/ui/index';

export function AdminHelpSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={190} height={14} />
          <Skeleton width={360} height={38} />
          <Skeleton width={440} height={16} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={96} height={38} radius={999} />
        </div>
      </div>

      <Card variant="hero">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <Skeleton width={300} height={22} />
          <Skeleton width={420} height={14} />
        </div>
      </Card>

      <div className="fm-row">
        {[1, 2, 3, 4].map((i) => (
          <div key={i} className="fm-col-3">
            <Skeleton width="100%" height={56} radius={14} />
          </div>
        ))}
      </div>

      <div className="fm-row">
        {[1, 2, 3, 4, 5, 6].map((i) => (
          <div key={i} className="fm-col-4">
            <Card>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <Skeleton width={120} height={20} />
                <Skeleton width="80%" height={18} />
                <Skeleton width="100%" height={36} />
              </div>
            </Card>
          </div>
        ))}
      </div>

      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <Skeleton width={260} height={20} />
          <SkeletonRow />
          <SkeletonRow />
          <SkeletonRow />
        </div>
      </Card>
    </div>
  );
}

export default function AdminHelpLoading() {
  return (
    <AppShell role="admin">
      <AdminHelpSkeletonContent />
    </AppShell>
  );
}
