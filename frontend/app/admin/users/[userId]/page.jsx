'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  User,
  Shield,
  Ban,
  Trash2,
  LogOut,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import {
  Card,
  Btn,
  StatChip,
  toast,
} from '@/components/admin-ui';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import ReasonDialog, { ActionToast } from '../reason-dialog';
import { fmtDate, fmtDateTime, label, roleLabel, shortId } from '../format';

const VERIFICATION_CHOICES = [
  { value: 'verified', label: 'Verified' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'unverified', label: 'Unverified' },
];

export default function UserDetailPage({ params }) {
  return (
    <RoleGuard adminLevel="support">
      <UserDetailView userId={params?.userId} />
    </RoleGuard>
  );
}

function UserDetailView({ userId }) {
  const { hasPermission, hasLevel } = useAdminAuth();
  const canManage = hasPermission('users.manage');
  const canVerify = hasPermission('users.verify');
  const canDelete = hasPermission('users.delete');
  const canReadAudit = hasLevel('manager');

  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [action, setAction] = useState(null);

  useEffect(() => {
    if (!userId) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    api.admin.users
      .get(userId, controller.signal)
      .then(setUser)
      .catch((err) => {
        if (err?.name !== 'AbortError') setError(err);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [userId, reloadKey]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  const shell = (children) => (
    <AdminShell active="Users & Orgs" onRefresh={reload}>
      <ActionToast />
      {children}
    </AdminShell>
  );

  if (loading && !user) return shell(<LoadingBlock label="Loading user" rows={3} />);
  if (error && !user) {
    if (error.status === 404 || error.status === 422) {
      return shell(
        <EmptyBlock title="User not found" hint="The account does not exist or the link is wrong.">
          <Link href="/admin/users" className="text-xs font-medium text-[#B8955A] hover:underline">Back to Users</Link>
        </EmptyBlock>,
      );
    }
    return shell(<ErrorBlock title="Could not load this user" message={error.message} onRetry={reload} />);
  }
  if (!user) return shell(null);

  const status = user.status;
  // Active admins are managed from Admin Staff; deleted accounts are final.
  const actionable = !user.is_admin && status !== 'deleted';
  const canToggle = actionable && canManage && ['active', 'pending', 'suspended'].includes(status);
  const latestSession = user.sessions[0];

  const dialogs = {
    toggle: {
      title: status === 'suspended' ? `Reactivate ${user.display_name}` : `Suspend ${user.display_name}`,
      description:
        status === 'suspended'
          ? 'The account becomes active again; the user signs in afresh.'
          : 'Suspension blocks access immediately and ends all sessions.',
      confirmLabel: status === 'suspended' ? 'Reactivate Account' : 'Suspend Account',
      destructive: status !== 'suspended',
      run: ({ reason }) =>
        status === 'suspended' ? api.admin.users.restore(user.id, reason) : api.admin.users.suspend(user.id, reason),
      done: status === 'suspended' ? `${user.display_name} reactivated` : `${user.display_name} suspended (access revoked)`,
    },
    logoutAll: {
      title: 'Revoke all sessions',
      description:
        'Ends every sign-in session of this account. Access tokens already issued stay valid for up to 15 minutes.',
      confirmLabel: 'Revoke all sessions',
      destructive: true,
      run: ({ reason }) => api.admin.users.forceLogout(user.id, reason),
      done: 'All sessions revoked',
    },
    session: action?.session && {
      title: 'Revoke session',
      description: `Ends the session on ${action.session.user_agent || action.session.kind}.`,
      confirmLabel: 'Revoke session',
      destructive: true,
      run: ({ reason }) => api.admin.users.revokeSession(user.id, action.session.id, reason),
      done: 'Session terminated',
    },
    verification: {
      title: 'Change verification',
      description: `Current state: ${label(user.verification)}. The change is recorded in the audit log.`,
      confirmLabel: 'Save verification',
      choices: VERIFICATION_CHOICES,
      initialChoice: user.verification === 'verified' ? 'rejected' : 'verified',
      run: ({ reason, choice }) => api.admin.users.setVerification(user.id, { state: choice, reason }),
      done: 'Verification updated',
    },
    delete: {
      title: `Delete ${user.display_name}`,
      description:
        'Soft-deletes the account: the user can no longer sign in and every session ends. This cannot be undone from the console.',
      confirmLabel: 'Delete account',
      destructive: true,
      confirmEmail: user.email,
      run: ({ reason, confirm_email }) => api.admin.users.remove(user.id, { reason, confirm_email }),
      done: 'Account deleted',
    },
  };
  const dialog = action ? dialogs[action.kind] : null;

  return shell(
    <>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 border-b border-[#E5E1D8] pb-5">
        <div className="flex items-center gap-3">
          <Link
            href="/admin/users"
            className="p-2 rounded-lg border border-[#E5E1D8] bg-white text-[#4A5568] hover:text-[#0F1B2D] transition"
            title="Back to Users"
          >
            <ArrowLeft size={16} />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-[#B8955A]" title={user.id}>{shortId(user.id)}</span>
              <span className={`px-2 py-0.2 rounded text-[10px] font-semibold ${
                status === 'active' ? 'bg-[#E7F3EC] text-[#286749]' : 'bg-[#FBE9E7] text-[#B42318]'
              }`}>
                {status.toUpperCase()}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">
              {user.display_name}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {user.is_admin && (
            <span className="text-[11px] text-[#4A5568]">
              Active admin account: manage from{' '}
              <Link href="/admin/staff" className="text-[#B8955A] font-medium hover:underline">Admin Staff</Link>
            </span>
          )}
          {canToggle && (
            <Btn
              secondary
              destructive={status !== 'suspended'}
              icon={Ban}
              onClick={() => setAction({ kind: 'toggle' })}
            >
              {status === 'suspended' ? 'Reactivate Account' : 'Suspend Account'}
            </Btn>
          )}
          {actionable && canDelete && (
            <Btn small destructive icon={Trash2} onClick={() => setAction({ kind: 'delete' })}>
              Delete account
            </Btn>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Main User Identity & Roles (2 cols) */}
        <div className="lg:col-span-2 space-y-6">
          <Card title="User Identity & Authentication" titleIcon={User}>
            <div className="space-y-3 text-xs">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="p-3 rounded-lg bg-[#FAF8F4] border border-[#E5E1D8]">
                  <span className="text-[#4A5568] block mb-1">Primary Email</span>
                  <span className="font-semibold text-[#0F1B2D] break-all">{user.email}</span>
                  <span className="text-[11px] text-[#A0A7B4] block">
                    {user.email_verified ? `Confirmed ${fmtDate(user.email_verified_at)}` : 'Not confirmed'}
                  </span>
                </div>
                <div className="p-3 rounded-lg bg-[#FAF8F4] border border-[#E5E1D8]">
                  <span className="text-[#4A5568] block mb-1">Platform Role</span>
                  <span className="font-semibold text-[#0F1B2D] capitalize">
                    {user.roles.length ? user.roles.map(roleLabel).join(', ') : '—'}
                  </span>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="p-3 rounded-lg bg-[#FAF8F4] border border-[#E5E1D8]">
                  <span className="text-[#4A5568] block mb-1">Organization Affiliation</span>
                  {user.memberships.length === 0 ? (
                    <span className="font-semibold text-[#0F1B2D]">No organization</span>
                  ) : (
                    <ul className="space-y-0.5">
                      {user.memberships.map((m) => (
                        <li key={m.org_id}>
                          <Link
                            href={`/admin/organizations/${m.org_id}`}
                            className="font-semibold text-[#0F1B2D] hover:underline"
                          >
                            {m.name}
                          </Link>
                          <span className="text-[11px] text-[#A0A7B4]"> · {m.title || m.role}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
                <div className="p-3 rounded-lg bg-[#FAF8F4] border border-[#E5E1D8]">
                  <span className="text-[#4A5568] block mb-1">Account Created Date</span>
                  <span className="font-mono text-[#0F1B2D]">{fmtDate(user.created_at)}</span>
                </div>
              </div>

              <div className="p-3 rounded-lg bg-[#FAF8F4] border border-[#E5E1D8]">
                <span className="text-[#4A5568] block mb-1">Last Active Timestamp & IP</span>
                <span className="font-mono text-[#0F1B2D]">
                  {fmtDateTime(user.last_active_at)}
                  {latestSession?.ip && ` · IP: ${latestSession.ip}${latestSession.region ? ` (${latestSession.region})` : ''}`}
                </span>
              </div>
            </div>
          </Card>

          <Card
            title="Active Authenticated Sessions"
            titleIcon={Shield}
            action={
              actionable && canManage && user.sessions.length > 0 ? (
                <Btn small secondary icon={LogOut} onClick={() => setAction({ kind: 'logoutAll' })}>
                  Revoke all
                </Btn>
              ) : null
            }
          >
            <div className="space-y-2 text-xs">
              {user.sessions.length === 0 && (
                <p className="text-[#4A5568]">No live sign-in sessions.</p>
              )}
              {user.sessions.map((s) => (
                <div key={s.id} className="flex items-center justify-between gap-3 p-3 rounded-lg border border-[#E5E1D8] bg-white">
                  <div className="min-w-0">
                    <span className="font-semibold text-[#0F1B2D] block truncate">{s.user_agent || label(s.kind)}</span>
                    <span className="text-[11px] text-[#A0A7B4] block">
                      Signed in {fmtDateTime(s.created_at)} · Last used {fmtDateTime(s.last_used_at)}
                      {s.ip && ` · IP ${s.ip}`}
                      {s.region && ` (${s.region})`}
                    </span>
                  </div>
                  {actionable && canManage && (
                    <Btn small secondary onClick={() => setAction({ kind: 'session', session: s })}>
                      Revoke
                    </Btn>
                  )}
                </div>
              ))}
            </div>
          </Card>
        </div>

        {/* Sidebar Context */}
        <div className="space-y-4 text-xs">
          <Card title="Verification & Security Standing">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 py-1.5 border-b border-[#E5E1D8]">
                <span className="text-[#4A5568]">KYC Attestation</span>
                <span className="flex items-center gap-2">
                  <StatChip status={user.verification} />
                  {actionable && canVerify && (
                    <button
                      type="button"
                      onClick={() => setAction({ kind: 'verification' })}
                      className="text-[11px] font-medium text-[#B8955A] hover:underline"
                    >
                      Change
                    </button>
                  )}
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#E5E1D8]">
                <span className="text-[#4A5568]">2FA Enforcement</span>
                <span className={user.two_factor_enabled ? 'text-[#286749] font-medium' : 'text-[#A0A7B4] font-medium'}>
                  {user.two_factor_enabled ? 'Enabled' : 'Not enabled'}
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#E5E1D8]">
                <span className="text-[#4A5568]">Open Flagged Reports</span>
                <span className="font-bold text-[#A0A7B4]" title="Available with moderation reports">—</span>
              </div>
            </div>
          </Card>

          <Card title="Audit Log Link">
            <p className="text-[#4A5568] leading-relaxed mb-3">
              Inspect all actions performed by or on this account in the immutable platform log.
            </p>
            {canReadAudit ? (
              <Link
                href={`/admin/audit?target=${user.id}`}
                className="text-[#B8955A] font-medium hover:underline inline-flex items-center gap-1"
              >
                <span>View User Audit Entries</span>
                <ArrowLeft size={12} className="rotate-180" />
              </Link>
            ) : (
              <p className="text-[11px] text-[#A0A7B4]">The audit log needs manager level or above.</p>
            )}
          </Card>
        </div>
      </div>

      {dialog && (
        <ReasonDialog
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
            toast(dialog.done);
          }}
        />
      )}
    </>,
  );
}
