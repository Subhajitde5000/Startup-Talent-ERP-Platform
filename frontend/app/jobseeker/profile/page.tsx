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
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { useAuth } from '@/lib/auth-context';
import { api, ApiError, type UserMeRead } from '@/lib/api/client';
import { ProfileSkeletonContent } from './loading';

interface ProfileSkill {
  name: string;
  category: string;
}

interface ProfileState {
  name: string;
  handle: string;
  headline: string;
  location: string;
  email: string;
  avatar: string;
  jobReadyScore: number | null;
  experienceYears: string;
  openToWork: boolean;
  bio: string;
  skills: ProfileSkill[];
  social: {
    linkedin: string;
    github: string;
    portfolio: string;
  };
}

function JobSeekerProfileContent() {
  const { user, logout } = useAuth() as { user: UserMeRead | null; logout: () => void };
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState('skills');
  const [loadStatus, setLoadStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [loadError, setLoadError] = useState('');

  const [profile, setProfile] = useState<ProfileState>({
    name: '',
    handle: '',
    headline: '',
    location: '',
    email: '',
    avatar: 'JS',
    jobReadyScore: null,
    experienceYears: '',
    openToWork: true,
    bio: '',
    skills: [],
    social: {
      linkedin: '',
      github: '',
      portfolio: '',
    },
  });

  const hydrate = useCallback(async (me: UserMeRead | null) => {
    try {
      const [talent, readiness] = await Promise.all([
        api.talentProfile.me(),
        api.users.readiness(),
      ]);
      const displayName = me?.display_name || 'Job Seeker';
      const initials =
        (me as { avatar_initials?: string } | null)?.avatar_initials ||
        displayName
          .split(/\s+/)
          .map((p) => p[0])
          .join('')
          .slice(0, 2)
          .toUpperCase() ||
        'JS';

      setProfile({
        name: displayName,
        handle: me?.handle || '',
        headline: talent?.headline || 'Headline not set yet',
        location: talent?.current_location || 'Location not specified',
        email: me?.email || '',
        avatar: initials,
        experienceYears:
          talent?.total_experience_yrs != null ? `${talent.total_experience_yrs} Years` : 'Not specified',
        openToWork: talent?.is_searchable ?? true,
        bio: talent?.summary || '',
        jobReadyScore: readiness?.overall_score ?? null,
        skills: (talent?.skills || []).map((sk) => ({
          name: sk.name,
          category: sk.category || 'Skills',
        })),
        social: {
          linkedin: me?.linkedin_url || '',
          github: me?.github_url || '',
          portfolio: me?.website_url || '',
        },
      });
      setLoadStatus('ready');
      setLoadError('');
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not load your profile.';
      setLoadStatus('error');
      setLoadError(msg);
      toast({ title: msg, variant: 'warn' });
    }
  }, [toast]);

  const reload = () => {
    setLoadStatus('loading');
    hydrate(user);
  };

  useEffect(() => {
    hydrate(user);
  }, [user, hydrate]);

  const socialLinks = [
    { label: 'Portfolio', url: profile.social.portfolio },
    { label: 'LinkedIn', url: profile.social.linkedin },
    { label: 'GitHub', url: profile.social.github },
  ].filter((item) => Boolean(item.url));

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      {loadStatus === 'loading' ? (
        <ProfileSkeletonContent />
      ) : loadStatus === 'error' ? (
        <div className="space-y-6" style={{ maxWidth: 1040, paddingBottom: 40 }}>
          <PageHeader
            title="Talent Profile & Portfolio"
            breadcrumbs={[
              { label: 'Career Workspace', href: '/jobseeker/dashboard' },
              { label: 'Talent Profile' },
            ]}
          />
          <Banner
            action={
              <Button variant="ghost" className="fm-btn--sm" onClick={reload}>
                Retry
              </Button>
            }
          >
            <strong>Could not load your profile:</strong> {loadError}
          </Banner>
        </div>
      ) : (
        <div className="space-y-6" style={{ maxWidth: 1040, paddingBottom: 40 }}>
          <PageHeader
            title="Talent Profile & Portfolio"
            breadcrumbs={[
              { label: 'Career Workspace', href: '/jobseeker/dashboard' },
              { label: 'Talent Profile' },
            ]}
            actions={
              <>
                <Link href="/community/profile" className="fm-btn fm-btn--ghost">
                  <Icon name="community" size={16} />
                  <span>Community Profile</span>
                </Link>
                <Button
                  variant="ghost"
                  onClick={() => {
                    if (typeof navigator !== 'undefined' && navigator.clipboard) {
                      navigator.clipboard.writeText(window.location.href);
                      toast({ title: 'Profile link copied to clipboard.' });
                    }
                  }}
                >
                  <Icon name="openElsewhere" size={16} />
                  Share Profile
                </Button>
                <Link href="/jobseeker/profile/edit" className="fm-btn fm-btn--primary" style={{ color: '#fff' }}>
                  <Icon name="edit" size={16} />
                  Edit Profile
                </Link>
                <Button variant="ghost" onClick={logout} style={{ color: '#B42318' }}>
                  <Icon name="logout" size={16} />
                  <span>Sign out</span>
                </Button>
              </>
            }
          />

          {/* Hero Profile Card */}
          <Card>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16, minWidth: 0, flex: 1 }}>
                <Avatar name={profile.name || profile.avatar} size={64} />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                    <h2 className="fm-display" style={{ margin: 0, fontSize: 22, fontWeight: 700, color: 'var(--fm-ink)' }}>
                      {profile.name}
                    </h2>
                    <Badge variant={profile.openToWork ? 'soft' : 'neutral'}>
                      {profile.openToWork ? 'Open to Work' : 'Hidden from Search'}
                    </Badge>
                    {profile.jobReadyScore != null && (
                      <Badge variant="warn">Job Ready • Score {profile.jobReadyScore}</Badge>
                    )}
                  </div>
                  <p style={{ margin: '4px 0 0', fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)', overflowWrap: 'anywhere' }}>
                    {profile.headline}
                  </p>
                  <div style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 12, color: 'var(--fm-muted)' }}>
                    <span>{profile.location}</span>
                    <span>·</span>
                    <span>{profile.experienceYears} Experience</span>
                    {profile.handle && (
                      <>
                        <span>·</span>
                        <span>@{profile.handle}</span>
                      </>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {profile.bio && (
              <p
                style={{
                  margin: '16px 0 0',
                  paddingTop: 14,
                  borderTop: '1px solid var(--fm-border)',
                  fontSize: 13,
                  color: 'var(--fm-muted)',
                  lineHeight: 1.6,
                  overflowWrap: 'anywhere',
                }}
              >
                {profile.bio}
              </p>
            )}
          </Card>

          <Tabs
            value={activeTab}
            onValueChange={setActiveTab}
            items={[
              {
                value: 'skills',
                label: `Skills & Competencies (${profile.skills.length})`,
                content: (
                  <Card>
                    <h3 className="fm-display" style={{ margin: '0 0 12px', fontSize: 17, fontWeight: 700 }}>
                      Core Proficiencies
                    </h3>
                    {profile.skills.length === 0 ? (
                      <EmptyState
                        icon="readiness"
                        title="No skills listed yet"
                        description="Add your core technical and domain skills so hiring teams can match your profile."
                        actionLabel="Add Skills"
                        actionHref="/jobseeker/profile/edit"
                      />
                    ) : (
                      <div className="fm-row" style={{ gap: 10 }}>
                        {profile.skills.map((skill, i) => (
                          <div
                            key={`${skill.name}-${i}`}
                            style={{
                              flex: '1 1 200px',
                              borderRadius: 'var(--fm-r-sm)',
                              border: '1px solid var(--fm-border)',
                              background: 'var(--fm-bg)',
                              padding: 12,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 8,
                            }}
                          >
                            <div>
                              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--fm-ink)' }}>{skill.name}</div>
                              <div style={{ fontSize: 11, color: 'var(--fm-muted)' }}>{skill.category}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                ),
              },
              {
                value: 'portfolio',
                label: 'Portfolio & Links',
                content: (
                  <Card>
                    <h3 className="fm-display" style={{ margin: '0 0 12px', fontSize: 17, fontWeight: 700 }}>
                      Portfolio &amp; Profile Links
                    </h3>
                    {socialLinks.length === 0 ? (
                      <EmptyState
                        icon="openElsewhere"
                        title="No portfolio links added"
                        description="Add your website, GitHub, or LinkedIn URL in profile settings."
                        actionLabel="Edit Profile"
                        actionHref="/jobseeker/profile/edit"
                      />
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {socialLinks.map((item) => (
                          <div
                            key={item.label}
                            style={{
                              borderRadius: 'var(--fm-r-sm)',
                              border: '1px solid var(--fm-border)',
                              background: 'var(--fm-bg)',
                              padding: 12,
                              display: 'flex',
                              flexWrap: 'wrap',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              gap: 10,
                            }}
                          >
                            <div style={{ minWidth: 0 }}>
                              <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--fm-ink)' }}>{item.label}</div>
                              <div style={{ fontSize: 12, color: 'var(--fm-muted)', overflowWrap: 'anywhere' }}>{item.url}</div>
                            </div>
                            <a
                              href={item.url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="fm-btn fm-btn--ghost fm-btn--sm"
                            >
                              Open
                              <Icon name="openElsewhere" size={14} />
                            </a>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                ),
              },
              {
                value: 'resume',
                label: 'Resumes & Readiness',
                content: (
                  <Card>
                    <EmptyState
                      icon="documents"
                      title="Manage your resumes and readiness"
                      description="Use Resume Studio to maintain work experience, education, and ATS scans."
                      actionLabel="Open Resume Studio"
                      actionHref="/jobseeker/resumes"
                    />
                  </Card>
                ),
              },
            ]}
          />
        </div>
      )}
    </AppShell>
  );
}

export default function JobSeekerProfilePage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><ProfileSkeletonContent /></AppShell>}>
        <JobSeekerProfileContent />
      </Suspense>
    </ToastProvider>
  );
}
