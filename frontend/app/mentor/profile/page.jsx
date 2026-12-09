'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { useAuth } from '@/lib/auth-context';
import { api, ApiError } from '@/lib/api/client';
import { mapMentorProfile } from './mentor-profile-helpers';
import WeeklyAvailabilitySection from './weekly-availability';
import { MentorProfileSkeleton } from './loading';

const ADVISED_STATUSES = new Set(['active', 'paused', 'completed']);

const TAB_OPTIONS = [
  { value: 'overview', label: 'Overview & Philosophy' },
  { value: 'availability', label: 'Availability Slots' },
  { value: 'expertise', label: 'Domain Expertise' },
  { value: 'startups', label: 'Advised Startups & Reviews' },
  { value: 'credentials', label: 'Background & Details' },
];

function MentorProfileContent() {
  const { toast } = useToast();
  const { user, logout } = useAuth();
  const [activeTab, setActiveTab] = useState('overview');
  const [loadStatus, setLoadStatus] = useState('loading');
  const [loadError, setLoadError] = useState('');
  const [profile, setProfile] = useState(null);
  const [impact, setImpact] = useState(null);
  const [advisedStartups, setAdvisedStartups] = useState([]);
  const [reviewsData, setReviewsData] = useState({ items: [], total: 0 });

  const notify = (msg) => {
    toast({ title: msg, variant: 'success' });
  };

  const hydrate = async (me) => {
    if (!me) return;
    setLoadError('');
    try {
      const [mentorRes, impactRes, startupsRes, reviewsRes] = await Promise.allSettled([
        api.mentorProfile.me(),
        api.mentorWorkspace.impact(),
        api.mentorships.mentorStartups({ limit: 50 }),
        api.reviews.forMentor({ limit: 20 }),
      ]);

      if (mentorRes.status === 'rejected') {
        throw mentorRes.reason;
      }

      setProfile(mapMentorProfile(me, mentorRes.value));
      setImpact(impactRes.status === 'fulfilled' ? impactRes.value : null);
      setAdvisedStartups(
        startupsRes.status === 'fulfilled'
          ? (startupsRes.value?.items || []).filter((m) => ADVISED_STATUSES.has(m.status))
          : []
      );
      setReviewsData(
        reviewsRes.status === 'fulfilled' && reviewsRes.value
          ? { items: reviewsRes.value.items || [], total: reviewsRes.value.total ?? 0 }
          : { items: [], total: 0 }
      );
      setLoadStatus('ready');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not load your profile.';
      setLoadError(msg);
      setLoadStatus('error');
    }
  };

  const reload = () => {
    setLoadStatus('loading');
    hydrate(user);
  };

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams(window.location.search);
    if (params.get('tab') === 'availability' || window.location.hash === '#availability') {
      setActiveTab('availability');
    }
  }, []);

  useEffect(() => {
    if (user?.id) {
      hydrate(user);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, user?.display_name, user?.prior_role, user?.region, user?.linkedin_url]);

  const socialLinks = profile
    ? [
        { key: 'linkedin', label: 'LinkedIn Profile', href: profile.social.linkedin },
        { key: 'github', label: 'GitHub', href: profile.social.github },
        { key: 'twitter', label: 'X / Twitter', href: profile.social.twitter },
        { key: 'website', label: 'Website', href: profile.social.website },
      ].filter((item) => Boolean(item.href))
    : [];

  return (
    <AppShell role="mentor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Mentor workspace', href: '/mentor/dashboard' },
            { label: 'Mentor Profile' },
          ]}
          title="Advisory Profile & Credentials"
          subtitle="How founders see your expertise, availability, and advisory track record."
          actions={
            <>
              <Link href="/community/profile" className="fm-btn fm-btn--ghost">
                <Icon name="community" size={16} />
                <span>Community Profile</span>
              </Link>
              <Button
                variant="ghost"
                onClick={() => {
                  if (navigator.clipboard) {
                    navigator.clipboard.writeText(window.location.href);
                    notify('Profile link copied to clipboard.');
                  }
                }}
              >
                <Icon name="integrations" size={16} />
                <span>Share Profile</span>
              </Button>
              <Link href="/mentor/profile/edit" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
                <Icon name="edit" size={16} />
                <span>Edit Profile</span>
              </Link>
              <Button variant="ghost" onClick={logout} style={{ color: '#B42318' }}>
                <Icon name="logout" size={16} />
                <span>Sign out</span>
              </Button>
            </>
          }
        />

        {loadStatus === 'loading' && <MentorProfileSkeleton />}

        {loadStatus === 'error' && (
          <Card variant="warn">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Icon name="warning" size={18} />
                <span>{loadError || 'Could not load your profile.'}</span>
              </div>
              <Button variant="sm" onClick={reload}>
                Retry
              </Button>
            </div>
          </Card>
        )}

        {loadStatus === 'ready' && profile && (
          <>
            {/* Hero Row (2:1): Mentor Identity + Advisory Fee & Availability */}
            <div className="fm-row">
              <Card variant="hero" style={{ flex: '2 1 380px', minWidth: 0 }}>
                <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', height: '100%', gap: 18 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16 }}>
                    <Avatar
                      name={profile.name || 'Mentor'}
                      src={profile.avatarUrl || undefined}
                      size={72}
                    />
                    <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                        <h2 className="fm-display" style={{ margin: 0, fontSize: 26, fontWeight: 800, color: 'var(--fm-cream)', letterSpacing: '-0.02em' }}>
                          {profile.name}
                        </h2>
                        <Badge variant={profile.verified ? 'green' : 'warn'}>
                          {profile.verified ? 'Verified Mentor' : 'Unverified'}
                        </Badge>
                      </div>
                      <p style={{ margin: '6px 0 0', fontSize: 14, color: 'rgba(246, 241, 231, 0.88)' }}>
                        {profile.title || 'Add your professional headline in Edit Profile'}
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginTop: 10, fontSize: 12, color: 'rgba(246, 241, 231, 0.78)' }}>
                        {profile.organization && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                            <Icon name="startupProfile" size={13} />
                            <span>{profile.organization}</span>
                          </span>
                        )}
                        {profile.location && (
                          <span>{profile.location}</span>
                        )}
                        {profile.yearsExperience != null && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                            <Icon name="hiring" size={13} />
                            <span>{profile.yearsExperience}+ yrs experience</span>
                          </span>
                        )}
                        {profile.handle && (
                          <span>@{profile.handle}</span>
                        )}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, borderTop: '1px solid rgba(246, 241, 231, 0.16)', paddingTop: 14 }}>
                    <div style={{ fontSize: 13, color: 'rgba(246, 241, 231, 0.88)' }}>
                      Status:{' '}
                      <strong style={{ color: 'var(--fm-gold)' }}>
                        {profile.isAvailable ? 'Accepting Requests' : 'Paused'}
                      </strong>
                      {profile.availabilityStatus ? ` · ${profile.availabilityStatus}` : ''}
                    </div>
                    <Button
                      variant="light"
                      onClick={() => setActiveTab('availability')}
                    >
                      <Icon name="calendar" size={16} />
                      <span>Manage Availability Slots</span>
                    </Button>
                  </div>
                </div>
              </Card>

              <Card variant="lg" style={{ flex: '1 1 250px', minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}>
                <div>
                  <div className="fm-eyebrow">Advisory terms</div>
                  <div className="fm-display" style={{ fontSize: 30, fontWeight: 800, marginTop: 8, color: 'var(--fm-ink)', letterSpacing: '-0.03em' }}>
                    {profile.hourlyRate}
                    {profile.hourlyFeeRaw != null && Number(profile.hourlyFeeRaw) > 0 && (
                      <span className="fm-muted" style={{ fontSize: 13, fontWeight: 500 }}> / hour</span>
                    )}
                  </div>
                  <p className="fm-muted" style={{ fontSize: 13, margin: '6px 0 0' }}>
                    Max {profile.maxStartups} active startups
                  </p>
                  <div style={{ marginTop: 12 }}>
                    <Badge variant={profile.isAvailable ? 'green' : 'neutral'}>
                      {profile.isAvailable ? 'Accepting Requests' : 'Paused'}
                    </Badge>
                  </div>
                </div>
                <Link href="/mentor/profile/edit" className="fm-btn fm-btn--ghost" style={{ width: '100%' }}>
                  <Icon name="edit" size={16} />
                  <span>Edit advisory terms</span>
                </Link>
              </Card>
            </div>

            {/* KPI Stat Row */}
            <div className="fm-row">
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Startups Advised"
                  icon="team"
                  value={impact?.startups_mentored ?? 0}
                  hint="Total mentored"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Strategy Sessions"
                  icon="calendar"
                  value={impact?.sessions_delivered ?? profile.sessionsCompleted}
                  hint="Completed sessions"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Active Startups"
                  icon="readiness"
                  value={impact?.active_startups ?? 0}
                  hint="Current engagements"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Founder Rating"
                  icon="hires"
                  value={profile.rating != null ? Number(profile.rating).toFixed(2) : undefined}
                  hint={`${reviewsData.total} Founder Review${reviewsData.total === 1 ? '' : 's'}`}
                />
              </div>
            </div>

            {/* Tab Navigation */}
            <Card>
              <FilterChips
                value={activeTab}
                onChange={setActiveTab}
                options={TAB_OPTIONS}
              />
            </Card>

            {/* Tab 1: Overview */}
            {activeTab === 'overview' && (
              <div className="fm-row">
                <div style={{ flex: '1.5 1 380px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <Card variant="lg">
                    <h2 className="fm-section-title">Executive Bio &amp; Advisory Philosophy</h2>
                    {profile.bio ? (
                      <p style={{ margin: '12px 0 0', fontSize: 14, lineHeight: 1.6, color: 'var(--fm-ink)', whiteSpace: 'pre-line' }}>
                        {profile.bio}
                      </p>
                    ) : (
                      <div style={{ marginTop: 12 }}>
                        <EmptyState
                          icon="edit"
                          title="No bio added yet"
                          description="Share your background and how you help founders so startups know when to reach out."
                          action={
                            <Link href="/mentor/profile/edit" className="fm-btn fm-btn--primary">
                              Add bio now
                            </Link>
                          }
                        />
                      </div>
                    )}
                  </Card>

                  {(profile.sectors.length > 0 || profile.languages.length > 0) && (
                    <Card variant="lg">
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                        {profile.sectors.length > 0 && (
                          <div>
                            <div className="fm-eyebrow" style={{ marginBottom: 8 }}>Focus Sectors</div>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                              {profile.sectors.map((sec) => (
                                <Badge key={sec} variant="green">{sec}</Badge>
                              ))}
                            </div>
                          </div>
                        )}
                        {profile.languages.length > 0 && (
                          <div>
                            <div className="fm-eyebrow" style={{ marginBottom: 8 }}>Languages</div>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                              {profile.languages.map((lang) => (
                                <Badge key={lang} variant="neutral">{lang}</Badge>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    </Card>
                  )}
                </div>

                <aside style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <Card variant="lg">
                    <h2 className="fm-section-title" style={{ fontSize: 16 }}>Verified Channels &amp; Profiles</h2>
                    {socialLinks.length > 0 ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
                        {socialLinks.map(({ key, label, href }) => (
                          <a
                            key={key}
                            href={href}
                            target="_blank"
                            rel="noreferrer"
                            className="fm-btn fm-btn--ghost"
                            style={{ justifyContent: 'space-between', width: '100%' }}
                          >
                            <span>{label}</span>
                            <Icon name="openElsewhere" size={14} />
                          </a>
                        ))}
                      </div>
                    ) : (
                      <p className="fm-muted" style={{ fontSize: 13, margin: '10px 0 0' }}>
                        No external links added yet.{' '}
                        <Link href="/mentor/profile/edit" className="fm-link">
                          Add links
                        </Link>
                      </p>
                    )}

                    {profile.memberSince && (
                      <p className="fm-muted" style={{ fontSize: 12, margin: '14px 0 0', borderTop: '1px solid var(--fm-border)', paddingTop: 12 }}>
                        Member of Forma Mentor Network since {profile.memberSince}
                      </p>
                    )}
                  </Card>

                  <Card variant="soft">
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 14, marginBottom: 6 }}>
                      <Icon name="trust" size={16} />
                      <span>Platform Escrow Protection</span>
                    </div>
                    <p className="fm-muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>
                      All paid advisory sessions are covered under Forma Escrow. Payouts are released only after the mutual delivery checklist is confirmed.
                    </p>
                  </Card>
                </aside>
              </div>
            )}

            {/* Tab 2: Availability Slots */}
            {activeTab === 'availability' && (
              <WeeklyAvailabilitySection notify={notify} />
            )}

            {/* Tab 3: Domain Expertise */}
            {activeTab === 'expertise' && (
              <Card variant="lg">
                <h2 className="fm-section-title" style={{ marginBottom: 14 }}>Core Advisory Domains</h2>
                {profile.expertise.length > 0 ? (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                    {profile.expertise.map((domain) => (
                      <div
                        key={domain}
                        style={{
                          padding: 14,
                          borderRadius: 'var(--fm-r-sm)',
                          border: '1px solid var(--fm-border)',
                          background: 'var(--fm-bg)',
                          display: 'flex',
                          alignItems: 'center',
                          gap: 10,
                          fontSize: 13,
                          fontWeight: 600,
                        }}
                      >
                        <Icon name="done" size={16} />
                        <span>{domain}</span>
                      </div>
                    ))}
                  </div>
                ) : (
                  <EmptyState
                    icon="tasks"
                    title="No expertise domains selected yet"
                    description="Add your core advisory domains so startups can match with your strengths."
                    action={
                      <Link href="/mentor/profile/edit" className="fm-btn fm-btn--primary">
                        Add expertise domains
                      </Link>
                    }
                  />
                )}
              </Card>
            )}

            {/* Tab 4: Advised Startups & Reviews */}
            {activeTab === 'startups' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
                <Card variant="lg">
                  <h2 className="fm-section-title" style={{ marginBottom: 14 }}>
                    Startups Advised ({advisedStartups.length})
                  </h2>
                  {advisedStartups.length > 0 ? (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 12 }}>
                      {advisedStartups.map((item) => (
                        <Card key={item.id} style={{ padding: 16 }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                            <strong style={{ fontSize: 15 }}>{item.startup_name || 'Startup'}</strong>
                            <Badge variant={item.status === 'active' ? 'green' : 'neutral'}>
                              {item.status}
                            </Badge>
                          </div>
                          {item.goal && (
                            <p className="fm-muted" style={{ fontSize: 13, margin: '8px 0 0', lineHeight: 1.5 }}>
                              {item.goal}
                            </p>
                          )}
                          {item.cadence && (
                            <div className="fm-muted" style={{ fontSize: 12, marginTop: 8 }}>
                              Cadence: {item.cadence}
                            </div>
                          )}
                        </Card>
                      ))}
                    </div>
                  ) : (
                    <EmptyState
                      icon="team"
                      title="No advised startups yet"
                      description="Accepted mentorship requests will appear here."
                      action={
                        <Link href="/mentor/requests" className="fm-btn fm-btn--ghost">
                          View startup requests
                        </Link>
                      }
                    />
                  )}
                </Card>

                <Card variant="lg">
                  <h2 className="fm-section-title" style={{ marginBottom: 14 }}>
                    Founder Reviews ({reviewsData.total})
                  </h2>
                  {reviewsData.items.length > 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      {reviewsData.items.map((rev, idx) => (
                        <div
                          key={rev.id}
                          style={{
                            padding: '14px 0',
                            borderBottom: idx < reviewsData.items.length - 1 ? '1px solid var(--fm-border)' : 'none',
                          }}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                            <div>
                              <strong style={{ fontSize: 14 }}>
                                {rev.anonymous ? 'Anonymous Founder' : rev.startup_name || 'Startup Founder'}
                              </strong>
                              {rev.session_topic && (
                                <div className="fm-muted" style={{ fontSize: 12 }}>{rev.session_topic}</div>
                              )}
                            </div>
                            <Badge variant="warn">{rev.rating} / 5</Badge>
                          </div>
                          {rev.public_text && (
                            <p className="fm-muted" style={{ margin: '8px 0 0', fontSize: 13, fontStyle: 'italic', lineHeight: 1.5 }}>
                              &ldquo;{rev.public_text}&rdquo;
                            </p>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <EmptyState
                      icon="message"
                      title="No founder reviews yet"
                      description="Reviews from completed mentorship sessions will appear here."
                    />
                  )}
                </Card>
              </div>
            )}

            {/* Tab 5: Background & Details */}
            {activeTab === 'credentials' && (
              <Card variant="lg">
                <h2 className="fm-section-title" style={{ marginBottom: 14 }}>
                  Background &amp; Verification Details
                </h2>
                <div style={{ display: 'flex', flexDirection: 'column' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 0', borderBottom: '1px solid var(--fm-border)', fontSize: 13 }}>
                    <span className="fm-muted">Organization / Prior Role</span>
                    <strong>{profile.organization || 'Not specified'}</strong>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 0', borderBottom: '1px solid var(--fm-border)', fontSize: 13 }}>
                    <span className="fm-muted">Operating Experience</span>
                    <strong>
                      {profile.yearsExperience != null ? `${profile.yearsExperience}+ years` : 'Not specified'}
                    </strong>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 0', borderBottom: '1px solid var(--fm-border)', fontSize: 13 }}>
                    <span className="fm-muted">Location</span>
                    <strong>{profile.location || 'Not specified'}</strong>
                  </div>
                  {profile.education && (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 0', borderBottom: '1px solid var(--fm-border)', fontSize: 13 }}>
                      <span className="fm-muted">Education</span>
                      <strong>{profile.education}</strong>
                    </div>
                  )}
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '12px 0', fontSize: 13 }}>
                    <span className="fm-muted">Verification Status</span>
                    <Badge variant={profile.verified ? 'green' : 'warn'}>
                      {profile.verified ? 'Verified Mentor' : 'Pending / Unverified'}
                    </Badge>
                  </div>
                </div>
              </Card>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}

export default function MentorProfilePage() {
  return (
    <ToastProvider>
      <Suspense fallback={<MentorProfileSkeleton />}>
        <MentorProfileContent />
      </Suspense>
    </ToastProvider>
  );
}
