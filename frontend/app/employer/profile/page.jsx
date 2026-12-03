'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  User,
  CheckCircle2,
  Building2,
  Briefcase,
  Users,
  MapPin,
  ShieldCheck,
  Share2,
  Edit3,
  ExternalLink,
  Linkedin,
  Globe,
  Sparkles,
  HeartHandshake,
  Clock,
  Award,
  ChevronRight,
  X,
  FileText,
  DollarSign,
} from 'lucide-react';
import { EmployerShell } from '@/components';
import { useAuth } from '@/lib/auth-context';
import { api, ApiError } from '@/lib/api/client';

export default function EmployerProfilePage() {
  const [toast, setToast] = useState('');
  const [activeTab, setActiveTab] = useState('company'); // 'company' | 'recruiter' | 'openings' | 'benefits'
  const { user } = useAuth();
  const [orgId, setOrgId] = useState(null);
  const [orgStatus, setOrgStatus] = useState('loading'); // loading | ready | none | error

  const notify = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3000);
  };

  const [profile, setProfile] = useState({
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

  const initialsFor = (name, email) => {
    const src = (name || email || 'E').trim();
    const parts = src.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return src.slice(0, 2).toUpperCase();
  };

  const formatJobSalary = (job) => {
    if (!job.show_salary_publicly || (job.salary_min == null && job.salary_max == null)) {
      return 'Compensation undisclosed';
    }
    const cur = job.currency || 'INR';
    const fmt = (v) => `${cur} ${Number(v).toLocaleString('en-IN')}`;
    if (job.salary_min != null && job.salary_max != null) {
      return `${fmt(job.salary_min)} – ${fmt(job.salary_max)}`;
    }
    return job.salary_min != null ? `From ${fmt(job.salary_min)}` : `Up to ${fmt(job.salary_max)}`;
  };

  const hydrate = (org, me, metrics = null) => {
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
  };

  const loadOrg = async () => {
    setOrgStatus('loading');
    try {
      const orgs = await api.organizations.mine();
      const employer = orgs.find((o) => o.type === 'employer');
      if (employer) {
        setOrgId(employer.id);
        const [membersRes, jobsRes, applicantsRes, hiresRes, offersRes] = await Promise.allSettled([
          api.organizations.members(employer.id, { limit: 1 }),
          api.jobs.list(employer.id, { status: 'published', limit: 20 }),
          api.applicants.listOrg(employer.id, { limit: 1 }),
          api.hires.list(employer.id, { limit: 1 }),
          api.jobOffers.list(employer.id, { limit: 100 }),
        ]);

        const teamCount =
          membersRes.status === 'fulfilled' ? membersRes.value.total : null;
        const jobsPage = jobsRes.status === 'fulfilled' ? jobsRes.value : null;
        const activeJobs = (jobsPage?.items || []).map((job) => ({
          id: job.id,
          title: job.title,
          dept: job.department || 'General',
          ctc: formatJobSalary(job),
          type: [job.employment_type, job.work_mode].filter(Boolean).join(' • '),
          benefits: job.benefits || [],
        }));

        const benefitMap = new Map();
        for (const job of activeJobs) {
          for (const b of job.benefits) {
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
      setOrgStatus('error');
      notify(err instanceof ApiError ? err.message : 'Could not load your organization.');
    }
  };

  useEffect(() => {
    if (orgStatus === 'loading') loadOrg();
    else if (orgId) hydrate(null, user);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  return (
    <EmployerShell active="Profile" activeNav="Profile">
      <div className="mx-auto max-w-7xl px-4 py-7 sm:px-6">
        {toast && (
          <div className="fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-lg bg-[#0F1B2D] px-4 py-3 text-xs font-semibold text-white shadow-xl">
            <CheckCircle2 size={16} className="text-[#B8955A]" />
            <span>{toast}</span>
          </div>
        )}

        {orgStatus === 'loading' && (
          <div className="mb-6 flex items-center gap-3 rounded-xl border border-[#E5E1D8] bg-white p-6 text-sm text-[#6B7280]">
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-ink/30 border-t-ink" />
            Loading your organization…
          </div>
        )}
        {orgStatus === 'error' && (
          <div className="mb-6 rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
            Could not load your organization.{' '}
            <button type="button" onClick={loadOrg} className="font-semibold underline">Retry</button>
          </div>
        )}
        {orgStatus === 'none' && (
          <div className="mb-6 max-w-xl rounded-xl border border-[#E5E1D8] bg-white p-6">
            <h2 className="font-serif text-xl font-bold">Create your employer organization</h2>
            <p className="mt-1 text-sm text-[#6B7280]">
              Your company profile, team and jobs live under one organization.
            </p>
            <CreateOrgInline onDone={() => loadOrg()} notify={notify} type_="employer" />
          </div>
        )}
        {orgStatus === 'ready' && (
        <>
        {/* Top Bar */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E1D8] pb-4">
          <div>
            <div className="flex items-center gap-2 text-xs text-[#5A6E85]">
              <Link href="/employer/dashboard" className="hover:text-[#0F1B2D]">Recruiter Portal</Link>
              <span>/</span>
              <span className="font-semibold text-[#0F1B2D]">Employer Profile</span>
            </div>
            <h1 className="mt-1 font-serif text-2xl font-bold text-[#0F1B2D]">
              Company & Recruiter Profile
            </h1>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={() => {
                if (navigator.clipboard) {
                  navigator.clipboard.writeText(window.location.href);
                  notify('Employer profile link copied to clipboard.');
                }
              }}
              className="flex items-center gap-1.5 rounded-lg border border-[#E5E1D8] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F1B2D] hover:bg-[#FAF8F4] transition shadow-xs"
            >
              <Share2 size={13} className="text-[#5A6E85]" />
              Share Profile
            </button>
            <Link href="/employer/profile/edit">
              <button
                type="button"
                className="flex items-center gap-1.5 rounded-lg bg-[#0F1B2D] px-4 py-1.5 text-xs font-semibold text-white hover:bg-[#1C2B42] transition shadow-xs"
              >
                <Edit3 size={13} className="text-[#B8955A]" />
                Edit Profile
              </button>
            </Link>
          </div>
        </div>

        {/* Hero Card */}
        <div className="rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-sm">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
              <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-2xl bg-[#0F1B2D] font-serif text-2xl font-bold text-white shadow-md">
                {profile.avatar}
              </div>

              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-serif text-xl font-bold text-[#0F1B2D] sm:text-2xl">
                    {profile.companyName || 'Employer Organization'}
                  </h2>
                  {profile.verified ? (
                    <span className="flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-800 border border-emerald-200">
                      <CheckCircle2 size={13} /> Verified Employer
                    </span>
                  ) : (
                    <Link
                      href="/employer/trust"
                      className="flex items-center gap-1 rounded-full bg-[#FAF8F4] px-2.5 py-0.5 text-xs font-semibold text-[#5A6E85] border border-[#E5E1D8] hover:border-[#0F1B2D]"
                    >
                      <ShieldCheck size={13} /> Unverified — Request Verification
                    </Link>
                  )}
                </div>

                <p className="text-sm font-medium text-[#4A5568]">
                  {[profile.recruiterName, profile.recruiterTitle].filter(Boolean).join(' • ') || profile.email}
                </p>

                <div className="flex flex-wrap items-center gap-3 text-xs text-[#5A6E85]">
                  <span className="flex items-center gap-1">
                    <MapPin size={13} className="text-[#7B8CA3]" />
                    {profile.headquarters || 'Location not set'}
                  </span>
                  {profile.foundedYear && (
                    <>
                      <span>•</span>
                      <span>Founded {profile.foundedYear}</span>
                    </>
                  )}
                  {profile.teamCount !== null && (
                    <>
                      <span>•</span>
                      <span>
                        {profile.teamCount} {profile.teamCount === 1 ? 'team member' : 'team members'}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Quick Actions */}
            <div className="flex flex-wrap items-center gap-3 border-t border-[#F2EFE9] pt-4 lg:border-t-0 lg:pt-0">
              <Link href="/employer/jobs/new">
                <button className="flex items-center gap-1.5 rounded-lg bg-[#0F1B2D] px-4 py-2 text-xs font-bold text-white hover:bg-[#1C2B42] transition">
                  <Briefcase size={14} className="text-[#B8955A]" />
                  Post a New Job
                </button>
              </Link>
            </div>
          </div>

          {/* Metrics Strip */}
          <div className="mt-6 grid grid-cols-2 gap-3 border-t border-[#F2EFE9] pt-5 sm:grid-cols-4">
            <div className="rounded-xl bg-[#FAF8F4] p-3 text-center">
              <p className="font-serif text-xl font-bold text-[#0F1B2D]">{profile.activeJobsCount}</p>
              <p className="text-[11px] text-[#5A6E85]">Live Job Openings</p>
            </div>
            <div className="rounded-xl bg-[#FAF8F4] p-3 text-center">
              <p className="font-serif text-xl font-bold text-[#0F1B2D]">{profile.candidatesScreenedCount}</p>
              <p className="text-[11px] text-[#5A6E85]">Talent Screened</p>
            </div>
            <div className="rounded-xl bg-[#FAF8F4] p-3 text-center">
              <p className="font-serif text-xl font-bold text-emerald-800">{profile.hiresCount}</p>
              <p className="text-[11px] text-[#5A6E85]">Verified Hires Made</p>
            </div>
            <div className="rounded-xl bg-[#FAF8F4] p-3 text-center">
              <p className="font-serif text-xl font-bold text-[#B8955A]">{profile.offerAcceptanceRate}</p>
              <p className="text-[11px] text-[#5A6E85]">Offer Acceptance Rate</p>
            </div>
          </div>
        </div>

        {/* Tab Navigation */}
        <div className="mt-6 flex border-b border-[#E5E1D8] text-xs font-semibold">
          {[
            { id: 'company', label: 'Company Overview & Culture' },
            { id: 'recruiter', label: 'Hiring Philosophy & Process' },
            { id: 'openings', label: 'Active Openings (' + profile.activeJobs.length + ')' },
            { id: 'benefits', label: 'Team Benefits & ESOPs' },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`border-b-2 px-4 py-3 transition ${
                activeTab === tab.id
                  ? 'border-[#B8955A] text-[#0F1B2D] font-bold'
                  : 'border-transparent text-[#7B8CA3] hover:text-[#0F1B2D]'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Tab 1: Company */}
        {activeTab === 'company' && (
          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="space-y-6 lg:col-span-2">
              <div className="rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-sm">
                <h3 className="font-serif text-base font-bold text-[#0F1B2D] mb-3 flex items-center gap-2">
                  <Building2 size={16} className="text-[#B8955A]" />
                  About {profile.companyName || 'Organization'}
                </h3>
                {profile.companyBio ? (
                  <p className="text-xs leading-relaxed text-[#4A5568] whitespace-pre-line">
                    {profile.companyBio}
                  </p>
                ) : (
                  <p className="text-xs text-[#7B8CA3]">
                    No company overview added yet.{' '}
                    <Link href="/employer/profile/edit" className="font-semibold text-[#0F1B2D] underline">
                      Add one in Edit Profile
                    </Link>
                    .
                  </p>
                )}
              </div>
            </div>

            <div className="space-y-6">
              <div className="rounded-2xl border border-[#E5E1D8] bg-white p-5 shadow-sm space-y-3 text-xs">
                <h4 className="font-serif font-bold text-[#0F1B2D]">Company Links</h4>
                {profile.social.website || profile.social.linkedin ? (
                  <div className="space-y-2">
                    {profile.social.website && (
                      <a
                        href={profile.social.website}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center justify-between rounded-lg border border-[#E5E1D8] p-2 hover:border-[#0F1B2D] transition"
                      >
                        <span className="flex items-center gap-2 text-[#0F1B2D]">
                          <Globe size={15} className="text-[#B8955A]" /> Careers Website
                        </span>
                        <ExternalLink size={12} className="text-[#7B8CA3]" />
                      </a>
                    )}
                    {profile.social.linkedin && (
                      <a
                        href={profile.social.linkedin}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center justify-between rounded-lg border border-[#E5E1D8] p-2 hover:border-[#0F1B2D] transition"
                      >
                        <span className="flex items-center gap-2 text-[#0F1B2D]">
                          <Linkedin size={15} className="text-[#0077b5]" /> LinkedIn Page
                        </span>
                        <ExternalLink size={12} className="text-[#7B8CA3]" />
                      </a>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-[#7B8CA3]">No website or LinkedIn links added yet.</p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Recruiter */}
        {activeTab === 'recruiter' && (
          <div className="mt-6 rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-sm space-y-3">
            <h3 className="font-serif text-base font-bold text-[#0F1B2D] flex items-center gap-2">
              <HeartHandshake size={16} className="text-[#B8955A]" />
              Recruiter Contact & Fair Hiring
            </h3>
            <div className="text-xs text-[#4A5568] space-y-1">
              <p>
                <span className="font-semibold text-[#0F1B2D]">Lead Recruiter:</span>{' '}
                {profile.recruiterName || 'Not set'}
              </p>
              {profile.recruiterTitle && (
                <p>
                  <span className="font-semibold text-[#0F1B2D]">Title:</span> {profile.recruiterTitle}
                </p>
              )}
              {profile.email && (
                <p>
                  <span className="font-semibold text-[#0F1B2D]">Email:</span> {profile.email}
                </p>
              )}
            </div>
            <p className="text-xs text-[#7B8CA3]">
              Per-job fair hiring commitments and screening settings are configured on each job posting.
            </p>
          </div>
        )}

        {/* Tab 3: Openings */}
        {activeTab === 'openings' && (
          <div className="mt-6 space-y-3">
            {profile.activeJobs.length === 0 ? (
              <div className="rounded-2xl border border-[#E5E1D8] bg-white p-6 text-center text-xs text-[#7B8CA3]">
                No published job openings yet.{' '}
                <Link href="/employer/jobs/new" className="font-semibold text-[#0F1B2D] underline">
                  Post a New Job
                </Link>
              </div>
            ) : (
              profile.activeJobs.map((job) => (
                <div key={job.id} className="rounded-2xl border border-[#E5E1D8] bg-white p-5 shadow-sm flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h4 className="font-serif text-base font-bold text-[#0F1B2D]">{job.title}</h4>
                    <p className="text-xs text-[#5A6E85]">{job.dept} • {job.type}</p>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="rounded bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-800 border border-emerald-200">
                      {job.ctc}
                    </span>
                    <Link href={`/employer/jobs/${job.id}`}>
                      <button className="rounded-lg border border-[#0F1B2D] px-3 py-1.5 text-xs font-semibold text-[#0F1B2D] hover:bg-[#0F1B2D] hover:text-white transition">
                        Manage Applicants
                      </button>
                    </Link>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Tab 4: Benefits */}
        {activeTab === 'benefits' && (
          profile.benefits.length === 0 ? (
            <div className="mt-6 rounded-2xl border border-[#E5E1D8] bg-white p-6 text-center text-xs text-[#7B8CA3]">
              No benefits listed yet. Benefits added to your published job postings will appear here.
            </div>
          ) : (
            <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
              {profile.benefits.map((b, i) => (
                <div key={i} className="rounded-2xl border border-[#E5E1D8] bg-white p-5 shadow-sm space-y-1.5 text-xs">
                  <h4 className="font-bold text-[#0F1B2D] text-sm flex items-center gap-2">
                    <Sparkles size={15} className="text-[#B8955A]" />
                    {b.title}
                  </h4>
                  {b.desc && <p className="text-[#5A6E85] leading-relaxed">{b.desc}</p>}
                </div>
              ))}
            </div>
          )
        )}
        </>
        )}
      </div>


    </EmployerShell>
  );
}

function CreateOrgInline({ onDone, notify, type_ }) {
  const [name, setName] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const create = async () => {
    if (busy || !name.trim()) return;
    setBusy(true);
    try {
      await api.organizations.create({ name: name.trim(), type: type_ });
      notify('Organization created.');
      onDone();
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not create the organization.');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="mt-4 flex gap-2">
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Organization name"
        className="h-11 flex-1 rounded-lg border border-[#E5E1D8] px-3 text-sm outline-none focus:border-ink"
      />
      <button
        type="button"
        onClick={create}
        disabled={busy || !name.trim()}
        className="h-11 rounded-lg bg-[#0F1B2D] px-4 text-sm font-semibold text-white disabled:opacity-60"
      >
        {busy ? 'Creating…' : 'Create organization'}
      </button>
    </div>
  );
}
