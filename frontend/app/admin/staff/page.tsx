'use client';

import React, { Suspense } from 'react';
import RoleGuard from '@/components/role-guard';
import AdminSettingsPage from '../settings/page';
import { AdminStaffSkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

const SettingsPageWithTab = AdminSettingsPage as unknown as React.ComponentType<{
  initialTab?: string;
}>;

export default function AdminStaffPage() {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <Suspense fallback={<AdminStaffSkeletonContent />}>
        <SettingsPageWithTab initialTab="access" />
      </Suspense>
    </AdminRoleGuard>
  );
}
