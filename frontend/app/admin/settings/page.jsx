'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Shield,
  ShieldCheck,
  Key,
  Laptop,
  CheckCircle2,
  Lock,
  ExternalLink,
  Save,
  Trash2,
  Layout,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import {
  Card,
  Btn,
  StatChip,
  TabBar,
  ResponsiveTable,
  ToggleSwitch,
  toast,
} from '@/components/admin-ui';
import { EmptyBlock, ErrorBlock, FieldError, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { describeUserAgent, formatAdminDateTime, relativeAdminTime } from '@/lib/admin-format';
import { ActionToast, apiFieldErrors } from '../users/reason-dialog';
import { settingsSections } from './settings-data';

/*
 * Step 15a: the "My access" section (GET /admin/me permissions) and the
 * "Active Administrative Sessions" table (GET/DELETE /admin/me/sessions).
 * Step 15l: the profile (GET /admin/me), the sign-in factor status (the
 * TOTP part of /admin/me), and your notification and display preferences
 * (GET/PATCH /admin/me/preferences, saved with "Save Changes"; your own
 * settings, so no reason is asked for). Preferences are stored only: no
 * notification is sent from them yet.
 */

const NOTIFICATION_LABEL = {
  security: 'Security & MFA alerts',
  escalations: 'Escalations & SEV1 Incidents',
  sla_breaches: 'Queue SLA Breaches',
  approvals: 'Approval Requests',
  maintenance: 'System Maintenance Notices',
};

const CHANNEL_LABEL = { in_app: 'In-app', email: 'email', push: 'push' };

function channelText(p) {
  const on = ['in_app', 'email', 'push'].filter((c) => p[c]).map((c) => CHANNEL_LABEL[c]);
  if (!on.length) return 'No channels on';
  const text = on.length === 1 ? on[0] : `${on.slice(0, -1).join(', ')} and ${on[on.length - 1]}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Only the fields that differ from what the server has. */
function preferenceChanges(saved, draft) {
  const body = {};
  const notifications = {};
  for (const p of draft.notifications) {
    const before = saved.notifications.find((n) => n.category === p.category);
    if (!before || p.locked) continue;
    const changed = {};
    for (const c of ['in_app', 'email', 'push']) if (p[c] !== before[c]) changed[c] = p[c];
    if (Object.keys(changed).length) notifications[p.category] = changed;
  }
  if (Object.keys(notifications).length) body.notifications = notifications;
  for (const k of ['theme', 'density', 'font_scale', 'high_contrast', 'reduce_motion']) {
    if (draft[k] !== saved[k]) body[k] = draft[k];
  }
  return body;
}

/** Every section is your own admin data, so the whole page needs a session. */
export default function AdminSettingsPage({ initialTab = 'security' }) {
  return (
    <RoleGuard adminLevel="analyst">
      <SettingsContent initialTab={initialTab} />
    </RoleGuard>
  );
}

function SettingsContent({ initialTab }) {
  const [activeSection, setActiveSection] = useState(initialTab);
  const { admin } = useAdminAuth();
  const [sessions, setSessions] = useState([]);
  const [sessionsLoading, setSessionsLoading] = useState(false);
  const [sessionsError, setSessionsError] = useState('');
  const [revokingId, setRevokingId] = useState(null);
  const [saving, setSaving] = useState(false);

  const loadSessions = useCallback(async () => {
    setSessionsLoading(true);
    setSessionsError('');
    try {
      const page = await api.admin.sessions({ limit: 50 });
      setSessions(page.items);
    } catch (err) {
      setSessionsError(err?.message || 'Could not load your admin sessions.');
    } finally {
      setSessionsLoading(false);
    }
  }, []);

  const adminId = admin?.id;
  useEffect(() => {
    if (adminId && activeSection === 'security') loadSessions();
  }, [adminId, activeSection, loadSessions]);

  // Step 15l preferences: `saved` mirrors the server, `draft` holds edits.
  const [prefsState, setPrefsState] = useState({ saved: null, draft: null, error: '' });
  const [prefsErrors, setPrefsErrors] = useState({});
  const [prefsReload, setPrefsReload] = useState(0);
  useEffect(() => {
    if (!adminId) return undefined;
    const controller = new AbortController();
    api.admin
      .preferences(controller.signal)
      .then((p) => setPrefsState({ saved: p, draft: p, error: '' }))
      .catch((err) => {
        if (err?.name !== 'AbortError') {
          setPrefsState({ saved: null, draft: null, error: err?.message || 'Could not load your preferences.' });
        }
      });
    return () => controller.abort();
  }, [adminId, prefsReload]);
  const prefs = prefsState.draft;
  const editPrefs = (change) => setPrefsState((st) => ({ ...st, draft: change(st.draft) }));
  const toggleInApp = (category) =>
    editPrefs((d) => ({
      ...d,
      notifications: d.notifications.map((n) => (n.category === category ? { ...n, in_app: !n.in_app } : n)),
    }));

  const handleSave = async () => {
    if (!prefsState.saved) return;
    const body = preferenceChanges(prefsState.saved, prefsState.draft);
    if (!Object.keys(body).length) {
      toast('No changes to save');
      return;
    }
    setSaving(true);
    setPrefsErrors({});
    try {
      const updated = await api.admin.updatePreferences(body);
      setPrefsState({ saved: updated, draft: updated, error: '' });
      toast('Your preferences were saved');
    } catch (err) {
      const fields = apiFieldErrors(err);
      setPrefsErrors(Object.keys(fields).length ? fields : { _form: err?.message || 'Could not save your preferences.' });
    } finally {
      setSaving(false);
    }
  };

  /** Loading / error for the preference sections. */
  const prefsGate = () => {
    if (prefsState.error) {
      return <ErrorBlock title="Could not load your preferences" message={prefsState.error} onRetry={() => setPrefsReload((k) => k + 1)} />;
    }
    if (!prefs) return <LoadingBlock label="Loading your preferences…" rows={1} />;
    return null;
  };
  const prefsFormError = Object.keys(prefsErrors).length
    ? prefsErrors._form || 'Some changes were not accepted; see the highlighted settings.'
    : '';

  const handleRevokeSession = async (session) => {
    setRevokingId(session.id);
    try {
      await api.admin.revokeSession(session.id);
      setSessions((prev) => prev.filter((s) => s.id !== session.id));
      toast(`Revoked the session from ${describeUserAgent(session.user_agent).device}`);
    } catch (err) {
      toast(err?.message || 'Could not revoke that session.');
    } finally {
      setRevokingId(null);
    }
  };

  const tabs = settingsSections.slice(0, 5).map((s) => ({
    key: s.key,
    label: s.label,
  }));

  return (
    <AdminShell active="Settings">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-6 border-b border-[#E5E1D8] pb-4">
        <div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">Security & Admin Settings</h1>
          <p className="text-xs text-[#4A5568] mt-1 max-w-2xl">
            Multi-factor authentication credentials, active administrative sessions, role privileges, and notification dispatch rules.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Btn onClick={handleSave} icon={Save} disabled={saving || !prefsState.saved}>
            {saving ? 'Saving…' : 'Save Changes'}
          </Btn>
        </div>
      </div>
      {prefsFormError && (
        <p role="alert" className="-mt-3 mb-4 text-xs text-rose-700">{prefsFormError}</p>
      )}

      {/* Tabs */}
      <TabBar active={activeSection} onChange={setActiveSection} tabs={tabs} />

      {/* Security & Auth Section */}
      {activeSection === 'security' && (
        <div className="space-y-6">
          {/* Sign-in factors (Step 15l: the TOTP status from /admin/me) */}
          <Card title="Multi-factor Authentication" titleIcon={Key}>
            <p className="text-xs text-[#4A5568] mb-4">
              Admin sign-in requires a code from an authenticator app (TOTP). Hardware security keys and passkeys are not supported yet.
            </p>
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 text-xs">
                <div className="flex items-center gap-3">
                  <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white border border-[#E5E1D8] text-[#B8955A]">
                    <Key size={18} />
                  </span>
                  <div>
                    <div className="font-semibold text-[#0F1B2D]">Authenticator app (TOTP)</div>
                    <div className="text-[11px] text-[#4A5568]">
                      {admin.mfa?.totp_enabled
                        ? `Set up ${admin.mfa.totp_confirmed_at ? formatAdminDateTime(admin.mfa.totp_confirmed_at) : '—'} • ${admin.mfa.recovery_codes_remaining} recovery codes left`
                        : 'Not set up yet'}
                    </div>
                  </div>
                </div>
                <StatChip status={admin.mfa?.totp_enabled ? 'verified' : 'pending'} />
              </div>
            </div>
          </Card>

          {/* Active Sessions (Step 15a: real admin sessions) */}
          <Card title="Active Administrative Sessions" titleIcon={Laptop}>
            {sessionsLoading && !sessions.length ? (
              <LoadingBlock label="Loading sessions…" rows={1} />
            ) : sessionsError ? (
              <ErrorBlock title="Could not load sessions" message={sessionsError} onRetry={loadSessions} />
            ) : !sessions.length ? (
              <EmptyBlock title="No active admin sessions" hint="Sessions appear here after each admin sign-in." />
            ) : (
              <ResponsiveTable>
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="border-b border-[#E5E1D8] bg-[#FAF8F4]/80">
                      {['Device', 'Browser', 'IP Address', 'Last Active', 'Signed In', 'Action'].map((h) => (
                        <th key={h} className="p-3 text-xs font-semibold text-[#4A5568] whitespace-nowrap">{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {sessions.map((s) => {
                      const { device, browser } = describeUserAgent(s.user_agent);
                      return (
                        <tr key={s.id} className="border-b border-[#E5E1D8]/60 last:border-0 hover:bg-[#FAF8F4]">
                          <td className="p-3 font-medium text-[#0F1B2D] whitespace-nowrap">{device}</td>
                          <td className="p-3 text-[#4A5568] whitespace-nowrap" title={s.user_agent || ''}>{browser}</td>
                          <td className="p-3 font-mono text-[#4A5568] whitespace-nowrap">{s.ip || 'Unknown'}</td>
                          <td className="p-3 font-medium text-[#0F1B2D] whitespace-nowrap">
                            {s.is_current ? 'Active now' : relativeAdminTime(s.last_used_at || s.created_at)}
                          </td>
                          <td className="p-3 text-[#4A5568] whitespace-nowrap">{formatAdminDateTime(s.created_at)}</td>
                          <td className="p-3 whitespace-nowrap">
                            {s.is_current ? (
                              <span className="text-[11px] text-[#A0A7B4]">Current Session</span>
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleRevokeSession(s)}
                                disabled={revokingId === s.id}
                                className="text-xs font-medium text-rose-600 hover:underline flex items-center gap-1 disabled:opacity-50"
                              >
                                <Trash2 size={12} /> {revokingId === s.id ? 'Revoking…' : 'Revoke'}
                              </button>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </ResponsiveTable>
            )}
          </Card>
        </div>
      )}

      {/* Profile Section (Step 15l: GET /admin/me) */}
      {activeSection === 'profile' && (
        <Card title="Administrator Identity Profile" titleIcon={ShieldCheck}>
          <div className="grid gap-4 sm:grid-cols-2 text-xs">
            <div className="rounded-lg bg-[#FAF8F4] p-3 border border-[#E5E1D8]">
              <span className="text-[11px] text-[#A0A7B4] block">Full Name</span>
              <span className="font-semibold text-sm text-[#0F1B2D]">{admin.display_name}</span>
            </div>
            <div className="rounded-lg bg-[#FAF8F4] p-3 border border-[#E5E1D8]">
              <span className="text-[11px] text-[#A0A7B4] block">Email</span>
              <span className="font-semibold text-sm text-[#0F1B2D] font-mono">{admin.email}</span>
            </div>
            <div className="rounded-lg bg-[#FAF8F4] p-3 border border-[#E5E1D8]">
              <span className="text-[11px] text-[#A0A7B4] block">Assigned Team</span>
              <span className="font-medium text-[#0F1B2D]">{admin.department || '—'}</span>
            </div>
          </div>
        </Card>
      )}

      {/* Access Permissions Section (Step 15a: GET /admin/me permissions) */}
      {activeSection === 'access' && (
        <div className="space-y-4">
          <Card title="Assigned Role Privileges" titleIcon={Shield}>
            {!admin.permissions?.length ? (
              <EmptyBlock title="No privileges assigned" hint="Ask a super admin to review your permission level." />
            ) : (
              <div className="space-y-2 text-xs">
                {admin.permissions.map((p) => (
                  <div key={p.key} className="flex items-center gap-2 p-2 rounded-lg bg-[#FAF8F4] text-[#0F1B2D]">
                    <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                    <span>{p.label}</span>
                  </div>
                ))}
              </div>
            )}
          </Card>

          <Card title="Privilege Elevation Logs" titleIcon={Lock}>
            {/* No elevation (just-in-time access) feature exists yet: say so
                instead of showing made-up elevation records. */}
            <EmptyBlock
              title="No privilege elevations"
              hint="Temporary role elevation is not available yet, so there is nothing to show here."
            />
          </Card>
        </div>
      )}

      {/* Notifications Section (Step 15l: /admin/me/preferences) */}
      {activeSection === 'notifications' && (
        <Card title="Emergency Dispatch & Notification Rules" titleIcon={ShieldCheck}>
          {prefsGate() || (
            <div className="space-y-3">
              {prefs.notifications.map((p) => (
                <div
                  key={p.category}
                  className="flex items-center justify-between rounded-xl border border-[#E5E1D8] p-3 text-xs bg-[#FAF8F4]"
                >
                  <div>
                    <div className="font-semibold text-[#0F1B2D]">{NOTIFICATION_LABEL[p.category] || p.category}</div>
                    <div className="text-[11px] text-[#4A5568]">{channelText(p)}</div>
                    <FieldError>
                      {prefsErrors[`notifications.${p.category}.in_app`] || prefsErrors[`notifications.${p.category}`] || prefsErrors.notifications}
                    </FieldError>
                  </div>
                  {p.locked ? (
                    <span className="rounded bg-gray-100 px-2 py-1 text-[10px] font-semibold text-gray-600">
                      Mandatory Policy
                    </span>
                  ) : (
                    <ToggleSwitch
                      checked={p.in_app}
                      onChange={() => toggleInApp(p.category)}
                      label={`In-app: ${NOTIFICATION_LABEL[p.category] || p.category}`}
                      id={`toggle-${p.category}`}
                    />
                  )}
                </div>
              ))}
            </div>
          )}
        </Card>
      )}

      {/* Display & Accessibility (Step 15l: /admin/me/preferences) */}
      {activeSection === 'display' && (
        <Card title="Display & Accessibility Configurations" titleIcon={Layout}>
          {prefsGate() || (
            <div className="space-y-4 text-xs text-[#0F1B2D]">
              <div className="flex items-center justify-between border-b border-[#E5E1D8] pb-3">
                <div>
                  <div className="font-semibold">High Contrast Borders</div>
                  <div className="text-[#4A5568]">Enhances tabular contrast ratios for WCAG 2.1 compliance</div>
                  <FieldError>{prefsErrors.high_contrast}</FieldError>
                </div>
                <ToggleSwitch
                  checked={prefs.high_contrast}
                  onChange={() => editPrefs((d) => ({ ...d, high_contrast: !d.high_contrast }))}
                  label="High Contrast"
                  id="toggle-contrast"
                />
              </div>
              <div className="flex items-center justify-between border-b border-[#E5E1D8] pb-3">
                <div>
                  <div className="font-semibold">Data Table Density</div>
                  <div className="text-[#4A5568]">Optimize spacing between records for high-density operations</div>
                </div>
                <span className="rounded bg-amber-50 px-2.5 py-1 text-xs font-semibold text-amber-800">
                  {prefs.density === 'compact' ? 'Compact' : 'Comfortable (Default)'}
                </span>
              </div>
            </div>
          )}
        </Card>
      )}

      {/* Fixed Documentation Links (Resolving ADMIN-ISSUE-010) */}
      <div className="mt-8 border-t border-[#E5E1D8] pt-4 flex flex-wrap items-center justify-between text-xs text-[#4A5568] gap-2">
        <span>Forma Enterprise Security • All policy modifications require multi-admin quorum</span>
        <div className="flex items-center gap-3">
          <Link href="/admin/help" className="hover:text-[#B8955A] hover:underline flex items-center gap-1">
            Admin Runbooks <ExternalLink size={12} />
          </Link>
          <Link href="/admin/audit" className="hover:text-[#B8955A] hover:underline flex items-center gap-1">
            Audit Trail <ExternalLink size={12} />
          </Link>
        </div>
      </div>
      <ActionToast />
    </AdminShell>
  );
}

export { AdminSettingsPage };
