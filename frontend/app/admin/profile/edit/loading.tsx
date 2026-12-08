import React from 'react';
import { AppShell, Card, Skeleton } from '@/components/ui/index';

export function AdminProfileEditSkeletonContent() {
  return (
    <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <span className="fm-sr-only" role="status">
        Loading…
      </span>

      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <Skeleton width={260} height={14} />
          <Skeleton width={360} height={38} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton width={92} height={38} radius={999} />
          <Skeleton width={124} height={38} radius={999} />
        </div>
      </div>

      <Card>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <Skeleton width={88} height={88} radius={999} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <Skeleton width={180} height={18} />
            <Skeleton width={120} height={36} radius={10} />
          </div>
        </div>
      </Card>

      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Skeleton width={200} height={20} />
          <div className="fm-row">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="fm-col-6">
                <Skeleton width="100%" height={42} radius={10} />
              </div>
            ))}
          </div>
        </div>
      </Card>

      <Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Skeleton width={260} height={20} />
          <div className="fm-row">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="fm-col-6">
                <Skeleton width="100%" height={42} radius={10} />
              </div>
            ))}
          </div>
        </div>
      </Card>
    </div>
  );
}

export default function AdminProfileEditLoading() {
  return (
    <AppShell role="admin">
      <AdminProfileEditSkeletonContent />
    </AppShell>
  );
}
