'use client';
/**
 * Session state for the whole app: who is signed in, the current user's
 * roles, and the login/logout helpers. Backed by lib/api/client.ts (tokens
 * persist across reloads in localStorage; the API client attaches and refreshes them).
 *
 * The admin console has its own, separate session (Step 15a): see
 * AdminAuthProvider below. Its access token is memory-only and its refresh
 * token is an HttpOnly cookie, so nothing admin-related ever touches storage.
 */
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  ADMIN_UNAUTHENTICATED_EVENT,
  api,
  clearAdminSession,
  clearTokens,
  getAccessToken,
  getRefreshToken,
  setTokens,
  UNAUTHENTICATED_EVENT,
} from '@/lib/api/client';

const AuthContext = createContext(null);

/** Landing page per role — used by login and the role guard. */
export const ROLE_HOME = {
  startup: '/startup/dashboard',
  mentor: '/mentor/dashboard',
  investor: '/investor/dashboard',
  jobseeker: '/jobseeker/dashboard',
  employer: '/employer/dashboard',
};

/** The role used for routing/landing pages (first role the user holds). */
export function primaryRole(user) {
  if (!user) return null;
  return user.primary_role || (user.roles && user.roles[0]) || null;
}

/** A user stays in onboarding until its final step is persisted. */
export function needsOnboarding(user) {
  return Boolean(user) && user.onboarding_step !== 'completed';
}

export function landingPath(user) {
  const role = primaryRole(user);
  if (needsOnboarding(user)) return `/onboarding${role ? `?role=${role}` : ''}`;
  return ROLE_HOME[role] || (role === 'admin' ? '/admin' : '/login');
}

export function AuthProvider({ children }) {
  const router = useRouter();
  const [user, setUser] = useState(null);
  // Always start "loading" on both server and client; the token is only
  // read inside the mount effect to avoid a hydration mismatch.
  const [loading, setLoading] = useState(true);
  const mounted = useRef(true);

  // Load the current user once on mount if a token exists.
  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    async function load() {
      if (!getAccessToken() && !getRefreshToken()) {
        setLoading(false);
        return;
      }
      try {
        const me = await api.users.me();
        if (!cancelled) setUser(me);
      } catch {
        // Token invalid/refresh failed → client already cleared it.
        if (!cancelled) setUser(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
      mounted.current = false;
    };
  }, []);

  // When the API client gives up refreshing, drop local state and go to login.
  useEffect(() => {
    function onUnauthenticated() {
      if (!mounted.current) return;
      setUser(null);
      if (typeof window !== 'undefined' && !window.location.pathname.startsWith('/login')) {
        router.replace('/login');
      }
    }
    window.addEventListener(UNAUTHENTICATED_EVENT, onUnauthenticated);
    return () => window.removeEventListener(UNAUTHENTICATED_EVENT, onUnauthenticated);
  }, [router]);

  const login = useCallback(async (email, password) => {
    await api.auth.login({ email, password });
    const me = await api.users.me();
    setUser(me);
    return me;
  }, []);

  const verifyEmail = useCallback(async (email, code) => {
    const tokens = await api.auth.verifyEmail({ email, code });
    setTokens(tokens);
    const me = await api.users.me();
    setUser(me);
    return me;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.auth.logout();
    } catch {
      // Network/server hiccup — the local session is cleared regardless.
    }
    clearTokens();
    setUser(null);
    router.replace('/login');
  }, [router]);

  /** Re-read /users/me (e.g. after adding a role). */
  const refreshUser = useCallback(async () => {
    const me = await api.users.me();
    setUser(me);
    return me;
  }, []);

  const value = {
    user,
    loading,
    isAuthenticated: Boolean(user),
    role: primaryRole(user),
    hasRole: (role) => Boolean(user && user.roles && user.roles.includes(role)),
    login,
    verifyEmail,
    logout,
    refreshUser,
    setUser,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/* ------------------------------------------------------------ admin console */

/** Admin permission levels, lowest first (mirrors backend LEVEL_RANK). */
export const ADMIN_LEVEL_RANK = { analyst: 0, support: 1, manager: 2, super_admin: 3 };

export const ADMIN_LEVEL_LABEL = {
  analyst: 'Analyst',
  support: 'Support',
  manager: 'Manager',
  super_admin: 'Super Admin',
};

/** Only same-console paths are allowed as a post-login destination. */
export function safeAdminNext(next) {
  return typeof next === 'string' && next.startsWith('/admin/') && !next.startsWith('/admin/login') && !next.startsWith('//')
    ? next
    : '/admin/dashboard';
}

const AdminAuthContext = createContext(null);

/**
 * The admin console session (Step 15a), mounted by app/admin/layout.jsx only.
 * On load it tries one cookie refresh: no cookie (or an expired session)
 * simply means "signed out" — no error, no redirect. Guarded pages redirect
 * via RoleGuard's `adminLevel`; demo pages from later steps keep rendering.
 */
export function AdminAuthProvider({ children }) {
  const router = useRouter();
  const [admin, setAdmin] = useState(null);
  const [loading, setLoading] = useState(true);
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    let cancelled = false;
    async function load() {
      try {
        const tokens = await api.admin.auth.refresh();
        if (!tokens) {
          if (!cancelled) setAdmin(null);
          return;
        }
        const me = await api.admin.me();
        if (!cancelled) setAdmin(me);
      } catch {
        if (!cancelled) setAdmin(null);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
      mounted.current = false;
    };
  }, []);

  // The client gave up refreshing (idle timeout, 8h cap, revoked session).
  useEffect(() => {
    function onAdminUnauthenticated() {
      if (mounted.current) setAdmin(null);
    }
    window.addEventListener(ADMIN_UNAUTHENTICATED_EVENT, onAdminUnauthenticated);
    return () => window.removeEventListener(ADMIN_UNAUTHENTICATED_EVENT, onAdminUnauthenticated);
  }, []);

  /** Step 1: password. Returns the MFA challenge (no session yet). */
  const login = useCallback((email, password) => api.admin.auth.login({ email, password }), []);

  /** Step 2: TOTP or recovery code. Returns the token body (recovery codes on first enrollment). */
  const verifyMfa = useCallback(async (challengeToken, code) => {
    const tokens = await api.admin.auth.verifyMfa({ challenge_token: challengeToken, code });
    const me = await api.admin.me();
    setAdmin(me);
    return tokens;
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.admin.auth.logout();
    } catch {
      // The server session may already be gone; the local one is cleared regardless.
    }
    clearAdminSession();
    setAdmin(null);
    router.replace('/admin/login');
  }, [router]);

  /** Re-read /admin/me (after a profile edit). */
  const refreshAdmin = useCallback(async () => {
    const me = await api.admin.me();
    setAdmin(me);
    return me;
  }, []);

  const hasLevel = useCallback(
    (level) => Boolean(admin) && ADMIN_LEVEL_RANK[admin.permission_level] >= ADMIN_LEVEL_RANK[level],
    [admin],
  );

  const hasPermission = useCallback(
    (key) => Boolean(admin?.permissions?.some((p) => p.key === key)),
    [admin],
  );

  const value = {
    admin,
    loading,
    isAuthenticated: Boolean(admin),
    login,
    verifyMfa,
    logout,
    refreshAdmin,
    setAdmin,
    hasLevel,
    hasPermission,
  };

  return <AdminAuthContext.Provider value={value}>{children}</AdminAuthContext.Provider>;
}

/** Admin session hook. Returns null outside /admin (no provider mounted). */
export function useAdminAuth() {
  return useContext(AdminAuthContext);
}
