'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Banner,
  Button,
  Card,
  Modal,
  PageHeader,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { useAuth } from '@/lib/auth-context';
import { api, ApiError } from '@/lib/api/client';
import { MentorSettingsSkeleton } from './loading';

const NOTIF_CATEGORIES = [
  'Requests and invitations',
  'Sessions',
  'Summary reminders',
  'Sign-offs and deliverables',
  'Messages',
  'Payments and tax',
  'Agreements',
  'Reviews and impact',
  'Investor events',
  'Platform updates',
  'Security alerts',
];

const notifSlug = (label) => label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

const defaultNotif = () =>
  Object.fromEntries(NOTIF_CATEGORIES.map((label, i) => [label, [true, i === 10 || i < 8, false]]));

const INPUT_STYLE = {
  width: '100%',
  minHeight: 42,
  padding: '8px 12px',
  borderRadius: 'var(--fm-r-sm)',
  border: '1px solid var(--fm-border)',
  background: 'var(--fm-surface)',
  color: 'var(--fm-ink)',
  fontSize: 13,
};

const SECTIONS = [
  'Account',
  'Security',
  'Notifications',
  'Privacy and visibility',
  'Mentoring preferences',
  'Payments and payouts',
  'Connected accounts',
  'Roles',
  'Help and legal',
  'Danger zone',
];

function MentorSettingsContent() {
  const { user, refreshUser } = useAuth();
  const { toast } = useToast();

  const [notif, setNotif] = useState(defaultNotif);
  const [notifLoading, setNotifLoading] = useState(false);

  const [section, setSection] = useState('Account');
  const [modal, setModal] = useState('');
  const [saving, setSaving] = useState(false);
  const [account, setAccount] = useState(() => ({
    fullName: user?.display_name || '',
    email: user?.email || '',
    timezone: user?.timezone || 'Asia/Kolkata',
    phone: user?.phone || '',
  }));
  const [profilePublic, setProfilePublic] = useState(() => user?.profile_public ?? true);

  const notify = (x, variant = 'success') => {
    toast({ title: x, variant });
  };

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const data = await api.notificationPreferences.get();
        if (cancelled) return;
        if (data.items.length) {
          setNotif((prev) => {
            const next = { ...prev };
            for (const item of data.items) {
              const label = NOTIF_CATEGORIES.find((l) => notifSlug(l) === item.category);
              if (!label) continue;
              const ch = { in_app: 0, email: 1, push: 2 }[item.channel];
              if (ch != null) next[label][ch] = item.is_enabled;
            }
            return next;
          });
        }
      } catch {
        // no saved rows yet — defaults apply
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const saveNotif = async () => {
    if (notifLoading) return;
    setNotifLoading(true);
    try {
      const items = [];
      for (const label of NOTIF_CATEGORIES) {
        if (label === 'Security alerts') continue;
        const [inApp, email, push] = notif[label];
        items.push(
          { category: notifSlug(label), channel: 'in_app', is_enabled: inApp },
          { category: notifSlug(label), channel: 'email', is_enabled: email },
          { category: notifSlug(label), channel: 'push', is_enabled: push },
        );
      }
      await api.notificationPreferences.update(items);
      notify('Preferences saved.');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not save preferences.', 'error');
    } finally {
      setNotifLoading(false);
    }
  };

  const saveChanges = async () => {
    if (saving) return;
    setSaving(true);
    try {
      if (section === 'Account') {
        await api.users.updateMe({
          display_name: account.fullName,
          timezone: account.timezone,
          phone: account.phone || null,
        });
      } else if (section === 'Privacy and visibility') {
        await api.users.updateMe({ profile_public: profilePublic });
      }
      await refreshUser();
      notify('Changes saved.');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not save changes.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const submitDeleteRequest = async () => {
    try {
      await api.users.createDeleteRequest();
      notify('Deletion request submitted.');
    } catch (err) {
      notify(
        err instanceof ApiError && err.code === 'CONFLICT'
          ? 'You already have an open data request.'
          : err instanceof ApiError
            ? err.message
            : 'Could not submit the request.',
        'error',
      );
    }
    setModal('');
  };

  return (
    <AppShell role="mentor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Mentor workspace', href: '/mentor/dashboard' },
            { label: 'Settings' },
          ]}
          title="Settings"
          subtitle="Manage your mentor account, preferences and privacy."
        />

        <Banner>
          <strong>Your mentor profile is under review.</strong> Messages are limited to admin and support until your profile is approved. Other mentor tools remain available.{' '}
          <Link href="/mentor/profile" className="fm-link" style={{ marginLeft: 4 }}>
            View application status
          </Link>
        </Banner>

        {/* Settings Layout: Left sub-navigation + Right content */}
        <div className="fm-row">
          <Card style={{ flex: '0 1 240px', minWidth: 210, height: 'fit-content', padding: 10 }}>
            <nav aria-label="Settings sections" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {SECTIONS.map((x) => {
                const active = section === x;
                return (
                  <button
                    type="button"
                    key={x}
                    onClick={() => setSection(x)}
                    style={{
                      minHeight: 40,
                      width: '100%',
                      padding: '0 12px',
                      borderRadius: 'var(--fm-r-sm)',
                      border: 0,
                      textAlign: 'left',
                      fontSize: 13,
                      fontWeight: active ? 700 : 500,
                      background: active ? 'var(--fm-green-deep)' : 'transparent',
                      color: active ? 'var(--fm-cream)' : 'var(--fm-ink)',
                      cursor: 'pointer',
                    }}
                  >
                    {x}
                  </button>
                );
              })}
            </nav>
          </Card>

          <div style={{ flex: '2 1 360px', minWidth: 0 }}>
            <Card variant={section === 'Danger zone' ? 'warn' : 'lg'}>
              <h2 className="fm-section-title" style={{ marginBottom: 8 }}>{section}</h2>
              <p className="fm-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
                {section === 'Account'
                  ? 'Name, email, phone, language and Asia/Kolkata time zone.'
                  : section === 'Security'
                    ? 'Password, two-factor authentication, active sessions and security activity.'
                    : section === 'Notifications'
                      ? 'Set in-app, email and push preferences. Security alerts stay on.'
                      : section === 'Privacy and visibility'
                        ? 'Control mentor profile and public impact visibility, data export and deletion.'
                        : section === 'Mentoring preferences'
                          ? 'Profile, availability, capacity, pricing and agreement defaults.'
                          : section === 'Payments and payouts'
                            ? 'Payout method and tax details are managed in Earnings.'
                            : section === 'Connected accounts'
                              ? 'Google, Microsoft, read-only calendar sync and LinkedIn.'
                              : section === 'Roles'
                                ? 'Mentor role active. Add roles and choose your default sign-in role.'
                                : section === 'Help and legal'
                                  ? 'Terms, privacy, mentor code of conduct and platform disclaimer.'
                                  : 'Pause mentoring, close mentor role or delete account. Unresolved items can block closure.'}
              </p>

              {section === 'Account' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 16 }}>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                      <span className="fm-eyebrow">Full name</span>
                      <input
                        value={account.fullName}
                        onChange={(e) => setAccount({ ...account, fullName: e.target.value })}
                        style={INPUT_STYLE}
                      />
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                      <span className="fm-eyebrow">Email address</span>
                      <input
                        value={account.email}
                        disabled
                        style={{ ...INPUT_STYLE, background: 'var(--fm-bg)', color: 'var(--fm-muted)' }}
                      />
                    </label>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                      <span className="fm-eyebrow">Time zone</span>
                      <select
                        value={account.timezone}
                        onChange={(e) => setAccount({ ...account, timezone: e.target.value })}
                        style={INPUT_STYLE}
                      >
                        <option value={account.timezone || 'Asia/Kolkata'}>
                          {account.timezone || 'Asia/Kolkata'}
                        </option>
                        <option value="Asia/Kolkata">Asia/Kolkata (IST · UTC+5:30)</option>
                        <option value="Europe/Berlin">Europe/Berlin (CET · UTC+1)</option>
                        <option value="America/New_York">America/New_York (ET · UTC−5)</option>
                      </select>
                    </label>
                    <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12, fontWeight: 600 }}>
                      <span className="fm-eyebrow">Phone number</span>
                      <input
                        value={account.phone}
                        onChange={(e) => setAccount({ ...account, phone: e.target.value })}
                        style={INPUT_STYLE}
                      />
                    </label>
                  </div>
                </div>
              )}

              {section === 'Notifications' && (
                <div style={{ marginTop: 16 }}>
                  <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13 }}>
                      <thead>
                        <tr style={{ borderBottom: '1px solid var(--fm-border)', color: 'var(--fm-muted)', fontSize: 12 }}>
                          <th style={{ padding: '8px 0', textAlign: 'left', fontWeight: 600 }}>Category</th>
                          <th style={{ padding: '8px 6px', textAlign: 'center', fontWeight: 600 }}>In-app</th>
                          <th style={{ padding: '8px 6px', textAlign: 'center', fontWeight: 600 }}>Email</th>
                          <th style={{ padding: '8px 6px', textAlign: 'center', fontWeight: 600 }}>Push</th>
                        </tr>
                      </thead>
                      <tbody>
                        {NOTIF_CATEGORIES.map((x, i) => (
                          <tr key={x} style={{ borderBottom: '1px solid var(--fm-border)' }}>
                            <td style={{ padding: '10px 0' }}>{x}</td>
                            {[0, 1, 2].map((c) => (
                              <td key={c} style={{ textAlign: 'center', padding: '10px 6px' }}>
                                <input
                                  aria-label={`${x} ${['in-app', 'email', 'push'][c]}`}
                                  type="checkbox"
                                  checked={notif[x][c]}
                                  disabled={i === 10}
                                  onChange={(e) => {
                                    const next = { ...notif, [x]: [...notif[x]] };
                                    next[x][c] = e.target.checked;
                                    setNotif(next);
                                  }}
                                />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10, marginTop: 14, fontSize: 13 }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                      <span>Digest</span>
                      <select
                        style={{
                          minHeight: 36,
                          padding: '0 10px',
                          borderRadius: 'var(--fm-r-sm)',
                          border: '1px solid var(--fm-border)',
                          background: 'var(--fm-surface)',
                        }}
                      >
                        <option>Instant</option>
                        <option>Daily</option>
                        <option>Weekly</option>
                      </select>
                    </label>
                    <span className="fm-muted">· Quiet hours 9 PM–8 AM</span>
                  </div>
                  <div style={{ marginTop: 16 }}>
                    <Button variant="dark" loading={notifLoading} disabled={notifLoading} onClick={saveNotif}>
                      {notifLoading ? 'Saving…' : 'Save preferences'}
                    </Button>
                  </div>
                </div>
              )}

              {section === 'Privacy and visibility' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 14, fontSize: 13 }}>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input
                      aria-label="Profile visible to opted-in startups"
                      type="checkbox"
                      checked={profilePublic}
                      onChange={(e) => setProfilePublic(e.target.checked)}
                    />
                    <span>Profile visible to opted-in startups</span>
                  </label>
                  <label style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input aria-label="Toggle option" type="checkbox" />
                    <span>Public impact record</span>
                  </label>
                  <div style={{ marginTop: 4 }}>
                    <Link href="/mentor/impact" className="fm-link">
                      Manage impact visibility
                    </Link>
                  </div>
                </div>
              )}

              {section === 'Mentoring preferences' && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginTop: 14, fontSize: 13 }}>
                  <Link href="/mentor/profile" className="fm-link">Profile</Link>
                  <span className="fm-muted">·</span>
                  <Link href="/mentor/sessions" className="fm-link">Availability</Link>
                  <span className="fm-muted">·</span>
                  <Link href="/mentor/agreements" className="fm-link">Pricing and agreements</Link>
                </div>
              )}

              {section === 'Payments and payouts' && (
                <div style={{ marginTop: 14 }}>
                  <Link href="/mentor/earnings" className="fm-link" style={{ fontSize: 13 }}>
                    Open earnings settings
                  </Link>
                </div>
              )}

              {section === 'Danger zone' && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 16 }}>
                  <Button variant="ghost" onClick={() => setModal('pause')}>
                    Pause mentoring
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => notify('Resolve active mentorships, sign-offs and payout first.', 'info')}
                  >
                    Check role closure
                  </Button>
                  <Button
                    variant="ghost"
                    onClick={() => setModal('delete-account')}
                    style={{ color: 'var(--fm-amber-ink)', borderColor: 'var(--fm-amber-border)' }}
                  >
                    Delete account
                  </Button>
                </div>
              )}

              {section === 'Security' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 14 }}>
                  <Banner>Add two-factor authentication to protect your account.</Banner>
                  <div>
                    <Button variant="ghost" onClick={() => setModal('reauth')}>
                      Set up 2FA · Sign out everywhere
                    </Button>
                  </div>
                </div>
              )}

              {(section === 'Account' || section === 'Privacy and visibility') && (
                <div style={{ marginTop: 18 }}>
                  <Button variant="dark" loading={saving} disabled={saving} onClick={saveChanges}>
                    {saving ? 'Saving…' : 'Save changes'}
                  </Button>
                </div>
              )}
            </Card>
          </div>
        </div>

        {/* Modals */}
        <Modal
          open={Boolean(modal)}
          onOpenChange={(open) => {
            if (!open) setModal('');
          }}
          title={
            modal === 'pause'
              ? 'Pause mentoring'
              : modal === 'delete-account'
                ? 'Delete account confirmation'
                : 'Security re-authentication'
          }
          footer={
            <>
              <Button variant="ghost" onClick={() => setModal('')}>
                Cancel
              </Button>
              <Button
                variant={modal === 'delete-account' ? 'dark' : 'primary'}
                onClick={() => {
                  if (modal === 'delete-account') {
                    submitDeleteRequest();
                  } else {
                    notify('Confirmed.');
                    setModal('');
                  }
                }}
              >
                Confirm
              </Button>
            </>
          }
        >
          {modal === 'pause' ? (
            <p className="fm-muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>
              Pausing hides your profile from discovery and stops new requests. Existing mentorships remain active until concluded.
            </p>
          ) : modal === 'delete-account' ? (
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: 'var(--fm-amber-ink)' }}>
              Are you sure you want to delete your account? All data, records and pending payouts must be fully settled before closure.
            </p>
          ) : (
            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
              <span>Current password</span>
              <input
                aria-label="Current password"
                type="password"
                style={INPUT_STYLE}
              />
            </label>
          )}
        </Modal>
      </div>
    </AppShell>
  );
}

export default function MentorSettingsPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<MentorSettingsSkeleton />}>
        <MentorSettingsContent />
      </Suspense>
    </ToastProvider>
  );
}
