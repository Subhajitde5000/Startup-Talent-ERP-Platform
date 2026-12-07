'use client';

import { useEffect, useRef, useState } from 'react';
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
  EmptyState,
  Icon,
  PageHeader,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { InvestorDetailSkeleton } from './loading';

type InvestorDetail = {
  id: string;
  name: string;
  investor_type?: string | null;
  city?: string | null;
  verified?: boolean;
  min_ticket?: number | string | null;
  max_ticket?: number | string | null;
  currency?: string | null;
  founded_year?: number | null;
  sectors?: string[];
  stage_focus?: string[];
  summary?: string | null;
  website?: string | null;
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

function formatTicketRange(min: unknown, max: unknown, currency = 'INR'): string {
  const lo = min == null ? null : formatMoney(min, currency);
  const hi = max == null ? null : formatMoney(max, currency);
  if (lo && hi) return `${lo} – ${hi}`;
  if (lo) return lo;
  if (hi) return hi;
  return 'Not shared';
}

function InvestorDetailContent({ investorId }: { investorId: string }) {
  const { user } = useAuth() as { user: { id?: string; display_name?: string; avatar_url?: string } | null };
  const { toast } = useToast();

  const [orgId, setOrgId] = useState<string | null>(null);
  const [visible, setVisible] = useState(false);
  const [profilePhase, setProfilePhase] = useState<'loading' | 'ready' | 'error'>('loading');

  const [investor, setInvestor] = useState<InvestorDetail | null>(null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error' | 'none'>('loading');
  const [errorMsg, setErrorMsg] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const cancelledRef = useRef(false);

  useEffect(() => {
    cancelledRef.current = false;
    (async () => {
      setPhase('loading');
      setErrorMsg('');
      try {
        const orgs = await api.organizations.mine();
        const startup = orgs.find((o) => o.type === 'startup') || null;
        if (cancelledRef.current) return;
        if (!startup) {
          setOrgId(null);
          setPhase('none');
          setProfilePhase('ready');
          return;
        }
        setOrgId(startup.id);

        const [profRes, detailRes] = await Promise.allSettled([
          api.startupProfile.get(startup.id),
          api.investorDirectory.get(startup.id, investorId),
        ]);
        if (cancelledRef.current) return;

        if (profRes.status === 'fulfilled') {
          setVisible(investorVisibilityEnabled(profRes.value.profile_visibility));
          setProfilePhase('ready');
        } else {
          setProfilePhase('error');
        }

        if (detailRes.status === 'fulfilled') {
          setInvestor(detailRes.value as InvestorDetail);
          setPhase('ready');
        } else {
          const err = detailRes.reason;
          setPhase('error');
          setErrorMsg(err instanceof ApiError ? err.message : 'Could not load this investor.');
        }
      } catch (err) {
        if (cancelledRef.current) return;
        setPhase('error');
        setErrorMsg(err instanceof ApiError ? err.message : 'Could not load this page.');
        setProfilePhase('error');
      }
    })();

    return () => {
      cancelledRef.current = true;
    };
  }, [investorId, user?.id, reloadKey]);

  const tabItems = [
    {
      value: 'portfolio',
      label: 'Portfolio & track record',
      content: (
        <EmptyState
          icon="investors"
          title="Portfolio details arrive later"
          description="Track record and portfolio holdings are recorded with commitments."
        />
      ),
    },
    {
      value: 'activity',
      label: 'Activity on your startup',
      content: (
        <EmptyState
          icon="activity"
          title="Activity arrives later"
          description="Investor activity on your startup is shown once engagement begins."
        />
      ),
    },
    {
      value: 'conversation',
      label: 'Conversation',
      content: (
        <EmptyState
          icon="message"
          title="Conversations arrive later"
          description="Secure messaging and introductions are handled through meeting requests."
          actionLabel="Open meetings"
          actionHref="/startup/meetings"
        />
      ),
    },
    {
      value: 'notes',
      label: 'Private notes',
      content: (
        <EmptyState
          icon="documents"
          title="Notes arrive later"
          description="Private team notes on an investor will be available here."
        />
      ),
    },
  ];

  return (
    <AppShell
      role="startup"
      userName={user?.display_name || undefined}
      userAvatarUrl={user?.avatar_url || undefined}
    >
      {phase === 'loading' ? (
        <InvestorDetailSkeleton />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Startup', href: '/startup/dashboard' },
              { label: 'Investors', href: '/startup/investors' },
              { label: investor?.name || 'Investor profile' },
            ]}
            title={investor?.name || 'Investor profile'}
            subtitle={
              investor
                ? `${investor.investor_type ? investor.investor_type.replace('_', ' ') : 'Investor'}${
                    investor.city ? ` · ${investor.city}` : ''
                  }`
                : 'Investor firm profile and thesis.'
            }
            actions={
              <>
                <Link href="/startup/investors/discover" className="fm-btn fm-btn--ghost">
                  Find investors
                </Link>
                <Link href="/startup/investors" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
                  Investor hub
                </Link>
              </>
            }
          />

          {profilePhase !== 'loading' && !visible && (
            <Banner
              action={
                <Link href="/startup/investors/settings" className="fm-btn fm-btn--sm-outline">
                  Change visibility
                </Link>
              }
            >
              {profilePhase === 'error'
                ? 'Could not verify visibility status.'
                : 'Your profile is private. Investors cannot discover you yet.'}
            </Banner>
          )}

          {phase === 'error' ? (
            <Card variant="warn">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Icon name="warning" size={18} />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>Could not load this investor</div>
                    <div style={{ fontSize: 13, color: 'var(--fm-amber-ink)', marginTop: 2 }}>{errorMsg}</div>
                  </div>
                </div>
                <Button variant="dark" onClick={() => setReloadKey((k) => k + 1)}>
                  Retry
                </Button>
              </div>
            </Card>
          ) : phase === 'none' ? (
            <Card variant="lg">
              <EmptyState
                icon="investors"
                title="No startup workspace yet"
                description="Create or join a startup to view an investor profile."
                actionLabel="Set up your startup"
                actionHref="/onboarding"
              />
            </Card>
          ) : investor ? (
            <>
              {/* Hero row (2:1) */}
              <div className="fm-row">
                <Card variant="hero" style={{ flex: '2 1 520px', minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'flex-start', gap: 14 }}>
                    <Avatar name={investor.name} size={56} />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                        <span className="fm-display" style={{ fontSize: 22, fontWeight: 800 }}>
                          {investor.name}
                        </span>
                        <Badge variant={investor.verified ? 'soft' : 'neutral'}>
                          {investor.verified ? 'KYC verified' : 'Not verified'}
                        </Badge>
                      </div>
                      <div style={{ fontSize: 13, opacity: 0.85, marginTop: 4 }}>
                        Typical ticket {formatTicketRange(investor.min_ticket, investor.max_ticket, investor.currency || 'INR')}
                        {investor.founded_year ? ` · Founded ${investor.founded_year}` : ''}
                      </div>
                    </div>
                  </div>

                  {investor.summary && (
                    <p style={{ fontSize: 14, opacity: 0.92, margin: '14px 0 0', lineHeight: 1.55 }}>
                      {investor.summary}
                    </p>
                  )}

                  {((investor.sectors && investor.sectors.length > 0) ||
                    (investor.stage_focus && investor.stage_focus.length > 0)) && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 14 }}>
                      {(investor.sectors || []).map((s) => (
                        <Badge key={s} variant="neutral">{s}</Badge>
                      ))}
                      {(investor.stage_focus || []).map((s) => (
                        <Badge key={s} variant="neutral">{s}</Badge>
                      ))}
                    </div>
                  )}

                  {investor.website && (
                    <div style={{ fontSize: 12, opacity: 0.8, marginTop: 12 }}>
                      {investor.website}
                    </div>
                  )}
                </Card>

                <Card variant="lg" style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 16 }}>
                  <div>
                    <div className="fm-eyebrow">Pipeline status</div>
                    <p className="fm-muted" style={{ fontSize: 13, margin: '6px 0 12px', lineHeight: 1.5 }}>
                      The deal stage with this investor appears on your investor pipeline.
                    </p>
                    <Link href="/startup/investors/pipeline" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
                      <span>Open pipeline</span>
                      <Icon name="next" size={16} />
                    </Link>
                  </div>

                  <div style={{ borderTop: '1px solid var(--fm-border)', paddingTop: 14 }}>
                    <div className="fm-eyebrow">Access summary</div>
                    <p className="fm-muted" style={{ fontSize: 13, margin: '6px 0 10px', lineHeight: 1.5 }}>
                      Investor can view your public profile only. No documents shared.
                    </p>
                    <Link href="/startup/data-room" className="fm-btn fm-btn--sm-outline">
                      Manage access
                    </Link>
                  </div>
                </Card>
              </div>

              {/* Content row (1.5:1) */}
              <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                <Card variant="lg" style={{ flex: '1.5 1 520px', minWidth: 0 }}>
                  <Tabs items={tabItems} defaultValue="portfolio" />
                </Card>

                <aside style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
                  <Card variant="warn">
                    <div className="fm-eyebrow" style={{ color: 'var(--fm-amber-ink)' }}>
                      Safety & controls
                    </div>
                    <p style={{ fontSize: 13, margin: '8px 0 14px', lineHeight: 1.5, color: 'var(--fm-amber-ink)' }}>
                      You can block this investor from future outreach at any time.
                    </p>
                    <Button
                      variant="ghost"
                      onClick={() => toast({ title: 'Investor blocked from future contact.' })}
                    >
                      Block or report
                    </Button>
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

export default function InvestorDetailPage({ investorId }: { investorId: string }) {
  return (
    <ToastProvider>
      <InvestorDetailContent investorId={investorId} />
    </ToastProvider>
  );
}
