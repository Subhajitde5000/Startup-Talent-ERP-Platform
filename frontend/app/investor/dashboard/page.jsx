'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Avatar,
  Badge,
  Button,
  Card,
  Drawer,
  EmptyState,
  Icon,
  Modal,
  PageHeader,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { InvestorDisclaimer } from '../investor-data';
import { InvestorDashboardSkeleton } from './loading';

function InvestorDashboardContent() {
  const { user } = useAuth();
  const { toast } = useToast();

  const [summary, setSummary] = useState(null);
  const [matches, setMatches] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState([]);
  const [drawer, setDrawer] = useState(null);
  const [modal, setModal] = useState('');
  const [message, setMessage] = useState('');

  const notify = useCallback(
    (title, variant = 'success') => {
      toast({ title, variant });
    },
    [toast],
  );

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [dash, discover] = await Promise.all([
        api.workspace.dashboardSummary(),
        api.investorDiscovery.list({ limit: 10 }),
      ]);
      setSummary(dash);
      setMatches(discover.items);
    } catch (err) {
      setError(err?.message || 'Could not load your dashboard.');
      setSummary(null);
      setMatches([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const toggleSave = (id) => {
    const exists = saved.includes(id);
    setSaved((prev) => (exists ? prev.filter((x) => x !== id) : [...prev, id]));
    notify(exists ? 'Removed from shortlist.' : 'Saved to shortlist.');
  };

  const startupCard = (s) => (
    <Card key={s.org_id} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, minWidth: 0, flex: 1 }}>
          <Avatar name={s.name || 'Startup'} size={46} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
              <Link
                href={`/investor/startups/${s.slug}`}
                style={{ fontWeight: 700, fontSize: 16, color: 'var(--fm-ink)', textDecoration: 'none' }}
              >
                {s.name}
              </Link>
              {s.investment_ready && <Badge variant="warn">Investment Ready</Badge>}
            </div>
            <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 12 }}>
              {s.tagline || '—'}
            </p>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
              {s.stage && <Badge variant="neutral">{s.stage}</Badge>}
              <Badge variant="neutral">{s.sector || '—'}</Badge>
            </div>
          </div>
        </div>
        <Button
          variant="ghost"
          className="fm-btn--icon"
          aria-label={`Actions for ${s.name}`}
          onClick={() => setDrawer(s)}
        >
          <Icon name="savedSearches" size={16} />
        </Button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(110px, 1fr))', gap: 10, fontSize: 12 }}>
        <div>
          <span className="fm-muted" style={{ display: 'block' }}>Location</span>
          <strong>{s.city || '—'}</strong>
        </div>
        <div>
          <span className="fm-muted" style={{ display: 'block' }}>Readiness</span>
          <strong>{s.readiness_score ?? '—'}/100</strong>
        </div>
        <div>
          <span className="fm-muted" style={{ display: 'block' }}>Round target</span>
          <strong>{s.round_visible ? `${s.round_target ?? '—'} ${s.round_currency || ''}` : '—'}</strong>
        </div>
        <div>
          <span className="fm-muted" style={{ display: 'block' }}>Committed</span>
          <strong>{s.round_visible ? `${s.round_committed ?? '—'} ${s.round_currency || ''}` : '—'}</strong>
        </div>
      </div>

      <div style={{ padding: 10, borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-bg)', fontSize: 12 }}>
        <strong style={{ color: 'var(--fm-amber-ink)' }}>Traction</strong> ·{' '}
        <span className="fm-muted">{s.traction_summary || 'No traction summary shared.'}</span>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, borderTop: '1px solid var(--fm-border)', paddingTop: 12 }}>
        <span className="fm-muted" style={{ fontSize: 12 }}>
          Profile updated · {new Date(s.updated_at).toLocaleDateString()}
        </span>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <Link href={`/investor/startups/${s.slug}`} className="fm-btn fm-btn--sm">
            View profile
          </Link>
          <Button variant="sm" onClick={() => toggleSave(s.org_id)}>
            {saved.includes(s.org_id) ? 'Saved' : 'Save'}
          </Button>
          <Button
            variant="dark"
            onClick={() => {
              setDrawer(s);
              setModal('intro');
            }}
            style={{ minHeight: 34, padding: '0 14px', fontSize: 12 }}
          >
            <Icon name="offers" size={14} />
            Request intro
          </Button>
        </div>
      </div>
    </Card>
  );

  const investorName = user?.display_name || 'Investor';
  const nextMeeting = summary?.upcoming_meetings?.[0] || null;

  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Investor workspace' },
            { label: 'Dashboard' },
          ]}
          title={`Welcome back, ${investorName}`}
          subtitle="Your deal flow, conversations and upcoming meetings."
          actions={
            <>
              <Badge variant="green">Verified investor</Badge>
              <Link href="/investor/discover" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
                <Icon name="search" size={16} />
                <span>Discover startups</span>
              </Link>
            </>
          }
        />

        {loading && <InvestorDashboardSkeleton />}

        {!loading && error && !summary && (
          <Card variant="warn">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Icon name="warning" size={18} />
                <span>{error}</span>
              </div>
              <Button variant="sm" onClick={load}>
                Retry
              </Button>
            </div>
          </Card>
        )}

        {!loading && summary && (
          <>
            {/* Hero Row (2 : 1): Upcoming Meeting / Deal Flow + Portfolio Summary */}
            <div className="fm-row">
              <Card variant="hero" style={{ flex: '2 1 360px', minWidth: 0 }}>
                {nextMeeting ? (
                  <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', height: '100%', gap: 16 }}>
                    <div>
                      <span className="fm-eyebrow" style={{ color: 'var(--fm-gold)' }}>
                        Upcoming meeting
                      </span>
                      <h2 className="fm-display" style={{ margin: '10px 0 0', fontSize: 28, fontWeight: 800, color: 'var(--fm-cream)', letterSpacing: '-0.025em' }}>
                        {nextMeeting.startup_name} · {nextMeeting.meeting_type}
                      </h2>
                      <p style={{ margin: '8px 0 0', fontSize: 13, color: 'rgba(246, 241, 231, 0.85)' }}>
                        {new Date(nextMeeting.scheduled_at).toLocaleString()}
                      </p>
                    </div>
                    <div>
                      <Link href="/investor/meetings" className="fm-btn fm-btn--light" style={{ color: 'var(--fm-green-deep)' }}>
                        <Icon name="calendar" size={15} />
                        <span>Prepare for meeting</span>
                      </Link>
                    </div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', height: '100%', gap: 16 }}>
                    <div>
                      <span className="fm-eyebrow" style={{ color: 'var(--fm-gold)' }}>
                        Deal flow
                      </span>
                      <h2 className="fm-display" style={{ margin: '10px 0 0', fontSize: 28, fontWeight: 800, color: 'var(--fm-cream)', letterSpacing: '-0.025em' }}>
                        {summary.startups_in_pipeline} startups in pipeline
                      </h2>
                      <p style={{ margin: '8px 0 0', fontSize: 13, color: 'rgba(246, 241, 231, 0.84)' }}>
                        {summary.new_matches_this_week} new matches surfaced this week. No upcoming meetings scheduled.
                      </p>
                    </div>
                    <div>
                      <Link href="/investor/discover" className="fm-btn fm-btn--light" style={{ color: 'var(--fm-green-deep)' }}>
                        <Icon name="search" size={15} />
                        <span>Browse discovery</span>
                      </Link>
                    </div>
                  </div>
                )}
              </Card>

              <Card variant="lg" style={{ flex: '1 1 250px', minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12 }}>
                <div>
                  <h2 className="fm-section-title" style={{ fontSize: 16 }}>Portfolio summary</h2>
                  <div className="fm-display" style={{ fontSize: 32, fontWeight: 800, marginTop: 10 }}>
                    {summary.portfolio_holdings} startups
                  </div>
                  <p className="fm-muted" style={{ fontSize: 13, margin: '6px 0 0' }}>
                    {summary.portfolio_updates_this_week} updates this week
                  </p>
                </div>
                <Link href="/investor/portfolio" className="fm-btn fm-btn--ghost" style={{ width: '100%' }}>
                  <span>View portfolio</span>
                  <Icon name="next" size={15} />
                </Link>
              </Card>
            </div>

            {/* KPI Stat Row */}
            <div className="fm-row">
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="New matches this week"
                  icon="stageToolkit"
                  value={summary.new_matches_this_week}
                  hint="+ this week"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Intro requests awaiting reply"
                  icon="requests"
                  value={summary.requests_awaiting_reply}
                  hint="awaiting your reply"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Meetings this week"
                  icon="calendar"
                  value={summary.meetings_this_week}
                  hint="scheduled"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Startups in pipeline"
                  icon="pipeline"
                  value={summary.startups_in_pipeline}
                  hint="tracked"
                />
              </div>
            </div>

            {/* Main Content Row (1.5 : 1) */}
            <div className="fm-row">
              <div style={{ flex: '1.5 1 400px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <Card variant="lg">
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 14 }}>
                    <h2 className="fm-section-title">New matches for you · Suggested</h2>
                    <Link href="/investor/discover" className="fm-link" style={{ fontSize: 12 }}>
                      View all matches
                    </Link>
                  </div>
                  {matches.length === 0 ? (
                    <EmptyState
                      icon="stageToolkit"
                      title="No matches yet"
                      description="Matched startups will appear here as your search criteria surface new deal flow."
                      action={
                        <Link href="/investor/discover" className="fm-btn fm-btn--ghost" style={{ color: 'var(--fm-ink)' }}>
                          <Icon name="search" size={16} />
                          Browse discovery
                        </Link>
                      }
                    />
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                      {matches.slice(0, 2).map(startupCard)}
                    </div>
                  )}
                </Card>

                <Card variant="lg">
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 14 }}>
                    <h2 className="fm-section-title">Pipeline snapshot</h2>
                    <Link href="/investor/pipeline" className="fm-link" style={{ fontSize: 12 }}>
                      Open pipeline
                    </Link>
                  </div>
                  {Object.keys(summary.pipeline_snapshot || {}).length === 0 ? (
                    <EmptyState
                      icon="pipeline"
                      title="No pipeline activity yet"
                      description="Startups you shortlist or advance will appear across pipeline stages here."
                      action={
                        <Link href="/investor/pipeline" className="fm-btn fm-btn--ghost">
                          Open pipeline
                        </Link>
                      }
                    />
                  ) : (
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(95px, 1fr))', gap: 8 }}>
                      {Object.entries(summary.pipeline_snapshot || {}).map(([label, count]) => (
                        <div
                          key={label}
                          style={{
                            padding: 12,
                            borderRadius: 'var(--fm-r-sm)',
                            background: 'var(--fm-bg)',
                            textAlign: 'center',
                          }}
                        >
                          <div className="fm-display" style={{ fontSize: 22, fontWeight: 800 }}>{count}</div>
                          <div className="fm-muted" style={{ fontSize: 12, marginTop: 2 }}>{label}</div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>

                <Card variant="lg">
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 12 }}>
                    <h2 className="fm-section-title">Saved search activity</h2>
                    <Link href="/investor/searches" className="fm-link" style={{ fontSize: 12 }}>
                      Manage searches
                    </Link>
                  </div>
                  <EmptyState
                    icon="savedSearches"
                    title="Saved-search activity arrives later"
                    description="Search match tracking is part of the discovery step (a separate module)."
                  />
                </Card>

                <Card variant="lg">
                  <h2 className="fm-section-title" style={{ marginBottom: 12 }}>Market pulse</h2>
                  <EmptyState
                    icon="analytics"
                    title="Market pulse arrives later"
                    description="Platform-wide benchmark intelligence is provided by the analytics module (a separate step)."
                  />
                </Card>
              </div>

              {/* Right Sidebar */}
              <aside style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <Card variant="lg">
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12 }}>
                    <h2 className="fm-section-title" style={{ fontSize: 16 }}>Needs your reply</h2>
                    <Link href="/investor/requests" className="fm-link" style={{ fontSize: 12 }}>
                      All requests
                    </Link>
                  </div>
                  {summary.needs_reply.length === 0 ? (
                    <EmptyState
                      icon="done"
                      title="Nothing needs a reply"
                      description="You're all caught up."
                    />
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      {summary.needs_reply.map((r, idx) => (
                        <div
                          key={r.id}
                          style={{
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: 10,
                            padding: '10px 0',
                            borderBottom: idx < summary.needs_reply.length - 1 ? '1px solid var(--fm-border)' : 'none',
                          }}
                        >
                          <Icon name="warning" size={16} />
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <strong style={{ display: 'block', fontSize: 13 }}>{r.startup_name}</strong>
                            <span className="fm-muted" style={{ fontSize: 12 }}>{r.kind} · {r.ask}</span>
                          </div>
                          <Link href={`/investor/startups/${r.startup_org_id}`} className="fm-link" style={{ fontSize: 12 }}>
                            Open
                          </Link>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>

                <Card variant="soft">
                  <h2 className="fm-section-title" style={{ fontSize: 16, marginBottom: 8 }}>Complete your preferences</h2>
                  <p className="fm-muted" style={{ fontSize: 13, margin: '0 0 12px', lineHeight: 1.5 }}>
                    Set your preferred stage, sector, ticket size and instruments to improve suggested dealflow matches.
                  </p>
                  <Link href="/investor/settings" className="fm-link" style={{ fontSize: 13 }}>
                    Set investment criteria
                  </Link>
                </Card>
              </aside>
            </div>

            <InvestorDisclaimer onLearnMore={() => notify('Platform disclaimer opened.', 'info')} />

            {/* Quick Preview Drawer */}
            <Drawer
              open={Boolean(drawer)}
              onOpenChange={(open) => {
                if (!open) setDrawer(null);
              }}
              title={drawer?.name || 'Quick preview'}
              description={drawer?.tagline || 'Startup snapshot'}
            >
              {drawer && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    {drawer.stage && <Badge variant="neutral">{drawer.stage}</Badge>}
                    <Badge variant="neutral">{drawer.sector || '—'}</Badge>
                  </div>

                  <p style={{ margin: 0, fontSize: 13, lineHeight: 1.6 }}>
                    {drawer.traction_summary || 'No traction summary shared.'}
                  </p>

                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                    <Card style={{ padding: 14 }}>
                      <div className="fm-muted" style={{ fontSize: 12 }}>Readiness</div>
                      <strong style={{ fontSize: 16 }}>{drawer.readiness_score ?? '—'}/100</strong>
                    </Card>
                    <Card style={{ padding: 14 }}>
                      <div className="fm-muted" style={{ fontSize: 12 }}>Round target</div>
                      <strong style={{ fontSize: 16 }}>
                        {drawer.round_visible ? `${drawer.round_target ?? '—'} ${drawer.round_currency || ''}` : '—'}
                      </strong>
                    </Card>
                  </div>

                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                    <Link href={`/investor/startups/${drawer.slug}`} className="fm-btn fm-btn--ghost">
                      <span>View full profile</span>
                      <Icon name="next" size={14} />
                    </Link>
                    <Button variant="ghost" onClick={() => toggleSave(drawer.org_id)}>
                      {saved.includes(drawer.org_id) ? 'Saved' : 'Save'}
                    </Button>
                    <Button variant="primary" onClick={() => setModal('intro')}>
                      <Icon name="offers" size={16} />
                      Request intro
                    </Button>
                  </div>
                </div>
              )}
            </Drawer>

            {/* Intro Request Modal */}
            <Modal
              open={modal === 'intro'}
              onOpenChange={(open) => {
                if (!open) setModal('');
              }}
              title="Request an introduction"
              description={`To: ${drawer?.name || 'Selected startup'} · Investor: ${investorName}`}
              footer={
                <>
                  <Button variant="ghost" onClick={() => setModal('')}>
                    Cancel
                  </Button>
                  <Button
                    variant="primary"
                    onClick={() => {
                      if (message.length < 20) {
                        notify('Please write a slightly longer note for the founder.', 'warn');
                        return;
                      }
                      notify('Intro request sent! The startup will review and respond.');
                      setModal('');
                      setMessage('');
                    }}
                  >
                    Send intro request
                  </Button>
                </>
              }
            >
              <label htmlFor="intro-msg" style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                <span>Message (50–500 characters)</span>
                <textarea
                  id="intro-msg"
                  value={message}
                  onChange={(e) => setMessage(e.target.value)}
                  rows={4}
                  placeholder="Describe who you are, what you invest in, why this startup and what you'd like next..."
                  style={{
                    width: '100%',
                    padding: 12,
                    borderRadius: 'var(--fm-r-sm)',
                    border: '1px solid var(--fm-border)',
                    background: 'var(--fm-surface)',
                    fontSize: 13,
                    lineHeight: 1.5,
                  }}
                />
              </label>
            </Modal>
          </>
        )}
      </div>
    </AppShell>
  );
}

export default function InvestorDashboardPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<InvestorDashboardSkeleton />}>
        <InvestorDashboardContent />
      </Suspense>
    </ToastProvider>
  );
}
