'use client';
/**
 * The signed-in member as the community pages show them, plus the role
 * they post as. Role pages post as that page's role; the global hub and
 * post pages let a multi-role member pick ("Post as", D2). The API checks
 * the role again (422 ROLE_NOT_HELD) and falls back to the primary role.
 */
import { useState } from 'react';
import { useAdminAuth, useAuth } from '@/lib/auth-context';
import { COMMUNITY_ROLES, ROLE_LABEL, authorInitials } from './community-config';

/** The member roles this user holds, primary first (the API's default author role, D6). */
function heldCommunityRoles(user) {
  const roles = (user?.roles || []).filter((r) => COMMUNITY_ROLES.includes(r));
  const primary = user?.primary_role;
  return primary && roles.includes(primary) ? [primary, ...roles.filter((r) => r !== primary)] : roles;
}

export function useCommunityViewer(role, { isAdminView = false } = {}) {
  const { user } = useAuth();
  const adminAuth = useAdminAuth();
  const [chosenRole, setChosenRole] = useState(null);

  if (isAdminView) {
    const admin = adminAuth?.admin || null;
    return {
      viewer: { name: admin?.display_name || 'Admin', avatar: authorInitials(admin), roleLabel: 'Platform Admin', verified: false, emailVerified: false },
      heldRoles: [],
      postAs: null,
      setPostAs: () => {},
    };
  }

  const heldRoles = heldCommunityRoles(user);
  const pageRole = COMMUNITY_ROLES.includes(role) && heldRoles.includes(role) ? role : null;
  const postAs = pageRole || (heldRoles.includes(chosenRole) ? chosenRole : heldRoles[0] || null);
  return {
    viewer: {
      name: user?.display_name || '',
      avatar: authorInitials(user || null),
      roleLabel: ROLE_LABEL[postAs] || 'Member',
      verified: user?.verification === 'verified',
      // Writes need a verified email (D1); the API answers 403 EMAIL_NOT_VERIFIED.
      emailVerified: Boolean(user?.email_verified_at),
    },
    heldRoles,
    postAs,
    setPostAs: setChosenRole,
  };
}
