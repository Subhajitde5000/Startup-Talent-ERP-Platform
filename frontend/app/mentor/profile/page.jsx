'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  User,
  CheckCircle2,
  Clock,
  Award,
  Star,
  Building2,
  ExternalLink,
  Linkedin,
  Github,
  Twitter,
  MapPin,
  ShieldCheck,
  Edit3,
  Layers,
  Share2,
  Globe,
  Briefcase,
} from 'lucide-react';
import MentorPageShell from '../mentor-page-shell';
import { useAuth } from '@/lib/auth-context';
import { api, ApiError } from '@/lib/api/client';
import { mapMentorProfile } from './mentor-profile-helpers';
import WeeklyAvailabilitySection from './weekly-availability';

const ADVISED_STATUSES = new Set(['active', 'paused', 'completed']);

export default function MentorProfilePage() {
  const [toast, setToast] = useState('');
  const [activeTab, setActiveTab] = useState('overview');
  const { user } = useAuth();
  const [loadStatus, setLoadStatus] = useState('loading');
  const [profile, setProfile] = useState(null);
  const [impact, setImpact] = useState(null);
  const [advisedStartups, setAdvisedStartups] = useState([]);
  const [reviewsData, setReviewsData] = useState({ items: [], total: 0 });

  const notify = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3000);
  };

  const hydrate = async (me) => {
    if (!me) return;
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
      setLoadStatus('error');
      notify(err instanceof ApiError ? err.message : 'Could not load your profile.');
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
        { key: 'linkedin', label: 'LinkedIn Profile', href: profile.social.linkedin, Icon: Linkedin, iconClass: 'text-[#0077b5]' },
        { key: 'github', label: 'GitHub', href: profile.social.github, Icon: Github, iconClass: 'text-[#0F1B2D]' },
        { key: 'twitter', label: 'X / Twitter', href: profile.social.twitter, Icon: Twitter, iconClass: 'text-[#0F1B2D]' },
        { key: 'website', label: 'Website', href: profile.social.website, Icon: Globe, iconClass: 'text-[#B8955A]' },
      ].filter((item) => Boolean(item.href))
    : [];

  return (
    <MentorPageShell active="Profile" notify={notify} toast={toast}>
      {loadStatus === 'loading' && (
        <div className="mb-6 flex items-center gap-3 rounded-2xl border border-[#E5E1D8] bg-white p-6 text-sm text-[#4A5568]">
          <span className="h-4 w-4 animate-spin rounded-full border-2 border-ink/30 border-t-ink" />
          Loading your profile…
        </div>
      )}
      {loadStatus === 'error' && (
        <div className="mb-6 rounded-2xl border border-red-200 bg-red-50 p-6 text-sm text-red-700">
          Could not load your profile.{' '}
          <button type="button" onClick={reload} className="font-semibold underline">
            Retry
          </button>
        </div>
      )}
      {loadStatus === 'ready' && profile && (
        <div className="mx-auto max-w-7xl px-4 py-7 sm:px-6">
          {/* Top Breadcrumb & Actions Bar */}
          <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E1D8] pb-4">
            <div>
              <div className="flex items-center gap-2 text-xs text-[#5A6E85]">
                <Link href="/mentor/dashboard" className="hover:text-[#0F1B2D]">
                  Dashboard
                </Link>
                <span>/</span>
                <span className="font-semibold text-[#0F1B2D]">Mentor Profile</span>
              </div>
              <h1 className="mt-1 font-serif text-2xl font-bold text-[#0F1B2D]">
                Advisory Profile & Credentials
              </h1>
            </div>

            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => {
                  if (navigator.clipboard) {
                    navigator.clipboard.writeText(window.location.href);
                    notify('Profile link copied to clipboard.');
                  }
                }}
                className="flex items-center gap-1.5 rounded-lg border border-[#E5E1D8] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F1B2D] hover:bg-[#FAF8F4] transition shadow-xs"
              >
                <Share2 size={13} className="text-[#5A6E85]" />
                Share Profile
              </button>
              <Link href="/mentor/profile/edit">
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
                <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-[#0F1B2D] font-serif text-2xl font-bold text-white shadow-md">
                  {profile.avatarUrl ? (
                    <img
                      src={profile.avatarUrl}
                      alt={profile.name}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    profile.avatarInitials
                  )}
                </div>

                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-serif text-xl font-bold text-[#0F1B2D] sm:text-2xl">
                      {profile.name}
                    </h2>
                    {profile.verified ? (
                      <span className="flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-800 border border-emerald-200">
                        <CheckCircle2 size={13} /> Verified Mentor
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 rounded-full bg-[#FAF8F4] px-2.5 py-0.5 text-xs font-semibold text-[#5A6E85] border border-[#E5E1D8]">
                        <ShieldCheck size={13} /> Unverified
                      </span>
                    )}
                  </div>

                  <p className="text-sm font-medium text-[#4A5568]">
                    {profile.title || 'Add your professional headline in Edit Profile'}
                  </p>

                  <div className="flex flex-wrap items-center gap-3 text-xs text-[#5A6E85]">
                    {profile.organization && (
                      <span className="flex items-center gap-1">
                        <Building2 size={13} className="text-[#7B8CA3]" />
                        {profile.organization}
                      </span>
                    )}
                    {profile.location && (
                      <span className="flex items-center gap-1">
                        <MapPin size={13} className="text-[#7B8CA3]" />
                        {profile.location}
                      </span>
                    )}
                    {profile.yearsExperience != null && (
                      <span className="flex items-center gap-1">
                        <Briefcase size={13} className="text-[#7B8CA3]" />
                        {profile.yearsExperience}+ yrs experience
                      </span>
                    )}
                    {profile.handle && (
                      <span className="font-mono text-[#7B8CA3]">@{profile.handle}</span>
                    )}
                  </div>
                </div>
              </div>

              {/* Quick Status / Rate Card */}
              <div className="flex flex-wrap items-center gap-4 border-t border-[#F2EFE9] pt-4 lg:border-t-0 lg:pt-0">
                <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 text-xs">
                  <div className="flex items-center gap-1.5 font-bold text-[#0F1B2D]">
                    <Clock size={14} className="text-[#B8955A]" />
                    <span>Advisory Fee</span>
                  </div>
                  <p className="mt-1 font-serif text-lg font-bold text-[#0F1B2D]">
                    {profile.hourlyRate}
                    {profile.hourlyFeeRaw != null && Number(profile.hourlyFeeRaw) > 0 && (
                      <span className="text-xs font-normal text-[#5A6E85]"> / hour</span>
                    )}
                  </p>
                  <p className="text-[10px] text-[#5A6E85]">
                    Max {profile.maxStartups} active startups
                  </p>
                </div>

                <div
                  className={`rounded-xl border p-3 text-xs ${
                    profile.isAvailable
                      ? 'border-emerald-200 bg-emerald-50/50'
                      : 'border-[#E5E1D8] bg-[#FAF8F4]'
                  }`}
                >
                  <div
                    className={`flex items-center gap-1.5 font-bold ${
                      profile.isAvailable ? 'text-emerald-900' : 'text-[#0F1B2D]'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        profile.isAvailable ? 'bg-emerald-600 animate-pulse' : 'bg-[#7B8CA3]'
                      }`}
                    />
                    <span>{profile.isAvailable ? 'Accepting Requests' : 'Paused'}</span>
                  </div>
                  <p
                    className={`mt-1 font-medium ${
                      profile.isAvailable ? 'text-emerald-800' : 'text-[#5A6E85]'
                    }`}
                  >
                    {profile.availabilityStatus || 'Cadence not configured'}
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('availability')}
                    className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-bold text-[#0F1B2D] hover:underline"
                  >
                    Manage Availability Slots →
                  </button>
                </div>
              </div>
            </div>

            {/* Key Metrics Strip */}
            <div className="mt-6 grid grid-cols-2 gap-3 border-t border-[#F2EFE9] pt-5 sm:grid-cols-4">
              <div className="rounded-xl bg-[#FAF8F4] p-3 text-center">
                <p className="font-serif text-xl font-bold text-[#0F1B2D]">
                  {impact?.startups_mentored ?? 0}
                </p>
                <p className="text-[11px] text-[#5A6E85]">Startups Advised</p>
              </div>
              <div className="rounded-xl bg-[#FAF8F4] p-3 text-center">
                <p className="font-serif text-xl font-bold text-[#0F1B2D]">
                  {impact?.sessions_delivered ?? profile.sessionsCompleted}
                </p>
                <p className="text-[11px] text-[#5A6E85]">Strategy Sessions</p>
              </div>
              <div className="rounded-xl bg-[#FAF8F4] p-3 text-center">
                <p className="font-serif text-xl font-bold text-emerald-800">
                  {impact?.active_startups ?? 0}
                </p>
                <p className="text-[11px] text-[#5A6E85]">Active Startups</p>
              </div>
              <div className="rounded-xl bg-[#FAF8F4] p-3 text-center">
                <div className="flex items-center justify-center gap-1 font-serif text-xl font-bold text-amber-600">
                  <Star size={16} className="fill-current" />
                  <span>{profile.rating != null ? Number(profile.rating).toFixed(2) : '—'}</span>
                </div>
                <p className="text-[11px] text-[#5A6E85]">{reviewsData.total} Founder Reviews</p>
              </div>
            </div>
          </div>

          {/* Tab Bar */}
          <div className="mt-6 flex overflow-x-auto border-b border-[#E5E1D8] text-xs font-semibold">
            {[
              { id: 'overview', label: 'Overview & Philosophy' },
              { id: 'availability', label: 'Availability Slots' },
              { id: 'expertise', label: 'Domain Expertise' },
              { id: 'startups', label: 'Advised Startups & Reviews' },
              { id: 'credentials', label: 'Background & Details' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`shrink-0 border-b-2 px-4 py-3 transition ${
                  activeTab === tab.id
                    ? 'border-[#B8955A] text-[#0F1B2D] font-bold'
                    : 'border-transparent text-[#7B8CA3] hover:text-[#0F1B2D]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Tab 1: Overview */}
          {activeTab === 'overview' && (
            <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
              <div className="space-y-6 lg:col-span-2">
                <div className="rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-sm">
                  <h3 className="font-serif text-base font-bold text-[#0F1B2D] mb-3 flex items-center gap-2">
                    <User size={16} className="text-[#B8955A]" />
                    Executive Bio & Advisory Philosophy
                  </h3>
                  {profile.bio ? (
                    <p className="text-xs leading-relaxed text-[#4A5568] whitespace-pre-line">
                      {profile.bio}
                    </p>
                  ) : (
                    <p className="text-xs text-[#7B8CA3]">
                      No bio or advisory philosophy added yet.{' '}
                      <Link href="/mentor/profile/edit" className="font-semibold text-[#0F1B2D] underline">
                        Add one now
                      </Link>
                    </p>
                  )}
                </div>

                {(profile.sectors.length > 0 || profile.languages.length > 0) && (
                  <div className="rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-sm space-y-4">
                    {profile.sectors.length > 0 && (
                      <div>
                        <h4 className="text-xs font-bold uppercase tracking-wider text-[#7B8CA3] mb-2">
                          Focus Sectors
                        </h4>
                        <div className="flex flex-wrap gap-2">
                          {profile.sectors.map((sec) => (
                            <span
                              key={sec}
                              className="rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] px-3 py-1 text-xs font-semibold text-[#0F1B2D]"
                            >
                              {sec}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                    {profile.languages.length > 0 && (
                      <div>
                        <h4 className="text-xs font-bold uppercase tracking-wider text-[#7B8CA3] mb-2">
                          Languages
                        </h4>
                        <div className="flex flex-wrap gap-2">
                          {profile.languages.map((lang) => (
                            <span
                              key={lang}
                              className="rounded-lg border border-[#E5E1D8] bg-white px-3 py-1 text-xs text-[#4A5568]"
                            >
                              {lang}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {/* Right Side: Contact & Social */}
              <div className="space-y-6">
                <div className="rounded-2xl border border-[#E5E1D8] bg-white p-5 shadow-sm space-y-4">
                  <h3 className="font-serif text-sm font-bold text-[#0F1B2D]">
                    Verified Channels & Profiles
                  </h3>
                  {socialLinks.length > 0 ? (
                    <div className="space-y-2.5 text-xs">
                      {socialLinks.map(({ key, label, href, Icon, iconClass }) => (
                        <a
                          key={key}
                          href={href}
                          target="_blank"
                          rel="noreferrer"
                          className="flex items-center justify-between rounded-lg border border-[#E5E1D8] p-2.5 hover:border-[#0F1B2D] transition"
                        >
                          <span className="flex items-center gap-2 text-[#0F1B2D]">
                            <Icon size={15} className={iconClass} />
                            {label}
                          </span>
                          <ExternalLink size={13} className="text-[#7B8CA3]" />
                        </a>
                      ))}
                    </div>
                  ) : (
                    <p className="text-xs text-[#7B8CA3]">
                      No external links added yet.{' '}
                      <Link href="/mentor/profile/edit" className="font-semibold text-[#0F1B2D] underline">
                        Add links
                      </Link>
                    </p>
                  )}

                  {profile.memberSince && (
                    <div className="border-t border-[#F2EFE9] pt-3 text-[11px] text-[#5A6E85]">
                      <span>Member of Forma Mentor Network since {profile.memberSince}</span>
                    </div>
                  )}
                </div>

                <div className="rounded-2xl border border-[#E5E1D8] bg-[#FAF8F4] p-5 text-xs text-[#5A6E85]">
                  <div className="flex items-center gap-1.5 font-bold text-[#0F1B2D] mb-1.5">
                    <ShieldCheck size={16} className="text-[#B8955A]" />
                    <span>Platform Escrow Protection</span>
                  </div>
                  <p className="text-[11px] leading-relaxed">
                    All paid advisory sessions are covered under Forma Escrow. Payouts are released
                    only after the mutual delivery checklist is confirmed.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* Tab 2: Availability Slots */}
          {activeTab === 'availability' && (
            <WeeklyAvailabilitySection notify={notify} />
          )}

          {/* Tab 3: Domain Expertise */}
          {activeTab === 'expertise' && (
            <div className="mt-6 rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-sm">
              <h3 className="font-serif text-base font-bold text-[#0F1B2D] mb-4 flex items-center gap-2">
                <Layers size={16} className="text-[#B8955A]" />
                Core Advisory Domains
              </h3>
              {profile.expertise.length > 0 ? (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
                  {profile.expertise.map((domain) => (
                    <div
                      key={domain}
                      className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-4 text-xs flex items-center gap-2.5"
                    >
                      <CheckCircle2 size={15} className="shrink-0 text-[#B8955A]" />
                      <p className="font-bold text-[#0F1B2D]">{domain}</p>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[#7B8CA3]">
                  No expertise domains selected yet.{' '}
                  <Link href="/mentor/profile/edit" className="font-semibold text-[#0F1B2D] underline">
                    Add expertise domains
                  </Link>
                </p>
              )}
            </div>
          )}

          {/* Tab 3: Advised Startups & Reviews */}
          {activeTab === 'startups' && (
            <div className="mt-6 space-y-6">
              <div className="space-y-3">
                <h3 className="font-serif text-base font-bold text-[#0F1B2D]">
                  Startups Advised ({advisedStartups.length})
                </h3>
                {advisedStartups.length > 0 ? (
                  <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    {advisedStartups.map((item) => (
                      <div
                        key={item.id}
                        className="rounded-2xl border border-[#E5E1D8] bg-white p-5 shadow-sm space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <h4 className="font-serif text-base font-bold text-[#0F1B2D]">
                            {item.startup_name || 'Startup'}
                          </h4>
                          <span className="rounded-full border border-[#E5E1D8] bg-[#FAF8F4] px-2.5 py-0.5 text-[11px] font-semibold capitalize text-[#0F1B2D]">
                            {item.status}
                          </span>
                        </div>
                        {item.goal && (
                          <p className="text-xs text-[#4A5568]">{item.goal}</p>
                        )}
                        {item.cadence && (
                          <p className="text-[11px] text-[#7B8CA3]">Cadence: {item.cadence}</p>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-[#E5E1D8] bg-white p-6 text-xs text-[#7B8CA3]">
                    No advised startups yet. Accepted mentorship requests will appear here.
                  </div>
                )}
              </div>

              <div className="space-y-3">
                <h3 className="font-serif text-base font-bold text-[#0F1B2D]">
                  Founder Reviews ({reviewsData.total})
                </h3>
                {reviewsData.items.length > 0 ? (
                  <div className="space-y-3">
                    {reviewsData.items.map((rev) => (
                      <div
                        key={rev.id}
                        className="rounded-2xl border border-[#E5E1D8] bg-white p-5 shadow-sm space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <p className="text-xs font-bold text-[#0F1B2D]">
                              {rev.anonymous ? 'Anonymous Founder' : rev.startup_name || 'Startup Founder'}
                            </p>
                            {rev.session_topic && (
                              <p className="text-[11px] text-[#7B8CA3]">{rev.session_topic}</p>
                            )}
                          </div>
                          <div className="flex items-center gap-0.5 text-amber-600">
                            {[...Array(rev.rating)].map((_, i) => (
                              <Star key={i} size={13} className="fill-current" />
                            ))}
                          </div>
                        </div>
                        {rev.public_text && (
                          <blockquote className="italic text-xs text-[#5A6E85] border-l-2 border-[#B8955A] pl-3">
                            &ldquo;{rev.public_text}&rdquo;
                          </blockquote>
                        )}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="rounded-2xl border border-[#E5E1D8] bg-white p-6 text-xs text-[#7B8CA3]">
                    No founder reviews yet.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Tab 4: Background & Details */}
          {activeTab === 'credentials' && (
            <div className="mt-6 rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-sm">
              <h3 className="font-serif text-base font-bold text-[#0F1B2D] mb-4 flex items-center gap-2">
                <Award size={16} className="text-[#B8955A]" />
                Background & Verification Details
              </h3>
              <div className="divide-y divide-[#F2EFE9] text-xs">
                <div className="py-3 first:pt-0 flex items-start justify-between gap-4">
                  <span className="font-semibold text-[#5A6E85]">Organization / Prior Role</span>
                  <span className="font-bold text-[#0F1B2D] text-right">
                    {profile.organization || 'Not specified'}
                  </span>
                </div>
                <div className="py-3 flex items-start justify-between gap-4">
                  <span className="font-semibold text-[#5A6E85]">Operating Experience</span>
                  <span className="font-bold text-[#0F1B2D] text-right">
                    {profile.yearsExperience != null ? `${profile.yearsExperience}+ years` : 'Not specified'}
                  </span>
                </div>
                <div className="py-3 flex items-start justify-between gap-4">
                  <span className="font-semibold text-[#5A6E85]">Location</span>
                  <span className="font-bold text-[#0F1B2D] text-right">
                    {profile.location || 'Not specified'}
                  </span>
                </div>
                {profile.education && (
                  <div className="py-3 flex items-start justify-between gap-4">
                    <span className="font-semibold text-[#5A6E85]">Education</span>
                    <span className="font-bold text-[#0F1B2D] text-right">{profile.education}</span>
                  </div>
                )}
                <div className="py-3 last:pb-0 flex items-start justify-between gap-4">
                  <span className="font-semibold text-[#5A6E85]">Verification Status</span>
                  <span className="font-bold text-[#0F1B2D] text-right">
                    {profile.verified ? 'Verified Mentor' : 'Pending / Unverified'}
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </MentorPageShell>
  );
}
