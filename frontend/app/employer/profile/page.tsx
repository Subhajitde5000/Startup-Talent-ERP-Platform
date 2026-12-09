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
  StatCard,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, ApiError, type OrganizationRead, type UserMeRead } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { EmployerProfileSkeletonContent } from './loading';

type AuthUser = UserMeRead & {
  headline?: string | null;
  avatar_initials?: string | null;
  linkedin_url?: string | null;
};

type EmployerOrg = OrganizationRead & {
  city?: string | null;
  founded_year?: number | null;
  logo_initials?: string | null;
  website?: string | null;
  summary?: string | null;
};

interface ActiveJobCard {
  id: string;
  title: string;
  dept: string;
  ctc: string;
  type: string;
}

interface BenefitCard {
  title: string;
  desc: string;
}

interface EmployerProfileState {
  recruiterName: string;
  recruiterTitle: string;
  companyName: string;
  headquarters: string;
  foundedYear: string;
  teamCount: number | null;
  email: string;
  avatar: string;
  verified: boolean;
  activeJobsCount: number;
  candidatesScreenedCount: number;
  hiresCount: number;
  offerAcceptanceRate: string;
  companyBio: string;
  benefits: BenefitCard[];
  activeJobs: ActiveJobCard[];
  social: {
    linkedin: string;
    website: string;
  };
}

function initialsFor(name?: string | null, email?: string | null): string {
  const src = (name || email || 'E').trim();
  const parts = src.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return src.slice(0, 2).toUpperCase();
}

function formatJobSalary(job: {
  show_salary_publicly?: boolean;
  salary_min?: number | null;
  salary_max?: number | null;
  currency?: string | null;
}): string {
  if (!job.show_salary_publicly || (job.salary_min == null && job.salary_max == null)) {
    return 'Compensation undisclosed';
  }
  const cur = job.currency || 'INR';
  const fmt = (v: number) => `${cur} ${Number(v).toLocaleString('en-IN')}`;
  if (job.salary_min != null && job.salary_max != null) {
    return `${fmt(job.salary_min)} – ${fmt(job.salary_max)}`;
  }
  return job.salary_min != null ? `From ${fmt(job.salary_min)}` : `Up to ${fmt(job.salary_max!)}`;
}

function CreateOrgInline({
  onDone,
  type_,
}: {
  onDone: () => void;
  type_: 'employer' | 'startup' | 'investor_firm' | 'agency' | 'other';
}) {
  const { toast } = useToast();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (busy || !name.trim()) return;
    setBusy(true);
    try {
      await api.organizations.create({ name: name.trim(), type: type_ });
      toast({ title: 'Organization created.', variant: 'default' });
      onDone();
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not create the organization.',
        variant: 'warn',
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 16 }}>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Organization name"
        aria-label="Organization name"
        className="fm-input"
        style={{ flex: '1 1 240px' }}
      />
      <Button
        variant="primary"
        loading={busy}
        disabled={!name.trim()}
        onClick={create}
      >
        {busy ? 'Creating…' : 'Create Organization'}
      </Button>
    </div>
  );
}

function EmployerProfileContent() {
  const { toast } = useToast();
  const { user, logout } = useAuth() as { user: AuthUser | null; logout: () => void };
  const [activeTab, setActiveTab] = useState('company');
  const [orgId, setOrgId] = useState<string | null>(null);
  const [orgStatus, setOrgStatus] = useState<'loading' | 'ready' | 'none' | 'error'>('loading');
  const [loadError, setLoadError] = useState('');

  const [profile, setProfile] = useState<EmployerProfileState>({
    recruiterName: '',
    recruiterTitle: '',
    companyName: '',
    headquarters: '',
    foundedYear: '',
    teamCount: null,
    email: '',
    avatar: '',
    verified: false,
    activeJobsCount: 0,
    candidatesScreenedCount: 0,
    hiresCount: 0,
    offerAcceptanceRate: '—',
    companyBio: '',
    benefits: [],
    activeJobs: [],
    social: {
      linkedin: '',
      website: '',
    },
  });

  const hydrate = useCallback(
    (org: EmployerOrg | null, me: AuthUser | null, metrics: Partial<EmployerProfileState> | null = null) => {
      setProfile((prev) => ({
        ...prev,
        companyName: org ? org.name || '' : prev.companyName,
        companyBio: org ? org.summary || '' : prev.companyBio,
        headquarters: org ? org.city || '' : prev.headquarters,
        foundedYear: org ? (org.founded_year ? String(org.founded_year) : '') : prev.foundedYear,
        verified: org ? Boolean(org.verified_at) : prev.verified,
        email: me?.email || '',
        recruiterName: me?.display_name || me?.email || '',
        recruiterTitle: me?.headline || '',
        avatar:
          me?.avatar_initials ||
          org?.logo_initials ||
          initialsFor(org?.name || me?.display_name, me?.email),
        social: {
          website: org ? org.website || '' : prev.social.website,
          linkedin: me?.linkedin_url || '',
        },
        ...(metrics || {}),
      }));
    },
    [],
  );

  const loadOrg = useCallback(async () => {
    setOrgStatus('loading');
    setLoadError('');
    try {
      const orgs = await api.organizations.mine();
      const employer = orgs.find((o) => o.type === 'employer') as EmployerOrg | undefined;
      if (employer) {
        setOrgId(employer.id);
        const [membersRes, jobsRes, applicantsRes, hiresRes, offersRes] = await Promise.allSettled([
          api.organizations.members(employer.id, { limit: 1 }),
          api.jobs.list(employer.id, { status: 'published' as unknown as 'open', limit: 20 }),
          api.applicants.listOrg(employer.id, { limit: 1 }),
          api.hires.list(employer.id, { limit: 1 }),
          api.jobOffers.list(employer.id, { limit: 100 }),
        ]);

        const teamCount =
          membersRes.status === 'fulfilled' ? membersRes.value.total : null;
        const jobsPage = jobsRes.status === 'fulfilled' ? jobsRes.value : null;
        const rawJobs = (jobsPage?.items || []) as Array<{
          id: string;
          title: string;
          department?: string | null;
          employment_type?: string | null;
          work_mode?: string | null;
          show_salary_publicly?: boolean;
          salary_min?: number | null;
          salary_max?: number | null;
          currency?: string | null;
          benefits?: Array<{ title?: string; description?: string | null }>;
        }>;

        const activeJobs: ActiveJobCard[] = rawJobs.map((job) => ({
          id: job.id,
          title: job.title,
          dept: job.department || 'General',
          ctc: formatJobSalary(job),
          type: [job.employment_type, job.work_mode].filter(Boolean).join(' • '),
        }));

        const benefitMap = new Map<string, BenefitCard>();
        for (const job of rawJobs) {
          for (const b of job.benefits || []) {
            if (b?.title && !benefitMap.has(b.title)) {
              benefitMap.set(b.title, {
                title: b.title,
                desc: b.description || '',
              });
            }
          }
        }

        let offerAcceptanceRate = '—';
        if (offersRes.status === 'fulfilled') {
          const items = offersRes.value.items || [];
          const accepted = items.filter((o) => o.status === 'accepted').length;
          const declined = items.filter((o) => o.status === 'declined').length;
          const decided = accepted + declined;
          if (decided > 0) {
            offerAcceptanceRate = `${Math.round((accepted / decided) * 100)}%`;
          }
        }

        hydrate(employer, user, {
          teamCount,
          activeJobsCount: jobsPage?.total ?? activeJobs.length,
          activeJobs,
          benefits: Array.from(benefitMap.values()),
          candidatesScreenedCount:
            applicantsRes.status === 'fulfilled' ? applicantsRes.value.total : 0,
          hiresCount: hiresRes.status === 'fulfilled' ? hiresRes.value.total : 0,
          offerAcceptanceRate,
        });
        setOrgStatus('ready');
      } else {
        setOrgStatus('none');
      }
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not load your organization.';
      setLoadError(msg);
      setOrgStatus('error');
      toast({ title: msg, variant: 'warn' });
    }
  }, [hydrate, toast, user]);

  useEffect(() => {
    if (orgStatus === 'loading') loadOrg();
    else if (orgId) hydrate(null, user);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  if (orgStatus === 'loading') {
    return <EmployerProfileSkeletonContent />;
  }

  return (
    <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Employer', href: '/employer/dashboard' },
          { label: 'Employer Profile' },
        ]}
        title="Company & Recruiter Profile"
        subtitle="Manage your organization identity, hiring overview, and public recruiter details."
        actions={
          <>
            <Link href="/community/profile" className="fm-btn fm-btn--ghost">
              <Icon name="community" size={16} />
              <span>Community Profile</span>
            </Link>
            {orgStatus === 'ready' && (
              <>
                <Button
                  variant="ghost"
                  onClick={() => {
                    if (navigator.clipboard) {
                      navigator.clipboard.writeText(window.location.href);
                      toast({ title: 'Employer profile link copied to clipboard.' });
                    }
                  }}
                >
                  <Icon name="integrations" size={16} />
                  Share Profile
                </Button>
                <Link href="/employer/profile/edit" className="fm-btn fm-btn--primary" style={{ color: '#fff' }}>
                  <Icon name="edit" size={16} />
                  Edit Profile
                </Link>
              </>
            )}
            <Button variant="ghost" onClick={logout} style={{ color: '#B42318' }}>
              <Icon name="logout" size={16} />
              <span>Sign out</span>
            </Button>
          </>
        }
      />

      {orgStatus === 'error' && (
        <Banner
          action={
            <Button variant="sm" onClick={loadOrg}>
              Retry
            </Button>
          }
        >
          <strong>Could not load your organization.</strong> {loadError}
        </Banner>
      )}

      {orgStatus === 'none' && (
        <Card variant="lg">
          <h2 className="fm-section-title" style={{ margin: 0 }}>
            Create your employer organization
          </h2>
          <p style={{ margin: '6px 0 0', fontSize: 14, color: 'var(--fm-muted)', maxWidth: 520 }}>
            Your company profile, team members, and job listings live under one organization.
          </p>
          <CreateOrgInline onDone={loadOrg} type_="employer" />
        </Card>
      )}

      {orgStatus === 'ready' && (
        <>
          {/* Hero Row (2:1) */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
            <Card variant="hero" style={{ flex: '2 1 380px', minWidth: 0 }}>
              <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 16, height: '100%' }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 16 }}>
                  <Avatar name={profile.companyName || profile.avatar} size={64} />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                      <h2 className="fm-display" style={{ margin: 0, fontSize: 24, fontWeight: 700, color: 'var(--fm-cream)' }}>
                        {profile.companyName || 'Employer Organization'}
                      </h2>
                      {profile.verified ? (
                        <Badge variant="soft">
                          <Icon name="done" size={12} />
                          Verified Employer
                        </Badge>
                      ) : (
                        <Link
                          href="/employer/trust"
                          className="fm-badge fm-badge--warn"
                          style={{ textDecoration: 'none' }}
                        >
                          <Icon name="trust" size={12} />
                          Unverified — Request Verification
                        </Link>
                      )}
                    </div>

                    <p style={{ margin: '6px 0 0', fontSize: 14, color: 'rgba(246, 241, 231, 0.9)' }}>
                      {[profile.recruiterName, profile.recruiterTitle].filter(Boolean).join(' • ') || profile.email}
                    </p>

                    <div style={{ marginTop: 8, display: 'flex', flexWrap: 'wrap', gap: 12, fontSize: 12, color: 'rgba(246, 241, 231, 0.78)' }}>
                      <span>{profile.headquarters || 'Location not set'}</span>
                      {profile.foundedYear && <span>· Founded {profile.foundedYear}</span>}
                      {profile.teamCount !== null && (
                        <span>
                          · {profile.teamCount} {profile.teamCount === 1 ? 'team member' : 'team members'}
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                  <Link
                    href="/employer/jobs/new"
                    className="fm-btn fm-btn--light"
                    style={{ color: 'var(--fm-green-deep)' }}
                  >
                    <Icon name="hiring" size={16} />
                    Post a New Job
                  </Link>
                  <Link
                    href="/employer/hiring"
                    className="fm-btn fm-btn--ghost"
                    style={{
                      background: 'transparent',
                      color: 'var(--fm-cream)',
                      borderColor: 'rgba(246, 241, 231, 0.28)',
                    }}
                  >
                    Manage Listings
                  </Link>
                </div>
              </div>
            </Card>

            <Card style={{ flex: '1 1 280px', minWidth: 0 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <h2 className="fm-card-title" style={{ margin: 0 }}>
                  Company Links
                </h2>
                {profile.social.website || profile.social.linkedin ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {profile.social.website && (
                      <a
                        href={profile.social.website}
                        target="_blank"
                        rel="noreferrer"
                        className="fm-btn fm-btn--ghost"
                        style={{ justifyContent: 'space-between', width: '100%' }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                          <Icon name="openElsewhere" size={16} />
                          Careers Website
                        </span>
                        <Icon name="chevronRight" size={14} />
                      </a>
                    )}
                    {profile.social.linkedin && (
                      <a
                        href={profile.social.linkedin}
                        target="_blank"
                        rel="noreferrer"
                        className="fm-btn fm-btn--ghost"
                        style={{ justifyContent: 'space-between', width: '100%' }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                          <Icon name="openElsewhere" size={16} />
                          LinkedIn Page
                        </span>
                        <Icon name="chevronRight" size={14} />
                      </a>
                    )}
                  </div>
                ) : (
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)', lineHeight: 1.5 }}>
                    No website or LinkedIn links added yet.{' '}
                    <Link href="/employer/profile/edit" className="fm-link">
                      Add links
                    </Link>
                  </p>
                )}
              </div>
            </Card>
          </div>

          {/* 4 Stat Cards */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
            <StatCard
              className="fm-stat-flex"
              label="Live Job Openings"
              value={profile.activeJobsCount}
              icon="hiring"
              actionLabel="View hiring"
              actionHref="/employer/hiring"
            />
            <StatCard
              className="fm-stat-flex"
              label="Talent Screened"
              value={profile.candidatesScreenedCount}
              icon="candidates"
              actionLabel="View candidates"
              actionHref="/employer/candidates"
            />
            <StatCard
              className="fm-stat-flex"
              label="Verified Hires Made"
              value={profile.hiresCount}
              icon="hires"
              actionLabel="View hires"
              actionHref="/employer/hires"
            />
            <StatCard
              className="fm-stat-flex"
              label="Offer Acceptance Rate"
              value={profile.offerAcceptanceRate === '—' ? null : profile.offerAcceptanceRate}
              icon="offers"
              hint="Accepted vs. declined offers"
            />
          </div>

          {/* Tabs */}
          <Tabs
            value={activeTab}
            onValueChange={setActiveTab}
            items={[
              {
                value: 'company',
                label: 'Company Overview & Culture',
                content: (
                  <Card style={{ marginTop: 12 }}>
                    <h3 className="fm-card-title" style={{ margin: '0 0 10px' }}>
                      About {profile.companyName || 'Organization'}
                    </h3>
                    {profile.companyBio ? (
                      <p style={{ margin: 0, fontSize: 14, color: 'var(--fm-ink)', lineHeight: 1.6, whiteSpace: 'pre-line' }}>
                        {profile.companyBio}
                      </p>
                    ) : (
                      <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                        No company overview added yet.{' '}
                        <Link href="/employer/profile/edit" className="fm-link">
                          Add one in Edit Profile
                        </Link>
                        .
                      </p>
                    )}
                  </Card>
                ),
              },
              {
                value: 'recruiter',
                label: 'Hiring Philosophy & Process',
                content: (
                  <Card style={{ marginTop: 12 }}>
                    <h3 className="fm-card-title" style={{ margin: '0 0 10px' }}>
                      Recruiter Contact & Fair Hiring
                    </h3>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 14, color: 'var(--fm-ink)' }}>
                      <div>
                        <strong>Lead Recruiter:</strong> {profile.recruiterName || 'Not set'}
                      </div>
                      {profile.recruiterTitle && (
                        <div>
                          <strong>Title:</strong> {profile.recruiterTitle}
                        </div>
                      )}
                      {profile.email && (
                        <div>
                          <strong>Email:</strong> {profile.email}
                        </div>
                      )}
                    </div>
                    <p style={{ margin: '12px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                      Per-job fair hiring commitments and screening settings are configured on each job posting.
                    </p>
                  </Card>
                ),
              },
              {
                value: 'openings',
                label: `Active Openings (${profile.activeJobs.length})`,
                content: (
                  <div style={{ marginTop: 12 }}>
                    {profile.activeJobs.length === 0 ? (
                      <Card>
                        <EmptyState
                          icon="hiring"
                          title="No published job openings yet"
                          description="Publish your first job posting to attract verified candidates."
                          actionLabel="Post a New Job"
                          actionHref="/employer/jobs/new"
                        />
                      </Card>
                    ) : (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        {profile.activeJobs.map((job) => (
                          <Card key={job.id}>
                            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                              <div>
                                <h4 className="fm-card-title" style={{ margin: 0 }}>
                                  {job.title}
                                </h4>
                                <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                                  {[job.dept, job.type].filter(Boolean).join(' • ')}
                                </p>
                              </div>
                              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                                <Badge variant="soft">{job.ctc}</Badge>
                                <Link href={`/employer/jobs/${job.id}`} className="fm-btn fm-btn--sm">
                                  Manage Applicants
                                </Link>
                              </div>
                            </div>
                          </Card>
                        ))}
                      </div>
                    )}
                  </div>
                ),
              },
              {
                value: 'benefits',
                label: 'Team Benefits & ESOPs',
                content: (
                  <div style={{ marginTop: 12 }}>
                    {profile.benefits.length === 0 ? (
                      <Card>
                        <EmptyState
                          icon="readiness"
                          title="No benefits listed yet"
                          description="Benefits added to your published job postings will appear here automatically."
                          actionLabel="Post a New Job"
                          actionHref="/employer/jobs/new"
                        />
                      </Card>
                    ) : (
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
                        {profile.benefits.map((b, i) => (
                          <Card key={`${b.title}-${i}`} style={{ flex: '1 1 280px', minWidth: 0 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                              <Icon name="readiness" size={16} />
                              <h4 className="fm-card-title" style={{ margin: 0 }}>
                                {b.title}
                              </h4>
                            </div>
                            {b.desc && (
                              <p style={{ margin: '8px 0 0', fontSize: 13, color: 'var(--fm-muted)', lineHeight: 1.5 }}>
                                {b.desc}
                              </p>
                            )}
                          </Card>
                        ))}
                      </div>
                    )}
                  </div>
                ),
              },
            ]}
          />
        </>
      )}
    </div>
  );
}

export default function EmployerProfilePage() {
  return (
    <ToastProvider>
      <AppShell role="employer">
        <Suspense fallback={<EmployerProfileSkeletonContent />}>
          <EmployerProfileContent />
        </Suspense>
      </AppShell>
    </ToastProvider>
  );
}
