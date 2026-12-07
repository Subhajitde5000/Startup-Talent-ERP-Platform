import React from 'react';
import { AppShell } from '@/components/ui/index';
import { EmployerJobFormSkeletonContent } from '../../new/loading';

export default function EmployerEditJobLoading() {
  return (
    <AppShell role="employer">
      <EmployerJobFormSkeletonContent />
    </AppShell>
  );
}
