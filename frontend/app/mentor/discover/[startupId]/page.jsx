'use client';

import { Suspense, useEffect, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  AppShell,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  ProgressRing,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, ApiError } from '@/lib/api/client';
import {
  STAGE_LABEL,
  MENTORSHIP_STATUS_LABEL,
} from '@/lib/mentorship-labels';
import { MentorDiscoverDetailSkeleton } from './loading';

function MentorDiscoverStartupDetailContent() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { toast } = useToast();
  const startupId = params?.startupId;
  const requestId = searchParams.get('from_request');
  const returnToRequestId = requestId && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)
    ? requestId
    : null;

  const [startup, setStartup] = useState(null);
  const [phase, setPhase] = useState('loading'); // 'loading' | 'ready' | 'notfound' | 'error'
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!startupId) {
      setPhase('notfound');
      return undefined;
    }

    let alive = true;
    (async () => {
      setPhase('loading');
      setError('');
      try {
        const data = await api.startups.get(String(startupId));
        if (!alive) return;
        setStartup(data);
        setPhase('ready');
      } catch (err) {
        if (!alive) return;
        if (err instanceof ApiError && err.status === 404) {
          setPhase('notfound');
        } else {
          setError(
            err instanceof ApiError
              ? err.message
              : 'Could not load startup profile.',
          );
          setPhase('error');
        }
      }
    })();

    return () => {
      alive = false;
    };
  }, [startupId, reload]);

  const websiteHref = startup?.website
    ? startup.website.startsWith('http')
      ? startup.website
      : `https://${startup.website}`
    : '';

  return (
    <AppShell role="mentor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Mentor workspace', href: '/mentor/dashboard' },
            { label: 'Discover startups', href: '/mentor/discover' },
            { label: startup?.name || 'Startup Profile' },
          ]}
          title={startup?.name || 'Startup Profile'}
          subtitle={startup?.tagline || 'Discoverable startup profile and advisory context.'}
          actions={
            <>
              <Link
                href={returnToRequestId ? `/mentor/requests/${returnToRequestId}` : '/mentor/discover'}
                className="fm-btn fm-btn--ghost"
              >
                {returnToRequestId ? 'Back to request' : 'Back to discover'}
              </Link>
              {startup?.existing_mentorship_id && (
                <Link
                  href={`/mentor/startups/${startup.existing_mentorship_id}`}
                  className="fm-btn fm-btn--dark"
                  style={{ color: 'var(--fm-cream)' }}
                >
                  <span>Open Mentorship Workspace</span>
                  <Icon name="offers" size={16} />
                </Link>
              )}
            </>
          }
        />

        {phase === 'loading' && <MentorDiscoverDetailSkeleton />}

        {phase === 'notfound' && (
          <Card variant="lg">
            <EmptyState
              icon="stageToolkit"
              title="Startup not found"
              description="This startup may not exist or has not enabled mentor discovery visibility."
              action={
                <Button variant="primary" onClick={() => router.push('/mentor/discover')}>
                  Return to directory
                </Button>
              }
            />
          </Card>
        )}

        {phase === 'error' && (
          <Card variant="warn">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Icon name="warning" size={18} />
                <span>{error || 'Failed to load startup details.'}</span>
              </div>
              <Button variant="sm" onClick={() => setReload((n) => n + 1)}>
                Retry
              </Button>
            </div>
          </Card>
        )}

        {phase === 'ready' && startup && (
          <>
            {/* Hero Row (2:1): Startup Identity + Engagement / Matching Card */}
            <div className="fm-row">
              <Card variant="hero" style={{ flex: '2 1 380px', minWidth: 0 }}>
                <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', height: '100%', gap: 18 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 16 }}>
                    <Avatar name={startup.name || 'Startup'} size={64} />
                    <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                        <h2 className="fm-display" style={{ margin: 0, fontSize: 28, fontWeight: 800, color: 'var(--fm-cream)', letterSpacing: '-0.025em' }}>
                          {startup.name}
                        </h2>
                        {startup.mentor_verified && (
                          <Badge variant="green">Mentor Verified</Badge>
                        )}
                        {startup.stage && (
                          <Badge variant="warn">{STAGE_LABEL[startup.stage] || startup.stage}</Badge>
                        )}
                      </div>
                      {startup.tagline && (
                        <p style={{ margin: '8px 0 0', fontSize: 14, color: 'rgba(246, 241, 231, 0.88)', lineHeight: 1.5 }}>
                          {startup.tagline}
                        </p>
                      )}
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginTop: 12, fontSize: 12, color: 'rgba(246, 241, 231, 0.78)' }}>
                        {startup.sector && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                            <Icon name="startupProfile" size={13} />
                            <span>{startup.sector}</span>
                          </span>
                        )}
                        {(startup.city || startup.country) && (
                          <span>
                            {[startup.city, startup.region, startup.country].filter(Boolean).join(', ')}
                          </span>
                        )}
                        {startup.founded_year && (
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                            <Icon name="calendar" size={13} />
                            <span>Founded {startup.founded_year}</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {websiteHref && (
                    <div style={{ borderTop: '1px solid rgba(246, 241, 231, 0.16)', paddingTop: 12 }}>
                      <a
                        href={websiteHref}
                        target="_blank"
                        rel="noreferrer"
                        className="fm-btn fm-btn--light"
                      >
                        <span>Visit website</span>
                        <Icon name="openElsewhere" size={14} />
                      </a>
                    </div>
                  )}
                </div>
              </Card>

              <Card variant="lg" style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}>
                {startup.existing_mentorship_id ? (
                  <>
                    <div>
                      <div className="fm-eyebrow">Active engagement</div>
                      <div style={{ marginTop: 10 }}>
                        <Badge variant="green">
                          Engagement: {MENTORSHIP_STATUS_LABEL[startup.existing_mentorship_status] || startup.existing_mentorship_status}
                        </Badge>
                      </div>
                      <p className="fm-muted" style={{ fontSize: 13, margin: '10px 0 0', lineHeight: 1.5 }}>
                        You already have a mentorship workspace with {startup.name}.
                      </p>
                    </div>
                    <Link
                      href={`/mentor/startups/${startup.existing_mentorship_id}`}
                      className="fm-btn fm-btn--primary"
                      style={{ width: '100%', color: '#fff' }}
                    >
                      <span>Open Mentorship Workspace</span>
                      <Icon name="offers" size={16} />
                    </Link>
                  </>
                ) : (
                  <>
                    <div>
                      <div className="fm-eyebrow">Interested in mentoring?</div>
                      <p className="fm-muted" style={{ fontSize: 13, margin: '8px 0 0', lineHeight: 1.5 }}>
                        Startups initiate mentorship requests directly. When this startup sends a request to you, it will appear in your Requests tab.
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      onClick={() =>
                        toast({
                          title: 'How matching works',
                          description:
                            'Startups review mentor profiles and initiate requests. Keep your profile and preferences up to date!',
                          variant: 'info',
                        })
                      }
                    >
                      <Icon name="info" size={16} />
                      <span>Learn how matching works</span>
                    </Button>
                  </>
                )}
              </Card>
            </div>

            {/* Content Row (1.5 : 1) */}
            <div className="fm-row">
              <div style={{ flex: '1.5 1 380px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <Card variant="lg">
                  <h2 className="fm-section-title">About &amp; Overview</h2>
                  {startup.summary ? (
                    <p style={{ margin: '10px 0 0', fontSize: 14, lineHeight: 1.6, whiteSpace: 'pre-line' }}>
                      {startup.summary}
                    </p>
                  ) : (
                    <p className="fm-muted" style={{ margin: '10px 0 0', fontSize: 13 }}>
                      No executive summary provided.
                    </p>
                  )}
                </Card>

                <div className="fm-row">
                  <Card variant="lg" style={{ flex: '1 1 220px', minWidth: 0 }}>
                    <div className="fm-eyebrow" style={{ marginBottom: 8 }}>The Problem</div>
                    {startup.problem ? (
                      <p style={{ margin: 0, fontSize: 13, lineHeight: 1.6, whiteSpace: 'pre-line' }}>
                        {startup.problem}
                      </p>
                    ) : (
                      <p className="fm-muted" style={{ margin: 0, fontSize: 13 }}>
                        Problem statement not shared publicly.
                      </p>
                    )}
                  </Card>

                  <Card variant="lg" style={{ flex: '1 1 220px', minWidth: 0 }}>
                    <div className="fm-eyebrow" style={{ marginBottom: 8 }}>The Solution</div>
                    {startup.solution ? (
                      <p style={{ margin: 0, fontSize: 13, lineHeight: 1.6, whiteSpace: 'pre-line' }}>
                        {startup.solution}
                      </p>
                    ) : (
                      <p className="fm-muted" style={{ margin: 0, fontSize: 13 }}>
                        Solution details not shared publicly.
                      </p>
                    )}
                  </Card>
                </div>

                <Card variant="lg">
                  <h2 className="fm-section-title" style={{ marginBottom: 12 }}>Business Model &amp; Market</h2>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <div>
                      <div className="fm-eyebrow" style={{ marginBottom: 4 }}>Business &amp; Revenue Model</div>
                      <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>
                        {startup.business_model || <span className="fm-muted">Not shared.</span>}
                      </p>
                    </div>
                    <div style={{ borderTop: '1px solid var(--fm-border)', paddingTop: 12 }}>
                      <div className="fm-eyebrow" style={{ marginBottom: 4 }}>Target Market &amp; Customer</div>
                      <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>
                        {startup.market || <span className="fm-muted">Not shared.</span>}
                      </p>
                    </div>
                  </div>
                </Card>

                <Card variant="lg">
                  <h2 className="fm-section-title" style={{ marginBottom: 8 }}>Traction &amp; Milestones</h2>
                  {startup.traction_summary ? (
                    <p style={{ margin: 0, fontSize: 14, lineHeight: 1.6, whiteSpace: 'pre-line' }}>
                      {startup.traction_summary}
                    </p>
                  ) : (
                    <p className="fm-muted" style={{ margin: 0, fontSize: 13 }}>
                      Traction details have not been made visible.
                    </p>
                  )}
                </Card>
              </div>

              {/* Right Sidebar */}
              <aside style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <Card variant="lg">
                  <h2 className="fm-section-title" style={{ fontSize: 16, marginBottom: 12 }}>Readiness &amp; Audit</h2>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                    {startup.readiness_score !== null && startup.readiness_score !== undefined ? (
                      <ProgressRing value={Number(startup.readiness_score)} size={88} strokeWidth={10} />
                    ) : (
                      <div
                        style={{
                          width: 72,
                          height: 72,
                          borderRadius: 'var(--fm-r-md)',
                          background: 'var(--fm-bg)',
                          border: '1px solid var(--fm-border)',
                          display: 'grid',
                          placeItems: 'center',
                          fontSize: 22,
                          fontWeight: 800,
                          color: 'var(--fm-faint)',
                          flexShrink: 0,
                        }}
                      >
                        —
                      </div>
                    )}
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 13 }}>Investor &amp; Operational Readiness</div>
                      <p className="fm-muted" style={{ fontSize: 12, margin: '4px 0 0', lineHeight: 1.4 }}>
                        {startup.readiness_score !== null && startup.readiness_score !== undefined
                          ? 'Computed from verified milestones and institutional audits.'
                          : 'Readiness score is private or pending assessment.'}
                      </p>
                    </div>
                  </div>
                </Card>

                <Card variant="lg">
                  <h2 className="fm-section-title" style={{ fontSize: 16, marginBottom: 10 }}>Collaboration Goals</h2>
                  {startup.ecosystem_goals && startup.ecosystem_goals.length > 0 ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {startup.ecosystem_goals.map((g, idx) => (
                        <Badge key={idx} variant="neutral">{g}</Badge>
                      ))}
                    </div>
                  ) : (
                    <p className="fm-muted" style={{ fontSize: 13, margin: 0 }}>
                      No specific collaboration goals listed.
                    </p>
                  )}
                </Card>

                <Card variant="lg">
                  <h2 className="fm-section-title" style={{ fontSize: 16, marginBottom: 10 }}>Materials &amp; Demos</h2>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {startup.demo_url && (
                      <a
                        href={
                          startup.demo_url.startsWith('http')
                            ? startup.demo_url
                            : `https://${startup.demo_url}`
                        }
                        target="_blank"
                        rel="noreferrer"
                        className="fm-btn fm-btn--ghost"
                        style={{ justifyContent: 'space-between', width: '100%' }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                          <Icon name="stageToolkit" size={15} />
                          <span>Product Demo / Interactive Link</span>
                        </span>
                        <Icon name="openElsewhere" size={14} />
                      </a>
                    )}
                    {startup.pitch_deck_url && (
                      <a
                        href={
                          startup.pitch_deck_url.startsWith('http')
                            ? startup.pitch_deck_url
                            : `https://${startup.pitch_deck_url}`
                        }
                        target="_blank"
                        rel="noreferrer"
                        className="fm-btn fm-btn--ghost"
                        style={{ justifyContent: 'space-between', width: '100%' }}
                      >
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                          <Icon name="revenue" size={15} />
                          <span>Pitch Deck / Deck Presentation</span>
                        </span>
                        <Icon name="openElsewhere" size={14} />
                      </a>
                    )}
                    {!startup.demo_url && !startup.pitch_deck_url && (
                      <p className="fm-muted" style={{ fontSize: 13, margin: 0 }}>
                        No additional public links shared.
                      </p>
                    )}
                  </div>
                </Card>

                <Card variant="soft">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 14, marginBottom: 6 }}>
                    <Icon name="team" size={16} />
                    <span>Mentor Advisory Policy</span>
                  </div>
                  <p className="fm-muted" style={{ margin: 0, fontSize: 12, lineHeight: 1.5 }}>
                    Forma empowers founders to seek guidance from vetted mentors. Sessions, task boards, and milestones are tracked transparently inside each active engagement workspace.
                  </p>
                </Card>
              </aside>
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}

export default function MentorDiscoverStartupDetailPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<MentorDiscoverDetailSkeleton />}>
        <MentorDiscoverStartupDetailContent />
      </Suspense>
    </ToastProvider>
  );
}
