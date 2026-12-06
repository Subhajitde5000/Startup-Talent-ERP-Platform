'use client';

import React from 'react';
import {
  AppShell,
  Card,
  Skeleton,
  SkeletonCard,
  SkeletonRow,
} from '@/components/ui/index';

export function ResumeEditorSkeletonContent() {
  return (
    <div className="space-y-6" style={{ paddingBottom: 40 }}>
      <div className="fm-page-header">
        <div className="fm-page-header__left" style={{ width: '100%' }}>
          <Skeleton height={14} width={180} />
          <Skeleton height={32} width={280} style={{ marginTop: 10 }} />
          <Skeleton height={16} width={220} style={{ marginTop: 8 }} />
        </div>
        <div className="fm-page-header__actions">
          <Skeleton height={36} width={140} style={{ borderRadius: 12 }} />
          <Skeleton height={36} width={90} style={{ borderRadius: 12 }} />
          <Skeleton height={36} width={110} style={{ borderRadius: 12 }} />
          <Skeleton height={36} width={120} style={{ borderRadius: 12 }} />
        </div>
      </div>

      <div className="fm-row" style={{ alignItems: 'flex-start' }}>
        <aside style={{ flex: '1 1 220px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <Skeleton height={14} width={120} style={{ marginBottom: 12 }} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
            </div>
          </Card>
          <Card variant="soft">
            <Skeleton height={14} width={100} />
            <Skeleton height={14} width="90%" style={{ marginTop: 8 }} />
          </Card>
        </aside>

        <div style={{ flex: '3 1 540px', minWidth: 0 }}>
          <SkeletonCard />
        </div>
      </div>
    </div>
  );
}

export default function ResumeEditorLoading() {
  return (
    <AppShell role="jobseeker">
      <ResumeEditorSkeletonContent />
    </AppShell>
  );
}
