'use client';

import React from 'react';
import CommunityShell from './community-shell';
import RoleGuard from '@/components/role-guard';
import { COMMUNITY_ROLES } from './community-config';

// Any signed-in member with a community role (admins use /admin/community).
export default function CommunityGlobalHubPage() {
  return (
    <RoleGuard roles={COMMUNITY_ROLES}>
      <CommunityShell role="global" shellMode="none" />
    </RoleGuard>
  );
}
