'use client';

import React from 'react';
import { notFound, useParams } from 'next/navigation';
import CommunityShell from '../community-shell';
import RoleGuard from '@/components/role-guard';
import { COMMUNITY_ROLES } from '../community-config';

// /community/<role> for the five member roles, and only for a role you hold
// (the guard sends anyone else to their own workspace).
export default function DynamicRoleCommunityPage() {
  const params = useParams();
  const role = params?.role;
  if (!COMMUNITY_ROLES.includes(role)) notFound();
  return (
    <RoleGuard role={role}>
      <CommunityShell role={role} shellMode={role} />
    </RoleGuard>
  );
}
