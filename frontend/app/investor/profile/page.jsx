'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  User,
  CheckCircle2,
  Briefcase,
  TrendingUp,
  PieChart,
  ShieldCheck,
  Building2,
  DollarSign,
  Share2,
  Edit3,
  ExternalLink,
  Linkedin,
  Twitter,
  Globe,
  MapPin,
  Clock,
  Layers,
  Award,
  ChevronRight,
  X,
  FileText,
  BadgeCheck,
  Lock,
} from 'lucide-react';
import { InvestorShell } from '@/components';
import { useAuth } from '@/lib/auth-context';
import { api, ApiError } from '@/lib/api/client';

export default function InvestorProfilePage() {
  const [toast, setToast] = useState('');
  const [activeTab, setActiveTab] = useState('thesis'); // 'thesis' | 'portfolio' | 'criteria' | 'legal'
  const { user } = useAuth();
  const [orgId, setOrgId] = useState(null);
  const [orgStatus, setOrgStatus] = useState('loading'); // loading | ready | none | error

  const notify = (msg) => {
    setToast(msg);
    setTimeout(() => setToast(''), 3000);
  };

  const [profile, setProfile] = useState({
    name: '',
    handle: '',
    title: '',
    firm: '',
    location: '',
    email: '',
    avatar: '',
    verified: false,
    memberSince: '',
    ticketSizeRange: 'Not set',
    stageFocus: 'Not set',
    totalInvestments: 0,
    exitsCount: 0,
    capitalDeployed: '—',
    averageMoic: '—',
    sectors: [],
    thesis: '',
    portfolio: [],
    social: {
      linkedin: '',
      twitter: '',
      website: '',
    },
  });

  const STAGE_LABELS = {
    idea: 'Pre-Seed',
    prototype: 'Seed',
    early_revenue: 'Pre-Series A',
    growth: 'Series A',
    mature: 'Series B+',
  };

  const initialsFor = (name, email) => {
    const src = (name || email || 'I').trim();
    const parts = src.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return src.slice(0, 2).toUpperCase();
  };

  const formatMoney = (amount, currency = 'INR') => {
    if (amount == null || amount === '') return null;
    const num = Number(amount);
    if (Number.isNaN(num)) return null;
    return `${currency} ${num.toLocaleString('en-IN')}`;
  };

  const formatTicketRange = (minTicket, maxTicket) => {
    const minStr = formatMoney(minTicket);
    const maxStr = formatMoney(maxTicket);
    if (minStr && maxStr) return `${minStr} – ${maxStr}`;
    if (minStr) return `From ${minStr}`;
    if (maxStr) return `Up to ${maxStr}`;
    return 'Not set';
  };

  const hydrate = (org, me, extra = null) => {
    setProfile((prev) => ({
      ...prev,
      firm: org ? org.name || '' : prev.firm,
      thesis: org ? org.summary || '' : prev.thesis,
      location: org ? org.city || '' : prev.location,
      verified: org ? Boolean(org.verified_at) : prev.verified,
      email: me?.email || '',
      name: me?.display_name || me?.email || '',
      handle: me?.handle || '',
      title: me?.headline || '',
      avatar:
        me?.avatar_initials ||
        org?.logo_initials ||
        initialsFor(me?.display_name || org?.name, me?.email),
      memberSince: me?.created_at
        ? new Date(me.created_at).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
        : '',
      social: {
        website: org ? org.website || '' : prev.social.website,
        linkedin: me?.linkedin_url || '',
        twitter: me?.twitter_url || '',
      },
      ...(extra || {}),
    }));
  };

  const loadOrg = async () => {
    setOrgStatus('loading');
    try {
      const orgs = await api.organizations.mine();
      const firm = orgs.find((o) => o.type === 'investor_firm');
      if (firm) {
        setOrgId(firm.id);
        const [prefRes, holdingsRes] = await Promise.allSettled([
          api.investorPreferences.get(),
          api.commitments.listHoldings({ limit: 100 }),
        ]);

        const extra = {};
        if (prefRes.status === 'fulfilled') {
          const pref = prefRes.value;
          extra.sectors = pref.sectors || [];
          extra.ticketSizeRange = formatTicketRange(pref.min_ticket, pref.max_ticket);
          extra.stageFocus = (pref.stage_focus || []).length
            ? pref.stage_focus.map((s) => STAGE_LABELS[s] || s).join(', ')
            : 'Not set';
        }

        if (holdingsRes.status === 'fulfilled') {
          const page = holdingsRes.value;
          const items = page.items || [];
          extra.totalInvestments = page.total ?? items.length;
          const exited = items.filter((h) => h.status === 'exited');
          extra.exitsCount = exited.length;

          const totalDeployed = items.reduce((sum, h) => sum + Number(h.invested_amount || 0), 0);
          extra.capitalDeployed =
            totalDeployed > 0 ? `INR ${totalDeployed.toLocaleString('en-IN')}` : '—';

          const exitedInvested = exited.reduce((sum, h) => sum + Number(h.invested_amount || 0), 0);
          const exitedReturn = exited.reduce((sum, h) => sum + Number(h.exit_value || 0), 0);
          extra.averageMoic =
            exitedInvested > 0 && exitedReturn > 0
              ? `${(exitedReturn / exitedInvested).toFixed(2)}x`
              : '—';

          extra.portfolio = items.map((h) => ({
            id: h.id,
            name: h.startup_name,
            sector: h.startup_sector || 'Startup',
            stage: h.instrument,
            checkSize: formatMoney(h.invested_amount, h.currency || 'INR') || '—',
            year: h.invested_on ? new Date(h.invested_on).getFullYear() : '—',
            status: h.status,
            ownership: h.ownership_pct != null ? `${h.ownership_pct}% ownership` : null,
          }));
        }

        hydrate(firm, user, extra);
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
    <InvestorShell active="Profile" notify={notify} toast={toast}>
      {orgStatus === 'loading' && (
        <div className="mb-6 flex items-center gap-3 rounded-xl border border-[#E5E1D8] bg-white p-6 text-sm text-[#4A5568]">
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
          <h2 className="serif text-xl font-bold">Create your investor organization</h2>
          <p className="mt-1 text-sm text-[#4A5568]">
            Your firm profile and deal flow live under one organization.
          </p>
          <CreateOrgInline onDone={() => loadOrg()} notify={notify} type_="investor_firm" />
        </div>
      )}
      {orgStatus === 'ready' && (
      <>
      <div className="mx-auto max-w-7xl px-4 py-7 sm:px-6">
        {/* Top Header */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 border-b border-[#E5E1D8] pb-4">
          <div>
            <div className="flex items-center gap-2 text-xs text-[#5A6E85]">
              <Link href="/investor/dashboard" className="hover:text-[#0F1B2D]">Workspace</Link>
              <span>/</span>
              <span className="font-semibold text-[#0F1B2D]">Investor Profile</span>
            </div>
            <h1 className="mt-1 font-serif text-2xl font-bold text-[#0F1B2D]">
              Investor Profile & Syndicate Thesis
            </h1>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={() => {
                if (navigator.clipboard) {
                  navigator.clipboard.writeText(window.location.href);
                  notify('Investor profile link copied to clipboard.');
                }
              }}
              className="flex items-center gap-1.5 rounded-lg border border-[#E5E1D8] bg-white px-3 py-1.5 text-xs font-semibold text-[#0F1B2D] hover:bg-[#FAF8F4] transition shadow-xs"
            >
              <Share2 size={13} className="text-[#5A6E85]" />
              Share Profile
            </button>
            <Link href="/investor/profile/edit">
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
                    {profile.name || profile.firm || 'Investor Profile'}
                  </h2>
                  {profile.verified ? (
                    <span className="flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-bold text-emerald-800 border border-emerald-200">
                      <CheckCircle2 size={13} /> Verified Investor
                    </span>
                  ) : (
                    <span className="flex items-center gap-1 rounded-full bg-[#FAF8F4] px-2.5 py-0.5 text-xs font-semibold text-[#5A6E85] border border-[#E5E1D8]">
                      <ShieldCheck size={13} /> Unverified
                    </span>
                  )}
                </div>

                <p className="text-sm font-medium text-[#4A5568]">
                  {[profile.title, profile.firm].filter(Boolean).join(' • ') || profile.email}
                </p>

                <div className="flex flex-wrap items-center gap-3 text-xs text-[#5A6E85]">
                  <span className="flex items-center gap-1">
                    <MapPin size={13} className="text-[#7B8CA3]" />
                    {profile.location || 'Location not set'}
                  </span>
                  {profile.memberSince && (
                    <>
                      <span>•</span>
                      <span>Member since {profile.memberSince}</span>
                    </>
                  )}
                </div>
              </div>
            </div>

            {/* Quick Check Size Range */}
            <div className="flex flex-wrap items-center gap-4 border-t border-[#F2EFE9] pt-4 lg:border-t-0 lg:pt-0">
              <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 text-xs">
                <div className="flex items-center gap-1.5 font-bold text-[#0F1B2D]">
                  <DollarSign size={14} className="text-[#B8955A]" />
                  <span>Check Size Range</span>
                </div>
                <p className="mt-1 font-serif text-lg font-bold text-[#0F1B2D]">
                  {profile.ticketSizeRange}
                </p>
                <p className="text-[10px] text-[#5A6E85]">Focus: {profile.stageFocus}</p>
              </div>

              <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 text-xs">
                <div className="flex items-center gap-1.5 font-bold text-emerald-900">
                  <CheckCircle2 size={14} className="text-emerald-700" />
                  <span>Due Diligence SLA</span>
                </div>
                <p className="mt-1 font-medium text-emerald-800">
                  14-Day Term Sheet Turnaround
                </p>
                <Link
                  href="/investor/dashboard"
                  className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-bold text-emerald-900 hover:underline"
                >
                  Review dealflow pipeline →
                </Link>
              </div>
            </div>
          </div>

          {/* Key Portfolio Metrics */}
          <div className="mt-6 grid grid-cols-2 gap-3 border-t border-[#F2EFE9] pt-5 sm:grid-cols-4">
            <div className="rounded-xl bg-[#FAF8F4] p-3 text-center">
              <p className="font-serif text-xl font-bold text-[#0F1B2D]">{profile.totalInvestments}</p>
              <p className="text-[11px] text-[#5A6E85]">Total Investments</p>
            </div>
            <div className="rounded-xl bg-[#FAF8F4] p-3 text-center">
              <p className="font-serif text-xl font-bold text-[#0F1B2D]">{profile.capitalDeployed}</p>
              <p className="text-[11px] text-[#5A6E85]">Capital Deployed</p>
            </div>
            <div className="rounded-xl bg-[#FAF8F4] p-3 text-center">
              <p className="font-serif text-xl font-bold text-emerald-800">{profile.exitsCount}</p>
              <p className="text-[11px] text-[#5A6E85]">Successful Follow-on Exits</p>
            </div>
            <div className="rounded-xl bg-[#FAF8F4] p-3 text-center">
              <p className="font-serif text-xl font-bold text-[#B8955A]">{profile.averageMoic}</p>
              <p className="text-[11px] text-[#5A6E85]">Portfolio MOIC</p>
            </div>
          </div>
        </div>

        {/* Tabs */}
        <div className="mt-6 flex border-b border-[#E5E1D8] text-xs font-semibold">
          {[
            { id: 'thesis', label: 'Investment Thesis & Sectors' },
            { id: 'portfolio', label: 'Verified Portfolio Showcase' },
            { id: 'criteria', label: 'Dealflow Evaluation Rubric' },
            { id: 'legal', label: 'SEBI & Compliance Verification' },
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

        {/* Tab 1: Thesis */}
        {activeTab === 'thesis' && (
          <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-3">
            <div className="space-y-6 lg:col-span-2">
              <div className="rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-sm">
                <h3 className="font-serif text-base font-bold text-[#0F1B2D] mb-3 flex items-center gap-2">
                  <TrendingUp size={16} className="text-[#B8955A]" />
                  Syndicate Mandate & Thesis
                </h3>
                {profile.thesis ? (
                  <p className="text-xs leading-relaxed text-[#4A5568] whitespace-pre-line">
                    {profile.thesis}
                  </p>
                ) : (
                  <p className="text-xs text-[#7B8CA3]">
                    No investment thesis added yet.{' '}
                    <Link href="/investor/profile/edit" className="font-semibold text-[#0F1B2D] underline">
                      Add one in Edit Profile
                    </Link>
                    .
                  </p>
                )}
              </div>

              <div className="rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-sm">
                <h3 className="font-serif text-base font-bold text-[#0F1B2D] mb-4 flex items-center gap-2">
                  <Layers size={16} className="text-[#B8955A]" />
                  Target Industry Sectors
                </h3>
                {profile.sectors.length === 0 ? (
                  <p className="text-xs text-[#7B8CA3]">
                    No target sectors set yet.{' '}
                    <Link href="/investor/profile/edit" className="font-semibold text-[#0F1B2D] underline">
                      Configure sectors
                    </Link>
                    .
                  </p>
                ) : (
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    {profile.sectors.map((sec, i) => (
                      <div key={i} className="flex items-center gap-2 rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 text-xs font-bold text-[#0F1B2D]">
                        <CheckCircle2 size={15} className="text-[#B8955A]" />
                        <span>{sec}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="space-y-6">
              <div className="rounded-2xl border border-[#E5E1D8] bg-white p-5 shadow-sm space-y-3 text-xs">
                <h4 className="font-serif font-bold text-[#0F1B2D]">Contact & Deal Submissions</h4>
                <p className="text-[#5A6E85]">
                  Founders should submit complete pitch materials through the platform&apos;s encrypted Deals pipeline.
                </p>
                {profile.social.linkedin || profile.social.website || profile.social.twitter ? (
                  <div className="pt-2 space-y-2">
                    {profile.social.linkedin && (
                      <a
                        href={profile.social.linkedin}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center justify-between rounded-lg border border-[#E5E1D8] p-2 hover:border-[#0F1B2D] transition"
                      >
                        <span className="flex items-center gap-2 text-[#0F1B2D]">
                          <Linkedin size={15} className="text-[#0077b5]" /> LinkedIn
                        </span>
                        <ExternalLink size={12} className="text-[#7B8CA3]" />
                      </a>
                    )}
                    {profile.social.website && (
                      <a
                        href={profile.social.website}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center justify-between rounded-lg border border-[#E5E1D8] p-2 hover:border-[#0F1B2D] transition"
                      >
                        <span className="flex items-center gap-2 text-[#0F1B2D]">
                          <Globe size={15} className="text-[#B8955A]" /> Syndicate Site
                        </span>
                        <ExternalLink size={12} className="text-[#7B8CA3]" />
                      </a>
                    )}
                    {profile.social.twitter && (
                      <a
                        href={profile.social.twitter}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center justify-between rounded-lg border border-[#E5E1D8] p-2 hover:border-[#0F1B2D] transition"
                      >
                        <span className="flex items-center gap-2 text-[#0F1B2D]">
                          <Twitter size={15} className="text-[#0F1B2D]" /> X / Twitter
                        </span>
                        <ExternalLink size={12} className="text-[#7B8CA3]" />
                      </a>
                    )}
                  </div>
                ) : (
                  <p className="text-xs text-[#7B8CA3]">No website or social links added yet.</p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Portfolio */}
        {activeTab === 'portfolio' && (
          <div className="mt-6 space-y-4">
            {profile.portfolio.length === 0 ? (
              <div className="rounded-2xl border border-[#E5E1D8] bg-white p-6 text-center text-xs text-[#7B8CA3]">
                No portfolio holdings recorded yet.{' '}
                <Link href="/investor/portfolio" className="font-semibold text-[#0F1B2D] underline">
                  Manage portfolio
                </Link>
              </div>
            ) : (
              profile.portfolio.map((item, idx) => (
                <div key={item.id || idx} className="rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <h4 className="font-serif text-base font-bold text-[#0F1B2D]">{item.name}</h4>
                        <span className="rounded bg-emerald-50 px-2 py-0.5 text-[10px] font-bold text-emerald-800 border border-emerald-200">
                          {item.status}
                        </span>
                      </div>
                      <p className="text-xs text-[#5A6E85]">{item.sector} • {item.stage}</p>
                    </div>
                    <div className="text-right">
                      <p className="font-serif font-bold text-sm text-[#0F1B2D]">{item.checkSize}</p>
                      <p className="text-[10px] text-[#7B8CA3]">Invested: {item.year}</p>
                    </div>
                  </div>
                  {item.ownership && (
                    <div className="mt-3 border-t border-[#F2EFE9] pt-3 text-xs text-[#5A6E85]">
                      {item.ownership}
                    </div>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {/* Tab 3: Evaluation Rubric */}
        {activeTab === 'criteria' && (
          <div className="mt-6 rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-sm space-y-2">
            <h3 className="font-serif text-base font-bold text-[#0F1B2D] flex items-center gap-2">
              <Award size={16} className="text-[#B8955A]" />
              Due Diligence Scoring Rubric
            </h3>
            <p className="text-xs text-[#7B8CA3]">
              Custom evaluation rubrics are configured per startup diligence checklist on the{' '}
              <Link href="/investor/discover" className="font-semibold text-[#0F1B2D] underline">
                Discover Startups
              </Link>{' '}
              workflow.
            </p>
          </div>
        )}

        {/* Tab 4: Legal & Compliance */}
        {activeTab === 'legal' && (
          <div className="mt-6 rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-sm space-y-2">
            <h3 className="font-serif text-base font-bold text-[#0F1B2D] flex items-center gap-2">
              <ShieldCheck size={16} className="text-[#B8955A]" />
              SEBI & Regulatory Compliance Filings
            </h3>
            <p className="text-xs text-[#7B8CA3]">
              {profile.verified
                ? 'Organization verification is active.'
                : 'No regulatory or KYC verification records on file yet.'}
            </p>
          </div>
        )}
      </div>

      {/* EDIT MODAL */}

      </>
      )}
    </InvestorShell>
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
