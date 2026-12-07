'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  ProgressBar,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { ReasonDrawer, type ReasonChoice, type ReasonSubmitValues } from '@/components/ui/ReasonDrawer';
import RoleGuard from '@/components/role-guard';
import {
  api,
  type AdminUserDetail,
  type AdminUserSession,
} from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { fmtDate, fmtDateTime, label, roleLabel, shortId } from '../format';
import { AdminUserDetailSkeletonContent } from './loading';

const VERIFICATION_CHOICES: ReasonChoice[] = [
  { value: 'verified', label: 'Verified' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'unverified', label: 'Unverified' },
];

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

type ActionState =
  | { kind: 'toggle' }
  | { kind: 'logoutAll' }
  | { kind: 'session'; session: AdminUserSession }
  | { kind: 'verification' }
  | { kind: 'delete' }
  | null;

interface DialogConfig {
  title: string;
  description: string;
  confirmLabel: string;
  destructive?: boolean;
  confirmEmail?: string;
  choices?: ReasonChoice[];
  initialChoice?: string;
  run: (values: ReasonSubmitValues) => Promise<AdminUserDetail>;
  done: string;
}

function UserDetailView({ userId }: { userId?: string }) {
  const adminAuth = useAdminAuth() as unknown as {
    admin?: { name?: string | null; email?: string | null } | null;
    hasPermission?: (perm: string) => boolean;
    hasLevel?: (level: string) => boolean;
  } | null;
  const admin = adminAuth?.admin ?? null;
  const canManage = adminAuth?.hasPermission ? adminAuth.hasPermission('users.manage') : false;
  const canVerify = adminAuth?.hasPermission ? adminAuth.hasPermission('users.verify') : false;
  const canDelete = adminAuth?.hasPermission ? adminAuth.hasPermission('users.delete') : false;
  const canReadAudit = adminAuth?.hasLevel ? adminAuth.hasLevel('manager') : false;
  const { toast } = useToast();

  const [user, setUser] = useState<AdminUserDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ status?: number; message?: string } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [action, setAction] = useState<ActionState>(null);

  useEffect(() => {
    if (!userId) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    api.admin.users
      .get(userId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setUser(result);
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; status?: number; message?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) setError(e);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [userId, reloadKey]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  const buildDialog = (): DialogConfig | null => {
    if (!user || !action) return null;
    const status = user.status;
    if (action.kind === 'toggle') {
      return {
        title:
          status === 'suspended'
            ? `Reactivate ${user.display_name}`
            : `Suspend ${user.display_name}`,
        description:
          status === 'suspended'
            ? 'The account becomes active again; the user signs in afresh.'
            : 'Suspension blocks access immediately and ends all sessions.',
        confirmLabel: status === 'suspended' ? 'Reactivate account' : 'Suspend account',
        destructive: status !== 'suspended',
        run: ({ reason }) =>
          status === 'suspended'
            ? api.admin.users.restore(user.id, reason)
            : api.admin.users.suspend(user.id, reason),
        done:
          status === 'suspended'
            ? `${user.display_name} reactivated`
            : `${user.display_name} suspended (access revoked)`,
      };
    }
    if (action.kind === 'logoutAll') {
      return {
        title: 'Revoke all sessions',
        description:
          'Ends every sign-in session of this account. Access tokens already issued stay valid for up to 15 minutes.',
        confirmLabel: 'Revoke all sessions',
        destructive: true,
        run: ({ reason }) => api.admin.users.forceLogout(user.id, reason),
        done: 'All sessions revoked',
      };
    }
    if (action.kind === 'session') {
      const s = action.session;
      return {
        title: 'Revoke session',
        description: `Ends the session on ${s.user_agent || s.kind}.`,
        confirmLabel: 'Revoke session',
        destructive: true,
        run: ({ reason }) => api.admin.users.revokeSession(user.id, s.id, reason),
        done: 'Session terminated',
      };
    }
    if (action.kind === 'verification') {
      return {
        title: 'Change verification',
        description: `Current state: ${label(user.verification)}. The change is recorded in the audit log.`,
        confirmLabel: 'Save verification',
        choices: VERIFICATION_CHOICES,
        initialChoice: user.verification === 'verified' ? 'rejected' : 'verified',
        run: ({ reason, choice }) =>
          api.admin.users.setVerification(user.id, {
            state: choice as 'verified' | 'rejected' | 'unverified',
            reason,
          }),
        done: 'Verification updated',
      };
    }
    if (action.kind === 'delete') {
      return {
        title: `Delete ${user.display_name}`,
        description:
          'Soft-deletes the account: the user can no longer sign in and every session ends. This cannot be undone from the console.',
        confirmLabel: 'Delete account',
        destructive: true,
        confirmEmail: user.email,
        run: ({ reason, confirm_email }) =>
          api.admin.users.remove(user.id, { reason, confirm_email }),
        done: 'Account deleted',
      };
    }
    return null;
  };

  const dialog = buildDialog();

  return (
    <AppShell role="admin" userName={admin?.name || admin?.email || 'Admin'}>
      {loading && !user ? (
        <AdminUserDetailSkeletonContent />
      ) : error && !user ? (
        <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Admin', href: '/admin/dashboard' },
              { label: 'Users', href: '/admin/users' },
              { label: 'Account' },
            ]}
            title="User details"
          />
          {error.status === 404 || error.status === 422 ? (
            <Card>
              <EmptyState
                icon="users"
                title="User not found"
                description="The account does not exist or the link is wrong."
                actionLabel="Back to users"
                actionHref="/admin/users"
              />
            </Card>
          ) : (
            <Banner
              action={
                <Button variant="sm" onClick={reload}>
                  Retry
                </Button>
              }
            >
              <strong>Could not load this user.</strong> {error.message || 'Please try again.'}
            </Banner>
          )}
        </div>
      ) : !user ? null : (
        <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {(() => {
            const status = user.status;
            const actionable = !user.is_admin && status !== 'deleted';
            const canToggle =
              actionable && canManage && ['active', 'pending', 'suspended'].includes(status);
            const latestSession = user.sessions[0];

            return (
              <>
                <PageHeader
                  breadcrumbs={[
                    { label: 'Admin', href: '/admin/dashboard' },
                    { label: 'Users', href: '/admin/users' },
                    { label: user.display_name },
                  ]}
                  title={user.display_name}
                  subtitle={`Account #${shortId(user.id)} · ${user.email}`}
                  actions={
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      {user.is_admin && (
                        <Link href="/admin/staff" className="fm-btn fm-btn--ghost">
                          <span>Manage in Admin Staff</span>
                          <Icon name="openElsewhere" size={16} />
                        </Link>
                      )}
                      {canToggle && (
                        <Button
                          variant={status === 'suspended' ? 'primary' : 'ghost'}
                          onClick={() => setAction({ kind: 'toggle' })}
                        >
                          <Icon
                            name={status === 'suspended' ? 'candidates' : 'moderation'}
                            size={16}
                          />
                          <span>
                            {status === 'suspended' ? 'Reactivate account' : 'Suspend account'}
                          </span>
                        </Button>
                      )}
                      {actionable && canDelete && (
                        <Button variant="dark" onClick={() => setAction({ kind: 'delete' })}>
                          <Icon name="delete" size={16} />
                          <span>Delete account</span>
                        </Button>
                      )}
                    </div>
                  }
                />

                {loading && <ProgressBar value={65} aria-label="Refreshing user details" />}

                {/* Row 1: Hero Identity Card + Security & Verification Standing (2:1) */}
                <div className="fm-row">
                  <Card
                    variant="hero"
                    style={{
                      flex: '2 1 420px',
                      minWidth: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      gap: 16,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <Avatar name={user.display_name} size={46} />
                        <div>
                          <span className="fm-eyebrow">User identity &amp; standing</span>
                          <div style={{ fontSize: 18, fontWeight: 700, marginTop: 2 }}>
                            {user.email}
                          </div>
                        </div>
                      </div>
                      <Badge variant={status === 'active' ? 'soft' : 'warn'}>
                        {label(status)}
                      </Badge>
                    </div>

                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))',
                        gap: 14,
                        paddingTop: 12,
                        borderTop: '1px solid rgba(246, 241, 231, 0.16)',
                        fontSize: 13,
                      }}
                    >
                      <div>
                        <div style={{ opacity: 0.72, fontSize: 12 }}>Email confirmation</div>
                        <div style={{ fontWeight: 600, marginTop: 2 }}>
                          {user.email_verified
                            ? `Confirmed ${fmtDate(user.email_verified_at)}`
                            : 'Not confirmed'}
                        </div>
                      </div>
                      <div>
                        <div style={{ opacity: 0.72, fontSize: 12 }}>Platform roles</div>
                        <div style={{ fontWeight: 600, marginTop: 2, textTransform: 'capitalize' }}>
                          {user.roles.length ? user.roles.map(roleLabel).join(', ') : '—'}
                        </div>
                      </div>
                      <div>
                        <div style={{ opacity: 0.72, fontSize: 12 }}>Created</div>
                        <div style={{ fontWeight: 600, marginTop: 2 }}>{fmtDate(user.created_at)}</div>
                      </div>
                      <div>
                        <div style={{ opacity: 0.72, fontSize: 12 }}>Last active</div>
                        <div style={{ fontWeight: 600, marginTop: 2 }}>
                          {fmtDateTime(user.last_active_at)}
                          {latestSession?.ip &&
                            ` · ${latestSession.ip}${latestSession.region ? ` (${latestSession.region})` : ''}`}
                        </div>
                      </div>
                    </div>
                  </Card>

                  <Card
                    style={{
                      flex: '1 1 300px',
                      minWidth: 0,
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'space-between',
                      gap: 12,
                    }}
                  >
                    <div>
                      <h2 className="fm-card-title" style={{ margin: '0 0 12px', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <Icon name="trust" size={18} />
                        <span>Verification &amp; security</span>
                      </h2>

                      <div style={{ display: 'flex', flexDirection: 'column' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 0', borderBottom: '1px solid var(--fm-track)' }}>
                          <span style={{ color: 'var(--fm-muted)' }}>KYC attestation</span>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <Badge variant={user.verification === 'verified' ? 'soft' : 'warn'}>
                              {label(user.verification)}
                            </Badge>
                            {actionable && canVerify && (
                              <Button
                                variant="sm"
                                onClick={() => setAction({ kind: 'verification' })}
                              >
                                Change
                              </Button>
                            )}
                          </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 0', borderBottom: '1px solid var(--fm-track)' }}>
                          <span style={{ color: 'var(--fm-muted)' }}>2FA enforcement</span>
                          <Badge variant={user.two_factor_enabled ? 'soft' : 'warn'}>
                            {user.two_factor_enabled ? 'Enabled' : 'Not enabled'}
                          </Badge>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 0' }}>
                          <span style={{ color: 'var(--fm-muted)' }}>Open flagged reports</span>
                          <span style={{ color: 'var(--fm-faint)', fontWeight: 700 }}>—</span>
                        </div>
                      </div>
                    </div>

                    <div style={{ paddingTop: 10, borderTop: '1px solid var(--fm-track)', fontSize: 13 }}>
                      {canReadAudit ? (
                        <Link
                          href={`/admin/audit?target=${user.id}`}
                          className="fm-link"
                          style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}
                        >
                          <span>View user audit entries</span>
                          <Icon name="next" size={14} />
                        </Link>
                      ) : (
                        <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                          Audit log requires manager level or above.
                        </span>
                      )}
                    </div>
                  </Card>
                </div>

                {/* Row 2: Active Authenticated Sessions (1.5) + Organization Affiliations (1) */}
                <div className="fm-row">
                  <Card style={{ flex: '1.5 1 420px', minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 12 }}>
                      <h2 className="fm-section-title" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <Icon name="trust" size={18} />
                        <span>Active authenticated sessions</span>
                      </h2>
                      {actionable && canManage && user.sessions.length > 0 && (
                        <Button
                          variant="sm"
                          onClick={() => setAction({ kind: 'logoutAll' })}
                        >
                          <Icon name="logout" size={14} />
                          <span>Revoke all</span>
                        </Button>
                      )}
                    </div>

                    {user.sessions.length === 0 ? (
                      <EmptyState
                        icon="trust"
                        title="No live sign-in sessions"
                        description="Active web and API sessions for this account appear here."
                        actionLabel="Back to user directory"
                        actionHref="/admin/users"
                      />
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column' }}>
                        {user.sessions.map((s, idx) => (
                          <div
                            key={s.id}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 12,
                              padding: '12px 0',
                              borderBottom:
                                idx < user.sessions.length - 1
                                  ? '1px solid var(--fm-track)'
                                  : 'none',
                            }}
                          >
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 0, flex: 1 }}>
                              <span style={{ fontWeight: 700, wordBreak: 'break-word' }}>
                                {s.user_agent || label(s.kind)}
                              </span>
                              <span style={{ fontSize: 12, color: 'var(--fm-muted)', lineHeight: 1.45 }}>
                                Signed in {fmtDateTime(s.created_at)} · Last used{' '}
                                {fmtDateTime(s.last_used_at)}
                                {s.ip && ` · IP ${s.ip}`}
                                {s.region && ` (${s.region})`}
                              </span>
                            </div>
                            {actionable && canManage && (
                              <Button
                                variant="sm"
                                onClick={() => setAction({ kind: 'session', session: s })}
                              >
                                Revoke
                              </Button>
                            )}
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>

                  <Card style={{ flex: '1 1 300px', minWidth: 0 }}>
                    <h2 className="fm-section-title" style={{ margin: '0 0 12px', display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Icon name="startupProfile" size={18} />
                      <span>Organization affiliations</span>
                    </h2>

                    {user.memberships.length === 0 ? (
                      <EmptyState
                        icon="startupProfile"
                        title="No organization affiliations"
                        description="This account is not linked to any startup, employer, or investor firm."
                        actionLabel="Browse organizations"
                        actionHref="/admin/organizations"
                      />
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column' }}>
                        {user.memberships.map((m, idx) => (
                          <div
                            key={m.org_id}
                            style={{
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 12,
                              padding: '10px 0',
                              borderBottom:
                                idx < user.memberships.length - 1
                                  ? '1px solid var(--fm-track)'
                                  : 'none',
                            }}
                          >
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 2, minWidth: 0 }}>
                              <Link href={`/admin/organizations/${m.org_id}`} className="fm-link">
                                {m.name}
                              </Link>
                              <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                                {m.title || m.role}
                              </span>
                            </div>
                            <Link
                              href={`/admin/organizations/${m.org_id}`}
                              className="fm-btn fm-btn--ghost fm-btn--icon"
                              aria-label={`Open ${m.name}`}
                            >
                              <Icon name="openElsewhere" size={15} />
                            </Link>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                </div>
              </>
            );
          })()}
        </div>
      )}

      {dialog && (
        <ReasonDrawer
          open={Boolean(dialog)}
          title={dialog.title}
          description={dialog.description}
          confirmLabel={dialog.confirmLabel}
          destructive={dialog.destructive}
          confirmEmail={dialog.confirmEmail}
          choices={dialog.choices}
          initialChoice={dialog.initialChoice}
          onClose={() => setAction(null)}
          onSubmit={async (values) => {
            const updated = await dialog.run(values);
            setUser(updated);
            setAction(null);
            toast({ title: dialog.done });
          }}
        />
      )}
    </AppShell>
  );
}

export default function UserDetailPage({ params }: { params?: { userId?: string } }) {
  return (
    <AdminRoleGuard adminLevel="support">
      <ToastProvider>
        <Suspense
          fallback={
            <AppShell role="admin">
              <AdminUserDetailSkeletonContent />
            </AppShell>
          }
        >
          <UserDetailView userId={params?.userId} />
        </Suspense>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
