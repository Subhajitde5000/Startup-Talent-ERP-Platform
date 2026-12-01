'use client';
/**
 * Client-side gate for role pages: waits for the session to resolve, sends
 * signed-out visitors to /login, and sends users without `role` to their own
 * workspace (or /login if they hold no role at all).
 *
 * With `adminLevel` it gates on the separate admin console session instead
 * (Step 15a): signed-out visitors go to /admin/login (and come back after),
 * and a too-low permission level sees a plain "no access" notice.
 *
 * This is a UX guard, not a security boundary — the API enforces
 * authorization server-side regardless.
 */
import { useEffect } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { ADMIN_LEVEL_LABEL, ROLE_HOME, useAdminAuth, useAuth } from '@/lib/auth-context';

function GuardSpinner() {
  return (
    <div className="grid min-h-screen place-items-center bg-[#FAF8F4]">
      <span
        className="h-8 w-8 animate-spin rounded-full border-2 border-stone-300 border-t-ink"
        role="status"
        aria-label="Loading"
      />
    </div>
  );
}

function AdminLevelGuard({ level, children }) {
  const adminAuth = useAdminAuth();
  const router = useRouter();
  const pathname = usePathname();
  const loading = !adminAuth || adminAuth.loading;
  const admin = adminAuth?.admin;
  const allowed = Boolean(admin) && adminAuth.hasLevel(level);

  useEffect(() => {
    if (loading) return;
    if (!admin) router.replace(`/admin/login?next=${encodeURIComponent(pathname || '/admin/profile')}`);
  }, [loading, admin, router, pathname]);

  if (loading) return <GuardSpinner />;
  if (!admin) return null; // redirecting…
  if (!allowed) {
    return (
      <div className="grid min-h-screen place-items-center bg-[#FAF8F4] px-4">
        <div role="alert" className="max-w-sm rounded-xl border border-[#E5E1D8] bg-white p-6 text-center">
          <p className="text-sm font-semibold text-[#0F1B2D]">No access to this page</p>
          <p className="mt-1 text-xs text-[#4A5568]">
            It needs the {ADMIN_LEVEL_LABEL[level]} permission level or higher.
          </p>
        </div>
      </div>
    );
  }
  return children;
}

export default function RoleGuard({ role, roles, adminLevel, children }) {
  if (adminLevel) return <AdminLevelGuard level={adminLevel}>{children}</AdminLevelGuard>;
  return <UserRoleGuard role={role} roles={roles}>{children}</UserRoleGuard>;
}

function UserRoleGuard({ role, roles, children }) {
  const { user, loading, hasRole } = useAuth();
  const router = useRouter();
  const allowedRoles = roles || [role];
  const allowed = allowedRoles.some(r => hasRole(r) || Boolean(user?.organizations?.some(o => (o.type || o.membership_type) === r)));

  useEffect(() => {
    if (loading) return;
    if (!user) {
      router.replace('/login');
    } else if (!allowed) {
      const home = ROLE_HOME[user.primary_role || user.roles?.[0]];
      router.replace(home || '/login');
    }
  }, [loading, user, allowed, router]);

  if (loading) return <GuardSpinner />;

  if (!user || !allowed) return null; // redirecting…
  return children;
}
