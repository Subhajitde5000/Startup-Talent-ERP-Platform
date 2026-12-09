'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import RoleGuard from '@/components/role-guard';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { describeUserAgent, formatAdminDateTime, relativeAdminTime } from '@/lib/admin-format';
import { apiFieldErrors } from '../users/reason-dialog';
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
  Switch,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { AdminSettingsSkeletonContent } from './loading';

type SettingsTabKey = 'security' | 'profile' | 'access' | 'notifications' | 'display';

interface AdminSession {
  id: string;
  user_agent?: string | null;
  ip?: string | null;
  is_current?: boolean;
  last_used_at?: string | null;
  created_at: string;
}

interface NotificationPref {
  category: string;
  in_app: boolean;
  email?: boolean;
  push?: boolean;
  locked?: boolean;
}

interface AdminPreferences {
  notifications: NotificationPref[];
  theme?: string;
  density?: string;
  font_scale?: string;
  high_contrast: boolean;
  reduce_motion?: boolean;
  [key: string]: unknown;
}

interface AdminIdentity {
  id?: string;
  display_name?: string;
  email?: string;
  department?: string | null;
  mfa?: {
    totp_enabled?: boolean;
    totp_confirmed_at?: string | null;
    recovery_codes_remaining?: number;
  } | null;
  permissions?: Array<{ key: string; label: string }>;
}

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

const SETTINGS_TABS: Array<{ key: SettingsTabKey; label: string }> = [
  { key: 'security', label: 'Security & Auth' },
  { key: 'profile', label: 'Profile' },
  { key: 'access', label: 'My access' },
  { key: 'notifications', label: 'Notifications' },
  { key: 'display', label: 'Display & Accessibility' },
];

const NOTIFICATION_LABEL: Record<string, string> = {
  security: 'Security & MFA alerts',
  escalations: 'Escalations & SEV1 Incidents',
  sla_breaches: 'Queue SLA Breaches',
  approvals: 'Approval Requests',
  maintenance: 'System Maintenance Notices',
};

const CHANNEL_LABEL: Record<string, string> = { in_app: 'In-app', email: 'email', push: 'push' };

function channelText(p: NotificationPref): string {
  const on = (['in_app', 'email', 'push'] as const)
    .filter((c) => Boolean(p[c]))
    .map((c) => CHANNEL_LABEL[c]);
  if (!on.length) return 'No channels on';
  const text = on.length === 1 ? on[0] : `${on.slice(0, -1).join(', ')} and ${on[on.length - 1]}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Only the fields that differ from what the server has. */
function preferenceChanges(saved: AdminPreferences, draft: AdminPreferences): Record<string, unknown> {
  const body: Record<string, unknown> = {};
  const notifications: Record<string, Record<string, boolean>> = {};
  for (const p of draft.notifications) {
    const before = saved.notifications.find((n) => n.category === p.category);
    if (!before || p.locked) continue;
    const changed: Record<string, boolean> = {};
    for (const c of ['in_app', 'email', 'push'] as const) {
      if (Boolean(p[c]) !== Boolean(before[c])) changed[c] = Boolean(p[c]);
    }
    if (Object.keys(changed).length) notifications[p.category] = changed;
  }
  if (Object.keys(notifications).length) body.notifications = notifications;
  for (const k of ['theme', 'density', 'font_scale', 'high_contrast', 'reduce_motion']) {
    if (draft[k] !== saved[k]) body[k] = draft[k];
  }
  return body;
}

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

function SettingsContent({ initialTab = 'security' }: { initialTab?: string }) {
  const initialKey: SettingsTabKey = SETTINGS_TABS.some((t) => t.key === initialTab)
    ? (initialTab as SettingsTabKey)
    : 'security';

  const [activeSection, setActiveSection] = useState<SettingsTabKey>(initialKey);
  const { admin } = useAdminAuth() as unknown as { admin: AdminIdentity | null };
  const { toast } = useToast();

  const [sessions, setSessions] = useState<AdminSession[]>([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState('');
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadSessions = useCallback(async () => {
    setSessionsLoading(true);
    setSessionsError('');
    try {
      const page = await api.admin.sessions({ limit: 50 });
      setSessions((page.items || []) as AdminSession[]);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Could not load your admin sessions.';
      setSessionsError(msg);
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  const adminId = admin?.id;
  useEffect(() => {
    if (adminId && activeSection === 'security') {
      void loadSessions();
    }
  }, [adminId, activeSection, loadSessions]);

  // Step 15l preferences: `saved` mirrors the server, `draft` holds edits.
  const [prefsState, setPrefsState] = useState<{
    saved: AdminPreferences | null;
    draft: AdminPreferences | null;
    error: string;
  }>({ saved: null, draft: null, error: '' });
  const [prefsErrors, setPrefsErrors] = useState<Record<string, string>>({});
  const [prefsReload, setPrefsReload] = useState(0);

  useEffect(() => {
    if (!adminId) return undefined;
    const controller = new AbortController();
    api.admin
      .preferences(controller.signal)
      .then((p) =>
        setPrefsState({
          saved: p as AdminPreferences,
          draft: p as AdminPreferences,
          error: '',
        })
      )
      .catch((err: unknown) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setPrefsState({
            saved: null,
            draft: null,
            error: err instanceof Error ? err.message : 'Could not load your preferences.',
          });
        }
      });
    return () => controller.abort();
  }, [adminId, prefsReload]);

  const prefs = prefsState.draft;
  const editPrefs = (change: (d: AdminPreferences) => AdminPreferences) =>
    setPrefsState((st) => (st.draft ? { ...st, draft: change(st.draft) } : st));

  const toggleInApp = (category: string) =>
    editPrefs((d) => ({
      ...d,
      notifications: d.notifications.map((n) =>
        n.category === category ? { ...n, in_app: !n.in_app } : n
      ),
    }));

  const handleSave = async () => {
    if (!prefsState.saved || !prefsState.draft) return;
    const body = preferenceChanges(prefsState.saved, prefsState.draft);
    if (!Object.keys(body).length) {
      toast({ title: 'No changes to save' });
      return;
    }
    setSaving(true);
    setPrefsErrors({});
    try {
      const updated = (await api.admin.updatePreferences(body)) as AdminPreferences;
      setPrefsState({ saved: updated, draft: updated, error: '' });
      toast({ title: 'Your preferences were saved' });
    } catch (err: unknown) {
      const fields = apiFieldErrors(err) as Record<string, string>;
      setPrefsErrors(
        Object.keys(fields).length
          ? fields
          : { _form: err instanceof Error ? err.message : 'Could not save your preferences.' }
      );
    } finally {
      setSaving(false);
    }
  };

  const prefsGate = () => {
    if (prefsState.error) {
      return (
        <Banner
          action={
            <Button variant="sm" onClick={() => setPrefsReload((k) => k + 1)}>
              Retry
            </Button>
          }
        >
          {prefsState.error}
        </Banner>
      );
    }
    if (!prefs) {
      return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <SkeletonRow />
          <SkeletonRow />
        </div>
      );
    }
    return null;
  };

  const prefsFormError = Object.keys(prefsErrors).length
    ? prefsErrors._form || 'Some changes were not accepted; see the highlighted settings.'
    : '';

  const handleRevokeSession = async (session: AdminSession) => {
    setRevokingId(session.id);
    try {
      await api.admin.revokeSession(session.id);
      setSessions((prev) => prev.filter((s) => s.id !== session.id));
      toast({
        title: `Revoked the session from ${describeUserAgent(session.user_agent).device}`,
      });
    } catch (err: unknown) {
      toast({
        title: err instanceof Error ? err.message : 'Could not revoke that session.',
      });
    } finally {
      setRevokingId(null);
    }
  };

  if (!admin) {
    return (
      <AppShell role="admin">
        <AdminSettingsSkeletonContent />
      </AppShell>
    );
  }

  return (
    <AppShell role="admin">
      <div className="fm-settings-page" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Admin', href: '/admin' },
            { label: 'Settings' },
          ]}
          title="Security & Admin Settings"
          subtitle="Multi-factor authentication credentials, active administrative sessions, role privileges, and notification dispatch rules."
          actions={
            <Button
              variant="primary"
              onClick={handleSave}
              disabled={saving || !prefsState.saved}
            >
              {saving ? 'Saving…' : 'Save Changes'}
            </Button>
          }
        />

        {prefsFormError && <Banner>{prefsFormError}</Banner>}

        {/* Section Tabs */}
        <div>
          <FilterChips
            options={SETTINGS_TABS.map((t) => ({ value: t.key, label: t.label }))}
            value={activeSection}
            onChange={(val) => setActiveSection(val as SettingsTabKey)}
            ariaLabel="Settings sections"
          />
        </div>

        {/* Security & Auth Section */}
        {activeSection === 'security' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <Card>
              <SectionHead
                title="Multi-factor Authentication"
                subtitle="Admin sign-in requires a code from an authenticator app (TOTP). Hardware security keys and passkeys are not supported yet."
              />
              <div
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '12px 14px',
                  borderRadius: 12,
                  background: 'var(--bg-muted)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      width: 36,
                      height: 36,
                      borderRadius: 10,
                      background: 'var(--bg-surface)',
                      border: '1px solid var(--border-subtle)',
                      color: 'var(--text-primary)',
                      flexShrink: 0,
                    }}
                  >
                    <Icon name="trust" size={18} />
                  </span>
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
                      Authenticator app (TOTP)
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      {admin.mfa?.totp_enabled
                        ? `Set up ${admin.mfa.totp_confirmed_at ? formatAdminDateTime(admin.mfa.totp_confirmed_at) : '—'} • ${admin.mfa.recovery_codes_remaining ?? 0} recovery codes left`
                        : 'Not set up yet'}
                    </div>
                  </div>
                </div>
                <Badge variant={admin.mfa?.totp_enabled ? 'soft' : 'warn'}>
                  {admin.mfa?.totp_enabled ? 'Verified' : 'Pending'}
                </Badge>
              </div>
            </Card>

            <Card>
              <SectionHead
                title="Active Administrative Sessions"
                subtitle="Devices and browsers currently signed in to your admin account"
              />
              {sessionsLoading && !sessions.length ? (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <SkeletonRow />
                  <SkeletonRow />
                </div>
              ) : sessionsError ? (
                <Banner
                  action={
                    <Button variant="sm" onClick={loadSessions}>
                      Retry
                    </Button>
                  }
                >
                  {sessionsError}
                </Banner>
              ) : !sessions.length ? (
                <EmptyState
                  icon="system"
                  title="No active admin sessions"
                  description="Sessions appear here after each admin sign-in."
                />
              ) : (
                <>
                  {/* Desktop Table */}
                  <div className="fm-sessions-desktop" style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 12 }}>
                      <thead>
                        <tr style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                          {['Device', 'Browser', 'IP Address', 'Last Active', 'Signed In', 'Action'].map((h) => (
                            <th
                              key={h}
                              style={{
                                padding: '10px 12px',
                                fontSize: 11,
                                fontWeight: 600,
                                color: 'var(--text-muted)',
                                whiteSpace: 'nowrap',
                              }}
                            >
                              {h}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {sessions.map((s) => {
                          const { device, browser } = describeUserAgent(s.user_agent);
                          return (
                            <tr key={s.id} style={{ borderBottom: '1px solid var(--border-subtle)' }}>
                              <td style={{ padding: '10px 12px', fontWeight: 600, color: 'var(--text-primary)', whiteSpace: 'nowrap' }}>
                                {device}
                              </td>
                              <td
                                style={{ padding: '10px 12px', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}
                                title={s.user_agent || ''}
                              >
                                {browser}
                              </td>
                              <td style={{ padding: '10px 12px', fontFamily: 'var(--font-mono, monospace)', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                                {s.ip || 'Unknown'}
                              </td>
                              <td style={{ padding: '10px 12px', fontWeight: 500, color: 'var(--text-primary)', whiteSpace: 'nowrap' }}>
                                {s.is_current ? 'Active now' : relativeAdminTime(s.last_used_at || s.created_at)}
                              </td>
                              <td style={{ padding: '10px 12px', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                                {formatAdminDateTime(s.created_at)}
                              </td>
                              <td style={{ padding: '10px 12px', whiteSpace: 'nowrap' }}>
                                {s.is_current ? (
                                  <Badge variant="soft">Current Session</Badge>
                                ) : (
                                  <Button
                                    variant="sm"
                                    onClick={() => handleRevokeSession(s)}
                                    disabled={revokingId === s.id}
                                  >
                                    {revokingId === s.id ? 'Revoking…' : 'Revoke'}
                                  </Button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile Cards */}
                  <div className="fm-sessions-mobile" style={{ display: 'none', flexDirection: 'column', gap: 10 }}>
                    {sessions.map((s) => {
                      const { device, browser } = describeUserAgent(s.user_agent);
                      return (
                        <div
                          key={s.id}
                          style={{
                            padding: 12,
                            borderRadius: 12,
                            background: 'var(--bg-muted)',
                            border: '1px solid var(--border-subtle)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 8,
                            fontSize: 12,
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                            <strong style={{ color: 'var(--text-primary)' }}>{device}</strong>
                            {s.is_current ? (
                              <Badge variant="soft">Current Session</Badge>
                            ) : (
                              <Button
                                variant="sm"
                                onClick={() => handleRevokeSession(s)}
                                disabled={revokingId === s.id}
                              >
                                {revokingId === s.id ? 'Revoking…' : 'Revoke'}
                              </Button>
                            )}
                          </div>
                          <div style={{ color: 'var(--text-muted)' }}>
                            {browser} • {s.ip || 'Unknown'}
                          </div>
                          <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>
                            {s.is_current ? 'Active now' : relativeAdminTime(s.last_used_at || s.created_at)} • Signed in{' '}
                            {formatAdminDateTime(s.created_at)}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </Card>
          </div>
        )}

        {/* Profile Section */}
        {activeSection === 'profile' && (
          <Card>
            <SectionHead
              title="Administrator Identity Profile"
              subtitle="Read-only operator profile from /admin/me"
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
        )}

        {/* Access Permissions Section */}
        {activeSection === 'access' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            <Card>
              <SectionHead
                title="Assigned Role Privileges"
                subtitle="Permissions granted to your administrator account"
                action={
                  <Link href="/admin/staff">
                    <Button variant="sm">Open Staff &amp; RBAC</Button>
                  </Link>
                }
              />
              {!admin.permissions?.length ? (
                <EmptyState
                  icon="trust"
                  title="No privileges assigned"
                  description="Ask a super admin to review your permission level."
                />
              ) : (
                <div className="fm-row">
                  {admin.permissions.map((p) => (
                    <div key={p.key} className="fm-col-6">
                      <div
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 10,
                          padding: '10px 14px',
                          borderRadius: 12,
                          background: 'var(--bg-muted)',
                          border: '1px solid var(--border-subtle)',
                          fontSize: 13,
                          color: 'var(--text-primary)',
                        }}
                      >
                        <Icon name="done" size={15} />
                        <span>{p.label}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>

            <Card>
              <SectionHead title="Privilege Elevation Logs" />
              {/* No elevation (just-in-time access) feature exists yet: say so
                  instead of showing made-up elevation records. */}
              <EmptyState
                icon="moderation"
                title="No privilege elevations"
                description="Temporary role elevation is not available yet, so there is nothing to show here."
              />
            </Card>
          </div>
        )}

        {/* Notifications Section */}
        {activeSection === 'notifications' && (
          <Card>
            <SectionHead
              title="Emergency Dispatch & Notification Rules"
              subtitle="Choose which operational alerts appear in-app"
            />
            {prefsGate() || (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {prefs!.notifications.map((p) => {
                  const fieldErr =
                    prefsErrors[`notifications.${p.category}.in_app`] ||
                    prefsErrors[`notifications.${p.category}`] ||
                    prefsErrors.notifications;
                  return (
                    <div
                      key={p.category}
                      style={{
                        display: 'flex',
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                        padding: '12px 14px',
                        borderRadius: 12,
                        background: 'var(--bg-muted)',
                        border: '1px solid var(--border-subtle)',
                      }}
                    >
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
                          {NOTIFICATION_LABEL[p.category] || p.category}
                        </div>
                        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{channelText(p)}</div>
                        {fieldErr && (
                          <p role="alert" style={{ margin: '4px 0 0', fontSize: 11, color: '#be123c' }}>
                            {fieldErr}
                          </p>
                        )}
                      </div>
                      {p.locked ? (
                        <Badge variant="neutral">Mandatory Policy</Badge>
                      ) : (
                        <Switch
                          checked={Boolean(p.in_app)}
                          onCheckedChange={() => toggleInApp(p.category)}
                          label={`In-app: ${NOTIFICATION_LABEL[p.category] || p.category}`}
                        />
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Card>
        )}

        {/* Display & Accessibility Section */}
        {activeSection === 'display' && (
          <Card>
            <SectionHead
              title="Display & Accessibility Configurations"
              subtitle="Interface contrast and density preferences"
            />
            {prefsGate() || (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    paddingBottom: 14,
                    borderBottom: '1px solid var(--border-subtle)',
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
                      High Contrast Borders
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      Enhances tabular contrast ratios for WCAG 2.1 compliance
                    </div>
                    {prefsErrors.high_contrast && (
                      <p role="alert" style={{ margin: '4px 0 0', fontSize: 11, color: '#be123c' }}>
                        {prefsErrors.high_contrast}
                      </p>
                    )}
                  </div>
                  <Switch
                    checked={Boolean(prefs!.high_contrast)}
                    onCheckedChange={() =>
                      editPrefs((d) => ({ ...d, high_contrast: !d.high_contrast }))
                    }
                    label="High Contrast"
                  />
                </div>

                <div
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                  }}
                >
                  <div>
                    <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-primary)' }}>
                      Data Table Density
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                      Optimize spacing between records for high-density operations
                    </div>
                  </div>
                  <Badge variant="warn">
                    {prefs!.density === 'compact' ? 'Compact' : 'Comfortable (Default)'}
                  </Badge>
                </div>
              </div>
            )}
          </Card>
        )}

        {/* Fixed Documentation Links */}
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

      <style jsx>{`
        @media (max-width: 767px) {
          .fm-sessions-desktop {
            display: none !important;
          }
          .fm-sessions-mobile {
            display: flex !important;
          }
        }
      `}</style>
    </AppShell>
  );
}

export function AdminSettingsPage({ initialTab = 'security' }: { initialTab?: string }) {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <ToastProvider>
        <Suspense fallback={<AdminSettingsSkeletonContent />}>
          <SettingsContent initialTab={initialTab} />
        </Suspense>
      </ToastProvider>
    </AdminRoleGuard>
  );
}

export default AdminSettingsPage;
