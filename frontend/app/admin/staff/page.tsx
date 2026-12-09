'use client';

import React, { Suspense, useMemo, useState } from 'react';
import Link from 'next/link';
import RoleGuard from '@/components/role-guard';
import { useAdminAuth } from '@/lib/auth-context';
import {
  AppShell,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  StatCard,
} from '@/components/ui/index';
import { AdminStaffSkeletonContent } from './loading';

interface AdminPermission {
  key: string;
  label: string;
}

interface AdminIdentity {
  id?: string;
  display_name?: string;
  email?: string;
  department?: string | null;
  level?: string | null;
  mfa?: {
    totp_enabled?: boolean;
    recovery_codes_remaining?: number;
  } | null;
  permissions?: AdminPermission[];
}

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

function SectionHead({
  title,
  subtitle,
  action,
}: {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}) {
  return (
    <div
      style={{
        display: 'flex',
        flexWrap: 'wrap',
        alignItems: 'flex-start',
        justifyContent: 'space-between',
        gap: 12,
        marginBottom: 14,
      }}
    >
      <div>
        <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--text-primary)' }}>{title}</h2>
        {subtitle && (
          <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--text-muted)' }}>{subtitle}</p>
        )}
      </div>
      {action}
    </div>
  );
}

function AdminStaffContent() {
  const { admin } = useAdminAuth() as unknown as { admin: AdminIdentity | null };
  const [query, setQuery] = useState('');

  const permissions = useMemo(() => admin?.permissions ?? [], [admin]);

  const filteredPermissions = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return permissions;
    return permissions.filter(
      (p) => p.label.toLowerCase().includes(q) || p.key.toLowerCase().includes(q)
    );
  }, [permissions, query]);

  if (!admin) {
    return (
      <AppShell role="admin">
        <AdminStaffSkeletonContent />
      </AppShell>
    );
  }

  const mfaEnabled = Boolean(admin.mfa?.totp_enabled);
  const recoveryCodes = admin.mfa?.recovery_codes_remaining ?? 0;

  return (
    <AppShell role="admin">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Admin', href: '/admin' },
            { label: 'Settings', href: '/admin/settings' },
            { label: 'Staff & RBAC' },
          ]}
          title="Admin Staff & Role-Based Access Control"
          subtitle="Active operator privileges, assigned permission scopes, and elevation audit status."
          actions={
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Link href="/admin/audit">
                <Button variant="light">Audit Trail</Button>
              </Link>
              <Link href="/admin/settings">
                <Button variant="dark">Security &amp; Settings</Button>
              </Link>
            </div>
          }
        />

        {/* KPI Summary */}
        <div className="fm-row">
          <div className="fm-col-4">
            <StatCard
              label="Assigned Privileges"
              value={permissions.length}
              icon="trust"
              hint="Active RBAC scopes"
            />
          </div>
          <div className="fm-col-4">
            <StatCard
              label="Assigned Team"
              value={admin.department || 'Operations'}
              icon="team"
              hint={admin.level ? `Level: ${admin.level}` : 'Operator session'}
            />
          </div>
          <div className="fm-col-4">
            <StatCard
              label="MFA Status"
              value={mfaEnabled ? 'TOTP Verified' : 'Pending'}
              icon="moderation"
              hint={mfaEnabled ? `${recoveryCodes} recovery codes left` : 'Setup required'}
            />
          </div>
        </div>

        {/* Operator Identity Summary */}
        <Card>
          <SectionHead
            title="Operator Identity & Access Scope"
            subtitle="Authenticated administrator profile from /admin/me"
            action={
              <Badge variant={mfaEnabled ? 'soft' : 'warn'}>
                {mfaEnabled ? 'MFA Verified' : 'MFA Pending'}
              </Badge>
            }
          />
          <div className="fm-row">
            <div className="fm-col-4">
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: 12,
                  background: 'var(--bg-muted)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>Full Name</div>
                <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--text-primary)' }}>
                  {admin.display_name || '—'}
                </div>
              </div>
            </div>
            <div className="fm-col-4">
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: 12,
                  background: 'var(--bg-muted)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>Email</div>
                <div
                  style={{
                    fontSize: 13,
                    fontWeight: 600,
                    color: 'var(--text-primary)',
                    fontFamily: 'var(--font-mono, monospace)',
                    wordBreak: 'break-all',
                  }}
                >
                  {admin.email || '—'}
                </div>
              </div>
            </div>
            <div className="fm-col-4">
              <div
                style={{
                  padding: '12px 14px',
                  borderRadius: 12,
                  background: 'var(--bg-muted)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>Assigned Team</div>
                <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text-primary)' }}>
                  {admin.department || '—'}
                </div>
              </div>
            </div>
          </div>
        </Card>

        {/* Assigned Role Privileges */}
        <Card>
          <SectionHead
            title="Assigned Role Privileges"
            subtitle="Permissions granted to your current administrative role"
            action={
              permissions.length > 0 ? (
                <div style={{ position: 'relative', minWidth: 220 }}>
                  <input
                    type="search"
                    className="fm-input"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Filter privileges…"
                    aria-label="Filter assigned role privileges"
                    style={{ paddingLeft: 32, height: 34, fontSize: 12 }}
                  />
                  <span
                    style={{
                      position: 'absolute',
                      left: 10,
                      top: '50%',
                      transform: 'translateY(-50%)',
                      color: 'var(--text-muted)',
                      pointerEvents: 'none',
                      display: 'inline-flex',
                    }}
                  >
                    <Icon name="search" size={14} />
                  </span>
                </div>
              ) : undefined
            }
          />
          {!permissions.length ? (
            <EmptyState
              icon="trust"
              title="No privileges assigned"
              description="Ask a super admin to review your permission level."
            />
          ) : !filteredPermissions.length ? (
            <EmptyState
              icon="search"
              title="No matching privileges"
              description="Try clearing your filter to view all assigned role privileges."
              actionLabel="Clear filter"
              onAction={() => setQuery('')}
            />
          ) : (
            <div className="fm-row">
              {filteredPermissions.map((p) => (
                <div key={p.key} className="fm-col-6">
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      padding: '10px 14px',
                      borderRadius: 12,
                      background: 'var(--bg-muted)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          width: 24,
                          height: 24,
                          borderRadius: 999,
                          background: 'rgba(16, 185, 129, 0.12)',
                          color: '#059669',
                          flexShrink: 0,
                        }}
                      >
                        <Icon name="done" size={14} />
                      </span>
                      <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--text-primary)' }}>
                        {p.label}
                      </span>
                    </div>
                    <Badge variant="neutral">{p.key}</Badge>
                  </div>
                </div>
              ))}
            </div>
          )}
        </Card>

        {/* Privilege Elevation Logs */}
        <Card>
          <SectionHead
            title="Privilege Elevation Logs"
            subtitle="Just-in-time administrative role elevation history"
            action={<Badge variant="neutral">Read-only</Badge>}
          />
          {/* No elevation (just-in-time access) feature exists yet: say so
              instead of showing made-up elevation records. */}
          <EmptyState
            icon="moderation"
            title="No privilege elevations"
            description="Temporary role elevation is not available yet, so there is nothing to show here."
          />
        </Card>

        {/* Governance Footer */}
        <Card>
          <div
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              fontSize: 12,
              color: 'var(--text-muted)',
            }}
          >
            <span>Forma Enterprise Security • All policy modifications require multi-admin quorum</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
              <Link href="/admin/help" style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
                Admin Runbooks
              </Link>
              <Link href="/admin/audit" style={{ color: 'var(--text-primary)', fontWeight: 600 }}>
                Audit Trail
              </Link>
            </div>
          </div>
        </Card>
      </div>
    </AppShell>
  );
}

export default function AdminStaffPage() {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <Suspense fallback={<AdminStaffSkeletonContent />}>
        <AdminStaffContent />
      </Suspense>
    </AdminRoleGuard>
  );
}
