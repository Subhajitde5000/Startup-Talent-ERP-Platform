import { AdminAuthProvider } from '@/lib/auth-context';

// Step 15a: the admin console session (memory-only token + HttpOnly refresh
// cookie) for every /admin route. It does not gate anything by itself: the
// wired pages wrap themselves in <RoleGuard adminLevel="…">, and pages from
// later sub-steps stay ungated demo screens until their step lands (15r).
export default function AdminLayout({ children }) {
  return <AdminAuthProvider>{children}</AdminAuthProvider>;
}
