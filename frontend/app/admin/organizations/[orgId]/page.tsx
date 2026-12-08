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
import { ReasonDrawer, type ReasonSubmitValues } from '@/components/ui/ReasonDrawer';
import RoleGuard from '@/components/role-guard';
import { api, type AdminOrgDetail } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { NO_BILLING, fmtCount, fmtDate, label, shortId } from '../../users/format';
import { AdminOrganizationDetailSkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

type ActionKind = 'verify' | 'status' | null;

interface DialogConfig {
  title: string;
  description: string;
  confirmLabel: string;
  destructive: boolean;
  run: (values: ReasonSubmitValues) => Promise<AdminOrgDetail>;
  done: string;
}

function OrganizationDetailView({ orgId }: { orgId?: string }) {
  const adminAuth = useAdminAuth() as unknown as {
    admin?: { name?: string | null; email?: string | null } | null;
    hasPermission?: (perm: string) => boolean;
  } | null;
  const admin = adminAuth?.admin ?? null;
  const canManage = adminAuth?.hasPermission ? adminAuth.hasPermission('orgs.manage') : false;
  const { toast } = useToast();

  const [org, setOrg] = useState<AdminOrgDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ status?: number; message?: string } | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [action, setAction] = useState<ActionKind>(null);

  useEffect(() => {
    if (!orgId) return undefined;
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    api.admin.organizations
      .get(orgId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setOrg(result);
      })
      .catch((err: unknown) => {
        const e = err as { name?: string; status?: number; message?: string };
        if (e?.name !== 'AbortError' && !controller.signal.aborted) setError(e);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [orgId, reloadKey]);

  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  const buildDialog = (): DialogConfig | null => {
    if (!org || !action) return null;
    const verified = Boolean(org.verified_at);
    const suspended = org.status === 'suspended';

    if (action === 'verify') {
      return {
        title: verified ? `Remove verification: ${org.name}` : `Verify ${org.name}`,
        description: verified
          ? `Verified on ${fmtDate(org.verified_at)}. Removing it clears the verified badge.`
          : 'Marks the entity credentials as checked; the organization shows as verified.',
        confirmLabel: verified ? 'Remove verification' : 'Verify organization',
        destructive: verified,
        run: ({ reason }) =>
          api.admin.organizations.setVerification(org.id, { verified: !verified, reason }),
        done: verified ? 'Verification removed' : `${org.name} verified`,
      };
    }

    return {
      title: suspended ? `Restore ${org.name}` : `Suspend ${org.name}`,
      description: suspended
        ? 'The organization becomes active again.'
        : 'A suspended organization is hidden from members and the public until it is restored.',
      confirmLabel: suspended ? 'Restore organization' : 'Suspend organization',
      destructive: !suspended,
      run: ({ reason }) =>
        suspended
          ? api.admin.organizations.restore(org.id, reason)
          : api.admin.organizations.suspend(org.id, reason),
      done: suspended ? `${org.name} restored` : `${org.name} suspended`,
    };
  };

  const dialog = buildDialog();

  return (
    <AppShell role="admin" userName={admin?.name || admin?.email || 'Admin'}>
      {loading && !org ? (
        <AdminOrganizationDetailSkeletonContent />
      ) : error && !org ? (
        <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Admin', href: '/admin/dashboard' },
              { label: 'Organizations', href: '/admin/organizations' },
              { label: 'Entity' },
            ]}
            title="Organization details"
          />
          {error.status === 404 || error.status === 422 ? (
            <Card>
              <EmptyState
                icon="startupProfile"
                title="Organization not found"
                description="It does not exist or the link is wrong."
                actionLabel="Back to organizations"
                actionHref="/admin/organizations"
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
              <strong>Could not load this organization.</strong>{' '}
              {error.message || 'Please try again.'}
            </Banner>
          )}
        </div>
      ) : !org ? null : (
        <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {(() => {
            const verified = Boolean(org.verified_at);
            const suspended = org.status === 'suspended';
            const location = [org.city, org.region].filter(Boolean).join(', ');

            return (
              <>
                <PageHeader
                  breadcrumbs={[
                    { label: 'Admin', href: '/admin/dashboard' },
                    { label: 'Organizations', href: '/admin/organizations' },
                    { label: org.name },
                  ]}
                  title={org.name}
                  subtitle={`Entity #${shortId(org.id)} · ${org.slug}`}
                  actions={
                    canManage ? (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                        <Button
                          variant={suspended ? 'primary' : 'ghost'}
                          onClick={() => setAction('status')}
                        >
                          <Icon
                            name={suspended ? 'candidates' : 'moderation'}
                            size={16}
                          />
                          <span>
                            {suspended ? 'Restore organization' : 'Suspend organization'}
                          </span>
                        </Button>
                        <Button
                          variant={verified ? 'ghost' : 'dark'}
                          onClick={() => setAction('verify')}
                        >
                          <Icon name={verified ? 'close' : 'done'} size={16} />
                          <span>
                            {verified ? 'Remove verification' : 'Verify entity credentials'}
                          </span>
                        </Button>
                      </div>
                    ) : undefined
                  }
                />

                {loading && <ProgressBar value={65} aria-label="Refreshing organization details" />}

                {/* Row 1: Hero Corporate Identity (2) + Operational Footprint (1) */}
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
                        <Avatar name={org.name} size={46} />
                        <div>
                          <span className="fm-eyebrow">Corporate identity &amp; incorporation</span>
                          <div style={{ fontSize: 18, fontWeight: 700, marginTop: 2 }}>
                            {org.name}
                          </div>
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <Badge variant={suspended ? 'warn' : 'soft'}>{label(org.status)}</Badge>
                        <Badge variant={verified ? 'soft' : 'warn'}>
                          {verified ? 'Verified' : 'Unverified'}
                        </Badge>
                      </div>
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
                        <div style={{ opacity: 0.72, fontSize: 12 }}>Corporate CIN / Reg #</div>
                        <div style={{ fontWeight: 600, marginTop: 2, opacity: 0.85 }}>
                          Not on file
                        </div>
                      </div>
                      <div>
                        <div style={{ opacity: 0.72, fontSize: 12 }}>Organization category</div>
                        <div style={{ fontWeight: 600, marginTop: 2, textTransform: 'capitalize' }}>
                          {label(org.type)}
                        </div>
                      </div>
                      <div>
                        <div style={{ opacity: 0.72, fontSize: 12 }}>Registered location</div>
                        <div style={{ fontWeight: 600, marginTop: 2 }}>
                          {location || '—'}
                          {org.country && location ? ` (${org.country})` : ''}
                        </div>
                      </div>
                      <div>
                        <div style={{ opacity: 0.72, fontSize: 12 }}>Onboarding date</div>
                        <div style={{ fontWeight: 600, marginTop: 2 }}>
                          {fmtDate(org.created_at)}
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
                        <Icon name="startupProfile" size={18} />
                        <span>Operational footprint</span>
                      </h2>

                      <div style={{ display: 'flex', flexDirection: 'column' }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 0', borderBottom: '1px solid var(--fm-track)' }}>
                          <span style={{ color: 'var(--fm-muted)' }}>Total team seats</span>
                          <strong>{fmtCount(org.member_count)} members</strong>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 0', borderBottom: '1px solid var(--fm-track)' }}>
                          <span style={{ color: 'var(--fm-muted)' }}>Active published jobs</span>
                          <strong>
                            {fmtCount(org.open_jobs)} open {org.open_jobs === 1 ? 'role' : 'roles'}
                          </strong>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '10px 0' }}>
                          <span style={{ color: 'var(--fm-muted)' }}>Escrow wallet balance</span>
                          <span style={{ color: 'var(--fm-faint)', fontWeight: 700 }} title={NO_BILLING}>
                            —
                          </span>
                        </div>
                      </div>
                    </div>

                    <div style={{ paddingTop: 10, borderTop: '1px solid var(--fm-track)', fontSize: 12, color: 'var(--fm-muted)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <span>Escrow balance: {NO_BILLING.toLowerCase()}.</span>
                      <Link href="/admin/verifications" className="fm-link" style={{ fontSize: 13 }}>
                        Verifications
                      </Link>
                    </div>
                  </Card>
                </div>

                {/* Row 2: Registered Team Members & Operators */}
                <Card>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap', marginBottom: 14 }}>
                    <h2 className="fm-section-title" style={{ margin: 0, display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <Icon name="team" size={18} />
                      <span>Registered team members &amp; operators</span>
                    </h2>
                    <Badge variant="soft">{fmtCount(org.member_count)} total</Badge>
                  </div>

                  {org.members.length === 0 ? (
                    <EmptyState
                      icon="team"
                      title="No active members"
                      description="Team members and founders linked to this organization appear here."
                      actionLabel="Back to organizations"
                      actionHref="/admin/organizations"
                    />
                  ) : (
                    <>
                      <style>{`
                        .fm-members-desktop { display: block; overflow-x: auto; }
                        .fm-members-mobile { display: none; flex-direction: column; gap: 12px; }
                        @media (max-width: 767px) {
                          .fm-members-desktop { display: none; }
                          .fm-members-mobile { display: flex; }
                        }
                      `}</style>

                      <div className="fm-members-desktop">
                        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                          <thead>
                            <tr style={{ borderBottom: '1px solid var(--fm-border)' }}>
                              <th style={{ padding: '10px 12px', color: 'var(--fm-muted)', fontWeight: 600 }}>Member Name</th>
                              <th style={{ padding: '10px 12px', color: 'var(--fm-muted)', fontWeight: 600 }}>Title</th>
                              <th style={{ padding: '10px 12px', color: 'var(--fm-muted)', fontWeight: 600 }}>Work Email</th>
                              <th style={{ padding: '10px 12px', color: 'var(--fm-muted)', fontWeight: 600 }}>KYC State</th>
                            </tr>
                          </thead>
                          <tbody>
                            {org.members.map((m) => (
                              <tr key={m.user_id} style={{ borderBottom: '1px solid var(--fm-track)' }}>
                                <td style={{ padding: '10px 12px', fontWeight: 700 }}>
                                  <Link href={`/admin/users/${m.user_id}`} className="fm-link">
                                    {m.display_name}
                                  </Link>
                                </td>
                                <td style={{ padding: '10px 12px', color: 'var(--fm-muted)', textTransform: 'capitalize' }}>
                                  {m.title || m.role}
                                </td>
                                <td style={{ padding: '10px 12px' }}>{m.email}</td>
                                <td style={{ padding: '10px 12px' }}>
                                  <Badge variant={m.verification === 'verified' ? 'soft' : 'warn'}>
                                    {label(m.verification)}
                                  </Badge>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>

                      <div className="fm-members-mobile">
                        {org.members.map((m) => (
                          <Card key={m.user_id} style={{ padding: 14 }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                              <div>
                                <Link href={`/admin/users/${m.user_id}`} className="fm-link" style={{ fontWeight: 700, fontSize: 15 }}>
                                  {m.display_name}
                                </Link>
                                <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2, textTransform: 'capitalize' }}>
                                  {m.title || m.role}
                                </div>
                              </div>
                              <Badge variant={m.verification === 'verified' ? 'soft' : 'warn'}>
                                {label(m.verification)}
                              </Badge>
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 8, wordBreak: 'break-all' }}>
                              {m.email}
                            </div>
                          </Card>
                        ))}
                      </div>

                      {org.member_count > org.members.length && (
                        <p style={{ margin: '12px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                          Showing {fmtCount(org.members.length)} of {fmtCount(org.member_count)} members.
                        </p>
                      )}
                    </>
                  )}
                </Card>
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
          onClose={() => setAction(null)}
          onSubmit={async (values) => {
            const updated = await dialog.run(values);
            setOrg(updated);
            setAction(null);
            toast({ title: dialog.done });
          }}
        />
      )}
    </AppShell>
  );
}

export default function OrganizationDetailPage({ params }: { params?: { orgId?: string } }) {
  return (
    <AdminRoleGuard adminLevel="support">
      <ToastProvider>
        <Suspense
          fallback={
            <AppShell role="admin">
              <AdminOrganizationDetailSkeletonContent />
            </AppShell>
          }
        >
          <OrganizationDetailView orgId={params?.orgId} />
        </Suspense>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
