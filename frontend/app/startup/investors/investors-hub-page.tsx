'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import {
  AppShell,
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  ChecklistRow,
  EmptyState,
  Icon,
  PageHeader,
  ProgressBar,
  SkeletonRow,
  StatCard,
} from '@/components/ui/index';
import { InvestorsHubSkeleton } from './loading';

const KIND_LABELS: Record<string, string> = {
  intro: 'Intro request',
  meeting: 'Meeting invitation',
  information: 'Information request',
};

const MEETING_TYPE_LABELS: Record<string, string> = {
  intro_call: 'Intro call',
  pitch: 'Pitch',
  diligence: 'Diligence',
  follow_up: 'Follow-up',
};

const PIPELINE_STAGE_LABELS: Record<string, string> = {
  interested: 'Interested',
  intro: 'Intro / Talking',
  meeting: 'Meeting held',
  data_room: 'Data room',
  diligence: 'Diligence',
  offer: 'Offer',
  committed: 'Committed',
};

function investorVisibilityEnabled(profileVisibility?: string | null): boolean {
  return profileVisibility === 'public' || profileVisibility === 'mentors_and_investors';
}

function formatMoney(value: unknown, currency = 'INR'): string {
  if (value === null || value === undefined || value === '') return '—';
  const num = Number(value);
  if (Number.isNaN(num)) return '—';
  const sym = currency === 'INR' ? '₹' : `${currency} `;
  if (num >= 1e7) return `${sym}${(num / 1e7).toFixed(2).replace(/\.?0+$/, '')} Cr`;
  if (num >= 1e5) return `${sym}${(num / 1e5).toFixed(2).replace(/\.?0+$/, '')} L`;
  return `${sym}${num.toLocaleString('en-IN')}`;
}

function formatMeetingWhen(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return (
    d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' }) +
    ' · ' +
    d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
  );
}

function timeAgo(iso?: string | null): string {
  if (!iso) return '';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const mins = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

function profileCompleteness(profile: Record<string, unknown> | null): number {
  if (!profile) return 0;
  const fields = [
    profile.tagline,
    profile.sector,
    profile.business_model,
    profile.problem,
    profile.solution,
    profile.market,
    profile.traction_summary,
    profile.pitch_deck_url,
    profile.demo_url,
  ];
  const filled = fields.filter((f) => typeof f === 'string' && f.trim() !== '').length;
  return Math.round((filled / fields.length) * 100);
}

export default function InvestorsHubPage() {
  const { user } = useAuth() as { user: { id?: string; display_name?: string; avatar_url?: string } | null };

  const [showAnyway, setShowAnyway] = useState(false);
  const [profile, setProfile] = useState<Record<string, unknown> | null>(null);
  const [profilePhase, setProfilePhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [hubSummary, setHubSummary] = useState<any>(null);
  const [hubPhase, setHubPhase] = useState<'loading' | 'ready' | 'error' | 'none'>('loading');
  const [hubError, setHubError] = useState('');
  const [hubDeals, setHubDeals] = useState<any[]>([]);
  const [hubDealsPhase, setHubDealsPhase] = useState<'loading' | 'ready' | 'error' | 'none'>('loading');
  const [hubDealsError, setHubDealsError] = useState('');
  const [readiness, setReadiness] = useState<any>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setHubPhase('loading');
      setHubDealsPhase('loading');
      setProfilePhase('loading');
      setHubError('');
      setHubDealsError('');

      try {
        const orgs = await api.organizations.mine();
        const startup = orgs.find((o) => o.type === 'startup') || null;
        if (cancelled) return;
        if (!startup) {
          setHubPhase('none');
          setHubDealsPhase('none');
          setProfilePhase('ready');
          return;
        }

        const [profRes, summaryRes, dealsRes, readinessRes] = await Promise.allSettled([
          api.startupProfile.get(startup.id),
          api.investorHub.summary(startup.id),
          api.startupInvestorDeals.list(startup.id, { limit: 3 }),
          api.readiness.board(startup.id),
        ]);

        if (cancelled) return;

        if (profRes.status === 'fulfilled') {
          setProfile(profRes.value as unknown as Record<string, unknown>);
          setProfilePhase('ready');
        } else {
          setProfilePhase('error');
        }

        if (summaryRes.status === 'fulfilled') {
          setHubSummary(summaryRes.value);
          setHubPhase('ready');
        } else {
          const err = summaryRes.reason;
          setHubPhase('error');
          setHubError(err instanceof ApiError ? err.message : 'Could not load your investor hub.');
        }

        if (dealsRes.status === 'fulfilled') {
          setHubDeals(dealsRes.value.items || []);
          setHubDealsPhase('ready');
        } else {
          const err = dealsRes.reason;
          setHubDealsPhase('error');
          setHubDealsError(err instanceof ApiError ? err.message : 'Could not load interested investors.');
        }

        if (readinessRes.status === 'fulfilled') {
          setReadiness(readinessRes.value);
        } else {
          setReadiness(null);
        }
      } catch (err) {
        if (cancelled) return;
        setHubPhase('error');
        setHubError(err instanceof ApiError ? err.message : 'Could not load your investor hub.');
        setProfilePhase('error');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [user?.id, reloadKey]);

  const visible = investorVisibilityEnabled(
    typeof profile?.profile_visibility === 'string' ? profile.profile_visibility : null
  );

  const readinessReady = Boolean(readiness?.summary?.is_ready);
  const profilePct = profileCompleteness(profile);

  return (
    <AppShell
      role="startup"
      userName={user?.display_name || undefined}
      userAvatarUrl={user?.avatar_url || undefined}
    >
      {hubPhase === 'loading' ? (
        <InvestorsHubSkeleton />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Startup', href: '/startup/dashboard' },
              { label: 'Investors' },
            ]}
            title="Investors"
            subtitle="Track fundraising rounds, investor interest, and intro requests."
            actions={
              <>
                <Link href="/startup/investors/pipeline" className="fm-btn fm-btn--ghost">
                  <Icon name="pipeline" size={16} />
                  <span>Pipeline</span>
                </Link>
                <Link href="/startup/investors/settings" className="fm-btn fm-btn--ghost">
                  <Icon name="settings" size={16} />
                  <span>Visibility</span>
                </Link>
                <Link href="/startup/investors/discover" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
                  <Icon name="search" size={16} />
                  <span>Find investors</span>
                </Link>
              </>
            }
          />

          {/* Visibility banner */}
          {profilePhase === 'error' ? (
            <Banner
              action={
                <Link href="/startup/investors/settings" className="fm-btn fm-btn--sm-outline">
                  Manage visibility
                </Link>
              }
            >
              Couldn’t verify visibility status.
            </Banner>
          ) : !visible ? (
            <Banner
              action={
                <Link href="/startup/investors/settings" className="fm-btn fm-btn--sm-outline">
                  Change visibility
                </Link>
              }
            >
              Your profile is private. Verified investors cannot discover you yet.
            </Banner>
          ) : (
            <Card style={{ padding: '12px 18px' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
                  <Badge variant="soft">Visible to verified investors</Badge>
                  <span className="fm-muted">Approved investors can discover your startup profile.</span>
                </div>
                <Link href="/startup/investors/settings" className="fm-btn fm-btn--sm-outline">
                  Manage
                </Link>
              </div>
            </Card>
          )}

          {hubPhase === 'error' ? (
            <Card variant="warn">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Icon name="warning" size={18} />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>Could not load your investor hub</div>
                    <div style={{ fontSize: 13, color: 'var(--fm-amber-ink)', marginTop: 2 }}>
                      {hubError || 'Something went wrong while loading the hub.'}
                    </div>
                  </div>
                </div>
                <Button variant="dark" onClick={() => setReloadKey((k) => k + 1)}>
                  Retry
                </Button>
              </div>
            </Card>
          ) : hubPhase === 'none' ? (
            <Card variant="lg">
              <EmptyState
                icon="investors"
                title="No investor hub yet"
                description="Your startup organization has no investor hub data yet. Open a fundraising round or set up your profile to begin."
                actionLabel="Go to rounds"
                actionHref="/startup/rounds"
              />
            </Card>
          ) : hubSummary && !showAnyway ? (
            <div className="fm-row" style={{ alignItems: 'stretch' }}>
              <Card variant="hero" style={{ flex: '1.2 1 360px', minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                <div>
                  <div className="fm-eyebrow" style={{ color: 'rgba(246,241,231,0.72)' }}>
                    Fundraising readiness
                  </div>
                  <div className="fm-display" style={{ fontSize: 28, fontWeight: 800, marginTop: 8, letterSpacing: '-0.02em' }}>
                    Prepare for investor conversations
                  </div>
                  <p style={{ fontSize: 14, opacity: 0.9, margin: '10px 0 0', lineHeight: 1.5 }}>
                    Finish the essentials before you start reaching out. You can preview the full hub anytime while you prepare.
                  </p>
                </div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 22 }}>
                  <Link href="/startup/readiness" className="fm-btn fm-btn--light" style={{ color: 'var(--fm-green-deep)' }}>
                    <span>Continue preparing</span>
                    <Icon name="next" size={16} />
                  </Link>
                  <Button
                    variant="ghost"
                    onClick={() => setShowAnyway(true)}
                    style={{
                      background: 'transparent',
                      borderColor: 'rgba(246,241,231,0.34)',
                      color: 'var(--fm-cream)',
                    }}
                  >
                    Show me anyway
                  </Button>
                </div>
              </Card>

              <Card variant="lg" style={{ flex: '1.3 1 420px', minWidth: 0 }}>
                <div className="fm-eyebrow" style={{ marginBottom: 10 }}>
                  Preparation checklist
                </div>
                <div>
                  <ChecklistRow
                    done={readinessReady}
                    label={
                      readiness
                        ? readiness.summary.criteria_total > 0
                          ? `Earn the Investment Ready badge · ${readiness.summary.criteria_signed_off} of ${readiness.summary.criteria_total} items signed off`
                          : 'Earn the Investment Ready badge · Review readiness criteria'
                        : 'Earn the Investment Ready badge · Checking readiness…'
                    }
                    actionHref="/startup/readiness"
                    actionLabel="Open"
                  />
                  <ChecklistRow
                    done={profilePct >= 80}
                    label={`Complete your public profile · ${profile ? `${profilePct}% complete` : 'Checking profile…'}`}
                    actionHref="/startup/profile"
                    actionLabel="Edit"
                  />
                  <ChecklistRow
                    done={visible}
                    label={`Choose investor visibility · ${visible ? 'Visible to verified investors' : 'Private'}`}
                    actionHref="/startup/investors/settings"
                    actionLabel="Manage"
                  />
                </div>
              </Card>
            </div>
          ) : hubSummary ? (
            <>
              {/* Hero row (2:1) */}
              <div className="fm-row">
                <Card variant="hero" style={{ flex: '2 1 520px', minWidth: 0 }}>
                  <div className="fm-eyebrow" style={{ color: 'rgba(246,241,231,0.72)' }}>
                    Round snapshot
                  </div>
                  {hubSummary.primary_round ? (
                    <>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, marginTop: 8 }}>
                        <div className="fm-display" style={{ fontSize: 26, fontWeight: 800 }}>
                          {hubSummary.primary_round.name}
                        </div>
                        <div className="fm-display" style={{ fontSize: 22, fontWeight: 700 }}>
                          {formatMoney(hubSummary.primary_round.target_amount, hubSummary.primary_round.currency)}
                        </div>
                      </div>

                      <div style={{ marginTop: 14 }}>
                        <ProgressBar
                          value={Math.min(100, Math.max(0, hubSummary.primary_round.progress_pct || 0))}
                          label="Round progress"
                        />
                        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, fontSize: 13, opacity: 0.9, marginTop: 8 }}>
                          <span>
                            {formatMoney(hubSummary.primary_round.committed_amount, hubSummary.primary_round.currency)} committed ·{' '}
                            {hubSummary.primary_round.progress_pct ?? 0}%
                          </span>
                          <span>
                            {hubSummary.primary_round.commitment_count} commitment
                            {hubSummary.primary_round.commitment_count === 1 ? '' : 's'} · closes{' '}
                            {hubSummary.primary_round.closes_on || '—'}
                          </span>
                        </div>
                      </div>

                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 18 }}>
                        <Link href="/startup/rounds" className="fm-btn fm-btn--light">
                          <span>View round</span>
                          <Icon name="next" size={16} />
                        </Link>
                        <Link
                          href="/startup/investors/discover"
                          className="fm-btn"
                          style={{
                            border: '1px solid rgba(246,241,231,0.34)',
                            color: 'var(--fm-cream)',
                            background: 'transparent',
                          }}
                        >
                          Find investors
                        </Link>
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="fm-display" style={{ fontSize: 24, fontWeight: 800, marginTop: 8 }}>
                        No open round
                      </div>
                      <p style={{ fontSize: 14, opacity: 0.9, margin: '8px 0 18px', lineHeight: 1.5 }}>
                        Open a fundraising round to track target, commitments, and investor offers here.
                      </p>
                      <Link href="/startup/rounds" className="fm-btn fm-btn--light" style={{ color: 'var(--fm-green-deep)' }}>
                        <span>Go to rounds</span>
                        <Icon name="next" size={16} />
                      </Link>
                    </>
                  )}
                </Card>

                <Card variant="lg" style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}>
                  <div>
                    <div className="fm-eyebrow">Readiness</div>
                    <div style={{ marginTop: 8 }}>
                      <Badge variant={readinessReady ? 'soft' : 'warn'}>
                        {readiness
                          ? readiness.summary.criteria_total > 0
                            ? `${readinessReady ? 'Ready' : 'Preparing'} · ${readiness.summary.criteria_signed_off} of ${readiness.summary.criteria_total}`
                            : 'Not started'
                          : 'Checking readiness…'}
                      </Badge>
                    </div>
                    <p className="fm-muted" style={{ fontSize: 13, margin: '10px 0 0', lineHeight: 1.5 }}>
                      Verified readiness criteria help investors move faster through diligence.
                    </p>
                  </div>
                  <Link href="/startup/readiness" className="fm-btn fm-btn--sm-outline" style={{ alignSelf: 'flex-start' }}>
                    <span>Review readiness</span>
                    <Icon name="next" size={14} />
                  </Link>
                </Card>
              </div>

              {/* Stat row */}
              <div className="fm-row">
                {[
                  { label: 'Open rounds', value: hubSummary.open_rounds, href: '/startup/rounds', icon: 'investors' as const },
                  { label: 'Deals in pipeline', value: hubSummary.deals_in_pipeline, href: '/startup/investors/pipeline', icon: 'pipeline' as const },
                  { label: 'Pending requests', value: hubSummary.pending_requests, href: '/startup/meetings?tab=requests', icon: 'requests' as const },
                  { label: 'Meetings this month', value: hubSummary.meetings_this_month, href: '/startup/meetings', icon: 'calendar' as const },
                  {
                    label: 'Offers received',
                    value: hubSummary.offers_received,
                    href: hubSummary.primary_round ? `/startup/rounds/${hubSummary.primary_round.id}?tab=offers` : '/startup/rounds',
                    icon: 'offers' as const,
                  },
                  {
                    label: 'Commitments',
                    value: hubSummary.commitments_received,
                    href: hubSummary.primary_round ? `/startup/rounds/${hubSummary.primary_round.id}?tab=offers` : '/startup/rounds',
                    icon: 'commitments' as const,
                  },
                ].map((stat) => (
                  <div key={stat.label} style={{ flex: '1 1 175px', minWidth: 0 }}>
                    <StatCard
                      icon={stat.icon}
                      label={stat.label}
                      value={stat.value}
                      actionLabel="View"
                      actionHref={stat.href}
                    />
                  </div>
                ))}
              </div>

              {/* Content row (1.5:1) */}
              <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                <div style={{ flex: '1.5 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
                  <Card variant="lg">
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 14 }}>
                      <h2 className="fm-section-title">Needs your reply</h2>
                      <Link href="/startup/meetings?tab=requests" className="fm-btn fm-btn--sm-outline">
                        View all requests
                      </Link>
                    </div>

                    {hubSummary.needs_reply.length === 0 ? (
                      <p className="fm-muted" style={{ fontSize: 13, margin: 0 }}>
                        Nothing is waiting on you right now.
                      </p>
                    ) : (
                      <div className="fm-list">
                        {hubSummary.needs_reply.map((item: any) => (
                          <div key={item.id} className="fm-list-row" style={{ padding: '12px 0' }}>
                            <div className="fm-list-row__left">
                              <Icon name="message" size={16} />
                              <div style={{ minWidth: 0 }}>
                                <div style={{ fontWeight: 600, fontSize: 14 }}>{item.investor_name}</div>
                                <div className="fm-muted" style={{ fontSize: 12, marginTop: 2 }}>
                                  {KIND_LABELS[item.kind] || item.kind} · {timeAgo(item.created_at)}
                                </div>
                              </div>
                            </div>
                            <div className="fm-list-row__right">
                              <Link
                                href={`/startup/meetings?tab=requests&requestId=${item.id}`}
                                className="fm-btn fm-btn--sm-outline"
                              >
                                <span>Open</span>
                                <Icon name="next" size={14} />
                              </Link>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>

                  <Card variant="lg">
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 14 }}>
                      <h2 className="fm-section-title">Interested investors</h2>
                      <Link href="/startup/investors/pipeline" className="fm-btn fm-btn--sm-outline">
                        View pipeline
                      </Link>
                    </div>

                    {hubDealsPhase === 'loading' ? (
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <SkeletonRow />
                        <SkeletonRow />
                      </div>
                    ) : hubDealsPhase === 'error' ? (
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                        <span className="fm-muted" style={{ fontSize: 13 }}>
                          {hubDealsError || 'Something went wrong while loading the pipeline preview.'}
                        </span>
                        <Button variant="sm" onClick={() => setReloadKey((k) => k + 1)}>
                          Retry
                        </Button>
                      </div>
                    ) : hubDeals.length === 0 ? (
                      <EmptyState
                        icon="pipeline"
                        title="No interested investors yet"
                        description="Investors who engage with your startup appear here."
                        actionLabel="Open pipeline"
                        actionHref="/startup/investors/pipeline"
                      />
                    ) : (
                      <div className="fm-list">
                        {hubDeals.map((deal) => (
                          <div key={deal.id} className="fm-list-row" style={{ padding: '14px 0' }}>
                            <div className="fm-list-row__left">
                              <Avatar name={deal.investor_name || '?'} size={42} />
                              <div style={{ minWidth: 0 }}>
                                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                                  <Link
                                    href={`/startup/investors/${deal.investor_org_id}`}
                                    style={{ fontWeight: 700, fontSize: 14, color: 'inherit', textDecoration: 'none' }}
                                  >
                                    {deal.investor_name}
                                  </Link>
                                  <Badge variant="neutral">
                                    {PIPELINE_STAGE_LABELS[deal.stage] || deal.stage}
                                  </Badge>
                                </div>
                                <div className="fm-muted" style={{ fontSize: 12, marginTop: 3 }}>
                                  Ticket: {formatMoney(deal.ticket_size, deal.currency)}
                                  {deal.next_step ? ` · Next: ${deal.next_step}` : ''}
                                </div>
                              </div>
                            </div>
                            <div className="fm-list-row__right">
                              <Link
                                href={`/startup/investors/${deal.investor_org_id}`}
                                className="fm-btn fm-btn--sm-outline"
                              >
                                View
                              </Link>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                </div>

                <aside style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
                  <Card>
                    <div className="fm-eyebrow" style={{ marginBottom: 10 }}>
                      Upcoming meetings
                    </div>
                    {hubSummary.upcoming_meetings.length === 0 ? (
                      <p className="fm-muted" style={{ fontSize: 13, margin: 0 }}>
                        No upcoming meetings.
                      </p>
                    ) : (
                      <div className="fm-list">
                        {hubSummary.upcoming_meetings.map((meeting: any) => (
                          <div key={meeting.id} style={{ padding: '12px 0', borderBottom: '1px solid var(--fm-border)' }}>
                            <div style={{ fontWeight: 700, fontSize: 14 }}>{meeting.investor_name}</div>
                            <div className="fm-muted" style={{ fontSize: 12, marginTop: 2 }}>
                              {formatMeetingWhen(meeting.scheduled_at)} ·{' '}
                              {MEETING_TYPE_LABELS[meeting.meeting_type] || meeting.meeting_type}
                            </div>
                            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                              <Link href="/startup/meetings" className="fm-btn fm-btn--sm-outline">
                                Prepare
                              </Link>
                              <Link href="/startup/meetings" className="fm-btn fm-btn--dark" style={{ minHeight: 34, padding: '0 14px', fontSize: 12 }}>
                                Join
                              </Link>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                </aside>
              </div>

              <div className="fm-muted" style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                <Icon name="info" size={14} />
                <span>
                  The platform introduces startups and investors. It is not a broker or adviser unless licensed. Get your own legal and financial advice.
                </span>
              </div>
            </>
          ) : null}
        </div>
      )}
    </AppShell>
  );
}
