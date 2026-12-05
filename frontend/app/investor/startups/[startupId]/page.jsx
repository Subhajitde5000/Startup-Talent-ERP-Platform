'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useSearchParams } from 'next/navigation';
import {
  AppShell,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  Modal,
  PageHeader,
  ProgressBar,
  Skeleton,
  SkeletonCircle,
  SkeletonText,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { InvestorDisclaimer } from '../../investor-data';
import { PublicDocumentsPanel } from '@/components/data-room/shared';

const TABS = [
  'Overview',
  'Traction',
  'Round',
  'Mentors and readiness',
  'Team',
  'Documents',
  'Updates',
];

const STAGE_LABELS = {
  idea: 'Idea',
  mvp: 'MVP',
  pre_seed: 'Pre-Seed',
  seed: 'Seed',
  series_a: 'Series A',
  growth: 'Growth',
};

const ROUND_TYPE_LABELS = {
  pre_seed: 'Pre-Seed',
  seed: 'Seed',
  series_a: 'Series A',
  bridge: 'Bridge',
};

const INSTRUMENT_LABELS = {
  safe: 'SAFE',
  ccps: 'CCPS',
  convertible_note: 'Convertible Note',
  equity: 'Priced Equity',
};

function formatMoney(amount, currency = 'INR') {
  if (amount == null) return '—';
  const num = Number(amount);
  if (!Number.isFinite(num)) return String(amount);
  if (currency === 'INR') {
    if (num >= 1e7) return `₹${(num / 1e7).toFixed(2)} Cr`;
    if (num >= 1e5) return `₹${(num / 1e5).toFixed(1)} L`;
    return `₹${num.toLocaleString('en-IN')}`;
  }
  return `${currency} ${num.toLocaleString('en-US')}`;
}

function commitPct(round) {
  if (!round || !round.target_amount) return 0;
  const target = Number(round.target_amount);
  const committed = Number(round.committed_amount || 0);
  if (!target) return 0;
  return Math.min(100, Math.round((committed / target) * 100));
}

function InvestorStartupProfileContent() {
  const params = useParams();
  const searchParams = useSearchParams();
  const { user } = useAuth();
  const { toast } = useToast();
  const startupId = params?.startupId || 'acme';

  const [startup, setStartup] = useState(null);
  const [rounds, setRounds] = useState([]);
  const [shortlistEntryId, setShortlistEntryId] = useState(null);
  const [introPending, setIntroPending] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const initialTab = searchParams?.get('tab');
  const [tab, setTab] = useState(TABS.includes(initialTab) ? initialTab : 'Overview');
  const [introOpen, setIntroOpen] = useState(false);
  const [introKind, setIntroKind] = useState('intro');
  const [introAsk, setIntroAsk] = useState('Introduction + 30-min founder call');
  const [introMessage, setIntroMessage] = useState('');
  const [submittingIntro, setSubmittingIntro] = useState(false);
  const [togglingSave, setTogglingSave] = useState(false);

  const loadStartupData = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [detailRes, shortlistRes, reqRes, roundsRes] = await Promise.allSettled([
        api.investorDiscovery.get(startupId),
        api.investorShortlist.list(),
        api.engagement.listRequests({ status: 'pending', limit: 50 }),
        api.investorDiscovery.rounds(startupId),
      ]);

      if (detailRes.status === 'rejected') {
        throw detailRes.reason;
      }

      const detail = detailRes.value;
      setStartup(detail);

      if (roundsRes.status === 'fulfilled') {
        const list = Array.isArray(roundsRes.value?.items)
          ? roundsRes.value.items
          : Array.isArray(roundsRes.value)
            ? roundsRes.value
            : [];
        setRounds(list);
      }

      if (shortlistRes.status === 'fulfilled') {
        const items = shortlistRes.value?.items || shortlistRes.value || [];
        const match = Array.isArray(items)
          ? items.find(
              (entry) =>
                entry.startup_org_id === detail?.org_id ||
                entry.startup_id === startupId ||
                entry.startup_slug === startupId,
            )
          : null;
        setShortlistEntryId(match?.id || null);
      }

      if (reqRes.status === 'fulfilled') {
        const reqs = reqRes.value?.items || reqRes.value || [];
        const hasPending = Array.isArray(reqs)
          ? reqs.some(
              (r) =>
                r.startup_org_id === detail?.org_id ||
                r.startup_id === startupId ||
                (user?.id && r.investor_user_id === user.id && r.startup_org_id === detail?.org_id),
            )
          : false;
        setIntroPending(hasPending);
      }
    } catch (err) {
      setLoadError(err?.message || 'Unable to load startup profile.');
    } finally {
      setLoading(false);
    }
  }, [startupId, user?.id]);

  useEffect(() => {
    loadStartupData();
  }, [loadStartupData]);

  const loadPublicDocs = useCallback(
    (signal) => {
      if (!startup?.org_id) return Promise.resolve({ items: [] });
      return api.dataRooms.startupPublicDocuments(startup.org_id, { limit: 20 }, signal);
    },
    [startup?.org_id],
  );

  const loadPublicDocContent = useCallback(
    (docId, signal) => {
      if (!startup?.org_id) return Promise.resolve(null);
      return api.dataRooms.startupPublicContent(startup.org_id, docId, signal);
    },
    [startup?.org_id],
  );

  const toggleSave = async () => {
    if (!startup?.org_id || togglingSave) return;
    setTogglingSave(true);
    try {
      if (shortlistEntryId) {
        await api.investorShortlist.remove(shortlistEntryId);
        setShortlistEntryId(null);
        toast({ title: 'Removed from your shortlist.', variant: 'info' });
      } else {
        const created = await api.investorShortlist.add({ startup_org_id: startup.org_id });
        setShortlistEntryId(created?.id || 'saved');
        toast({ title: 'Saved to your shortlist.', variant: 'success' });
      }
    } catch (err) {
      toast({ title: err?.message || 'Could not update shortlist.', variant: 'error' });
    } finally {
      setTogglingSave(false);
    }
  };

  const handleSendIntro = async (e) => {
    e.preventDefault();
    if (!startup?.org_id || !introMessage.trim() || submittingIntro) return;
    setSubmittingIntro(true);
    try {
      await api.engagement.createRequest({
        startup_org_id: startup.org_id,
        kind: introKind,
        ask: introAsk.trim() || undefined,
        message: introMessage.trim(),
      });
      setIntroPending(true);
      setIntroOpen(false);
      setIntroMessage('');
      toast({ title: 'Introduction request sent to founder.', variant: 'success' });
    } catch (err) {
      toast({ title: err?.message || 'Failed to send introduction request.', variant: 'error' });
    } finally {
      setSubmittingIntro(false);
    }
  };

  const activeRound = useMemo(() => {
    if (rounds.length > 0) return rounds[0];
    return startup?.active_round || null;
  }, [rounds, startup?.active_round]);

  const tabOptions = useMemo(() => TABS.map((t) => ({ value: t, label: t })), []);

  const stageLabel = STAGE_LABELS[startup?.stage] || startup?.stage || 'Seed';
  const saved = Boolean(shortlistEntryId);

  if (loading) {
    return (
      <AppShell role="investor">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <div className="fm-page-header">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <Skeleton style={{ width: 180, height: 14 }} />
              <Skeleton style={{ width: 280, height: 32 }} />
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <Skeleton style={{ width: 90, height: 36, borderRadius: 'var(--fm-r-pill)' }} />
              <Skeleton style={{ width: 130, height: 36, borderRadius: 'var(--fm-r-pill)' }} />
            </div>
          </div>
          <div className="fm-bento" style={{ gridTemplateColumns: '2fr 1fr' }}>
            <div className="fm-card fm-card--hero" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <SkeletonCircle size={56} />
                <div style={{ flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <Skeleton style={{ width: '48%', height: 22 }} />
                  <Skeleton style={{ width: '75%', height: 14 }} />
                </div>
              </div>
              <SkeletonText lines={2} />
            </div>
            <div className="fm-card fm-card--lg" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Skeleton style={{ width: '60%', height: 16 }} />
              <Skeleton style={{ width: '45%', height: 32 }} />
              <Skeleton style={{ width: '100%', height: 8, borderRadius: 'var(--fm-r-pill)' }} />
            </div>
          </div>
          <div className="fm-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton style={{ width: 180, height: 20 }} />
            <SkeletonText lines={4} />
          </div>
        </div>
      </AppShell>
    );
  }

  if (loadError || !startup) {
    return (
      <AppShell role="investor">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Discover', href: '/investor/discover' },
              { label: 'Startup profile' },
            ]}
            title="Startup unavailable"
            subtitle="We could not load this startup profile right now."
            actions={
              <Link href="/investor/discover" className="fm-btn fm-btn--light">
                <Icon name="arrowLeft" size={14} />
                Back to discover
              </Link>
            }
          />
          <Card>
            <EmptyState
              icon="compass"
              title="Profile could not be loaded"
              description={loadError || 'This startup may not be visible or does not exist.'}
              action={
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <Button variant="primary" onClick={loadStartupData}>
                    Try again
                  </Button>
                  <Link href="/investor/discover" className="fm-btn fm-btn--light">
                    Browse startups
                  </Link>
                </div>
              }
            />
          </Card>
        </div>
      </AppShell>
    );
  }

  const readinessScore = startup.readiness_score ?? startup.mentor_readiness_score;
  const founders = Array.isArray(startup.founders) ? startup.founders : [];
  const teamMembers = Array.isArray(startup.team) ? startup.team : founders;
  const updates = Array.isArray(startup.updates) ? startup.updates : [];
  const milestones = Array.isArray(startup.milestones) ? startup.milestones : [];
  const mentorSignoffs = Array.isArray(startup.mentor_signoffs) ? startup.mentor_signoffs : [];
  const thesisReasons = Array.isArray(startup.thesis_match_reasons) ? startup.thesis_match_reasons : [];

  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Discover', href: '/investor/discover' },
            { label: startup.name || 'Startup profile' },
          ]}
          title={startup.name || 'Startup profile'}
          subtitle={startup.tagline || startup.one_liner || 'Verified startup investment dossier'}
          actions={
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <Link href="/investor/discover" className="fm-btn fm-btn--light">
                <Icon name="arrowLeft" size={14} />
                Discover
              </Link>
              <Button
                variant={saved ? 'dark' : 'light'}
                onClick={toggleSave}
                disabled={togglingSave}
              >
                <Icon name="bookmark" size={14} />
                {saved ? 'Saved to shortlist' : 'Save to shortlist'}
              </Button>
              {introPending ? (
                <Badge variant="green">
                  <Icon name="checkCircle" size={13} />
                  Request sent
                </Badge>
              ) : (
                <Button variant="primary" onClick={() => setIntroOpen(true)}>
                  <Icon name="send" size={14} />
                  Request intro
                </Button>
              )}
            </div>
          }
        />

        {/* Hero Row (2:1) */}
        <div className="fm-bento" style={{ gridTemplateColumns: '2fr 1fr' }}>
          <Card variant="hero">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 16, flexWrap: 'wrap' }}>
                <Avatar name={startup.name || 'Startup'} src={startup.logo_url} size={60} />
                <div style={{ flex: 1, minWidth: 220 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                    <h2 className="fm-h2" style={{ margin: 0 }}>{startup.name}</h2>
                    {startup.is_verified ? (
                      <Badge variant="green">
                        <Icon name="shield" size={12} />
                        Verified
                      </Badge>
                    ) : null}
                    <Badge variant="neutral">{stageLabel}</Badge>
                    {startup.sector ? <Badge variant="neutral">{startup.sector}</Badge> : null}
                  </div>
                  <p className="fm-muted" style={{ margin: '6px 0 0' }}>
                    {startup.tagline || startup.description || 'Building high-conviction solutions for their target market.'}
                  </p>
                </div>
              </div>

              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 13 }}>
                {startup.country || startup.city ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--fm-muted)' }}>
                    <Icon name="globe" size={14} />
                    {[startup.city, startup.country].filter(Boolean).join(', ')}
                  </span>
                ) : null}
                {startup.founded_year ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--fm-muted)' }}>
                    <Icon name="clock" size={14} />
                    Founded {startup.founded_year}
                  </span>
                ) : null}
                {startup.website_url ? (
                  <a
                    href={startup.website_url}
                    target="_blank"
                    rel="noreferrer"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6, color: 'var(--fm-ink)', fontWeight: 500 }}
                  >
                    <Icon name="globe" size={14} />
                    Website
                  </a>
                ) : null}
              </div>
            </div>
          </Card>

          <Card variant="lg">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, height: '100%', justifyContent: 'space-between' }}>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <span className="fm-eyebrow">Active Round</span>
                  {activeRound ? (
                    <Badge variant="green">
                      {ROUND_TYPE_LABELS[activeRound.round_type] || activeRound.round_type || stageLabel}
                    </Badge>
                  ) : null}
                </div>
                <div style={{ fontSize: 26, fontWeight: 700, marginTop: 6 }}>
                  {activeRound ? formatMoney(activeRound.target_amount, activeRound.currency) : 'Not raising'}
                </div>
                {activeRound ? (
                  <div style={{ marginTop: 10 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 6 }}>
                      <span className="fm-muted">Committed</span>
                      <span style={{ fontWeight: 600 }}>
                        {formatMoney(activeRound.committed_amount, activeRound.currency)} ({commitPct(activeRound)}%)
                      </span>
                    </div>
                    <ProgressBar value={commitPct(activeRound)} />
                  </div>
                ) : (
                  <p className="fm-muted" style={{ fontSize: 13, margin: '6px 0 0' }}>
                    {readinessScore != null
                      ? `Mentor readiness score: ${readinessScore}/100`
                      : 'No active fundraising round disclosed.'}
                  </p>
                )}
              </div>

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <Link href={`/investor/startups/${startupId}/diligence`} className="fm-btn fm-btn--dark fm-btn--sm">
                  <Icon name="checkCircle" size={14} />
                  Open diligence
                </Link>
                <Link href={`/investor/data-rooms/${startupId}`} className="fm-btn fm-btn--light fm-btn--sm">
                  <Icon name="folder" size={14} />
                  Data room
                </Link>
              </div>
            </div>
          </Card>
        </div>

        {/* Sharing notice */}
        <Card variant="soft">
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Icon name="lock" size={16} />
              <span style={{ fontSize: 13 }}>
                {startup.sharing_note ||
                  'Public dossier shown below. Sensitive financials, cap table, and full data room require founder-approved access.'}
              </span>
            </div>
            {readinessScore != null ? (
              <Badge variant="green">
                <Icon name="sparkles" size={12} />
                Readiness {readinessScore}/100
              </Badge>
            ) : null}
          </div>
        </Card>

        {/* Tabs */}
        <FilterChips options={tabOptions} value={tab} onChange={setTab} />

        {/* Main Bento (1.5fr 1fr) */}
        <div className="fm-bento" style={{ gridTemplateColumns: '1.5fr 1fr', alignItems: 'start' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
            {tab === 'Overview' && (
              <>
                <Card>
                  <h3 className="fm-h3" style={{ marginTop: 0 }}>Executive summary</h3>
                  <p style={{ margin: 0, lineHeight: 1.65 }}>
                    {startup.description || startup.summary || 'No detailed executive summary has been provided yet.'}
                  </p>
                  {startup.problem || startup.solution ? (
                    <div
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                        gap: 14,
                        marginTop: 18,
                      }}
                    >
                      {startup.problem ? (
                        <div className="fm-card fm-card--soft" style={{ padding: 14 }}>
                          <div className="fm-eyebrow" style={{ marginBottom: 6 }}>Problem</div>
                          <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55 }}>{startup.problem}</p>
                        </div>
                      ) : null}
                      {startup.solution ? (
                        <div className="fm-card fm-card--soft" style={{ padding: 14 }}>
                          <div className="fm-eyebrow" style={{ marginBottom: 6 }}>Solution</div>
                          <p style={{ margin: 0, fontSize: 13.5, lineHeight: 1.55 }}>{startup.solution}</p>
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </Card>

                {milestones.length > 0 ? (
                  <Card>
                    <h3 className="fm-h3" style={{ marginTop: 0 }}>Recent milestones</h3>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {milestones.map((m, idx) => (
                        <div
                          key={m.id || idx}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            gap: 12,
                            padding: '10px 12px',
                            borderRadius: 'var(--fm-r-md)',
                            background: 'var(--fm-surface-2)',
                          }}
                        >
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 14 }}>{m.title || m.name}</div>
                            {m.description ? (
                              <div className="fm-muted" style={{ fontSize: 12.5, marginTop: 2 }}>{m.description}</div>
                            ) : null}
                          </div>
                          {m.date || m.target_date ? (
                            <Badge variant="neutral">{m.date || m.target_date}</Badge>
                          ) : null}
                        </div>
                      ))}
                    </div>
                  </Card>
                ) : null}
              </>
            )}

            {tab === 'Traction' && (
              <Card>
                <h3 className="fm-h3" style={{ marginTop: 0 }}>Traction & key metrics</h3>
                <div
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
                    gap: 12,
                    marginBottom: 16,
                  }}
                >
                  <div className="fm-card fm-card--soft" style={{ padding: 14 }}>
                    <div className="fm-eyebrow">ARR / MRR</div>
                    <div style={{ fontSize: 20, fontWeight: 700, marginTop: 6 }}>
                      {startup.arr != null
                        ? formatMoney(startup.arr, startup.currency)
                        : startup.mrr != null
                          ? `${formatMoney(startup.mrr, startup.currency)}/mo`
                          : '—'}
                    </div>
                  </div>
                  <div className="fm-card fm-card--soft" style={{ padding: 14 }}>
                    <div className="fm-eyebrow">Active users</div>
                    <div style={{ fontSize: 20, fontWeight: 700, marginTop: 6 }}>
                      {startup.active_users != null ? Number(startup.active_users).toLocaleString() : '—'}
                    </div>
                  </div>
                  <div className="fm-card fm-card--soft" style={{ padding: 14 }}>
                    <div className="fm-eyebrow">MoM growth</div>
                    <div style={{ fontSize: 20, fontWeight: 700, marginTop: 6 }}>
                      {startup.mom_growth_pct != null ? `${startup.mom_growth_pct}%` : '—'}
                    </div>
                  </div>
                </div>
                <p className="fm-muted" style={{ margin: 0, fontSize: 13.5, lineHeight: 1.6 }}>
                  {startup.traction_summary || 'Detailed cohort retention and unit economics are available in the startup data room once access is granted.'}
                </p>
              </Card>
            )}

            {tab === 'Round' && (
              <Card>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                  <h3 className="fm-h3" style={{ margin: 0 }}>Fundraising rounds</h3>
                  {activeRound ? (
                    <Badge variant="green">{INSTRUMENT_LABELS[activeRound.instrument] || activeRound.instrument || 'SAFE'}</Badge>
                  ) : null}
                </div>
                {rounds.length === 0 && !activeRound ? (
                  <EmptyState
                    icon="trendingUp"
                    title="No active round listed"
                    description="This startup has not published fundraising terms yet. Request an intro to connect with the founders."
                  />
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    {(rounds.length > 0 ? rounds : [activeRound]).map((r, idx) => (
                      <div
                        key={r.id || idx}
                        className="fm-card fm-card--soft"
                        style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}
                      >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                          <div style={{ fontWeight: 700, fontSize: 15 }}>
                            {ROUND_TYPE_LABELS[r.round_type] || r.round_type || 'Current Round'}
                          </div>
                          <Badge variant="neutral">
                            {INSTRUMENT_LABELS[r.instrument] || r.instrument || 'Instrument TBD'}
                          </Badge>
                        </div>
                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10, fontSize: 13 }}>
                          <div>
                            <div className="fm-muted">Target</div>
                            <div style={{ fontWeight: 600 }}>{formatMoney(r.target_amount, r.currency)}</div>
                          </div>
                          <div>
                            <div className="fm-muted">Committed</div>
                            <div style={{ fontWeight: 600 }}>{formatMoney(r.committed_amount, r.currency)}</div>
                          </div>
                          <div>
                            <div className="fm-muted">Min cheque</div>
                            <div style={{ fontWeight: 600 }}>{formatMoney(r.min_ticket_amount, r.currency)}</div>
                          </div>
                          <div>
                            <div className="fm-muted">Valuation cap</div>
                            <div style={{ fontWeight: 600 }}>{formatMoney(r.valuation_cap, r.currency)}</div>
                          </div>
                        </div>
                        <ProgressBar value={commitPct(r)} />
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            )}

            {tab === 'Mentors and readiness' && (
              <Card>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14 }}>
                  <h3 className="fm-h3" style={{ margin: 0 }}>Mentors & readiness sign-off</h3>
                  {readinessScore != null ? (
                    <Badge variant="green">Score: {readinessScore}/100</Badge>
                  ) : null}
                </div>
                {mentorSignoffs.length === 0 ? (
                  <EmptyState
                    icon="star"
                    title="No mentor endorsements published"
                    description={
                      readinessScore != null
                        ? `Current platform readiness score is ${readinessScore}/100.`
                        : 'Mentor sign-offs and readiness evaluations will appear here once completed.'
                    }
                  />
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {mentorSignoffs.map((s, idx) => (
                      <div key={s.id || idx} className="fm-card fm-card--soft" style={{ padding: 14 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                          <span style={{ fontWeight: 600 }}>{s.mentor_name || 'Program Mentor'}</span>
                          <Badge variant="green">{s.status || 'Cleared'}</Badge>
                        </div>
                        {s.summary ? (
                          <p className="fm-muted" style={{ margin: '6px 0 0', fontSize: 13 }}>{s.summary}</p>
                        ) : null}
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            )}

            {tab === 'Team' && (
              <Card>
                <h3 className="fm-h3" style={{ marginTop: 0 }}>Founders & leadership team</h3>
                {teamMembers.length === 0 ? (
                  <EmptyState
                    icon="users"
                    title="Team details not listed"
                    description="Founder profiles will appear here once published by the startup."
                  />
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {teamMembers.map((member, idx) => (
                      <div
                        key={member.id || idx}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 12,
                          padding: 12,
                          borderRadius: 'var(--fm-r-md)',
                          background: 'var(--fm-surface-2)',
                        }}
                      >
                        <Avatar name={member.name || 'Founder'} src={member.avatar_url} size={42} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 600 }}>{member.name || 'Team member'}</div>
                          <div className="fm-muted" style={{ fontSize: 13 }}>
                            {member.role || member.title || 'Co-Founder'}
                          </div>
                          {member.bio ? (
                            <div style={{ fontSize: 12.5, marginTop: 4 }}>{member.bio}</div>
                          ) : null}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            )}

            {tab === 'Documents' && (
              <Card>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 8 }}>
                  <h3 className="fm-h3" style={{ margin: 0 }}>Public documents</h3>
                  <Link href={`/investor/data-rooms/${startupId}`} className="fm-btn fm-btn--light fm-btn--sm">
                    <Icon name="folder" size={14} />
                    Open full data room
                  </Link>
                </div>
                <PublicDocumentsPanel
                  loadList={loadPublicDocs}
                  loadContent={loadPublicDocContent}
                  emptyHint="This startup has not shared any public documents yet."
                />
              </Card>
            )}

            {tab === 'Updates' && (
              <Card>
                <h3 className="fm-h3" style={{ marginTop: 0 }}>Founder updates</h3>
                {updates.length === 0 ? (
                  <EmptyState
                    icon="messageSquare"
                    title="No updates posted yet"
                    description="Periodic founder updates and investor memos will appear here."
                  />
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    {updates.map((u, idx) => (
                      <div key={u.id || idx} className="fm-card fm-card--soft" style={{ padding: 14 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                          <span style={{ fontWeight: 600 }}>{u.title || 'Monthly update'}</span>
                          <span className="fm-muted" style={{ fontSize: 12 }}>{u.published_at || u.created_at || ''}</span>
                        </div>
                        <p style={{ margin: '6px 0 0', fontSize: 13.5, lineHeight: 1.55 }}>{u.body || u.summary}</p>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            )}
          </div>

          {/* Right column */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
            <Card>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
                <Icon name="sparkles" size={16} />
                <h3 className="fm-h3" style={{ margin: 0 }}>Thesis fit summary</h3>
              </div>
              {startup.thesis_fit_score != null ? (
                <div style={{ marginBottom: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13, marginBottom: 6 }}>
                    <span className="fm-muted">Match score</span>
                    <span style={{ fontWeight: 700 }}>{startup.thesis_fit_score}%</span>
                  </div>
                  <ProgressBar value={Number(startup.thesis_fit_score) || 0} />
                </div>
              ) : null}
              {thesisReasons.length > 0 ? (
                <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
                  {thesisReasons.map((reason, idx) => (
                    <li key={idx}>{reason}</li>
                  ))}
                </ul>
              ) : (
                <p className="fm-muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.55 }}>
                  Matches your stage and sector criteria ({stageLabel}{startup.sector ? ` · ${startup.sector}` : ''}).
                </p>
              )}
            </Card>

            <Card>
              <h3 className="fm-h3" style={{ marginTop: 0 }}>Quick facts</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13.5 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span className="fm-muted">Stage</span>
                  <span style={{ fontWeight: 600 }}>{stageLabel}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span className="fm-muted">Sector</span>
                  <span style={{ fontWeight: 600 }}>{startup.sector || '—'}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span className="fm-muted">Team size</span>
                  <span style={{ fontWeight: 600 }}>{startup.team_size ?? (teamMembers.length || '—')}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span className="fm-muted">Location</span>
                  <span style={{ fontWeight: 600 }}>
                    {[startup.city, startup.country].filter(Boolean).join(', ') || '—'}
                  </span>
                </div>
              </div>
            </Card>

            <Card>
              <h3 className="fm-h3" style={{ marginTop: 0 }}>Private team notes</h3>
              <p className="fm-muted" style={{ margin: '0 0 12px', fontSize: 13, lineHeight: 1.55 }}>
                Record internal investment committee notes, scorecard ratings, and diligence findings in your private workspace.
              </p>
              <Link href={`/investor/startups/${startupId}/diligence?tab=Notes`} className="fm-btn fm-btn--light fm-btn--sm">
                <Icon name="fileText" size={14} />
                Open private notes
              </Link>
            </Card>
          </div>
        </div>

        <InvestorDisclaimer
          onLearnMore={() => toast({ title: 'Platform disclaimer opened.', variant: 'info' })}
        />

        <Modal
          open={introOpen}
          onOpenChange={setIntroOpen}
          title="Request an introduction"
          subtitle={`Send a warm introduction request to ${startup.name}.`}
        >
          <form onSubmit={handleSendIntro} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
              Request type
              <select
                className="fm-select"
                value={introKind}
                onChange={(e) => setIntroKind(e.target.value)}
              >
                <option value="intro">Founder introduction</option>
                <option value="data_room">Data room access + intro</option>
                <option value="pitch_call">30-minute pitch call</option>
              </select>
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
              Primary ask
              <input
                className="fm-input"
                type="text"
                value={introAsk}
                onChange={(e) => setIntroAsk(e.target.value)}
                placeholder="e.g. Introduction + 30-min founder call"
              />
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
              Note to founders
              <textarea
                className="fm-textarea"
                rows={4}
                required
                value={introMessage}
                onChange={(e) => setIntroMessage(e.target.value)}
                placeholder="Share why your fund is a strong fit and what you would like to cover..."
              />
            </label>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
              <Button type="button" variant="light" onClick={() => setIntroOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" disabled={submittingIntro || !introMessage.trim()}>
                <Icon name="send" size={14} />
                {submittingIntro ? 'Sending...' : 'Send request'}
              </Button>
            </div>
          </form>
        </Modal>
      </div>
    </AppShell>
  );
}

export default function InvestorStartupProfilePage() {
  return (
    <ToastProvider>
      <Suspense fallback={null}>
        <InvestorStartupProfileContent />
      </Suspense>
    </ToastProvider>
  );
}
