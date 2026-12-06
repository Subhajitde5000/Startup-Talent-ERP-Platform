'use client';

import React from 'react';
import CommunityShell from '@/app/community/community-shell';
import RoleGuard from '@/components/role-guard';

// Step 10a: admins (analyst and up) see every space from the admin API.
// Step 10h: the Flagged Queue (support and up) with hide / pin / lock and
// Dismiss / Remove (removing needs a manager, 15e).
export default function AdminCommunityPage() {
  return (
    <RoleGuard adminLevel="analyst">
      <CommunityShell role="admin" shellMode="admin" />
    </RoleGuard>
  );
}
