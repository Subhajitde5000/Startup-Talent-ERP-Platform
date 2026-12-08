'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  Drawer,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  ProgressBar,
  SearchPill,
  SkeletonTable,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { ReasonDrawer } from '@/components/ui/ReasonDrawer';
import RoleGuard from '@/components/role-guard';
import {
  api,
  type AdminOrgListItem,
  type AdminOrgPage,
  type AdminUserListItem,
  type AdminUserPage,
  type AdminUserSummary,
} from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { NO_BILLING, fmtCount, fmtDateTime, label, roleLabel, shortId } from './format';
import { AdminUsersSkeletonContent } from './loading';

const ROLE_TABS = [
  { key: 'all', label: 'All Users' },
  { key: 'startup', label: 'Founders & Startups' },
  { key: 'mentor', label: 'Mentors' },
  { key: 'investor', label: 'Investors' },
  { key: 'jobseeker', label: 'Job Seekers' },
  { key: 'employer', label: 'Employers' },
] as const;

const PAGE_SIZE = 20;
type UserStatusFilter = 'all' | 'active' | 'pending' | 'suspended' | 'deactivated' | 'deleted';
type UserRoleParam = 'admin' | 'startup' | 'mentor' | 'investor' | 'jobseeker' | 'employer';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

function statusVariant(status: string | null | undefined): 'soft' | 'warn' {
  if (status === 'active' || status === 'verified') return 'soft';
  return 'warn';
}

function AdminUsersView({ initialTab = 'all' }: { initialTab?: string }) {
  const adminAuth = useAdminAuth() as unknown as {
    admin?: { name?: string | null; email?: string | null } | null;
    hasPermission?: (perm: string) => boolean;
  } | null;
  const admin = adminAuth?.admin ?? null;
  const canManage = adminAuth?.hasPermission ? adminAuth.hasPermission('users.manage') : false;
  const canManageOrgs = adminAuth?.hasPermission ? adminAuth.hasPermission('orgs.manage') : false;
  const { toast } = useToast();

  const [activeTab, setActiveTab] = useState(initialTab);
  const [statusFilter, setStatusFilter] = useState<UserStatusFilter>('all');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [selectedUser, setSelectedUser] = useState<AdminUserListItem | null>(null);
  const [selectedOrg, setSelectedOrg] = useState<AdminOrgListItem | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [confirming, setConfirming] = useState<{
    org?: AdminOrgListItem;
    user?: AdminUserListItem;
  } | null>(null);
  const isStartupTab = activeTab === 'startup';

  const [page, setPage] = useState<AdminUserPage | AdminOrgPage | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [summary, setSummary] = useState<AdminUserSummary | null>(null);
  const [summaryError, setSummaryError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [manualSync, setManualSync] = useState(false);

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
            status:
              statusFilter === 'all'
                ? undefined
                : (statusFilter as Exclude<UserStatusFilter, 'all'>),
            limit: PAGE_SIZE,
            offset,
          },
          controller.signal,
        )
      : api.admin.users.list(
          {
            q: searchQuery || undefined,
            role: activeTab === 'all' ? undefined : (activeTab as UserRoleParam),
            status:
              statusFilter === 'all'
                ? undefined
                : (statusFilter as Exclude<UserStatusFilter, 'all'>),
            limit: PAGE_SIZE,
            offset,
          },
          controller.signal,
        );
    request
      .then((result) => {
        if (!controller.signal.aborted) {
          setPage(result);
        }
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; message?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) {
          setError(
            e?.message || (isStartupTab ? 'Could not load startups.' : 'Could not load users.'),
          );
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
      .then((result) => {
        if (!controller.signal.aborted) setSummary(result);
      })
      .catch((err: unknown) => {
        const e = err as { name?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) setSummaryError(true);
      });
    return () => controller.abort();
  }, [reloadKey]);

  useEffect(() => {
    if (!manualSync || loading) return;
    setManualSync(false);
    if (!error) {
      toast({ title: 'Directory refreshed' });
    }
  }, [manualSync, loading, error, toast]);

  const handleRefresh = useCallback(() => {
    setManualSync(true);
    setReloadKey((k) => k + 1);
  }, []);

  const changeTab = (key: string) => {
    setActiveTab(key);
    setOffset(0);
    setPage(null);
    setSelectedUser(null);
    setSelectedOrg(null);
    setDrawerOpen(false);
  };

  const resetFilters = () => {
    setActiveTab('all');
    setStatusFilter('all');
    setSearchInput('');
    setSearchQuery('');
    setOffset(0);
  };

  const roleOptions = useMemo(
    () =>
      ROLE_TABS.map((t) => ({
        value: t.key,
        label: t.label,
        count:
          t.key === 'startup'
            ? isStartupTab && !searchQuery && statusFilter === 'all' && page
              ? page.total
              : undefined
            : summary
              ? t.key === 'all'
                ? summary.total_users
                : (summary.by_role as Record<string, number> | undefined)?.[t.key] ?? 0
              : undefined,
      })),
    [isStartupTab, searchQuery, statusFilter, page, summary],
  );

  const applyUpdate = (detail: { id: string; status: string }) => {
    setPage((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        items: prev.items.map((u) => (u.id === detail.id ? { ...u, ...detail } : u)),
      } as AdminUserPage | AdminOrgPage;
    });
    setSelectedUser((prev) =>
      prev && prev.id === detail.id ? ({ ...prev, ...detail } as AdminUserListItem) : prev,
    );
    setSelectedOrg((prev) =>
      prev && prev.id === detail.id ? ({ ...prev, ...detail } as AdminOrgListItem) : prev,
    );
  };

  const submitSuspension = async ({ reason }: { reason: string }) => {
    if (!confirming) return;
    if (confirming.org) {
      const target = confirming.org;
      const isSuspended = target.status === 'suspended';
      const detail = isSuspended
        ? await api.admin.organizations.restore(target.id, reason)
        : await api.admin.organizations.suspend(target.id, reason);
      applyUpdate(detail);
      setConfirming(null);
      toast({
        title: isSuspended ? `${target.name} has been reactivated` : `${target.name} suspended`,
      });
      api.admin.users
        .summary()
        .then(setSummary)
        .catch(() => setSummaryError(true));
      return;
    }
    if (confirming.user) {
      const target = confirming.user;
      const isSuspended = target.status === 'suspended';
      const detail = isSuspended
        ? await api.admin.users.restore(target.id, reason)
        : await api.admin.users.suspend(target.id, reason);
      applyUpdate(detail);
      setConfirming(null);
      toast({
        title: isSuspended
          ? `${target.display_name} has been reactivated`
          : `${target.display_name} suspended`,
      });
      api.admin.users
        .summary()
        .then(setSummary)
        .catch(() => setSummaryError(true));
    }
  };

  const userItems = !isStartupTab ? ((page?.items ?? []) as AdminUserListItem[]) : [];
  const orgItems = isStartupTab ? ((page?.items ?? []) as AdminOrgListItem[]) : [];
  const itemsLength = isStartupTab ? orgItems.length : userItems.length;
  const total = page?.total ?? 0;
  const filtered = Boolean(searchQuery) || statusFilter !== 'all' || activeTab !== 'all';

  const confirmTarget = confirming?.org || confirming?.user;
  const confirmName = confirming?.org
    ? confirming.org.name
    : confirming?.user
      ? confirming.user.display_name
      : '';
  const confirmIsSuspended = confirmTarget?.status === 'suspended';
  const confirmKindLabel = confirming?.org ? 'Startup' : 'Account';

  return (
    <AppShell role="admin" userName={admin?.name || admin?.email || 'Admin'}>
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[{ label: 'Admin', href: '/admin/dashboard' }, { label: 'Users & Orgs' }]}
          title="User & Organization Directory"
          subtitle="Cross-role registry of verified accounts, permissions, entity associations, and security flags."
          actions={
            <Button variant="ghost" loading={loading} onClick={handleRefresh}>
              {!loading && <Icon name="activity" size={16} />}
              <span>{loading ? 'Syncing…' : 'Sync'}</span>
            </Button>
          }
        />

        {loading && page && <ProgressBar value={65} aria-label="Refreshing directory" />}

        {/* 4 KPI Stat Cards */}
        <div className="fm-row">
          <StatCard
            className="fm-stat-flex"
            label="Total platform users"
            value={summary ? fmtCount(summary.total_users) : summaryError ? null : '…'}
            icon="team"
            hint={
              summary
                ? `${fmtCount(summary.signups_last_7_days)} signups this week`
                : 'Deleted accounts not counted'
            }
          />
          <StatCard
            className="fm-stat-flex"
            label="Active organizations"
            value={summary ? fmtCount(summary.active_organizations) : summaryError ? null : '…'}
            icon="startupProfile"
            hint="Startups, employers & investors"
          />
          <StatCard
            className="fm-stat-flex"
            label="2FA adoption rate"
            value={summary ? `${summary.two_factor_rate ?? 0}%` : summaryError ? null : '…'}
            icon="trust"
            hint="Accounts with two-factor on"
          />
          <StatCard
            className="fm-stat-flex"
            label="Suspended accounts"
            value={summary ? fmtCount(summary.suspended) : summaryError ? null : '…'}
            icon="moderation"
            hint="Trust & Safety holds"
          />
        </div>

        {/* Role Chips, Status Filter & Search */}
        <Card style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <FilterChips
            ariaLabel="Filter directory by role"
            value={activeTab}
            onChange={changeTab}
            options={roleOptions}
          />

          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
              paddingTop: 10,
              borderTop: '1px solid var(--fm-track)',
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <label htmlFor="user-status-filter" className="fm-sr-only">
                Filter by account status
              </label>
              <select
                id="user-status-filter"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as UserStatusFilter);
                  setOffset(0);
                }}
                className="fm-input"
                style={{ width: 'auto', minHeight: 44 }}
              >
                <option value="all">All statuses</option>
                <option value="active">Active</option>
                <option value="pending">Pending</option>
                <option value="suspended">Suspended</option>
                <option value="deactivated">Deactivated</option>
                <option value="deleted">Deleted</option>
              </select>
            </div>

            <div style={{ flex: '1 1 260px', maxWidth: 380 }}>
              <SearchPill
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                maxLength={100}
                placeholder={
                  isStartupTab
                    ? 'Search startup name, slug, ID…'
                    : 'Search name, email, ID, organization…'
                }
                aria-label={isStartupTab ? 'Search startups' : 'Search users'}
              />
            </div>
          </div>
        </Card>

        {/* Directory Content */}
        {error ? (
          <Banner
            action={
              <Button variant="sm" onClick={handleRefresh}>
                Retry
              </Button>
            }
          >
            <strong>{isStartupTab ? 'Could not load startups.' : 'Could not load users.'}</strong>{' '}
            {error}
          </Banner>
        ) : loading && !page ? (
          <Card>
            <SkeletonTable rows={6} />
          </Card>
        ) : itemsLength === 0 ? (
          <Card>
            <EmptyState
              icon={isStartupTab ? 'startupProfile' : 'users'}
              title={
                filtered
                  ? isStartupTab
                    ? 'No startups match these filters'
                    : 'No users match these filters'
                  : isStartupTab
                    ? 'No startups yet'
                    : 'No user accounts yet'
              }
              description={
                filtered
                  ? 'Try another role filter, status, or search term.'
                  : isStartupTab
                    ? 'Startups appear here as founders create them.'
                    : 'Accounts appear here as people sign up.'
              }
              actionLabel={filtered ? 'Reset filters' : 'Open verification queues'}
              onAction={filtered ? resetFilters : undefined}
              actionHref={filtered ? undefined : '/admin/verifications'}
            />
          </Card>
        ) : (
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
              <h2 className="fm-section-title" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Icon name={isStartupTab ? 'startupProfile' : 'users'} size={18} />
                <span>{isStartupTab ? 'Startup registry' : 'User registry'}</span>
              </h2>
              <Badge variant="soft">{fmtCount(total)} total</Badge>
            </div>

            <style>{`
              .fm-users-desktop { display: block; overflow-x: auto; }
              .fm-users-mobile { display: none; flex-direction: column; gap: 12px; }
              @media (max-width: 767px) {
                .fm-users-desktop { display: none; }
                .fm-users-mobile { display: flex; }
              }
            `}</style>

            {/* Desktop Table (10px row padding, 1px dividers, no zebra stripes) */}
            <div className="fm-users-desktop">
              <table
                style={{
                  width: '100%',
                  borderCollapse: 'collapse',
                  textAlign: 'left',
                  fontSize: 13,
                  opacity: loading ? 0.65 : 1,
                }}
                aria-busy={loading}
              >
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--fm-border)' }}>
                    {(isStartupTab
                      ? ['Startup ID', 'Startup Name', 'Type', 'Members', 'Location', 'Verification', 'Status', 'Created', 'Action']
                      : ['User ID', 'Display Name', 'Active Roles', 'Organization', 'Plan Tier', '2FA', 'Verification', 'Status', 'Last Active', 'Action']
                    ).map((h) => (
                      <th
                        key={h}
                        style={{ padding: '10px 10px', color: 'var(--fm-muted)', fontWeight: 600, whiteSpace: 'nowrap' }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {isStartupTab
                    ? orgItems.map((org) => {
                        const loc = [org.city, org.region].filter(Boolean).join(', ');
                        return (
                          <tr
                            key={org.id}
                            style={{ borderBottom: '1px solid var(--fm-track)' }}
                          >
                            <td style={{ padding: '10px', fontSize: 12, color: 'var(--fm-muted)', whiteSpace: 'nowrap' }} title={org.id}>
                              {shortId(org.id)}
                            </td>
                            <td style={{ padding: '10px', fontWeight: 700, whiteSpace: 'nowrap' }}>
                              {org.name}
                            </td>
                            <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                              <Badge variant="soft">{label(org.type)}</Badge>
                            </td>
                            <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>{fmtCount(org.member_count)}</td>
                            <td style={{ padding: '10px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                              {loc || '—'}
                            </td>
                            <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                              <Badge variant={org.verified_at ? 'soft' : 'warn'}>
                                {org.verified_at ? 'Verified' : 'Unverified'}
                              </Badge>
                            </td>
                            <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                              <Badge variant={statusVariant(org.status)}>{label(org.status)}</Badge>
                            </td>
                            <td style={{ padding: '10px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                              {fmtDateTime(org.created_at)}
                            </td>
                            <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                              <Button
                                variant="sm"
                                onClick={() => {
                                  setSelectedOrg(org);
                                  setDrawerOpen(true);
                                }}
                              >
                                Inspect
                              </Button>
                            </td>
                          </tr>
                        );
                      })
                    : userItems.map((u) => (
                        <tr
                          key={u.id}
                          style={{ borderBottom: '1px solid var(--fm-track)' }}
                        >
                          <td style={{ padding: '10px', fontSize: 12, color: 'var(--fm-muted)', whiteSpace: 'nowrap' }} title={u.id}>
                            {shortId(u.id)}
                          </td>
                          <td style={{ padding: '10px', fontWeight: 700, whiteSpace: 'nowrap' }}>
                            {u.display_name}
                          </td>
                          <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                              {u.roles.length === 0 ? (
                                <span style={{ color: 'var(--fm-faint)' }}>—</span>
                              ) : (
                                u.roles.map((r) => (
                                  <Badge key={r} variant="soft">
                                    {roleLabel(r)}
                                  </Badge>
                                ))
                              )}
                            </div>
                          </td>
                          <td style={{ padding: '10px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                            {u.primary_org ? u.primary_org.name : '—'}
                            {u.org_count > 1 && <span> +{u.org_count - 1}</span>}
                          </td>
                          <td style={{ padding: '10px', color: 'var(--fm-faint)', whiteSpace: 'nowrap' }} title={NO_BILLING}>
                            —
                          </td>
                          <td style={{ padding: '10px', fontWeight: 700, whiteSpace: 'nowrap', color: u.two_factor_enabled ? 'var(--fm-green)' : 'var(--fm-faint)' }}>
                            {u.two_factor_enabled ? 'ON' : 'OFF'}
                          </td>
                          <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                            <Badge variant={statusVariant(u.verification)}>{label(u.verification)}</Badge>
                          </td>
                          <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                            <Badge variant={statusVariant(u.status)}>{label(u.status)}</Badge>
                          </td>
                          <td style={{ padding: '10px', color: 'var(--fm-muted)', whiteSpace: 'nowrap' }}>
                            {fmtDateTime(u.last_active_at)}
                          </td>
                          <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                            <Button
                              variant="sm"
                              onClick={() => {
                                setSelectedUser(u);
                                setDrawerOpen(true);
                              }}
                            >
                              Inspect
                            </Button>
                          </td>
                        </tr>
                      ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked Cards (< 768px) */}
            <div className="fm-users-mobile">
              {isStartupTab
                ? orgItems.map((org) => {
                    const loc = [org.city, org.region].filter(Boolean).join(', ');
                    return (
                      <Card key={org.id} style={{ padding: 14 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'flex-start' }}>
                          <div>
                            <div style={{ fontWeight: 700, fontSize: 15 }}>{org.name}</div>
                            <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                              #{shortId(org.id)} · {fmtCount(org.member_count)} members{loc ? ` · ${loc}` : ''}
                            </div>
                          </div>
                          <Badge variant={statusVariant(org.status)}>{label(org.status)}</Badge>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 12 }}>
                          <Badge variant={org.verified_at ? 'soft' : 'warn'}>
                            {org.verified_at ? 'Verified' : 'Unverified'}
                          </Badge>
                          <Button
                            variant="sm"
                            onClick={() => {
                              setSelectedOrg(org);
                              setDrawerOpen(true);
                            }}
                          >
                            Inspect
                          </Button>
                        </div>
                      </Card>
                    );
                  })
                : userItems.map((u) => (
                    <Card key={u.id} style={{ padding: 14 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'flex-start' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                          <Avatar name={u.display_name} size={36} />
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 700, fontSize: 15 }}>{u.display_name}</div>
                            <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                              #{shortId(u.id)} · {u.primary_org ? u.primary_org.name : 'No org'}
                            </div>
                          </div>
                        </div>
                        <Badge variant={statusVariant(u.status)}>{label(u.status)}</Badge>
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                        {u.roles.map((r) => (
                          <Badge key={r} variant="soft">
                            {roleLabel(r)}
                          </Badge>
                        ))}
                        <Badge variant={statusVariant(u.verification)}>{label(u.verification)}</Badge>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 12 }}>
                        <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                          2FA: {u.two_factor_enabled ? 'ON' : 'OFF'}
                        </span>
                        <Button
                          variant="sm"
                          onClick={() => {
                            setSelectedUser(u);
                            setDrawerOpen(true);
                          }}
                        >
                          Inspect
                        </Button>
                      </div>
                    </Card>
                  ))}
            </div>

            {/* Pagination Footer */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                flexWrap: 'wrap',
                marginTop: 16,
                paddingTop: 12,
                borderTop: '1px solid var(--fm-track)',
                fontSize: 13,
                color: 'var(--fm-muted)',
              }}
            >
              <span>
                Showing {fmtCount(offset + 1)}–{fmtCount(offset + itemsLength)} of {fmtCount(total)}
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <Button
                  variant="sm"
                  disabled={loading || offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                >
                  Previous
                </Button>
                <Button
                  variant="sm"
                  disabled={loading || offset + itemsLength >= total}
                  onClick={() => setOffset(offset + PAGE_SIZE)}
                >
                  Next
                </Button>
              </div>
            </div>
          </Card>
        )}

        {/* Startup Details Drawer */}
        <Drawer
          open={drawerOpen && isStartupTab && Boolean(selectedOrg) && !confirming}
          onOpenChange={setDrawerOpen}
          title={selectedOrg ? `Startup: ${selectedOrg.name}` : 'Startup details'}
          description={selectedOrg ? `ID ${shortId(selectedOrg.id)} · ${selectedOrg.slug}` : undefined}
          footer={
            <Button variant="ghost" onClick={() => setDrawerOpen(false)} style={{ color: 'var(--fm-ink)' }}>
              <Icon name="close" size={16} />
              Close
            </Button>
          }
        >
          {selectedOrg && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <Card variant="soft" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>Open startup workspace</div>
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                    Founders, team members, verification &amp; organization controls
                  </div>
                </div>
                <Link
                  href={`/admin/organizations/${selectedOrg.id}`}
                  className="fm-btn fm-btn--dark"
                  style={{ color: 'var(--fm-cream)' }}
                >
                  <span>Open startup</span>
                  <Icon name="startupProfile" size={16} />
                </Link>
              </Card>

              <div className="fm-list">
                <div className="fm-list__row" style={{ padding: '10px 0' }}>
                  <span style={{ color: 'var(--fm-muted)' }}>Slug</span>
                  <strong>{selectedOrg.slug}</strong>
                </div>
                <div className="fm-list__row" style={{ padding: '10px 0' }}>
                  <span style={{ color: 'var(--fm-muted)' }}>Location</span>
                  <strong>
                    {[selectedOrg.city, selectedOrg.region, selectedOrg.country].filter(Boolean).join(', ') || '—'}
                  </strong>
                </div>
                <div className="fm-list__row" style={{ padding: '10px 0' }}>
                  <span style={{ color: 'var(--fm-muted)' }}>Status</span>
                  <Badge variant={statusVariant(selectedOrg.status)}>{label(selectedOrg.status)}</Badge>
                </div>
                <div className="fm-list__row" style={{ padding: '10px 0' }}>
                  <span style={{ color: 'var(--fm-muted)' }}>Members</span>
                  <strong>{fmtCount(selectedOrg.member_count)}</strong>
                </div>
                <div className="fm-list__row" style={{ padding: '10px 0' }}>
                  <span style={{ color: 'var(--fm-muted)' }}>Verification</span>
                  <Badge variant={selectedOrg.verified_at ? 'soft' : 'warn'}>
                    {selectedOrg.verified_at ? 'Verified' : 'Unverified'}
                  </Badge>
                </div>
                <div className="fm-list__row" style={{ padding: '10px 0' }}>
                  <span style={{ color: 'var(--fm-muted)' }}>Active plan</span>
                  <span style={{ color: 'var(--fm-muted)' }}>— ({NO_BILLING})</span>
                </div>
              </div>

              <Card>
                <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 6 }}>Administrative actions</div>
                <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--fm-muted)' }}>
                  Suspending an organization restricts its workspace and listings.
                </p>
                {canManageOrgs ? (
                  <Button
                    variant={selectedOrg.status === 'suspended' ? 'primary' : 'dark'}
                    onClick={() => setConfirming({ org: selectedOrg })}
                    style={{
                      width: '100%',
                      color: selectedOrg.status === 'suspended' ? '#fff' : 'var(--fm-cream)',
                    }}
                  >
                    <Icon name={selectedOrg.status === 'suspended' ? 'candidates' : 'moderation'} size={16} />
                    <span>
                      {selectedOrg.status === 'suspended' ? 'Reactivate startup' : 'Suspend startup'}
                    </span>
                  </Button>
                ) : (
                  <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)' }}>
                    Your admin level cannot change organization status.
                  </p>
                )}
              </Card>
            </div>
          )}
        </Drawer>

        {/* User Details Drawer */}
        <Drawer
          open={drawerOpen && !isStartupTab && Boolean(selectedUser) && !confirming}
          onOpenChange={setDrawerOpen}
          title={selectedUser ? `User: ${selectedUser.display_name}` : 'User details'}
          description={selectedUser ? `ID ${shortId(selectedUser.id)}` : undefined}
          footer={
            <Button variant="ghost" onClick={() => setDrawerOpen(false)} style={{ color: 'var(--fm-ink)' }}>
              <Icon name="close" size={16} />
              Close
            </Button>
          }
        >
          {selectedUser && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <Card variant="soft" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>Open full user workspace</div>
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                    Sign-in sessions, 2FA status, verification &amp; organization links
                  </div>
                </div>
                <Link
                  href={`/admin/users/${selectedUser.id}`}
                  className="fm-btn fm-btn--dark"
                  style={{ color: 'var(--fm-cream)' }}
                >
                  <span>Open profile</span>
                  <Icon name="openElsewhere" size={16} />
                </Link>
              </Card>

              <div className="fm-list">
                <div className="fm-list__row" style={{ padding: '10px 0' }}>
                  <span style={{ color: 'var(--fm-muted)' }}>Primary organization</span>
                  {selectedUser.primary_org ? (
                    <Link href={`/admin/organizations/${selectedUser.primary_org.org_id}`} className="fm-link">
                      {selectedUser.primary_org.name}
                    </Link>
                  ) : (
                    <strong>—</strong>
                  )}
                </div>
                <div className="fm-list__row" style={{ padding: '10px 0' }}>
                  <span style={{ color: 'var(--fm-muted)' }}>Location</span>
                  <strong>{selectedUser.region || '—'}</strong>
                </div>
                <div className="fm-list__row" style={{ padding: '10px 0' }}>
                  <span style={{ color: 'var(--fm-muted)' }}>Account status</span>
                  <Badge variant={statusVariant(selectedUser.status)}>{label(selectedUser.status)}</Badge>
                </div>
                <div className="fm-list__row" style={{ padding: '10px 0' }}>
                  <span style={{ color: 'var(--fm-muted)' }}>Active plan</span>
                  <span style={{ color: 'var(--fm-muted)' }}>— ({NO_BILLING})</span>
                </div>
              </div>

              <Card>
                <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 6 }}>Administrative actions</div>
                {selectedUser.is_admin ? (
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                    This is an active admin account. Manage it from{' '}
                    <Link href="/admin/staff" className="fm-link">
                      Admin Staff
                    </Link>
                    .
                  </p>
                ) : selectedUser.status === 'deleted' ? (
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                    This account was deleted; no further actions are available.
                  </p>
                ) : selectedUser.status === 'deactivated' ? (
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                    The user deactivated this account themselves; it cannot be suspended.
                  </p>
                ) : (
                  <>
                    <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--fm-muted)' }}>
                      Account suspensions block access immediately and end all sessions.
                    </p>
                    {canManage ? (
                      <Button
                        variant={selectedUser.status === 'suspended' ? 'primary' : 'dark'}
                        onClick={() => setConfirming({ user: selectedUser })}
                        style={{ width: '100%' }}
                      >
                        <Icon name={selectedUser.status === 'suspended' ? 'candidates' : 'moderation'} size={16} />
                        <span>
                          {selectedUser.status === 'suspended'
                            ? 'Reactivate account'
                            : 'Suspend account (security hold)'}
                        </span>
                      </Button>
                    ) : (
                      <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)' }}>
                        Your admin level cannot change account status.
                      </p>
                    )}
                  </>
                )}
              </Card>
            </div>
          )}
        </Drawer>

        {/* Confirmation Reason Drawer */}
        <ReasonDrawer
          open={Boolean(confirming)}
          title={
            confirming
              ? confirmIsSuspended
                ? `Reactivate ${confirmName}`
                : `Suspend ${confirmName}`
              : ''
          }
          description={
            confirming?.org
              ? confirmIsSuspended
                ? 'The startup organization becomes active again.'
                : 'Suspending this startup blocks organization operations.'
              : confirmIsSuspended
                ? 'The account becomes active again; the user signs in afresh.'
                : 'Suspension blocks access immediately and ends all sessions.'
          }
          confirmLabel={
            confirmIsSuspended ? `Reactivate ${confirmKindLabel}` : `Suspend ${confirmKindLabel}`
          }
          destructive={!confirmIsSuspended}
          onSubmit={submitSuspension}
          onClose={() => setConfirming(null)}
        />
      </div>
    </AppShell>
  );
}

export default function AdminUsersPage() {
  return (
    <AdminRoleGuard adminLevel="support">
      <ToastProvider>
        <Suspense
          fallback={
            <AppShell role="admin">
              <AdminUsersSkeletonContent />
            </AppShell>
          }
        >
          <AdminUsersView />
        </Suspense>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
