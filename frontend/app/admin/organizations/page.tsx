'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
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
  type AdminUserSummary,
} from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { NO_BILLING, fmtCount, fmtDateTime, label, shortId } from '../users/format';
import { AdminOrganizationsSkeletonContent } from './loading';

type OrgTypeFilter = 'all' | 'startup' | 'employer' | 'investor_firm' | 'agency' | 'other';
type OrgStatusFilter = 'all' | 'active' | 'pending' | 'suspended' | 'deactivated' | 'deleted';
type OrgVerifiedFilter = 'all' | 'verified' | 'unverified';

const ORG_TYPE_OPTIONS: Array<{ value: OrgTypeFilter; label: string }> = [
  { value: 'all', label: 'All organizations' },
  { value: 'startup', label: 'Startups' },
  { value: 'employer', label: 'Employers' },
  { value: 'investor_firm', label: 'Investor firms' },
  { value: 'agency', label: 'Agencies' },
];

const PAGE_SIZE = 20;

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

function statusVariant(status: string | null | undefined): 'soft' | 'warn' {
  if (status === 'active' || status === 'verified') return 'soft';
  return 'warn';
}

function AdminOrganizationsView() {
  const adminAuth = useAdminAuth() as unknown as {
    admin?: { name?: string | null; email?: string | null } | null;
    hasPermission?: (perm: string) => boolean;
  } | null;
  const admin = adminAuth?.admin ?? null;
  const canManageOrgs = adminAuth?.hasPermission ? adminAuth.hasPermission('orgs.manage') : false;
  const { toast } = useToast();

  const [typeFilter, setTypeFilter] = useState<OrgTypeFilter>('startup');
  const [statusFilter, setStatusFilter] = useState<OrgStatusFilter>('all');
  const [verifiedFilter, setVerifiedFilter] = useState<OrgVerifiedFilter>('all');
  const [searchInput, setSearchInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [offset, setOffset] = useState(0);

  const [selectedOrg, setSelectedOrg] = useState<AdminOrgListItem | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [confirmingOrg, setConfirmingOrg] = useState<AdminOrgListItem | null>(null);

  const [page, setPage] = useState<AdminOrgPage | null>(null);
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
    api.admin.organizations
      .list(
        {
          q: searchQuery || undefined,
          type: typeFilter === 'all' ? undefined : typeFilter,
          status:
            statusFilter === 'all'
              ? undefined
              : (statusFilter as Exclude<OrgStatusFilter, 'all'>),
          verified:
            verifiedFilter === 'all' ? undefined : verifiedFilter === 'verified',
          limit: PAGE_SIZE,
          offset,
        },
        controller.signal,
      )
      .then((result) => {
        if (!controller.signal.aborted) setPage(result);
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; message?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) {
          setError(e?.message || 'Could not load organizations.');
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [typeFilter, statusFilter, verifiedFilter, searchQuery, offset, reloadKey]);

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
      toast({ title: 'Organizations refreshed' });
    }
  }, [manualSync, loading, error, toast]);

  const handleRefresh = useCallback(() => {
    setManualSync(true);
    setReloadKey((k) => k + 1);
  }, []);

  const resetFilters = () => {
    setTypeFilter('all');
    setStatusFilter('all');
    setVerifiedFilter('all');
    setSearchInput('');
    setSearchQuery('');
    setOffset(0);
  };

  const applyUpdate = (detail: { id: string; status: string; verified_at?: string | null }) => {
    setPage((prev) =>
      prev
        ? {
            ...prev,
            items: prev.items.map((o) => (o.id === detail.id ? { ...o, ...detail } : o)),
          }
        : prev,
    );
    setSelectedOrg((prev) => (prev && prev.id === detail.id ? { ...prev, ...detail } : prev));
  };

  const submitStatusChange = async ({ reason }: { reason: string }) => {
    if (!confirmingOrg) return;
    const isSuspended = confirmingOrg.status === 'suspended';
    const detail = isSuspended
      ? await api.admin.organizations.restore(confirmingOrg.id, reason)
      : await api.admin.organizations.suspend(confirmingOrg.id, reason);
    applyUpdate(detail);
    setConfirmingOrg(null);
    toast({
      title: isSuspended
        ? `${confirmingOrg.name} has been reactivated`
        : `${confirmingOrg.name} suspended`,
    });
    api.admin.users
      .summary()
      .then(setSummary)
      .catch(() => setSummaryError(true));
  };

  const items = page?.items ?? [];
  const total = page?.total ?? 0;
  const filtered =
    Boolean(searchQuery) ||
    statusFilter !== 'all' ||
    verifiedFilter !== 'all' ||
    typeFilter !== 'all';

  return (
    <AppShell role="admin" userName={admin?.name || admin?.email || 'Admin'}>
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Admin', href: '/admin/dashboard' },
            { label: 'Organizations' },
          ]}
          title="Entity & Organization Directory"
          subtitle="Registry of startups, employers, and investor firms with credential verification and status controls."
          actions={
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <Button variant="ghost" loading={loading} onClick={handleRefresh}>
                {!loading && <Icon name="activity" size={16} />}
                <span>{loading ? 'Syncing…' : 'Sync'}</span>
              </Button>
              <Link href="/admin/verifications" className="fm-btn fm-btn--dark">
                <span>Verification queue</span>
                <Icon name="next" size={16} />
              </Link>
            </div>
          }
        />

        {loading && page && <ProgressBar value={65} aria-label="Refreshing organizations" />}

        {/* 4 KPI Stat Cards */}
        <div className="fm-row">
          <StatCard
            className="fm-stat-flex"
            label="Active organizations"
            value={summary ? fmtCount(summary.active_organizations) : summaryError ? null : '…'}
            icon="startupProfile"
            hint="Startups, employers & investors"
          />
          <StatCard
            className="fm-stat-flex"
            label="Total platform users"
            value={summary ? fmtCount(summary.total_users) : summaryError ? null : '…'}
            icon="team"
            hint={
              summary
                ? `${fmtCount(summary.signups_last_7_days)} signups this week`
                : 'Across all roles'
            }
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

        {/* Filters & Search */}
        <Card style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <FilterChips
            ariaLabel="Filter organizations by type"
            value={typeFilter}
            onChange={(val) => {
              setTypeFilter(val as OrgTypeFilter);
              setOffset(0);
            }}
            options={ORG_TYPE_OPTIONS}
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
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
              <label htmlFor="org-status-filter" className="fm-sr-only">
                Filter by organization status
              </label>
              <select
                id="org-status-filter"
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value as OrgStatusFilter);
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

              <label htmlFor="org-verified-filter" className="fm-sr-only">
                Filter by verification state
              </label>
              <select
                id="org-verified-filter"
                value={verifiedFilter}
                onChange={(e) => {
                  setVerifiedFilter(e.target.value as OrgVerifiedFilter);
                  setOffset(0);
                }}
                className="fm-input"
                style={{ width: 'auto', minHeight: 44 }}
              >
                <option value="all">All verification</option>
                <option value="verified">Verified</option>
                <option value="unverified">Unverified</option>
              </select>
            </div>

            <div style={{ flex: '1 1 260px', maxWidth: 380 }}>
              <SearchPill
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                maxLength={100}
                placeholder="Search organization name, slug, ID…"
                aria-label="Search organizations"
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
            <strong>Could not load organizations.</strong> {error}
          </Banner>
        ) : loading && !page ? (
          <Card>
            <SkeletonTable rows={6} />
          </Card>
        ) : items.length === 0 ? (
          <Card>
            <EmptyState
              icon="startupProfile"
              title={filtered ? 'No organizations match these filters' : 'No organizations yet'}
              description={
                filtered
                  ? 'Try another organization type, verification filter, or search term.'
                  : 'Organizations appear here as founders, employers, and investors register.'
              }
              actionLabel={filtered ? 'Reset filters' : 'Open verification queue'}
              onAction={filtered ? resetFilters : undefined}
              actionHref={filtered ? undefined : '/admin/verifications'}
            />
          </Card>
        ) : (
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
              <h2 className="fm-section-title" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <Icon name="startupProfile" size={18} />
                <span>Organization registry</span>
              </h2>
              <Badge variant="soft">{fmtCount(total)} total</Badge>
            </div>

            <style>{`
              .fm-orgs-desktop { display: block; overflow-x: auto; }
              .fm-orgs-mobile { display: none; flex-direction: column; gap: 12px; }
              @media (max-width: 767px) {
                .fm-orgs-desktop { display: none; }
                .fm-orgs-mobile { display: flex; }
              }
            `}</style>

            {/* Desktop Table */}
            <div className="fm-orgs-desktop">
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
                    {[
                      'Entity ID',
                      'Organization Name',
                      'Type',
                      'Members',
                      'Location',
                      'Verification',
                      'Status',
                      'Created',
                      'Action',
                    ].map((h) => (
                      <th
                        key={h}
                        style={{ padding: '10px', color: 'var(--fm-muted)', fontWeight: 600, whiteSpace: 'nowrap' }}
                      >
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {items.map((org) => {
                    const loc = [org.city, org.region].filter(Boolean).join(', ');
                    return (
                      <tr key={org.id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                        <td style={{ padding: '10px', fontSize: 12, color: 'var(--fm-muted)', whiteSpace: 'nowrap' }} title={org.id}>
                          {shortId(org.id)}
                        </td>
                        <td style={{ padding: '10px', fontWeight: 700, whiteSpace: 'nowrap' }}>
                          <Link href={`/admin/organizations/${org.id}`} className="fm-link">
                            {org.name}
                          </Link>
                        </td>
                        <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                          <Badge variant="soft">{label(org.type)}</Badge>
                        </td>
                        <td style={{ padding: '10px', whiteSpace: 'nowrap' }}>
                          {fmtCount(org.member_count)}
                        </td>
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
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked Cards */}
            <div className="fm-orgs-mobile">
              {items.map((org) => {
                const loc = [org.city, org.region].filter(Boolean).join(', ');
                return (
                  <Card key={org.id} style={{ padding: 14 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'flex-start' }}>
                      <div>
                        <Link href={`/admin/organizations/${org.id}`} className="fm-link" style={{ fontWeight: 700, fontSize: 15 }}>
                          {org.name}
                        </Link>
                        <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                          #{shortId(org.id)} · {label(org.type)} · {fmtCount(org.member_count)} members
                          {loc ? ` · ${loc}` : ''}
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
              })}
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
                Showing {fmtCount(offset + 1)}–{fmtCount(offset + items.length)} of {fmtCount(total)}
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
                  disabled={loading || offset + items.length >= total}
                  onClick={() => setOffset(offset + PAGE_SIZE)}
                >
                  Next
                </Button>
              </div>
            </div>
          </Card>
        )}

        {/* Organization Details Drawer */}
        <Drawer
          open={drawerOpen && Boolean(selectedOrg) && !confirmingOrg}
          onOpenChange={setDrawerOpen}
          title={selectedOrg ? `${selectedOrg.name}` : 'Organization details'}
          description={selectedOrg ? `ID ${shortId(selectedOrg.id)} · ${selectedOrg.slug}` : undefined}
          footer={
            <Button variant="ghost" onClick={() => setDrawerOpen(false)}>
              Close
            </Button>
          }
        >
          {selectedOrg && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <Card variant="soft" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>Open organization workspace</div>
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                    Identity, team members, verification &amp; status controls
                  </div>
                </div>
                <Link href={`/admin/organizations/${selectedOrg.id}`} className="fm-btn fm-btn--dark">
                  <span>Open entity</span>
                  <Icon name="next" size={16} />
                </Link>
              </Card>

              <div style={{ display: 'flex', flexDirection: 'column' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid var(--fm-track)' }}>
                  <span style={{ color: 'var(--fm-muted)' }}>Type</span>
                  <Badge variant="soft">{label(selectedOrg.type)}</Badge>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid var(--fm-track)' }}>
                  <span style={{ color: 'var(--fm-muted)' }}>Slug</span>
                  <strong>{selectedOrg.slug}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid var(--fm-track)' }}>
                  <span style={{ color: 'var(--fm-muted)' }}>Location</span>
                  <strong>
                    {[selectedOrg.city, selectedOrg.region, selectedOrg.country].filter(Boolean).join(', ') || '—'}
                  </strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid var(--fm-track)' }}>
                  <span style={{ color: 'var(--fm-muted)' }}>Status</span>
                  <Badge variant={statusVariant(selectedOrg.status)}>{label(selectedOrg.status)}</Badge>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid var(--fm-track)' }}>
                  <span style={{ color: 'var(--fm-muted)' }}>Members</span>
                  <strong>{fmtCount(selectedOrg.member_count)}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0', borderBottom: '1px solid var(--fm-track)' }}>
                  <span style={{ color: 'var(--fm-muted)' }}>Verification</span>
                  <Badge variant={selectedOrg.verified_at ? 'soft' : 'warn'}>
                    {selectedOrg.verified_at ? 'Verified' : 'Unverified'}
                  </Badge>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', padding: '10px 0' }}>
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
                    onClick={() => setConfirmingOrg(selectedOrg)}
                    style={{ width: '100%' }}
                  >
                    <Icon name={selectedOrg.status === 'suspended' ? 'candidates' : 'moderation'} size={16} />
                    <span>
                      {selectedOrg.status === 'suspended'
                        ? 'Reactivate organization'
                        : 'Suspend organization'}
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

        {/* Confirmation Reason Drawer */}
        <ReasonDrawer
          open={Boolean(confirmingOrg)}
          title={
            confirmingOrg
              ? confirmingOrg.status === 'suspended'
                ? `Reactivate ${confirmingOrg.name}`
                : `Suspend ${confirmingOrg.name}`
              : ''
          }
          description={
            confirmingOrg?.status === 'suspended'
              ? 'The organization becomes active again.'
              : 'Suspending this organization restricts workspace operations and listings.'
          }
          confirmLabel={
            confirmingOrg?.status === 'suspended'
              ? 'Reactivate organization'
              : 'Suspend organization'
          }
          destructive={confirmingOrg?.status !== 'suspended'}
          onSubmit={submitStatusChange}
          onClose={() => setConfirmingOrg(null)}
        />
      </div>
    </AppShell>
  );
}

export default function AdminOrganizationsPage() {
  return (
    <AdminRoleGuard adminLevel="support">
      <ToastProvider>
        <Suspense
          fallback={
            <AppShell role="admin">
              <AdminOrganizationsSkeletonContent />
            </AppShell>
          }
        >
          <AdminOrganizationsView />
        </Suspense>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
