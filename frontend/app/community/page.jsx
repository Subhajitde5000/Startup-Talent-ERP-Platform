'use client';

import React, { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { primaryRole, useAuth } from '@/lib/auth-context';
import CommunityShell from './community-shell';

const ROLE_COMMUNITY_ROUTES = {
  startup: '/startup/community',
  mentor: '/mentor/community',
  investor: '/investor/community',
  jobseeker: '/jobseeker/community',
  employer: '/employer/community',
  admin: '/admin/community',
};

export default function CommunityGlobalHubPage() {
  const router = useRouter();
  const { user, loading } = useAuth();
  const role = primaryRole(user);
  const target = role ? ROLE_COMMUNITY_ROUTES[role] : null;

  useEffect(() => {
    if (!loading && target) {
      router.replace(target);
    }
  }, [loading, target, router]);

  if (!loading && target) {
    return (
      <div className="flex min-h-[40vh] items-center justify-center bg-[#FAF8F4] text-xs text-[#7B8CA3]">
        Opening your workspace community…
      </div>
    );
  }

  return <CommunityShell role="global" shellMode="none" />;
}
