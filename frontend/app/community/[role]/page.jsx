'use client';

import React, { useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import CommunityShell from '../community-shell';

// Step 10a: only real role shells; anything else goes to the global hub.
const ROLE_SHELLS = ['startup', 'mentor', 'investor', 'employer', 'jobseeker', 'admin'];

export default function DynamicRoleCommunityPage() {
  const params = useParams();
  const router = useRouter();
  const role = params?.role;
  const known = ROLE_SHELLS.includes(role);

  useEffect(() => {
    if (!known) router.replace('/community');
  }, [known, router]);

  if (!known) return null;
  return <CommunityShell role={role} shellMode={role} />;
}
