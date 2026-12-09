'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import RoleGuard from '@/components/role-guard';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import {
  adminClearance,
  adminInitials,
  adminLevelLabel,
  formatAdminDate,
  formatAdminDateTime,
  shortAdminId,
} from '@/lib/admin-format';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  SkeletonRow,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { AdminProfileSkeletonContent } from './loading';

type ProfileTabKey = 'security' | 'permissions' | 'audit';

interface PermissionScope {
  key: string;
  module: string;
  label: string;
  minimum_level: string;
  can_write?: boolean;
  can_delete?: boolean;
}

interface AdminProfileData {
  id: string;
  display_name?: string;
  email?: string;
  title?: string | null;
  department?: string | null;
  avatar_url?: string | null;
  permission_level?: string;
  ip_allowlist?: string[];
  current_ip?: string | null;
  session_ttl_min?: number;
  session_expires_at?: string | null;
  mfa?: {
    totp_enabled?: boolean;
    totp_confirmed_at?: string | null;
    recovery_codes_remaining?: number;
  } | null;
  permissions?: PermissionScope[];
}

interface AuditEvent {
  id: string | number;
  created_at: string;
  action: string;
  reason?: string | null;
  target_type?: string | null;
  target_field?: string | null;
  outcome: string;
}

interface AuditPage {
  items: AuditEvent[];
  total: number;
}

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

const PROFILE_TABS: Array<{ value: ProfileTabKey; label: string }> = [
  { value: 'security', label: 'Security & Session Posture' },
  { value: 'permissions', label: 'RBAC Authorization Scope' },
  { value: 'audit', label: 'Recent Operator Audit Trail' },
];

export default function AdminProfilePage() {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <ToastProvider>
        <Suspense fallback={<AdminProfileSkeletonContent />}>
          <AdminProfileView />
        </Suspense>
      </ToastProvider>
    </AdminRoleGuard>
  );
}

function AdminProfileView() {
  const { admin: profile, refreshAdmin, setAdmin, logout } = useAdminAuth() as unknown as {
    admin: AdminProfileData | null;
    refreshAdmin: () => Promise<void>;
    setAdmin: (val: AdminProfileData | null) => void;
    logout: () => Promise<void>;
  };
  const { toast } = useToast();

  const [activeTab, setActiveTab] = useState<ProfileTabKey>('security');
  const [loadError, setLoadError] = useState('');
  const [extending, setExtending] = useState(false);

  // The guard already has /admin/me; re-read it so the page is never stale.
  const reload = useCallback(async () => {
    setLoadError('');
    try {
      await refreshAdmin();
    } catch (err: unknown) {
      setLoadError(err instanceof Error ? err.message : 'Could not load your admin profile.');
    }
  }, [refreshAdmin]);

  useEffect(() => {
    void reload();
  }, [reload]);

  // Rotating through the refresh cookie resets the idle timer. The absolute
  // session cap (session_expires_at) never moves.
  const handleExtendSession = async () => {
    setExtending(true);
    try {
      const tokens = await api.admin.auth.refresh();
      if (!tokens) {
        toast({ title: 'Your admin session has ended. Please sign in again.' });
        setAdmin(null);
        return;
      }
      toast({ title: 'Session extended — the idle timer has been reset.' });
    } finally {
      setExtending(false);
    }
  };

  if (!profile) {
    return (
      <AppShell role="admin">
        <AdminProfileSkeletonContent />
      </AppShell>
    );
  }

  const allowlist = profile.ip_allowlist || [];
  const mfa = profile.mfa || {};
  const mfaStatus = mfa.totp_enabled
    ? `Authenticator app (TOTP) enforced · ${mfa.recovery_codes_remaining ?? 0} recovery codes left`
    : 'Multi-factor authentication not enrolled';
  const allowlistText = allowlist.length ? allowlist.join(', ') : 'No IP allow-list (any network)';
  const permissions = profile.permissions || [];

  return (
    <AppShell role="admin">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Admin Console', href: '/admin/dashboard' },
            { label: 'Administrator Profile' },
          ]}
          title="Administrator Profile & Security Credentials"
          actions={
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Link href="/admin/manual">
                <Button variant="light">User Manual (PDF)</Button>
              </Link>
              <Link href="/admin/profile/edit">
                <Button variant="dark">Security Settings</Button>
              </Link>
              <Button variant="ghost" onClick={logout} style={{ color: '#B42318' }}>
                <Icon name="logout" size={16} />
                Sign out
              </Button>
            </div>
          }
        />

        {loadError && (
          <Banner
            action={
              <Button variant="sm" onClick={reload}>
                Retry
              </Button>
            }
          >
            {loadError}
          </Banner>
        )}

        {/* Hero Identity Card */}
        <Card variant="hero">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'flex-start',
                justifyContent: 'space-between',
                gap: 16,
              }}
            >
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16 }}>
                <div
                  style={{
                    width: 72,
                    height: 72,
                    borderRadius: 16,
                    background: 'var(--bg-surface)',
                    color: 'var(--text-primary)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: 24,
                    fontWeight: 700,
                    overflow: 'hidden',
                    flexShrink: 0,
                  }}
                >
                  {profile.avatar_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={profile.avatar_url}
                      alt=""
                      style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                    />
                  ) : (
                    adminInitials(profile)
                  )}
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                    <h2 style={{ margin: 0, fontSize: 22, fontWeight: 700 }}>{profile.display_name}</h2>
                    <Badge variant="soft">{adminLevelLabel(profile.permission_level)}</Badge>
                    <Badge variant="neutral">{adminClearance(profile.permission_level)}</Badge>
                  </div>
                  <div style={{ fontSize: 13, opacity: 0.9 }}>
                    {profile.title || 'No title set'}
                  </div>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: 8,
                      fontSize: 12,
                      opacity: 0.8,
                    }}
                  >
                    <span>{profile.department || 'No department'}</span>
                    <span>•</span>
                    <span style={{ fontFamily: 'var(--font-mono, monospace)' }} title={profile.id}>
                      ID: {shortAdminId(profile.id)}
                    </span>
                    <span>•</span>
                    <span>{profile.email}</span>
                  </div>
                </div>
              </div>

              {/* Authentication Posture */}
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: 12,
                  background: 'rgba(255, 255, 255, 0.1)',
                  border: '1px solid rgba(255, 255, 255, 0.18)',
                  fontSize: 12,
                  maxWidth: 360,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700, marginBottom: 4 }}>
                  <Icon name="trust" size={15} />
                  <span>Authentication Posture</span>
                </div>
                <div style={{ opacity: 0.95 }}>{mfaStatus}</div>
                <div
                  style={{
                    marginTop: 4,
                    fontSize: 11,
                    fontFamily: 'var(--font-mono, monospace)',
                    opacity: 0.8,
                  }}
                >
                  Whitelisted: {allowlistText}
                </div>
              </div>
            </div>

            {/* Quick Metrics (not tracked yet) */}
            <div className="fm-row">
              {[
                'Immutable Audit Logs',
                'Platform Service Uptime',
                'Verifications Approved',
                'Active Security Alerts',
              ].map((label) => (
                <div key={label} className="fm-col-3">
                  <div
                    style={{
                      padding: '12px 14px',
                      borderRadius: 12,
                      background: 'rgba(255, 255, 255, 0.08)',
                      textAlign: 'center',
                    }}
                  >
                    <div style={{ fontSize: 18, fontWeight: 700 }} aria-label="Not tracked yet">
                      —
                    </div>
                    <div style={{ fontSize: 12, opacity: 0.9 }}>{label}</div>
                    <div style={{ fontSize: 10, opacity: 0.7 }}>Not tracked yet</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </Card>

        {/* Tab Navigation */}
        <div>
          <FilterChips
            options={PROFILE_TABS}
            value={activeTab}
            onChange={(v) => setActiveTab(v as ProfileTabKey)}
            ariaLabel="Profile sections"
          />
        </div>

        {/* Tab 1: Security Posture */}
        {activeTab === 'security' && (
          <div className="fm-row">
            <div className="fm-col-8">
              <Card>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
                  <Icon name="moderation" size={16} />
                  <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
                    Active Session &amp; Key Management
                  </h3>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 12 }}>
                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      paddingBottom: 12,
                      borderBottom: '1px solid var(--border-subtle)',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                        Multi-Factor Authentication (MFA)
                      </div>
                      <div style={{ color: 'var(--text-muted)' }}>
                        {mfa.totp_enabled
                          ? `Authenticator app registered ${formatAdminDate(mfa.totp_confirmed_at)} · ${mfa.recovery_codes_remaining ?? 0} recovery codes left`
                          : 'No authenticator registered'}
                      </div>
                    </div>
                    <Badge variant={mfa.totp_enabled ? 'soft' : 'warn'}>
                      {mfa.totp_enabled ? 'Enforced' : 'Not enrolled'}
                    </Badge>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      paddingBottom: 12,
                      borderBottom: '1px solid var(--border-subtle)',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                        Password Rotation Policy
                      </div>
                      <div style={{ color: 'var(--text-muted)' }}>Password age is not tracked yet</div>
                    </div>
                    <Badge variant="neutral">Not tracked</Badge>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                      paddingBottom: 12,
                      borderBottom: '1px solid var(--border-subtle)',
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                        Current Ingress IP Address
                      </div>
                      <div style={{ color: 'var(--text-muted)', fontFamily: 'var(--font-mono, monospace)' }}>
                        {profile.current_ip || 'Unknown'}
                      </div>
                    </div>
                    <Badge variant={allowlist.length ? 'soft' : 'neutral'}>
                      {allowlist.length ? 'Whitelisted' : 'No allow-list'}
                    </Badge>
                  </div>

                  <div
                    style={{
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 10,
                    }}
                  >
                    <div>
                      <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>
                        Session Expiry Timeout
                      </div>
                      <div style={{ color: 'var(--text-muted)' }}>
                        Signs out after {profile.session_ttl_min} idle minutes · re-authentication required by{' '}
                        {formatAdminDateTime(profile.session_expires_at)}
                      </div>
                    </div>
                    <Button variant="sm" onClick={handleExtendSession} disabled={extending}>
                      {extending ? 'Extending…' : 'Extend Session'}
                    </Button>
                  </div>
                </div>
              </Card>
            </div>

            <div className="fm-col-4">
              <Card>
                <h3 style={{ margin: '0 0 12px', fontSize: 15, fontWeight: 700, color: 'var(--text-primary)' }}>
                  Quick Administration Links
                </h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {[
                    { href: '/admin/settings', label: 'System Settings', icon: 'settings' as const },
                    { href: '/admin/audit', label: 'Global Audit Trail', icon: 'documents' as const },
                    { href: '/admin/compliance', label: 'DPDP Compliance Center', icon: 'trust' as const },
                  ].map((item) => (
                    <Link
                      key={item.href}
                      href={item.href}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        padding: '10px 12px',
                        borderRadius: 10,
                        background: 'var(--bg-muted)',
                        border: '1px solid var(--border-subtle)',
                        color: 'var(--text-primary)',
                        fontSize: 12,
                        fontWeight: 600,
                        textDecoration: 'none',
                      }}
                    >
                      <span style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Icon name={item.icon} size={14} />
                        {item.label}
                      </span>
                      <Icon name="openElsewhere" size={12} />
                    </Link>
                  ))}
                </div>
              </Card>
            </div>
          </div>
        )}

        {/* Tab 2: Permissions */}
        {activeTab === 'permissions' && (
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
              <Icon name="trust" size={16} />
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
                Role-Based Access Control (RBAC) Matrix
              </h3>
            </div>
            {permissions.length === 0 ? (
              <EmptyState
                icon="trust"
                title="No RBAC permissions assigned"
                description="Ask a super admin to review your permission scope."
              />
            ) : (
              <>
                <div className="fm-profile-desktop" style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 12 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                        {['Module / Capability', 'Clearance Scope', 'Write / Execute', 'Hard Delete'].map((h) => (
                          <th
                            key={h}
                            style={{
                              padding: '0 8px 10px 0',
                              fontSize: 11,
                              fontWeight: 700,
                              textTransform: 'uppercase',
                              color: 'var(--text-muted)',
                            }}
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {permissions.map((scope) => (
                        <tr key={scope.key} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                          <td style={{ padding: '10px 8px 10px 0' }}>
                            <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{scope.module}</div>
                            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{scope.label}</div>
                          </td>
                          <td style={{ padding: '10px 8px 10px 0', color: 'var(--text-muted)' }}>
                            {adminLevelLabel(scope.minimum_level)} and above
                          </td>
                          <td style={{ padding: '10px 8px 10px 0' }}>
                            <Badge variant={scope.can_write ? 'soft' : 'neutral'}>
                              {scope.can_write ? 'Granted' : 'Read-only'}
                            </Badge>
                          </td>
                          <td style={{ padding: '10px 0' }}>
                            <Badge variant={scope.can_delete ? 'warn' : 'neutral'}>
                              {scope.can_delete ? 'Allowed' : 'Restricted'}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="fm-profile-mobile" style={{ display: 'none', flexDirection: 'column', gap: 10 }}>
                  {permissions.map((scope) => (
                    <div
                      key={scope.key}
                      style={{
                        padding: 12,
                        borderRadius: 12,
                        background: 'var(--bg-muted)',
                        border: '1px solid var(--border-subtle)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                        fontSize: 12,
                      }}
                    >
                      <div style={{ fontWeight: 700, color: 'var(--text-primary)' }}>{scope.module}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{scope.label}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                        {adminLevelLabel(scope.minimum_level)} and above
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                        <Badge variant={scope.can_write ? 'soft' : 'neutral'}>
                          Write: {scope.can_write ? 'Granted' : 'Read-only'}
                        </Badge>
                        <Badge variant={scope.can_delete ? 'warn' : 'neutral'}>
                          Delete: {scope.can_delete ? 'Allowed' : 'Restricted'}
                        </Badge>
                      </div>
                    </div>
                  ))}
                </div>
              </>
            )}
          </Card>
        )}

        {/* Tab 3: Recent Audit */}
        {activeTab === 'audit' && (
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
              <Icon name="activity" size={16} />
              <h3 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>
                Recent Actions Executed by Operator
              </h3>
            </div>
            <MyAuditTrail />
          </Card>
        )}
      </div>

      <style jsx>{`
        @media (max-width: 767px) {
          .fm-profile-desktop {
            display: none !important;
          }
          .fm-profile-mobile {
            display: flex !important;
          }
        }
      `}</style>
    </AppShell>
  );
}

/**
 * Step 15b: the signed-in admin's own audit events (any level), newest
 * first. The full log is on /admin/audit (manager and above).
 */
function MyAuditTrail() {
  const [page, setPage] = useState<AuditPage | null>(null);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    setPage(null);
    setError('');
    api.admin
      .myAuditEvents({ limit: 20 }, ctrl.signal)
      .then((res) => setPage(res as unknown as AuditPage))
      .catch((err: unknown) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setError(err instanceof Error ? err.message : 'Could not load your audit trail.');
        }
      });
    return () => ctrl.abort();
  }, [reloadKey]);

  if (error) {
    return (
      <Banner
        action={
          <Button variant="sm" onClick={() => setReloadKey((k) => k + 1)}>
            Retry
          </Button>
        }
      >
        {error}
      </Banner>
    );
  }
  if (!page) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <SkeletonRow />
        <SkeletonRow />
        <SkeletonRow />
      </div>
    );
  }
  if (page.items.length === 0) {
    return (
      <EmptyState
        icon="activity"
        title="No audit entries to show yet"
        description="Your sign-ins and admin actions from the last 30 days appear here."
      />
    );
  }

  return (
    <>
      <div className="fm-profile-desktop" style={{ overflowX: 'auto' }}>
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 12 }}>
          <thead>
            <tr style={{ borderBottom: '1px solid var(--border-subtle)' }}>
              {['Time', 'Action', 'Target', 'Outcome'].map((h) => (
                <th
                  key={h}
                  style={{
                    padding: '0 8px 10px 0',
                    fontSize: 11,
                    fontWeight: 700,
                    textTransform: 'uppercase',
                    color: 'var(--text-muted)',
                  }}
                >
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {page.items.map((event) => (
              <tr key={event.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                <td style={{ padding: '10px 8px 10px 0', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                  {formatAdminDateTime(event.created_at)}
                </td>
                <td style={{ padding: '10px 8px 10px 0' }}>
                  <div style={{ fontFamily: 'var(--font-mono, monospace)', fontWeight: 700, color: 'var(--text-primary)' }}>
                    {event.action}
                  </div>
                  {event.reason && <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{event.reason}</div>}
                </td>
                <td style={{ padding: '10px 8px 10px 0', fontFamily: 'var(--font-mono, monospace)', color: 'var(--text-muted)' }}>
                  {event.target_type
                    ? `${event.target_type}${event.target_field ? ` · ${event.target_field}` : ''}`
                    : '—'}
                </td>
                <td style={{ padding: '10px 0' }}>
                  <Badge variant={event.outcome === 'success' ? 'soft' : 'warn'}>{event.outcome}</Badge>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="fm-profile-mobile" style={{ display: 'none', flexDirection: 'column', gap: 10 }}>
        {page.items.map((event) => (
          <div
            key={event.id}
            style={{
              padding: 12,
              borderRadius: 12,
              background: 'var(--bg-muted)',
              border: '1px solid var(--border-subtle)',
              display: 'flex',
              flexDirection: 'column',
              gap: 6,
              fontSize: 12,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
              <span style={{ fontFamily: 'var(--font-mono, monospace)', fontWeight: 700, color: 'var(--text-primary)' }}>
                {event.action}
              </span>
              <Badge variant={event.outcome === 'success' ? 'soft' : 'warn'}>{event.outcome}</Badge>
            </div>
            {event.reason && <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{event.reason}</div>}
            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
              {formatAdminDateTime(event.created_at)} •{' '}
              {event.target_type
                ? `${event.target_type}${event.target_field ? ` · ${event.target_field}` : ''}`
                : '—'}
            </div>
          </div>
        ))}
      </div>

      {page.total > page.items.length && (
        <p style={{ margin: '12px 0 0', fontSize: 11, color: 'var(--text-muted)' }}>
          Showing your latest {page.items.length} of {page.total} events.
        </p>
      )}
    </>
  );
}
