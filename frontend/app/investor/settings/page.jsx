'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Avatar,
  Badge,
  Button,
  Card,
  Icon,
  Modal,
  PageHeader,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { InvestorDisclaimer } from '../investor-data';
import { useAuth } from '@/lib/auth-context';
import { api, ApiError } from '@/lib/api/client';
import InvestorSettingsLoading from './loading';

const NOTIF_CATEGORIES = [
  'Suggested dealflow matches & saved searches',
  'Intro requests and founder replies',
  'Data room access & document uploads',
  'Diligence question responses',
  'Meeting invitations and schedule updates',
  'Offer counters and term sheet revisions',
  'Capital commitment & funds settlement',
  'Portfolio updates and reports',
];

const SECTIONS = [
  { id: 'Account', icon: 'users' },
  { id: 'Security', icon: 'trust' },
  { id: 'Verification', icon: 'done' },
  { id: 'Organization', icon: 'team' },
  { id: 'Notifications', icon: 'notifications' },
  { id: 'Privacy and visibility', icon: 'info' },
  { id: 'Investing preferences', icon: 'filter' },
  { id: 'Data room defaults', icon: 'documents' },
  { id: 'Danger zone', icon: 'warning' },
];

const notifSlug = (label) =>
  label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');

const defaultNotif = () =>
  Object.fromEntries(NOTIF_CATEGORIES.map((label) => [label, [true, true, false]]));

function SettingsContent() {
  const { user, refreshUser } = useAuth();
  const { toast } = useToast();

  const [notif, setNotif] = useState(defaultNotif);
  const [notifLoading, setNotifLoading] = useState(false);

  const [section, setSection] = useState('Account');
  const [modal, setModal] = useState(''); // '' | 'invite-member' | 'delete-acc'
  const [inviteEmail, setInviteEmail] = useState('');
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const [account, setAccount] = useState(() => ({
    fullName: user?.display_name || '',
    email: user?.email || '',
    phone: user?.phone || '',
    timezone: user?.timezone || 'Asia/Kolkata',
  }));
  const [profilePublic, setProfilePublic] = useState(() => user?.profile_public ?? true);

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
        const [inApp, email, push] = notif[label];
        items.push(
          { category: notifSlug(label), channel: 'in_app', is_enabled: inApp },
          { category: notifSlug(label), channel: 'email', is_enabled: email },
          { category: notifSlug(label), channel: 'push', is_enabled: push }
        );
      }
      await api.notificationPreferences.update(items);
      toast({ title: 'Notification preferences saved.', variant: 'success' });
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not save preferences.',
        variant: 'error',
      });
    } finally {
      setNotifLoading(false);
    }
  };

  const saveAccount = async (e) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      await api.users.updateMe({
        display_name: account.fullName,
        phone: account.phone || null,
        timezone: account.timezone,
      });
      await refreshUser();
      toast({ title: 'Account profile details updated.', variant: 'success' });
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not save your profile.',
        variant: 'error',
      });
    } finally {
      setSaving(false);
    }
  };

  const saveVisibility = async (value) => {
    const next = value !== 'stealth';
    setProfilePublic(next);
    try {
      await api.users.updateMe({ profile_public: next });
      await refreshUser();
      toast({ title: 'Visibility updated.', variant: 'success' });
    } catch (err) {
      setProfilePublic(!next);
      toast({
        title: err instanceof ApiError ? err.message : 'Could not save visibility.',
        variant: 'error',
      });
    }
  };

  const submitDeleteRequest = async () => {
    if (deleting) return;
    setDeleting(true);
    try {
      await api.users.createDeleteRequest();
      toast({ title: 'Deletion request submitted.', variant: 'success' });
      setModal('');
    } catch (err) {
      toast({
        title:
          err instanceof ApiError && err.code === 'CONFLICT'
            ? 'You already have an open data request.'
            : err instanceof ApiError
              ? err.message
              : 'Could not submit the request.',
        variant: 'error',
      });
      setModal('');
    } finally {
      setDeleting(false);
    }
  };

  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Deal flow', href: '/investor/dashboard' },
            { label: 'Settings' },
          ]}
          title="Investor workspace settings"
          subtitle="Configure your investor account, security, organization members, notification digests and privacy."
        />

        <Card variant="soft">
          <div
            style={{
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
              flexWrap: 'wrap',
              fontSize: 13,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Icon name="trust" size={16} />
              <span>
                Verified Institutional &amp; Individual Investor Status:{' '}
                <strong>Active &amp; Compliant</strong>
              </span>
            </div>
            <Badge variant="green">Full Access Level</Badge>
          </div>
        </Card>

        <div className="fm-row" style={{ alignItems: 'flex-start' }}>
          {/* Left Settings Sub-Navigation */}
          <Card style={{ flex: '1 1 220px', maxWidth: 260, minWidth: 0, padding: 10 }}>
            <nav aria-label="Settings sections" style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {SECTIONS.map((s) => {
                const active = section === s.id;
                const isDanger = s.id === 'Danger zone';
                return (
                  <button
                    key={s.id}
                    type="button"
                    onClick={() => setSection(s.id)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      width: '100%',
                      minHeight: 40,
                      padding: '8px 12px',
                      borderRadius: 'var(--fm-r-sm)',
                      border: 0,
                      background: active
                        ? isDanger
                          ? 'var(--fm-amber-bg)'
                          : 'var(--fm-green-soft)'
                        : 'transparent',
                      color: active
                        ? isDanger
                          ? 'var(--fm-amber-ink)'
                          : 'var(--fm-green-deep)'
                        : 'var(--fm-muted)',
                      fontWeight: active ? 600 : 500,
                      fontSize: 13,
                      textAlign: 'left',
                      cursor: 'pointer',
                    }}
                  >
                    <Icon name={s.icon} size={16} />
                    <span>{s.id}</span>
                  </button>
                );
              })}
            </nav>
          </Card>

          {/* Right Content Column */}
          <div
            key={section}
            style={{
              flex: '3 1 420px',
              minWidth: 0,
              animation: 'fmTabIn 150ms var(--fm-ease-out)',
            }}
          >
            <style>{'@keyframes fmTabIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }'}</style>

            {section === 'Account' && (
              <Card>
                <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 700 }}>
                  Personal &amp; professional profile
                </h2>
                <form
                  onSubmit={saveAccount}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                    gap: 14,
                  }}
                >
                  <label
                    htmlFor="acc-name"
                    style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
                  >
                    Full legal name
                    <input
                      id="acc-name"
                      className="fm-input"
                      value={account.fullName}
                      onChange={(e) => setAccount({ ...account, fullName: e.target.value })}
                    />
                  </label>

                  <label
                    htmlFor="acc-email"
                    style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
                  >
                    Primary email
                    <input
                      id="acc-email"
                      type="email"
                      className="fm-input"
                      value={account.email}
                      disabled
                    />
                  </label>

                  <label
                    htmlFor="acc-phone"
                    style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
                  >
                    Phone number
                    <input
                      id="acc-phone"
                      className="fm-input"
                      value={account.phone}
                      onChange={(e) => setAccount({ ...account, phone: e.target.value })}
                    />
                  </label>

                  <label
                    htmlFor="acc-tz"
                    style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
                  >
                    Time zone
                    <select
                      id="acc-tz"
                      className="fm-select"
                      value={account.timezone}
                      onChange={(e) => setAccount({ ...account, timezone: e.target.value })}
                    >
                      <option value="Asia/Kolkata">Asia/Kolkata (IST · UTC+5:30)</option>
                      <option value="Asia/Singapore">Asia/Singapore (SGT · UTC+8:00)</option>
                      <option value="Europe/London">Europe/London (GMT · UTC+0:00)</option>
                      {!['Asia/Kolkata', 'Asia/Singapore', 'Europe/London'].includes(account.timezone) && (
                        <option value={account.timezone}>{account.timezone}</option>
                      )}
                    </select>
                  </label>

                  <div style={{ gridColumn: '1 / -1', paddingTop: 4 }}>
                    <Button type="submit" variant="primary" loading={saving}>
                      {saving ? 'Saving…' : 'Save account profile'}
                    </Button>
                  </div>
                </form>
              </Card>
            )}

            {section === 'Security' && (
              <Card>
                <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 700 }}>
                  Security &amp; authentication
                </h2>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div
                    style={{
                      border: '1px solid var(--fm-border)',
                      borderRadius: 'var(--fm-r-md)',
                      padding: 14,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div>
                      <strong style={{ fontSize: 13.5 }}>Two-Factor Authentication (2FA)</strong>
                      <div className="fm-muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                        Authenticator app (TOTP) enabled
                      </div>
                    </div>
                    <Badge variant="green">Enabled</Badge>
                  </div>

                  <div
                    style={{
                      border: '1px solid var(--fm-border)',
                      borderRadius: 'var(--fm-r-md)',
                      padding: 14,
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      flexWrap: 'wrap',
                    }}
                  >
                    <div>
                      <strong style={{ fontSize: 13.5 }}>Active session</strong>
                      <div className="fm-muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                        Current browser session
                      </div>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() =>
                        toast({ title: 'Terminated all remote sessions.', variant: 'success' })
                      }
                      style={{ color: 'var(--fm-amber-ink)' }}
                    >
                      Sign out other devices
                    </Button>
                  </div>
                </div>
              </Card>
            )}

            {section === 'Verification' && (
              <Card>
                <h2 className="fm-display" style={{ margin: '0 0 10px', fontSize: 18, fontWeight: 700 }}>
                  Investor compliance verification
                </h2>
                <p className="fm-muted" style={{ margin: '0 0 14px', fontSize: 13.5, lineHeight: 1.6 }}>
                  Accredited investor documents are verified against your investor organization
                  profile.
                </p>
                <Button
                  variant="ghost"
                  onClick={() =>
                    toast({ title: 'Investor certification documents displayed.', variant: 'info' })
                  }
                >
                  <Icon name="documents" size={16} />
                  View accreditation records
                </Button>
              </Card>
            )}

            {section === 'Organization' && (
              <Card>
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    marginBottom: 14,
                    flexWrap: 'wrap',
                  }}
                >
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                    Team members &amp; roles
                  </h2>
                  <Button variant="primary" size="sm" onClick={() => setModal('invite-member')}>
                    <Icon name="add" size={16} />
                    Invite colleague
                  </Button>
                </div>

                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    padding: '12px 0',
                    borderTop: '1px solid var(--fm-border)',
                    borderBottom: '1px solid var(--fm-border)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                    <Avatar name={user?.display_name || 'Investor'} size={36} />
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 13.5 }}>
                        {user?.display_name || 'Investor account'}
                      </div>
                      <div className="fm-muted" style={{ fontSize: 12.5 }}>
                        {user?.email || '—'}
                      </div>
                    </div>
                  </div>
                  <Badge variant="green">Active</Badge>
                </div>
              </Card>
            )}

            {section === 'Notifications' && (
              <Card>
                <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 700 }}>
                  Notification &amp; digest preferences
                </h2>
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--fm-border)', color: 'var(--fm-muted)' }}>
                        <th style={{ padding: '10px 8px' }}>Category</th>
                        <th style={{ padding: '10px 8px', textAlign: 'center' }}>In-app</th>
                        <th style={{ padding: '10px 8px', textAlign: 'center' }}>Email</th>
                        <th style={{ padding: '10px 8px', textAlign: 'center' }}>Push</th>
                      </tr>
                    </thead>
                    <tbody>
                      {NOTIF_CATEGORIES.map((cat) => (
                        <tr key={cat} style={{ borderBottom: '1px solid var(--fm-border)' }}>
                          <td style={{ padding: '10px 8px', fontWeight: 500 }}>{cat}</td>
                          {[0, 1, 2].map((c) => (
                            <td key={c} style={{ padding: '10px 8px', textAlign: 'center' }}>
                              <input
                                type="checkbox"
                                aria-label={`${cat} ${['in-app', 'email', 'push'][c]}`}
                                checked={notif[cat][c]}
                                onChange={(e) => {
                                  const next = { ...notif, [cat]: [...notif[cat]] };
                                  next[cat][c] = e.target.checked;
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
                <div style={{ marginTop: 16 }}>
                  <Button variant="primary" loading={notifLoading} onClick={saveNotif}>
                    {notifLoading ? 'Saving…' : 'Save preferences'}
                  </Button>
                </div>
              </Card>
            )}

            {section === 'Privacy and visibility' && (
              <Card>
                <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 700 }}>
                  Profile visibility &amp; discovery status
                </h2>
                <label
                  htmlFor="vis-select"
                  style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
                >
                  Investor directory visibility
                  <select
                    id="vis-select"
                    className="fm-select"
                    value={profilePublic ? 'visible' : 'stealth'}
                    onChange={(e) => saveVisibility(e.target.value)}
                  >
                    <option value="visible">
                      Visible to startups I contact or who match my thesis
                    </option>
                    <option value="public">Publicly discoverable by all verified startups</option>
                    <option value="stealth">Stealth mode (Hidden from discover directory)</option>
                  </select>
                </label>
              </Card>
            )}

            {section === 'Investing preferences' && (
              <Card>
                <h2 className="fm-display" style={{ margin: '0 0 10px', fontSize: 18, fontWeight: 700 }}>
                  Investment thesis &amp; match criteria
                </h2>
                <p className="fm-muted" style={{ margin: '0 0 14px', fontSize: 13.5, lineHeight: 1.6 }}>
                  Manage preferred sectors, stages (Pre-seed, Seed, Series A), ticket ranges and
                  instruments in your dealflow feed.
                </p>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <Button
                    variant="primary"
                    onClick={() => toast({ title: 'Preferences saved.', variant: 'success' })}
                  >
                    Update criteria
                  </Button>
                  <Link href="/investor/profile/edit" className="fm-btn fm-btn--ghost">
                    Edit investor profile
                    <Icon name="next" size={16} />
                  </Link>
                </div>
              </Card>
            )}

            {section === 'Data room defaults' && (
              <Card>
                <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 700 }}>
                  Data room inspection preferences
                </h2>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    toast({ title: 'Data room defaults updated.', variant: 'success' });
                  }}
                  style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
                >
                  <label
                    htmlFor="watermark-name"
                    style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
                  >
                    Watermark display string
                    <input
                      id="watermark-name"
                      className="fm-input"
                      defaultValue={user?.display_name || ''}
                      placeholder="Your name · Organization"
                    />
                  </label>
                  <div>
                    <Button type="submit" variant="primary">
                      Save defaults
                    </Button>
                  </div>
                </form>
              </Card>
            )}

            {section === 'Danger zone' && (
              <Card variant="warn">
                <h2 className="fm-display" style={{ margin: '0 0 8px', fontSize: 18, fontWeight: 700 }}>
                  Danger zone
                </h2>
                <p className="fm-muted" style={{ margin: '0 0 14px', fontSize: 13.5, lineHeight: 1.6 }}>
                  Temporarily pause inbound founder requests or delete your investor account.
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => toast({ title: 'Inbound requests paused.', variant: 'info' })}
                  >
                    Pause inbound requests
                  </Button>
                  <Button
                    type="button"
                    variant="dark"
                    onClick={() => setModal('delete-acc')}
                  >
                    Delete investor account
                  </Button>
                </div>
              </Card>
            )}
          </div>
        </div>

        <InvestorDisclaimer
          onLearnMore={() => toast({ title: 'Platform disclaimer opened.', variant: 'info' })}
        />

        {/* Invite Member Modal */}
        <Modal
          open={modal === 'invite-member'}
          onOpenChange={(open) => {
            if (!open) setModal('');
          }}
          title="Invite team colleague"
          description="Send an organization invitation to collaborate on diligence and term sheets."
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              toast({ title: `Invitation sent to ${inviteEmail}.`, variant: 'success' });
              setModal('');
              setInviteEmail('');
            }}
            style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 12 }}
          >
            <label
              htmlFor="inv-email"
              style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
            >
              Colleague email address
              <input
                id="inv-email"
                type="email"
                required
                className="fm-input"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="colleague@firm.example"
              />
            </label>

            <label
              htmlFor="inv-role"
              style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}
            >
              Role
              <select id="inv-role" className="fm-select">
                <option>Associate (View &amp; diligence only)</option>
                <option>Partner (Diligence &amp; term sheet drafting)</option>
                <option>Admin (Full organization governance)</option>
              </select>
            </label>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
              <Button type="button" variant="ghost" onClick={() => setModal('')}>
                Cancel
              </Button>
              <Button type="submit" variant="primary">
                Send invitation
              </Button>
            </div>
          </form>
        </Modal>

        {/* Delete Account Modal */}
        <Modal
          open={modal === 'delete-acc'}
          onOpenChange={(open) => {
            if (!open) setModal('');
          }}
          title="Delete account"
          description="Active capital commitments, executed NDA records and signed SAFE agreements must be resolved with startups prior to deleting your institutional account."
        >
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
            <Button type="button" variant="ghost" onClick={() => setModal('')}>
              Close
            </Button>
            <Button
              type="button"
              variant="primary"
              loading={deleting}
              onClick={submitDeleteRequest}
            >
              {deleting ? 'Submitting…' : 'Request deletion'}
            </Button>
          </div>
        </Modal>
      </div>
    </AppShell>
  );
}

export default function InvestorSettingsPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<InvestorSettingsLoading />}>
        <SettingsContent />
      </Suspense>
    </ToastProvider>
  );
}
