'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Building,
  Users,
  ShieldCheck,
  ShieldOff,
  Ban,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import {
  Card,
  Btn,
  StatChip,
  ResponsiveTable,
  toast,
} from '@/components/admin-ui';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import ReasonDialog, { ActionToast } from '@/app/admin/users/reason-dialog';
import { NO_BILLING, fmtCount, fmtDate, label, shortId } from '@/app/admin/users/format';

export default function OrganizationDetailPage({ params }) {
  return (
    <RoleGuard adminLevel="support">
      <OrganizationDetailView orgId={params?.orgId} />
    </RoleGuard>
  );
}

function OrganizationDetailView({ orgId }) {
  const { hasPermission } = useAdminAuth();
  const canManage = hasPermission('orgs.manage');

  const [org, setOrg] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [action, setAction] = useState(null);

  useEffect(() => {
    if (!orgId) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    api.admin.organizations
      .get(orgId, controller.signal)
      .then(setOrg)
      .catch((err) => {
        if (err?.name !== 'AbortError') setError(err);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [orgId, reloadKey]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  const shell = (children) => (
    <AdminShell active="Users & Orgs" onRefresh={reload}>
      <ActionToast />
      {children}
    </AdminShell>
  );

  if (loading && !org) return shell(<LoadingBlock label="Loading organization" rows={3} />);
  if (error && !org) {
    if (error.status === 404 || error.status === 422) {
      return shell(
        <EmptyBlock title="Organization not found" hint="It does not exist or the link is wrong.">
          <Link href="/admin/organizations" className="text-xs font-medium text-[#B8955A] hover:underline">
            Back to Organizations
          </Link>
        </EmptyBlock>,
      );
    }
    return shell(<ErrorBlock title="Could not load this organization" message={error.message} onRetry={reload} />);
  }
  if (!org) return shell(null);

  const verified = Boolean(org.verified_at);
  const suspended = org.status === 'suspended';
  const location = [org.city, org.region].filter(Boolean).join(', ');

  const dialogs = {
    verify: {
      title: verified ? `Remove verification: ${org.name}` : `Verify ${org.name}`,
      description: verified
        ? `Verified on ${fmtDate(org.verified_at)}. Removing it clears the verified badge.`
        : 'Marks the entity credentials as checked; the organization shows as verified.',
      confirmLabel: verified ? 'Remove verification' : 'Verify organization',
      destructive: verified,
      run: ({ reason }) => api.admin.organizations.setVerification(org.id, { verified: !verified, reason }),
      done: verified ? 'Verification removed' : `${org.name} verified`,
    },
    status: {
      title: suspended ? `Restore ${org.name}` : `Suspend ${org.name}`,
      description: suspended
        ? 'The organization becomes active again.'
        : 'A suspended organization is hidden from members and the public until it is restored.',
      confirmLabel: suspended ? 'Restore organization' : 'Suspend organization',
      destructive: !suspended,
      run: ({ reason }) =>
        suspended ? api.admin.organizations.restore(org.id, reason) : api.admin.organizations.suspend(org.id, reason),
      done: suspended ? `${org.name} restored` : `${org.name} suspended`,
    },
  };
  const dialog = action ? dialogs[action] : null;

  return shell(
    <>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 border-b border-[#E5E1D8] pb-5">
        <div className="flex items-center gap-3">
          <Link
            href="/admin/organizations"
            className="p-2 rounded-lg border border-[#E5E1D8] bg-white text-[#4A5568] hover:text-[#0F1B2D] transition"
            title="Back to Organizations"
          >
            <ArrowLeft size={16} />
          </Link>
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-[#B8955A]" title={org.id}>{shortId(org.id)}</span>
              <span className={`px-2 py-0.2 rounded text-[10px] font-medium ${
                suspended ? 'bg-[#FBE9E7] text-[#B42318]' : 'bg-[#E7F3EC] text-[#286749]'
              }`}>
                {org.status.toUpperCase()}
              </span>
              <span className={`px-2 py-0.2 rounded text-[10px] font-medium ${
                verified ? 'bg-[#E7F3EC] text-[#286749]' : 'bg-[#FDF3E0] text-[#9A6210]'
              }`}>
                {verified ? 'VERIFIED' : 'UNVERIFIED'}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">
              {org.name}
            </h1>
          </div>
        </div>

        {canManage && (
          <div className="flex items-center gap-2">
            <Btn
              secondary={suspended}
              destructive={!suspended}
              icon={Ban}
              onClick={() => setAction('status')}
            >
              {suspended ? 'Restore organization' : 'Suspend organization'}
            </Btn>
            {verified ? (
              <Btn secondary icon={ShieldOff} onClick={() => setAction('verify')}>
                Remove verification
              </Btn>
            ) : (
              <Btn icon={ShieldCheck} onClick={() => setAction('verify')}>
                Verify Entity Credentials
              </Btn>
            )}
          </div>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Left 2 Cols: Details & Team */}
        <div className="lg:col-span-2 space-y-6">
          <Card title="Corporate Identity & Incorporation" titleIcon={Building}>
            <div className="grid gap-3 sm:grid-cols-2 text-xs">
              <div className="p-3 rounded-lg bg-[#FAF8F4] border border-[#E5E1D8]">
                <span className="text-[#4A5568] block mb-1">Corporate CIN / Reg #</span>
                <span className="font-medium text-[#A0A7B4]">Not on file</span>
              </div>
              <div className="p-3 rounded-lg bg-[#FAF8F4] border border-[#E5E1D8]">
                <span className="text-[#4A5568] block mb-1">Organization Category</span>
                <span className="font-semibold text-[#0F1B2D] capitalize">{label(org.type)}</span>
              </div>
              <div className="p-3 rounded-lg bg-[#FAF8F4] border border-[#E5E1D8]">
                <span className="text-[#4A5568] block mb-1">Registered Location</span>
                <span className="font-medium text-[#0F1B2D]">
                  {location || '—'}
                  {org.country && location ? ` (${org.country})` : ''}
                </span>
              </div>
              <div className="p-3 rounded-lg bg-[#FAF8F4] border border-[#E5E1D8]">
                <span className="text-[#4A5568] block mb-1">Onboarding Date</span>
                <span className="font-mono text-[#0F1B2D]">{fmtDate(org.created_at)}</span>
              </div>
            </div>
          </Card>

          <Card title="Registered Team Members & Operators" titleIcon={Users}>
            {org.members.length === 0 ? (
              <p className="text-xs text-[#4A5568]">No active members.</p>
            ) : (
              <ResponsiveTable>
                <table className="w-full text-left text-xs">
                  <thead className="bg-[#FAF8F4] text-[#4A5568] border-b border-[#E5E1D8]">
                    <tr>
                      <th className="py-3 px-4 font-medium">Member Name</th>
                      <th className="py-3 px-4 font-medium">Title</th>
                      <th className="py-3 px-4 font-medium">Work Email</th>
                      <th className="py-3 px-4 font-medium">KYC State</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E1D8]">
                    {org.members.map((m) => (
                      <tr key={m.user_id} className="hover:bg-[#FAF8F4]/50">
                        <td className="py-3 px-4 font-medium text-[#0F1B2D]">
                          <Link href={`/admin/users/${m.user_id}`} className="hover:underline">{m.display_name}</Link>
                        </td>
                        <td className="py-3 px-4 text-[#4A5568]">{m.title || <span className="capitalize">{m.role}</span>}</td>
                        <td className="py-3 px-4 text-[#0F1B2D] font-mono">{m.email}</td>
                        <td className="py-3 px-4">
                          <StatChip status={m.verification} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </ResponsiveTable>
            )}
            {org.member_count > org.members.length && (
              <p className="mt-2 text-[11px] text-[#A0A7B4]">
                Showing {fmtCount(org.members.length)} of {fmtCount(org.member_count)} members.
              </p>
            )}
          </Card>
        </div>

        {/* Sidebar Context */}
        <div className="space-y-4 text-xs">
          <Card title="Operational Footprint">
            <div className="space-y-3">
              <div className="flex justify-between py-1.5 border-b border-[#E5E1D8]">
                <span className="text-[#4A5568]">Total Team Seats</span>
                <span className="font-bold text-[#0F1B2D]">{fmtCount(org.member_count)} Members</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#E5E1D8]">
                <span className="text-[#4A5568]">Active Published Jobs</span>
                <span className="font-bold text-[#0F1B2D]">
                  {fmtCount(org.open_jobs)} Open {org.open_jobs === 1 ? 'Role' : 'Roles'}
                </span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#E5E1D8]">
                <span className="text-[#4A5568]">Escrow Wallet Balance</span>
                <span className="font-mono font-bold text-[#A0A7B4]" title={NO_BILLING}>—</span>
              </div>
              <p className="text-[11px] text-[#A0A7B4]">Escrow balance: {NO_BILLING.toLowerCase()}.</p>
            </div>
          </Card>
        </div>
      </div>

      {dialog && (
        <ReasonDialog
          title={dialog.title}
          description={dialog.description}
          confirmLabel={dialog.confirmLabel}
          destructive={dialog.destructive}
          onClose={() => setAction(null)}
          onSubmit={async (values) => {
            const updated = await dialog.run(values);
            setOrg(updated);
            setAction(null);
            toast(dialog.done);
          }}
        />
      )}
    </>,
  );
}
