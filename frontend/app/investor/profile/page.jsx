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
import { InvestorProfileSkeleton } from './loading';

const STAGE_LABELS = {
  idea: 'Pre-Seed',
  prototype: 'Seed',
  early_revenue: 'Pre-Series A',
  growth: 'Series A',
  mature: 'Series B+',
};

const TAB_OPTIONS = [
  { value: 'thesis', label: 'Investment Thesis & Sectors' },
  { value: 'portfolio', label: 'Verified Portfolio Showcase' },
  { value: 'criteria', label: 'Dealflow Evaluation Rubric' },
  { value: 'legal', label: 'SEBI & Compliance Verification' },
];

function InvestorProfileContent() {
  const { user, logout } = useAuth();
  const { toast } = useToast();
  const [activeTab, setActiveTab] = useState('thesis');
  const [orgId, setOrgId] = useState(null);
  const [orgStatus, setOrgStatus] = useState('loading'); // loading | ready | none | error

  const notify = (msg, variant = 'success') => {
    toast({ title: msg, variant });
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
      notify(err instanceof ApiError ? err.message : 'Could not load your organization.', 'error');
    }
  };

  useEffect(() => {
    if (orgStatus === 'loading') loadOrg();
    else if (orgId) hydrate(null, user);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Workspace', href: '/investor/dashboard' },
            { label: 'Investor Profile' },
          ]}
          title="Investor Profile & Syndicate Thesis"
          subtitle="Your firm thesis, check size, target sectors, and verified portfolio."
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
                      notify('Investor profile link copied to clipboard.');
                    }
                  }}
                >
                  <Icon name="integrations" size={16} />
                  <span>Share Profile</span>
                </Button>
                <Link href="/investor/profile/edit" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
                  <Icon name="edit" size={16} />
                  <span>Edit Profile</span>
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

        {orgStatus === 'loading' && <InvestorProfileSkeleton />}

        {orgStatus === 'error' && (
          <Card variant="warn">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Icon name="warning" size={18} />
                <span>Could not load your organization.</span>
              </div>
              <Button variant="sm" onClick={loadOrg}>
                Retry
              </Button>
            </div>
          </Card>
        )}

        {orgStatus === 'none' && (
          <Card variant="lg" style={{ maxWidth: 600 }}>
            <h2 className="fm-section-title">Create your investor organization</h2>
            <p className="fm-muted" style={{ fontSize: 13, margin: '6px 0 0' }}>
              Your firm profile and deal flow live under one organization.
            </p>
            <CreateOrgInline onDone={() => loadOrg()} notify={notify} type_="investor_firm" />
          </Card>
        )}

        {orgStatus === 'ready' && (
          <>
            {/* Hero Row (2 : 1): Identity + Check Size Range */}
            <div className="fm-row">
              <Card variant="hero" style={{ flex: '2 1 380px', minWidth: 0 }}>
                <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', height: '100%', gap: 18 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16 }}>
                    <Avatar name={profile.name || profile.firm || 'Investor'} size={72} />
                    <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                        <h2 className="fm-display" style={{ margin: 0, fontSize: 26, fontWeight: 800, color: 'var(--fm-cream)', letterSpacing: '-0.02em' }}>
                          {profile.name || profile.firm || 'Investor Profile'}
                        </h2>
                        <Badge variant={profile.verified ? 'green' : 'warn'}>
                          {profile.verified ? 'Verified Investor' : 'Unverified'}
                        </Badge>
                      </div>
                      <p style={{ margin: '6px 0 0', fontSize: 14, color: 'rgba(246, 241, 231, 0.88)' }}>
                        {[profile.title, profile.firm].filter(Boolean).join(' • ') || profile.email}
                      </p>
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginTop: 10, fontSize: 12, color: 'rgba(246, 241, 231, 0.78)' }}>
                        <span>{profile.location || 'Location not set'}</span>
                        {profile.memberSince && <span>• Member since {profile.memberSince}</span>}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, borderTop: '1px solid rgba(246, 241, 231, 0.16)', paddingTop: 14 }}>
                    <div style={{ fontSize: 13, color: 'rgba(246, 241, 231, 0.88)' }}>
                      Due Diligence SLA: <strong style={{ color: 'var(--fm-gold)' }}>14-Day Term Sheet Turnaround</strong>
                    </div>
                    <Link href="/investor/dashboard" className="fm-btn fm-btn--light" style={{ color: 'var(--fm-green-deep)' }}>
                      <Icon name="pipeline" size={15} />
                      <span>Review dealflow pipeline</span>
                    </Link>
                  </div>
                </div>
              </Card>

              <Card variant="lg" style={{ flex: '1 1 250px', minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}>
                <div>
                  <div className="fm-eyebrow">Check Size Range</div>
                  <div className="fm-display" style={{ fontSize: 26, fontWeight: 800, marginTop: 8, letterSpacing: '-0.025em' }}>
                    {profile.ticketSizeRange}
                  </div>
                  <p className="fm-muted" style={{ fontSize: 13, margin: '6px 0 0' }}>
                    Focus: {profile.stageFocus}
                  </p>
                </div>
                <Link href="/investor/profile/edit" className="fm-btn fm-btn--ghost" style={{ width: '100%' }}>
                  <Icon name="edit" size={16} />
                  <span>Edit investment criteria</span>
                </Link>
              </Card>
            </div>

            {/* KPI Stat Row */}
            <div className="fm-row">
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Total Investments"
                  icon="commitments"
                  value={profile.totalInvestments}
                  hint="Recorded holdings"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Capital Deployed"
                  icon="investors"
                  value={profile.capitalDeployed !== '—' ? profile.capitalDeployed : undefined}
                  hint="Across portfolio"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Successful Follow-on Exits"
                  icon="hires"
                  value={profile.exitsCount}
                  hint="Exited holdings"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Portfolio MOIC"
                  icon="revenue"
                  value={profile.averageMoic !== '—' ? profile.averageMoic : undefined}
                  hint="Realized multiple"
                />
              </div>
            </div>

            {/* Tab Bar */}
            <Card>
              <FilterChips value={activeTab} onChange={setActiveTab} options={TAB_OPTIONS} />
            </Card>

            {/* Tab 1: Thesis */}
            {activeTab === 'thesis' && (
              <div className="fm-row">
                <div style={{ flex: '1.5 1 380px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <Card variant="lg">
                    <h2 className="fm-section-title" style={{ marginBottom: 10 }}>Syndicate Mandate &amp; Thesis</h2>
                    {profile.thesis ? (
                      <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, whiteSpace: 'pre-line' }}>
                        {profile.thesis}
                      </p>
                    ) : (
                      <p className="fm-muted" style={{ margin: 0, fontSize: 13 }}>
                        No investment thesis added yet.{' '}
                        <Link href="/investor/profile/edit" className="fm-link">
                          Add one in Edit Profile
                        </Link>
                        .
                      </p>
                    )}
                  </Card>

                  <Card variant="lg">
                    <h2 className="fm-section-title" style={{ marginBottom: 12 }}>Target Industry Sectors</h2>
                    {profile.sectors.length === 0 ? (
                      <p className="fm-muted" style={{ margin: 0, fontSize: 13 }}>
                        No target sectors set yet.{' '}
                        <Link href="/investor/profile/edit" className="fm-link">
                          Configure sectors
                        </Link>
                        .
                      </p>
                    ) : (
                      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 10 }}>
                        {profile.sectors.map((sec, i) => (
                          <div
                            key={i}
                            style={{
                              padding: 12,
                              borderRadius: 'var(--fm-r-sm)',
                              border: '1px solid var(--fm-border)',
                              background: 'var(--fm-bg)',
                              display: 'flex',
                              alignItems: 'center',
                              gap: 8,
                              fontSize: 13,
                              fontWeight: 600,
                            }}
                          >
                            <Icon name="done" size={16} />
                            <span>{sec}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                </div>

                <aside style={{ flex: '1 1 250px', minWidth: 0 }}>
                  <Card variant="lg">
                    <h2 className="fm-section-title" style={{ fontSize: 16, marginBottom: 8 }}>Contact &amp; Deal Submissions</h2>
                    <p className="fm-muted" style={{ fontSize: 13, margin: '0 0 14px', lineHeight: 1.5 }}>
                      Founders should submit complete pitch materials through the platform&apos;s encrypted Deals pipeline.
                    </p>
                    {profile.social.linkedin || profile.social.website || profile.social.twitter ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                        {profile.social.linkedin && (
                          <a
                            href={profile.social.linkedin}
                            target="_blank"
                            rel="noreferrer"
                            className="fm-btn fm-btn--ghost"
                            style={{ justifyContent: 'space-between', width: '100%' }}
                          >
                            <span>LinkedIn</span>
                            <Icon name="openElsewhere" size={14} />
                          </a>
                        )}
                        {profile.social.website && (
                          <a
                            href={profile.social.website}
                            target="_blank"
                            rel="noreferrer"
                            className="fm-btn fm-btn--ghost"
                            style={{ justifyContent: 'space-between', width: '100%' }}
                          >
                            <span>Syndicate Site</span>
                            <Icon name="openElsewhere" size={14} />
                          </a>
                        )}
                        {profile.social.twitter && (
                          <a
                            href={profile.social.twitter}
                            target="_blank"
                            rel="noreferrer"
                            className="fm-btn fm-btn--ghost"
                            style={{ justifyContent: 'space-between', width: '100%' }}
                          >
                            <span>X / Twitter</span>
                            <Icon name="openElsewhere" size={14} />
                          </a>
                        )}
                      </div>
                    ) : (
                      <p className="fm-muted" style={{ fontSize: 12, margin: 0 }}>
                        No website or social links added yet.
                      </p>
                    )}
                  </Card>
                </aside>
              </div>
            )}

            {/* Tab 2: Portfolio */}
            {activeTab === 'portfolio' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {profile.portfolio.length === 0 ? (
                  <Card variant="lg">
                    <EmptyState
                      icon="commitments"
                      title="No portfolio holdings recorded yet"
                      description="Your verified investments and follow-on exits will appear here."
                      action={
                        <Link href="/investor/portfolio" className="fm-btn fm-btn--primary">
                          Manage portfolio
                        </Link>
                      }
                    />
                  </Card>
                ) : (
                  profile.portfolio.map((item, idx) => (
                    <Card key={item.id || idx} variant="lg">
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <strong style={{ fontSize: 16 }}>{item.name}</strong>
                            <Badge variant={item.status === 'exited' ? 'green' : 'neutral'}>{item.status}</Badge>
                          </div>
                          <div className="fm-muted" style={{ fontSize: 12, marginTop: 4 }}>
                            {item.sector} • {item.stage}
                          </div>
                        </div>
                        <div style={{ textAlign: 'right' }}>
                          <strong style={{ fontSize: 14 }}>{item.checkSize}</strong>
                          <div className="fm-muted" style={{ fontSize: 11, marginTop: 2 }}>Invested: {item.year}</div>
                        </div>
                      </div>
                      {item.ownership && (
                        <div className="fm-muted" style={{ marginTop: 12, borderTop: '1px solid var(--fm-border)', paddingTop: 10, fontSize: 12 }}>
                          {item.ownership}
                        </div>
                      )}
                    </Card>
                  ))
                )}
              </div>
            )}

            {/* Tab 3: Evaluation Rubric */}
            {activeTab === 'criteria' && (
              <Card variant="lg">
                <h2 className="fm-section-title" style={{ marginBottom: 8 }}>Due Diligence Scoring Rubric</h2>
                <p className="fm-muted" style={{ fontSize: 13, margin: 0 }}>
                  Custom evaluation rubrics are configured per startup diligence checklist on the{' '}
                  <Link href="/investor/discover" className="fm-link">
                    Discover Startups
                  </Link>{' '}
                  workflow.
                </p>
              </Card>
            )}

            {/* Tab 4: Legal & Compliance */}
            {activeTab === 'legal' && (
              <Card variant="lg">
                <h2 className="fm-section-title" style={{ marginBottom: 8 }}>SEBI &amp; Regulatory Compliance Filings</h2>
                <p className="fm-muted" style={{ fontSize: 13, margin: 0 }}>
                  {profile.verified
                    ? 'Organization verification is active.'
                    : 'No regulatory or KYC verification records on file yet.'}
                </p>
              </Card>
            )}
          </>
        )}
      </div>
    </AppShell>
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
      notify(err instanceof ApiError ? err.message : 'Could not create the organization.', 'error');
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
        style={{
          minHeight: 44,
          flex: '1 1 220px',
          padding: '0 12px',
          borderRadius: 'var(--fm-r-sm)',
          border: '1px solid var(--fm-border)',
          background: 'var(--fm-surface)',
          fontSize: 14,
        }}
      />
      <Button
        variant="dark"
        loading={busy}
        disabled={busy || !name.trim()}
        onClick={create}
      >
        {busy ? 'Creating…' : 'Create organization'}
      </Button>
    </div>
  );
}

export default function InvestorProfilePage() {
  return (
    <ToastProvider>
      <Suspense fallback={<InvestorProfileSkeleton />}>
        <InvestorProfileContent />
      </Suspense>
    </ToastProvider>
  );
}
