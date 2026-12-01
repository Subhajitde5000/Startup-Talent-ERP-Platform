'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  UserRound,
  Building,
  RefreshCcw,
  ChevronRight,
  UserX,
  UserCheck,
  ExternalLink,
  ArrowRight,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import {
  Card,
  Btn,
  StatChip,
  TabBar,
  ResponsiveTable,
  DetailDrawer,
  MetricCard,
  toast,
} from '@/components/admin-ui';
import { EmptyBlock, ErrorBlock, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import ReasonDialog, { ActionToast } from './reason-dialog';
import { NO_BILLING, fmtCount, fmtDateTime, label, roleLabel, shortId } from './format';

// Tab keys are the API's UserRole values; counts come from /admin/users/summary.
const ROLE_TABS = [
  { key: 'all', label: 'All Users' },
  { key: 'startup', label: 'Founders & Startups' },
  { key: 'mentor', label: 'Mentors' },
  { key: 'investor', label: 'Investors' },
  { key: 'jobseeker', label: 'Job Seekers' },
  { key: 'employer', label: 'Employers' },
];
const PAGE_SIZE = 20;

export default function AdminUsersPage({ initialTab = 'all' }) {
  // Users and organizations are support-level endpoints (Step 15c).
  return (
    <RoleGuard adminLevel="support">
      <AdminUsersView initialTab={initialTab} />
    </RoleGuard>
  );
}

function AdminUsersView({ initialTab }) {
  const { hasPermission } = useAdminAuth();
  const canManage = hasPermission('users.manage');
  const canManageOrgs = hasPermission('orgs.manage');

  const [activeTab, setActiveTab] = useState(initialTab);
  const [statusFilter, setStatusFilter] = useState('all');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [selectedUser, setSelectedUser] = useState(null);
  const [selectedOrg, setSelectedOrg] = useState(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [confirming, setConfirming] = useState(null);
  const isStartupTab = activeTab === 'startup';

  const [page, setPage] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState(null);
  const [summaryError, setSummaryError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);

  // Debounce the search box; the API matches email, name, org name or exact id.
  useEffect(() => {
    const t = setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setOffset(0);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError('');
    const request = isStartupTab
      ? api.admin.organizations.list(
          {
            q: searchQuery || undefined,
            type: 'startup',
            status: statusFilter === 'all' ? undefined : statusFilter,
            limit: PAGE_SIZE,
            offset,
          },
          controller.signal,
        )
      : api.admin.users.list(
          {
            q: searchQuery || undefined,
            role: activeTab === 'all' ? undefined : activeTab,
            status: statusFilter === 'all' ? undefined : statusFilter,
            limit: PAGE_SIZE,
            offset,
          },
          controller.signal,
        );
    request
      .then((result) => setPage(result))
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setError(err?.message || (isStartupTab ? 'Could not load startups.' : 'Could not load users.'));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [activeTab, isStartupTab, statusFilter, searchQuery, offset, reloadKey]);

  useEffect(() => {
    const controller = new AbortController();
    setSummaryError(false);
    api.admin.users
      .summary(controller.signal)
      .then((result) => setSummary(result))
      .catch((err) => {
        if (err?.name !== 'AbortError') setSummaryError(true);
      });
    return () => controller.abort();
  }, [reloadKey]);

  const handleRefresh = useCallback(() => {
    setReloadKey((k) => k + 1);
  }, []);

  const changeTab = (key) => {
    setActiveTab(key);
    setOffset(0);
    setPage(null);
    setSelectedUser(null);
    setSelectedOrg(null);
    setDrawerOpen(false);
  };

  const tabs = ROLE_TABS.map((t) => ({
    ...t,
    count:
      t.key === 'startup'
        ? isStartupTab && !searchQuery && statusFilter === 'all' && page
          ? page.total
          : undefined
        : summary
          ? t.key === 'all'
            ? summary.total_users
            : summary.by_role?.[t.key] ?? 0
          : undefined,
  }));

  const kpi = (value) => (summary ? value : summaryError ? '—' : '…');

  const applyUpdate = (detail) => {
    setPage((prev) =>
      prev ? { ...prev, items: prev.items.map((u) => (u.id === detail.id ? { ...u, ...detail } : u)) } : prev,
    );
    setSelectedUser((prev) => (prev && prev.id === detail.id ? { ...prev, ...detail } : prev));
    setSelectedOrg((prev) => (prev && prev.id === detail.id ? { ...prev, ...detail } : prev));
  };

  const submitSuspension = async ({ reason }) => {
    if (confirming.org) {
      const target = confirming.org;
      const isSuspended = target.status === 'suspended';
      const detail = isSuspended
        ? await api.admin.organizations.restore(target.id, reason)
        : await api.admin.organizations.suspend(target.id, reason);
      applyUpdate(detail);
      setConfirming(null);
      toast(isSuspended ? `${target.name} has been reactivated` : `${target.name} suspended`);
      api.admin.users.summary().then(setSummary).catch(() => setSummaryError(true));
      return;
    }
    const target = confirming.user;
    const isSuspended = target.status === 'suspended';
    const detail = isSuspended
      ? await api.admin.users.restore(target.id, reason)
      : await api.admin.users.suspend(target.id, reason);
    applyUpdate(detail);
    setConfirming(null);
    toast(isSuspended ? `${target.display_name} has been reactivated` : `${target.display_name} suspended`);
    api.admin.users.summary().then(setSummary).catch(() => setSummaryError(true));
  };

  const items = page?.items || [];
  const total = page?.total ?? 0;
  const filtered = Boolean(searchQuery) || statusFilter !== 'all' || activeTab !== 'all';

  return (
    <AdminShell active="Users & Orgs" onRefresh={handleRefresh}>
      <ActionToast />
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6 border-b border-[#E5E1D8] pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">User & Organization Directory</h1>
          <p className="text-xs text-[#4A5568] mt-1 max-w-2xl">
            Cross-role registry of all verified accounts, permissions, entity associations, and security flags.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Btn small secondary icon={RefreshCcw} onClick={handleRefresh} title="Sync user directory" disabled={loading}>
            Sync
          </Btn>
        </div>
      </div>

      {/* KPI Overview */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-6">
        <MetricCard
          label="Total Platform Users"
          value={kpi(fmtCount(summary?.total_users))}
          sub={summary ? `${fmtCount(summary.signups_last_7_days)} signups this week` : 'Deleted accounts not counted'}
          status="live"
        />
        <MetricCard
          label="Active Organizations"
          value={kpi(fmtCount(summary?.active_organizations))}
          sub="Startups, employers & investors"
          status="verified"
        />
        <MetricCard
          label="2FA Adoption Rate"
          value={kpi(`${summary?.two_factor_rate ?? 0}%`)}
          sub="Accounts with two-factor on"
          status="resolved"
        />
        <MetricCard
          label="Suspended Accounts"
          value={kpi(fmtCount(summary?.suspended))}
          sub="Trust & Safety holds"
          status="critical"
        />
      </div>

      {/* Role Tabs */}
      <TabBar active={activeTab} onChange={changeTab} tabs={tabs} />

      {/* Filters Bar */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 border-b border-[#E5E1D8] pb-3 mb-6">
        <div className="flex items-center gap-2">
          <div>
            <label htmlFor="user-status-filter" className="sr-only">Filter by account status</label>
            <select
              id="user-status-filter"
              value={statusFilter}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                setOffset(0);
              }}
              className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-2.5 text-xs text-[#0F1B2D] outline-none"
            >
              <option value="all">All Statuses</option>
              <option value="active">Active</option>
              <option value="pending">Pending</option>
              <option value="suspended">Suspended</option>
              <option value="deactivated">Deactivated</option>
              <option value="deleted">Deleted</option>
            </select>
          </div>
        </div>

        <div>
          <label htmlFor="user-search-input" className="sr-only">
            {isStartupTab ? 'Search startups' : 'Search users'}
          </label>
          <input
            id="user-search-input"
            type="text"
            value={searchInput}
            maxLength={100}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder={isStartupTab ? 'Search startup name, slug, ID…' : 'Search user name, email, ID, organization…'}
            className="h-9 rounded-lg border border-[#E5E1D8] bg-white px-3 text-xs w-64 sm:w-80 outline-none"
          />
        </div>
      </div>

      {/* Directory Table */}
      {error ? (
        <ErrorBlock
          title={isStartupTab ? 'Could not load startups' : 'Could not load users'}
          message={error}
          onRetry={handleRefresh}
        />
      ) : loading && !page ? (
        <LoadingBlock label={isStartupTab ? 'Loading startups' : 'Loading users'} />
      ) : items.length === 0 ? (
        <EmptyBlock
          title={
            filtered
              ? isStartupTab
                ? 'No startups match these filters'
                : 'No users match these filters'
              : isStartupTab
                ? 'No startups yet'
                : 'No user accounts yet'
          }
          hint={
            filtered
              ? 'Try another role tab, status or search term.'
              : isStartupTab
                ? 'Startups appear here as founders create them.'
                : 'Accounts appear here as people sign up.'
          }
        />
      ) : (
        <Card
          title={isStartupTab ? 'Startup Registry' : 'User Registry'}
          titleIcon={isStartupTab ? Building : UserRound}
          padded={false}
        >
          <ResponsiveTable>
            <table className={`w-full text-left text-xs border-collapse ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
              <thead>
                <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                  {(isStartupTab
                    ? ['Startup ID', 'Startup Name', 'Type', 'Members', 'Location', 'Verification', 'Status', 'Created', 'Action']
                    : ['User ID', 'Display Name', 'Active Roles', 'Organization', 'Plan Tier', '2FA', 'Verification', 'Status', 'Last Active', 'Action']
                  ).map((h) => (
                    <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {isStartupTab
                  ? items.map((org) => {
                      const loc = [org.city, org.region].filter(Boolean).join(', ');
                      return (
                        <tr
                          key={org.id}
                          onClick={() => {
                            setSelectedOrg(org);
                            setDrawerOpen(true);
                          }}
                          className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] cursor-pointer transition"
                        >
                          <td className="p-3 font-mono font-medium text-[#0F1B2D] whitespace-nowrap" title={org.id}>
                            {shortId(org.id)}
                          </td>
                          <td className="p-3 font-medium text-[#0F1B2D] whitespace-nowrap">{org.name}</td>
                          <td className="p-3 whitespace-nowrap">
                            <span className="rounded bg-[#FAF8F4] border border-[#E5E1D8] px-1.5 py-0.5 text-[10px] capitalize text-[#4A5568]">
                              {label(org.type)}
                            </span>
                          </td>
                          <td className="p-3 text-[#4A5568] whitespace-nowrap">{fmtCount(org.member_count)}</td>
                          <td className="p-3 text-[#4A5568] whitespace-nowrap">{loc || '—'}</td>
                          <td className="p-3 whitespace-nowrap">
                            <StatChip status={org.verified_at ? 'verified' : 'unverified'} />
                          </td>
                          <td className="p-3 whitespace-nowrap">
                            <StatChip status={org.status} />
                          </td>
                          <td className="p-3 text-[#4A5568] whitespace-nowrap">{fmtDateTime(org.created_at)}</td>
                          <td className="p-3 whitespace-nowrap">
                            <span className="text-xs font-medium text-[#B8955A] hover:underline flex items-center gap-1">
                              Inspect <ChevronRight size={13} />
                            </span>
                          </td>
                        </tr>
                      );
                    })
                  : items.map((u) => (
                      <tr
                        key={u.id}
                        onClick={() => {
                          setSelectedUser(u);
                          setDrawerOpen(true);
                        }}
                        className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4] cursor-pointer transition"
                      >
                        <td className="p-3 font-mono font-medium text-[#0F1B2D] whitespace-nowrap" title={u.id}>{shortId(u.id)}</td>
                        <td className="p-3 font-medium text-[#0F1B2D] whitespace-nowrap">{u.display_name}</td>
                        <td className="p-3 whitespace-nowrap">
                          <div className="flex gap-1">
                            {u.roles.length === 0 && <span className="text-[#A0A7B4]">—</span>}
                            {u.roles.map((r) => (
                              <span key={r} className="rounded bg-[#FAF8F4] border border-[#E5E1D8] px-1.5 py-0.5 text-[10px] capitalize text-[#4A5568]">
                                {roleLabel(r)}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="p-3 text-[#4A5568] whitespace-nowrap">
                          {u.primary_org ? u.primary_org.name : '—'}
                          {u.org_count > 1 && <span className="text-[#A0A7B4]"> +{u.org_count - 1}</span>}
                        </td>
                        <td className="p-3 text-[#A0A7B4] whitespace-nowrap" title={NO_BILLING}>—</td>
                        <td className="p-3 whitespace-nowrap">
                          <span className={`font-mono text-xs ${u.two_factor_enabled ? 'text-emerald-700 font-semibold' : 'text-gray-400'}`}>
                            {u.two_factor_enabled ? 'ON' : 'OFF'}
                          </span>
                        </td>
                        <td className="p-3 whitespace-nowrap">
                          <StatChip status={u.verification} />
                        </td>
                        <td className="p-3 whitespace-nowrap">
                          <StatChip status={u.status} />
                        </td>
                        <td className="p-3 text-[#4A5568] whitespace-nowrap">{fmtDateTime(u.last_active_at)}</td>
                        <td className="p-3 whitespace-nowrap">
                          <span className="text-xs font-medium text-[#B8955A] hover:underline flex items-center gap-1">
                            Inspect <ChevronRight size={13} />
                          </span>
                        </td>
                      </tr>
                    ))}
              </tbody>
            </table>
          </ResponsiveTable>
          <div className="flex items-center justify-between gap-3 border-t border-[#E5E1D8] px-3 py-2.5 text-[11px] text-[#4A5568]">
            <span>
              Showing {fmtCount(offset + 1)}–{fmtCount(offset + items.length)} of {fmtCount(total)}
            </span>
            <div className="flex gap-2">
              <Btn small secondary disabled={loading || offset === 0} onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}>
                Previous
              </Btn>
              <Btn small secondary disabled={loading || offset + items.length >= total} onClick={() => setOffset(offset + PAGE_SIZE)}>
                Next
              </Btn>
            </div>
          </div>
        </Card>
      )}

      {/* Startup Details Drawer */}
      {drawerOpen && isStartupTab && selectedOrg && !confirming && (
        <DetailDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          title={`Startup: ${selectedOrg.name} (${shortId(selectedOrg.id)})`}
        >
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-[#E5E1D8] bg-gradient-to-r from-[#FAF8F4] via-amber-50/40 to-[#FAF8F4] p-3.5 flex items-center justify-between gap-3 shadow-xs">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-[#0F1B2D] text-[#B8955A] flex items-center justify-center shrink-0 shadow-xs">
                  <ExternalLink size={16} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-xs text-[#0F1B2D]">Open Startup Workspace</span>
                    <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold bg-[#B8955A]/15 text-[#8C6D37]">
                      /{shortId(selectedOrg.id)}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#718096] truncate mt-0.5">
                    Founders, team members, verification & organization controls
                  </p>
                </div>
              </div>
              <Link
                href={`/admin/organizations/${selectedOrg.id}`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F1B2D] text-white hover:bg-[#1C2B42] text-xs font-semibold shrink-0 transition shadow-xs group"
                title={`Open /admin/organizations/${selectedOrg.id}`}
              >
                <span>Open Startup</span>
                <ArrowRight size={13} className="text-[#B8955A] group-hover:translate-x-0.5 transition-transform" />
              </Link>
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-xl bg-[#FAF8F4] border border-[#E5E1D8] p-3">
              <div>
                <span className="text-[#A0A7B4] block text-[11px]">Slug</span>
                <span className="font-mono text-xs text-[#0F1B2D]">{selectedOrg.slug}</span>
              </div>
              <div>
                <span className="text-[#A0A7B4] block text-[11px]">Location</span>
                <span className="text-xs text-[#0F1B2D]">
                  {[selectedOrg.city, selectedOrg.region, selectedOrg.country].filter(Boolean).join(', ') || '—'}
                </span>
              </div>
              <div>
                <span className="text-[#A0A7B4] block text-[11px]">Status</span>
                <StatChip status={selectedOrg.status} />
              </div>
              <div>
                <span className="text-[#A0A7B4] block text-[11px]">Members</span>
                <span className="font-semibold text-xs text-[#0F1B2D]">{fmtCount(selectedOrg.member_count)}</span>
              </div>
              <div>
                <span className="text-[#A0A7B4] block text-[11px]">Verification</span>
                <StatChip status={selectedOrg.verified_at ? 'verified' : 'unverified'} />
              </div>
              <div>
                <span className="text-[#A0A7B4] block text-[11px]">Active Plan</span>
                <span className="font-medium text-[#A0A7B4]" title={NO_BILLING}>— ({NO_BILLING})</span>
              </div>
            </div>

            <div>
              <span className="text-[#A0A7B4] block text-[11px] mb-1">Administrative Actions</span>
              <div className="p-3 rounded-xl border border-[#E5E1D8] bg-white space-y-2">
                <OrgActionBlock
                  org={selectedOrg}
                  canManage={canManageOrgs}
                  onToggle={() => setConfirming({ org: selectedOrg })}
                />
              </div>
            </div>

            <div className="pt-2 border-t border-[#E5E1D8] space-y-2">
              <Btn onClick={() => setDrawerOpen(false)} secondary className="w-full">
                Close Drawer
              </Btn>
            </div>
          </div>
        </DetailDrawer>
      )}

      {/* User Details Drawer */}
      {drawerOpen && !isStartupTab && selectedUser && !confirming && (
        <DetailDrawer
          open={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          title={`User: ${selectedUser.display_name} (${shortId(selectedUser.id)})`}
        >
          <div className="space-y-4 text-xs">
            {/* Direct Link to User Detail Workspace */}
            <div className="rounded-xl border border-[#E5E1D8] bg-gradient-to-r from-[#FAF8F4] via-amber-50/40 to-[#FAF8F4] p-3.5 flex items-center justify-between gap-3 shadow-xs">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-[#0F1B2D] text-[#B8955A] flex items-center justify-center shrink-0 shadow-xs">
                  <ExternalLink size={16} />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-xs text-[#0F1B2D]">Open Full User Workspace</span>
                    <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold bg-[#B8955A]/15 text-[#8C6D37]">
                      /{shortId(selectedUser.id)}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#718096] truncate mt-0.5">
                    Sign-in sessions, 2FA status, verification & organization links
                  </p>
                </div>
              </div>
              <Link
                href={`/admin/users/${selectedUser.id}`}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F1B2D] text-white hover:bg-[#1C2B42] text-xs font-semibold shrink-0 transition shadow-xs group"
                title={`Open /admin/users/${selectedUser.id}`}
              >
                <span>Open Profile</span>
                <ArrowRight size={13} className="text-[#B8955A] group-hover:translate-x-0.5 transition-transform" />
              </Link>
            </div>

            <div className="grid grid-cols-2 gap-3 rounded-xl bg-[#FAF8F4] border border-[#E5E1D8] p-3">
              <div>
                <span className="text-[#A0A7B4] block text-[11px]">Primary Organization</span>
                {selectedUser.primary_org ? (
                  <Link
                    href={`/admin/organizations/${selectedUser.primary_org.org_id}`}
                    className="font-semibold text-xs text-[#0F1B2D] hover:underline"
                  >
                    {selectedUser.primary_org.name}
                  </Link>
                ) : (
                  <span className="font-semibold text-xs text-[#0F1B2D]">—</span>
                )}
              </div>
              <div>
                <span className="text-[#A0A7B4] block text-[11px]">Location</span>
                <span className="text-xs text-[#0F1B2D]">{selectedUser.region || '—'}</span>
              </div>
              <div>
                <span className="text-[#A0A7B4] block text-[11px]">Account Status</span>
                <StatChip status={selectedUser.status} />
              </div>
              <div>
                <span className="text-[#A0A7B4] block text-[11px]">Active Plan</span>
                <span className="font-medium text-[#A0A7B4]" title={NO_BILLING}>— ({NO_BILLING})</span>
              </div>
            </div>

            <div>
              <span className="text-[#A0A7B4] block text-[11px] mb-1">Administrative Actions</span>
              <div className="p-3 rounded-xl border border-[#E5E1D8] bg-white space-y-2">
                <UserActionBlock
                  user={selectedUser}
                  canManage={canManage}
                  onToggle={() => setConfirming({ user: selectedUser })}
                />
              </div>
            </div>

            <div className="pt-2 border-t border-[#E5E1D8] space-y-2">
              <Btn onClick={() => setDrawerOpen(false)} secondary className="w-full">
                Close Drawer
              </Btn>
            </div>
          </div>
        </DetailDrawer>
      )}

      {confirming && (() => {
        const target = confirming.org || confirming.user;
        const name = confirming.org ? target.name : target.display_name;
        const isSuspended = target.status === 'suspended';
        const kindLabel = confirming.org ? 'Startup' : 'Account';
        return (
          <ReasonDialog
            title={isSuspended ? `Reactivate ${name}` : `Suspend ${name}`}
            description={
              confirming.org
                ? isSuspended
                  ? 'The startup organization becomes active again.'
                  : 'Suspending this startup blocks organization operations.'
                : isSuspended
                  ? 'The account becomes active again; the user signs in afresh.'
                  : 'Suspension blocks access immediately and ends all sessions.'
            }
            confirmLabel={isSuspended ? `Reactivate ${kindLabel}` : `Suspend ${kindLabel}`}
            destructive={!isSuspended}
            onSubmit={submitSuspension}
            onClose={() => setConfirming(null)}
          />
        );
      })()}
    </AdminShell>
  );
}

/** The suspend / reactivate control for a startup organization. */
function OrgActionBlock({ org, canManage, onToggle }) {
  const isSuspended = org.status === 'suspended';
  return (
    <>
      <p className="text-[#4A5568]">
        Suspending an organization restricts its workspace and listings.
      </p>
      {canManage ? (
        <Btn
          destructive={!isSuspended}
          secondary={isSuspended}
          onClick={onToggle}
          className="w-full"
          icon={isSuspended ? UserCheck : UserX}
        >
          {isSuspended ? 'Reactivate Startup' : 'Suspend Startup'}
        </Btn>
      ) : (
        <p className="text-[11px] text-[#A0A7B4]">Your admin level cannot change organization status.</p>
      )}
    </>
  );
}

/** The suspend / reactivate control, or why it is not offered. */
function UserActionBlock({ user, canManage, onToggle }) {
  if (user.is_admin) {
    return (
      <p className="text-[#4A5568]">
        This is an active admin account. Manage it from{' '}
        <Link href="/admin/staff" className="text-[#B8955A] font-medium hover:underline">Admin Staff</Link>.
      </p>
    );
  }
  if (user.status === 'deleted') {
    return <p className="text-[#4A5568]">This account was deleted; no further actions are available.</p>;
  }
  if (user.status === 'deactivated') {
    return <p className="text-[#4A5568]">The user deactivated this account themselves; it cannot be suspended.</p>;
  }
  const isSuspended = user.status === 'suspended';
  return (
    <>
      <p className="text-[#4A5568]">
        Account suspensions block access immediately and end all sessions.
      </p>
      {canManage ? (
        <Btn
          destructive={!isSuspended}
          secondary={isSuspended}
          onClick={onToggle}
          className="w-full"
          icon={isSuspended ? UserCheck : UserX}
        >
          {isSuspended ? 'Reactivate Account' : 'Suspend Account (Security Hold)'}
        </Btn>
      ) : (
        <p className="text-[11px] text-[#A0A7B4]">Your admin level cannot change account status.</p>
      )}
    </>
  );
}

export { AdminUsersPage };
