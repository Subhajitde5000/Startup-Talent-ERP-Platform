'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/lib/auth-context';
import { api } from '@/lib/api/client';
import {
  AppShell,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { UserProfileSkeleton } from './loading';

function formatMemberSince(iso) {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
  } catch {
    return '';
  }
}

function parseLines(value) {
  return String(value || '')
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
}

function StartupUserProfileInner() {
  const { user, loading, logout } = useAuth();
  const { toast } = useToast();
  const [companyName, setCompanyName] = useState('');

  useEffect(() => {
    if (!user) return;
    let active = true;
    api.organizations
      .mine()
      .then((orgs) => {
        if (!active || !Array.isArray(orgs)) return;
        const startupOrg = orgs.find((o) => o.kind === 'startup') || orgs[0];
        if (startupOrg?.name) setCompanyName(startupOrg.name);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user]);

  const name = user?.display_name || '';
  const title = user?.headline || '';
  const dinNumber = user?.din_number || '';
  const location = user?.region || '';
  const memberSince = formatMemberSince(user?.created_at);
  const education = user?.education || '';
  const priorRole = user?.prior_role || '';
  const educationItems = parseLines(education);
  const priorRoleItems = parseLines(priorRole);
  const bio = user?.bio || '';
  const founderVision = user?.founder_vision || '';

  const socialLinks = [
    { href: user?.linkedin_url || '', label: 'LinkedIn Profile' },
    { href: user?.twitter_url || '', label: 'Twitter / X' },
    { href: user?.github_url || '', label: 'GitHub Profile' },
    { href: user?.website_url || '', label: 'Website' },
  ].filter((link) => link.href);

  const handleShare = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(window.location.href);
      toast({ title: 'Personal profile link copied to clipboard.' });
    }
  };

  return (
    <AppShell role="startup" userName={name} userAvatarUrl={user?.avatar_url}>
      {loading ? (
        <UserProfileSkeleton />
      ) : (
        <>
          <PageHeader
            breadcrumbs={[
              { label: 'Workspace', href: '/startup/dashboard' },
              { label: 'Founder Personal Profile' },
            ]}
            title="Founder Personal Profile"
            subtitle="Your personal founder credentials, vision, and workspace profile."
            actions={
              <>
                <Link href="/startup/profile" className="fm-btn fm-btn--ghost">
                  <Icon name="startupProfile" size={16} />
                  Startup profile
                </Link>
                <Link href="/community/profile" className="fm-btn fm-btn--ghost">
                  <Icon name="community" size={16} />
                  <span>Community Profile</span>
                </Link>
                <Button variant="ghost" onClick={handleShare}>
                  <Icon name="integrations" size={16} />
                  Share
                </Button>
                <Link href="/startup/user-profile/edit" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
                  <Icon name="edit" size={16} />
                  Edit profile
                </Link>
                <Button variant="ghost" onClick={logout} style={{ color: '#B42318' }}>
                  <Icon name="logout" size={16} />
                  Sign out
                </Button>
              </>
            }
          />

          {/* Hero Row (2:1) */}
          <div className="fm-row">
            <Card variant="hero" style={{ flex: '2 1 520px', display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 18 }}>
                <Avatar name={name || user?.email} src={user?.avatar_url} size={72} className="fm-avatar--profile" />
                <div style={{ flex: '1 1 240px', minWidth: 0 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                    <h2 className="fm-display" style={{ margin: 0, fontSize: 24, lineHeight: 1.15 }}>
                      {name || user?.email || 'Founder'}
                    </h2>
                    <Badge variant="warn">Startup Founder</Badge>
                  </div>
                  {title && (
                    <p style={{ margin: '6px 0 0', fontSize: 15, color: '#DCEBE3' }}>{title}</p>
                  )}
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px 16px', marginTop: 10, fontSize: 13, color: '#BFD8CB' }}>
                    {location && (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <Icon name="info" size={14} />
                        {location}
                      </span>
                    )}
                    {education && <span>{education}</span>}
                    {dinNumber && <span>DIN: {dinNumber}</span>}
                    {memberSince && <span>Member since {memberSince}</span>}
                    {!location && !education && !dinNumber && (
                      <Link href="/startup/user-profile/edit" style={{ color: 'var(--fm-gold)', fontWeight: 600 }}>
                        Add details in Edit profile
                      </Link>
                    )}
                  </div>
                </div>
              </div>
            </Card>

            <Card variant="soft" style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12 }}>
              <div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15 }}>
                  <Icon name="startupProfile" size={18} />
                  <span>Associated Company</span>
                </div>
                {companyName && (
                  <p style={{ margin: '8px 0 0', fontSize: 15, fontWeight: 600, color: 'var(--fm-ink)' }}>
                    {companyName}
                  </p>
                )}
                <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                  Looking for pitch decks, financials, or your startup’s public profile?
                </p>
              </div>
              <Link href="/startup/profile" className="fm-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                Go to Startup Profile
                <Icon name="next" size={14} />
              </Link>
            </Card>
          </div>

          {/* Tabbed Sections */}
          <Tabs
            items={[
              {
                value: 'journey',
                label: 'Journey & Vision',
                content: (
                  <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                    <div style={{ flex: '1.5 1 520px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
                      <Card>
                        <h3 className="fm-display" style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                          <Icon name="users" size={18} />
                          Founder Biography &amp; Story
                        </h3>
                        {bio ? (
                          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.65, color: 'var(--fm-muted)', whiteSpace: 'pre-line' }}>
                            {bio}
                          </p>
                        ) : (
                          <EmptyState
                            icon="edit"
                            title="No biography yet"
                            description="Share your background and founder story so mentors and investors can get to know you."
                            actionLabel="Edit profile"
                            actionHref="/startup/user-profile/edit"
                          />
                        )}
                      </Card>

                      <Card>
                        <h3 className="fm-display" style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                          <Icon name="readiness" size={18} />
                          Founder Vision &amp; Mission
                        </h3>
                        {founderVision ? (
                          <p style={{ margin: 0, fontSize: 14, lineHeight: 1.65, color: 'var(--fm-muted)', whiteSpace: 'pre-line' }}>
                            {founderVision}
                          </p>
                        ) : (
                          <EmptyState
                            icon="readiness"
                            title="No founder vision yet"
                            description="Describe the long-term mission you are building toward."
                            actionLabel="Add founder vision"
                            actionHref="/startup/user-profile/edit"
                          />
                        )}
                      </Card>
                    </div>

                    <div style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
                      <Card>
                        <h3 className="fm-display" style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>
                          Verified Founder Channels
                        </h3>
                        {socialLinks.length > 0 ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            {socialLinks.map((link) => (
                              <a
                                key={link.label}
                                href={link.href}
                                target="_blank"
                                rel="noreferrer"
                                className="fm-btn fm-btn--ghost"
                                style={{ justifyContent: 'space-between', width: '100%' }}
                              >
                                <span>{link.label}</span>
                                <Icon name="openElsewhere" size={15} />
                              </a>
                            ))}
                          </div>
                        ) : (
                          <EmptyState
                            icon="openElsewhere"
                            title="No links added yet"
                            description="Add your LinkedIn, GitHub, X, or personal site in Edit profile."
                            actionLabel="Add links"
                            actionHref="/startup/user-profile/edit"
                          />
                        )}
                      </Card>

                      <Card variant="soft">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15 }}>
                          <Icon name="community" size={18} />
                          <span>Founders Lounge</span>
                        </div>
                        <p style={{ margin: '8px 0 12px', fontSize: 13, color: 'var(--fm-muted)' }}>
                          Connect with fellow founders, mentors, and operators in the community space.
                        </p>
                        <Link href="/startup/community" className="fm-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}>
                          Enter Founders Lounge
                          <Icon name="next" size={14} />
                        </Link>
                      </Card>
                    </div>
                  </div>
                ),
              },
              {
                value: 'equity',
                label: 'Equity & Cap Table',
                content: (
                  <EmptyState
                    icon="investors"
                    title="No equity records connected yet"
                    description="Your shareholding, vesting schedule, and cap table summary will appear here once rounds are tracked."
                    actionLabel="Open rounds"
                    actionHref="/startup/rounds"
                  />
                ),
              },
              {
                value: 'governance',
                label: 'Governance & Directorships',
                content: (
                  <Card>
                    <h3 className="fm-display" style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Icon name="policies" size={18} />
                      Directorships &amp; MCA Compliance
                    </h3>
                    {dinNumber ? (
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 0', borderTop: '1px solid var(--fm-track)' }}>
                        <div>
                          <div style={{ fontWeight: 600 }}>Director Identification Number (DIN)</div>
                          <div style={{ fontSize: 13, color: 'var(--fm-muted)' }}>{dinNumber}</div>
                        </div>
                        <Badge variant="soft">On file</Badge>
                      </div>
                    ) : (
                      <EmptyState
                        icon="policies"
                        title="No directorship records yet"
                        description="Add your DIN in Edit profile. Board positions and compliance records will appear here once connected."
                        actionLabel="Update DIN"
                        actionHref="/startup/user-profile/edit"
                      />
                    )}
                  </Card>
                ),
              },
              {
                value: 'credentials',
                label: 'Education & Track Record',
                content:
                  education || priorRole ? (
                    <Card>
                      <h3 className="fm-display" style={{ margin: '0 0 18px', fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Icon name="readiness" size={18} />
                        Education &amp; Career Timeline
                      </h3>
                      <div style={{ position: 'relative', paddingLeft: 24, display: 'flex', flexDirection: 'column', gap: 20 }}>
                        <div
                          aria-hidden="true"
                          style={{
                            position: 'absolute',
                            left: 7,
                            top: 8,
                            bottom: 8,
                            width: 2,
                            background: 'var(--fm-border)',
                          }}
                        />

                        {(title || companyName) && (
                          <div style={{ position: 'relative' }}>
                            <span
                              aria-hidden="true"
                              style={{
                                position: 'absolute',
                                left: -24,
                                top: 4,
                                width: 16,
                                height: 16,
                                borderRadius: '50%',
                                background: 'var(--fm-forest)',
                                border: '3px solid var(--fm-surface)',
                                boxShadow: '0 0 0 1px var(--fm-forest)',
                              }}
                            />
                            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                              <span style={{ fontWeight: 700, fontSize: 14, color: 'var(--fm-ink)' }}>
                                {title || 'Founder'}
                              </span>
                              <Badge variant="ok">Current</Badge>
                            </div>
                            {companyName && (
                              <div style={{ fontSize: 13, color: 'var(--fm-muted)', marginTop: 2 }}>
                                {companyName}
                              </div>
                            )}
                          </div>
                        )}

                        {priorRoleItems.map((item, idx) => (
                          <div key={`prior-${idx}`} style={{ position: 'relative' }}>
                            <span
                              aria-hidden="true"
                              style={{
                                position: 'absolute',
                                left: -24,
                                top: 4,
                                width: 16,
                                height: 16,
                                borderRadius: '50%',
                                background: 'var(--fm-surface)',
                                border: '3px solid var(--fm-ink)',
                              }}
                            />
                            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                              Prior Track Record
                            </div>
                            <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--fm-ink)', marginTop: 2 }}>
                              {item}
                            </div>
                          </div>
                        ))}

                        {educationItems.map((item, idx) => (
                          <div key={`edu-${idx}`} style={{ position: 'relative' }}>
                            <span
                              aria-hidden="true"
                              style={{
                                position: 'absolute',
                                left: -24,
                                top: 4,
                                width: 16,
                                height: 16,
                                borderRadius: '50%',
                                background: 'var(--fm-surface)',
                                border: '3px solid var(--fm-muted)',
                              }}
                            />
                            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                              Education &amp; Alma Mater
                            </div>
                            <div style={{ fontWeight: 600, fontSize: 14, color: 'var(--fm-ink)', marginTop: 2 }}>
                              {item}
                            </div>
                          </div>
                        ))}
                      </div>
                    </Card>
                  ) : (
                    <EmptyState
                      icon="readiness"
                      title="No education or prior role added"
                      description="Add your education and prior experience so investors and mentors know your background."
                      actionLabel="Edit profile"
                      actionHref="/startup/user-profile/edit"
                    />
                  ),
              },
            ]}
          />
        </>
      )}
    </AppShell>
  );
}

export default function StartupUserProfilePage() {
  return (
    <ToastProvider>
      <StartupUserProfileInner />
    </ToastProvider>
  );
}
