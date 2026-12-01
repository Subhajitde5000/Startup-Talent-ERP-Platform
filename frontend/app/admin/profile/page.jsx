'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ShieldCheck,
  KeyRound,
  Lock,
  Activity,
  CheckCircle2,
  AlertTriangle,
  ExternalLink,
  Sliders,
  FileText,
  Edit3,
  Fingerprint,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';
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

export default function AdminProfilePage() {
  return (
    <RoleGuard adminLevel="analyst">
      <AdminProfileView />
    </RoleGuard>
  );
}

function AdminProfileView() {
  const { admin: profile, refreshAdmin, setAdmin } = useAdminAuth();
  const [toast, setToast] = useState('');
  const [toastIsError, setToastIsError] = useState(false);
  const [activeTab, setActiveTab] = useState('security'); // 'security' | 'permissions' | 'audit'
  const [loadError, setLoadError] = useState('');
  const [extending, setExtending] = useState(false);

  const notify = (msg, isError = false) => {
    setToast(msg);
    setToastIsError(isError);
    setTimeout(() => setToast(''), 3000);
  };

  // The guard already has /admin/me; re-read it so the page is never stale.
  const reload = async () => {
    setLoadError('');
    try {
      await refreshAdmin();
    } catch (err) {
      setLoadError(err?.message || 'Could not load your admin profile.');
    }
  };

  useEffect(() => {
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Rotating through the refresh cookie resets the idle timer. The absolute
  // session cap (session_expires_at) never moves.
  const handleExtendSession = async () => {
    setExtending(true);
    try {
      const tokens = await api.admin.auth.refresh();
      if (!tokens) {
        notify('Your admin session has ended. Please sign in again.', true);
        setAdmin(null);
        return;
      }
      notify('Session extended — the idle timer has been reset.');
    } finally {
      setExtending(false);
    }
  };

  const allowlist = profile.ip_allowlist || [];
  const mfa = profile.mfa || {};
  const mfaStatus = mfa.totp_enabled
    ? `Authenticator app (TOTP) enforced · ${mfa.recovery_codes_remaining} recovery codes left`
    : 'Multi-factor authentication not enrolled';
  const allowlistText = allowlist.length ? allowlist.join(', ') : 'No IP allow-list (any network)';

  return (
    <AdminShell active="Profile" activeNav="Administrator Profile">
      <div className="mx-auto max-w-7xl px-4 py-7 sm:px-6">
        {toast && (
          <div role="status" className="fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-lg bg-[#0F1B2D] px-4 py-3 text-xs font-semibold text-white shadow-xl">
            {toastIsError ? (
              <AlertTriangle size={16} className="text-amber-400" />
            ) : (
              <CheckCircle2 size={16} className="text-[#B8955A]" />
            )}
            <span>{toast}</span>
          </div>
        )}

        {/* Top Header */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E1D8] pb-4">
          <div>
            <div className="flex items-center gap-2 text-xs text-[#5A6E85]">
              <Link href="/admin/dashboard" className="hover:text-[#0F1B2D]">Admin Console</Link>
              <span>/</span>
              <span className="font-semibold text-[#0F1B2D]">Administrator Profile</span>
            </div>
            <h1 className="mt-1 font-serif text-2xl font-bold text-[#0F1B2D]">
              Administrator Profile & Security Credentials
            </h1>
          </div>

          <div className="flex items-center gap-2.5">
            <Link href="/admin/manual">
              <button className="flex items-center gap-1.5 rounded-lg border border-[#E5E1D8] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F1B2D] hover:bg-[#FAF8F4] transition shadow-xs">
                <FileText size={13} className="text-[#B8955A]" />
                User Manual (PDF)
              </button>
            </Link>
            <Link href="/admin/profile/edit">
              <button
                type="button"
                className="flex items-center gap-1.5 rounded-lg bg-[#0F1B2D] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#1C2B42] transition shadow-xs"
              >
                <Edit3 size={13} className="text-[#B8955A]" />
                Security Settings
              </button>
            </Link>
          </div>
        </div>

        {loadError && (
          <div className="mb-6">
            <ErrorBlock title="Could not refresh your profile" message={loadError} onRetry={reload} />
          </div>
        )}

        {/* Hero Card */}
        <div className="rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-sm">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
              <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-[#0F1B2D] font-serif text-2xl font-bold text-white shadow-md">
                {profile.avatar_url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={profile.avatar_url} alt="" className="h-full w-full object-cover" />
                ) : (
                  adminInitials(profile)
                )}
              </div>

              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-serif text-xl font-bold text-[#0F1B2D] sm:text-2xl">
                    {profile.display_name}
                  </h2>
                  <span className="flex items-center gap-1 rounded-full bg-[#0F1B2D] px-2.5 py-0.5 text-xs font-bold text-white border border-[#B8955A]">
                    <ShieldCheck size={13} className="text-[#B8955A]" /> {adminLevelLabel(profile.permission_level)}
                  </span>
                  <span className="flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-800 border border-emerald-200">
                    <Fingerprint size={13} /> {adminClearance(profile.permission_level)}
                  </span>
                </div>

                <p className="text-sm font-medium text-[#4A5568]">
                  {profile.title || 'No title set'}
                </p>

                <div className="flex flex-wrap items-center gap-3 text-xs text-[#5A6E85]">
                  <span>{profile.department || 'No department'}</span>
                  <span>•</span>
                  <span className="font-mono text-[#7B8CA3]" title={profile.id}>ID: {shortAdminId(profile.id)}</span>
                  <span>•</span>
                  <span>{profile.email}</span>
                </div>
              </div>
            </div>

            {/* Quick Security Status Badge */}
            <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-4 text-xs space-y-1">
              <div className="flex items-center gap-1.5 font-bold text-emerald-900">
                <KeyRound size={15} className="text-emerald-700" />
                <span>Authentication Posture</span>
              </div>
              <p className="font-medium text-emerald-800">{mfaStatus}</p>
              <p className="text-[10px] text-emerald-700 font-mono">Whitelisted: {allowlistText}</p>
            </div>
          </div>

          {/* Quick Metrics: these come from later steps (audit log, system
              status, verifications, security alerts). Never show made-up
              numbers; each tile says it is not tracked yet. */}
          <div className="mt-6 grid grid-cols-2 gap-3 border-t border-[#F2EFE9] pt-5 sm:grid-cols-4">
            {[
              'Immutable Audit Logs',
              'Platform Service Uptime',
              'Verifications Approved',
              'Active Security Alerts',
            ].map((label) => (
              <div key={label} className="rounded-xl bg-[#FAF8F4] p-3 text-center">
                <p className="font-serif text-xl font-bold text-[#A0A7B4]" aria-label="Not tracked yet">—</p>
                <p className="text-[11px] text-[#5A6E85]">{label}</p>
                <p className="text-[10px] text-[#A0A7B4]">Not tracked yet</p>
              </div>
            ))}
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="mt-6 flex border-b border-[#E5E1D8] text-xs font-semibold">
          {[
            { id: 'security', label: 'Security & Session Posture' },
            { id: 'permissions', label: 'RBAC Authorization Scope' },
            { id: 'audit', label: 'Recent Operator Audit Trail' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`border-b-2 px-4 py-3 transition ${
                activeTab === tab.id
                  ? 'border-[#B8955A] text-[#0F1B2D] font-bold'
                  : 'border-transparent text-[#7B8CA3] hover:text-[#0F1B2D]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Tab 1: Security Posture */}
        {activeTab === 'security' && (
          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="space-y-6 lg:col-span-2">
              <div className="rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-sm space-y-4">
                <h3 className="font-serif text-base font-bold text-[#0F1B2D] flex items-center gap-2">
                  <Lock size={16} className="text-[#B8955A]" />
                  Active Session & Key Management
                </h3>
                <div className="divide-y divide-[#F2EFE9] text-xs">
                  <div className="py-3 flex items-center justify-between">
                    <div>
                      <p className="font-bold text-[#0F1B2D]">Multi-Factor Authentication (MFA)</p>
                      <p className="text-[#5A6E85]">
                        {mfa.totp_enabled
                          ? `Authenticator app registered ${formatAdminDate(mfa.totp_confirmed_at)} · ${mfa.recovery_codes_remaining} recovery codes left`
                          : 'No authenticator registered'}
                      </p>
                    </div>
                    {mfa.totp_enabled ? (
                      <span className="rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800">Enforced</span>
                    ) : (
                      <span className="rounded bg-amber-50 px-2 py-0.5 text-[10px] font-bold text-amber-800">Not enrolled</span>
                    )}
                  </div>

                  <div className="py-3 flex items-center justify-between">
                    <div>
                      <p className="font-bold text-[#0F1B2D]">Password Rotation Policy</p>
                      <p className="text-[#5A6E85]">Password age is not tracked yet</p>
                    </div>
                    <span className="rounded bg-zinc-100 px-2 py-0.5 text-[10px] font-bold text-zinc-600">Not tracked</span>
                  </div>

                  <div className="py-3 flex items-center justify-between">
                    <div>
                      <p className="font-bold text-[#0F1B2D]">Current Ingress IP Address</p>
                      <p className="text-[#5A6E85] font-mono">{profile.current_ip || 'Unknown'}</p>
                    </div>
                    {allowlist.length ? (
                      <span className="rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800">Whitelisted</span>
                    ) : (
                      <span className="rounded bg-zinc-100 px-2 py-0.5 text-[10px] font-bold text-zinc-600">No allow-list</span>
                    )}
                  </div>

                  <div className="py-3 flex items-center justify-between">
                    <div>
                      <p className="font-bold text-[#0F1B2D]">Session Expiry Timeout</p>
                      <p className="text-[#5A6E85]">
                        Signs out after {profile.session_ttl_min} idle minutes · re-authentication required by{' '}
                        {formatAdminDateTime(profile.session_expires_at)}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleExtendSession}
                      disabled={extending}
                      className="rounded border border-[#E5E1D8] px-2.5 py-1 text-[11px] font-semibold text-[#0F1B2D] hover:bg-[#FAF8F4] disabled:opacity-50"
                    >
                      {extending ? 'Extending…' : 'Extend Session'}
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-6">
              <div className="rounded-2xl border border-[#E5E1D8] bg-white p-5 shadow-sm space-y-3 text-xs">
                <h4 className="font-serif font-bold text-[#0F1B2D]">Quick Administration Links</h4>
                <div className="space-y-2">
                  <Link
                    href="/admin/settings"
                    className="flex items-center justify-between rounded-lg border border-[#E5E1D8] p-2 hover:border-[#0F1B2D] transition"
                  >
                    <span className="flex items-center gap-2 text-[#0F1B2D]">
                      <Sliders size={14} className="text-[#B8955A]" /> System Settings
                    </span>
                    <ExternalLink size={12} className="text-[#7B8CA3]" />
                  </Link>

                  <Link
                    href="/admin/audit"
                    className="flex items-center justify-between rounded-lg border border-[#E5E1D8] p-2 hover:border-[#0F1B2D] transition"
                  >
                    <span className="flex items-center gap-2 text-[#0F1B2D]">
                      <FileText size={14} className="text-[#B8955A]" /> Global Audit Trail
                    </span>
                    <ExternalLink size={12} className="text-[#7B8CA3]" />
                  </Link>

                  <Link
                    href="/admin/compliance"
                    className="flex items-center justify-between rounded-lg border border-[#E5E1D8] p-2 hover:border-[#0F1B2D] transition"
                  >
                    <span className="flex items-center gap-2 text-[#0F1B2D]">
                      <ShieldCheck size={14} className="text-emerald-700" /> DPDP Compliance Center
                    </span>
                    <ExternalLink size={12} className="text-[#7B8CA3]" />
                  </Link>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Permissions */}
        {activeTab === 'permissions' && (
          <div className="mt-6 rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-sm">
            <h3 className="font-serif text-base font-bold text-[#0F1B2D] mb-4 flex items-center gap-2">
              <KeyRound size={16} className="text-[#B8955A]" />
              Role-Based Access Control (RBAC) Matrix
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E5E1D8] text-[11px] font-bold uppercase text-[#7B8CA3]">
                    <th className="pb-3">Module / Capability</th>
                    <th className="pb-3">Clearance Scope</th>
                    <th className="pb-3">Write / Execute</th>
                    <th className="pb-3">Hard Delete</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F2EFE9]">
                  {profile.permissions.map((scope) => (
                    <tr key={scope.key} className="hover:bg-[#FAF8F4]">
                      <td className="py-3">
                        <span className="block font-bold text-[#0F1B2D]">{scope.module}</span>
                        <span className="block text-[11px] text-[#5A6E85]">{scope.label}</span>
                      </td>
                      <td className="py-3 text-[#5A6E85]">{adminLevelLabel(scope.minimum_level)} and above</td>
                      <td className="py-3">
                        <span className={`rounded px-2 py-0.5 text-[10px] font-bold ${scope.can_write ? 'bg-emerald-50 text-emerald-800' : 'bg-zinc-100 text-zinc-600'}`}>
                          {scope.can_write ? 'Granted' : 'Read-only'}
                        </span>
                      </td>
                      <td className="py-3">
                        <span className={`rounded px-2 py-0.5 text-[10px] font-bold ${scope.can_delete ? 'bg-amber-50 text-amber-800' : 'bg-zinc-100 text-zinc-600'}`}>
                          {scope.can_delete ? 'Allowed' : 'Restricted'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {/* Tab 3: Recent Audit */}
        {activeTab === 'audit' && (
          <div className="mt-6 rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-sm">
            <h3 className="font-serif text-base font-bold text-[#0F1B2D] mb-4 flex items-center gap-2">
              <Activity size={16} className="text-[#B8955A]" />
              Recent Actions Executed by Operator
            </h3>
            <MyAuditTrail />
          </div>
        )}
      </div>
    </AdminShell>
  );
}

/**
 * Step 15b: the signed-in admin's own audit events (any level), newest
 * first. The full log is on /admin/audit (manager and above).
 */
function MyAuditTrail() {
  const [page, setPage] = useState(null);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const ctrl = new AbortController();
    setPage(null);
    setError('');
    api.admin
      .myAuditEvents({ limit: 20 }, ctrl.signal)
      .then(setPage)
      .catch((err) => {
        if (err?.name !== 'AbortError') setError(err?.message || 'Could not load your audit trail.');
      });
    return () => ctrl.abort();
  }, [reloadKey]);

  if (error) {
    return (
      <ErrorBlock
        title="Could not load your audit trail"
        message={error}
        onRetry={() => setReloadKey((k) => k + 1)}
      />
    );
  }
  if (!page) return <LoadingBlock label="Loading your audit trail…" rows={1} />;
  if (page.items.length === 0) {
    return (
      <EmptyBlock
        title="No audit entries to show yet"
        hint="Your sign-ins and admin actions from the last 30 days appear here."
      />
    );
  }
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-left text-xs">
        <thead>
          <tr className="border-b border-[#E5E1D8] text-[11px] font-bold uppercase text-[#7B8CA3]">
            <th className="pb-3">Time</th>
            <th className="pb-3">Action</th>
            <th className="pb-3">Target</th>
            <th className="pb-3">Outcome</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-[#F2EFE9]">
          {page.items.map((event) => (
            <tr key={event.id} className="hover:bg-[#FAF8F4]">
              <td className="py-3 text-[#5A6E85] whitespace-nowrap">{formatAdminDateTime(event.created_at)}</td>
              <td className="py-3">
                <span className="block font-mono font-bold text-[#0F1B2D]">{event.action}</span>
                {event.reason && <span className="block text-[11px] text-[#5A6E85]">{event.reason}</span>}
              </td>
              <td className="py-3 font-mono text-[#5A6E85]">
                {event.target_type ? `${event.target_type}${event.target_field ? ` · ${event.target_field}` : ''}` : '—'}
              </td>
              <td className="py-3">
                <span
                  className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                    event.outcome === 'success' ? 'bg-emerald-50 text-emerald-800' : 'bg-rose-50 text-rose-800'
                  }`}
                >
                  {event.outcome}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {page.total > page.items.length && (
        <p className="mt-3 text-[11px] text-[#7B8CA3]">
          Showing your latest {page.items.length} of {page.total} events.
        </p>
      )}
    </div>
  );
}

