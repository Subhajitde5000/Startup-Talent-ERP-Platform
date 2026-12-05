'use client';

import { Suspense, useEffect, useState } from 'react';
import {
  AppShell,
  Badge,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  StatCard,
  ToastProvider,
} from '@/components/ui/index';
import { api, ApiError } from '@/lib/api/client';
import { MentorImpactSkeleton } from './loading';

function MentorImpactContent() {
  const [tab, setTab] = useState('My impact');
  const [impact, setImpact] = useState(null);
  const [reviews, setReviews] = useState(null);
  const [profile, setProfile] = useState(null);
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    setImpact(null);
    setReviews(null);
    setError('');
    Promise.all([
      api.mentorWorkspace.impact(controller.signal),
      api.reviews.forMentor({ limit: 10, offset }, controller.signal),
      api.mentorProfile.me(controller.signal),
    ])
      .then(([i, r, p]) => {
        if (!controller.signal.aborted) {
          setImpact(i);
          setReviews(r);
          setProfile(p);
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setError(e instanceof ApiError ? e.message : 'Could not load impact.');
        }
      });
    return () => controller.abort();
  }, [revision, offset]);

  return (
    <AppShell role="mentor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Mentor workspace', href: '/mentor/dashboard' },
            { label: 'Impact and reviews' },
          ]}
          title="Impact and reviews"
          subtitle="A verified record of your mentorship outcomes and feedback."
        />

        {/* Tabs */}
        <Card>
          <FilterChips
            value={tab}
            onChange={setTab}
            options={[
              { value: 'My impact', label: 'My impact' },
              { value: 'Reviews', label: 'Reviews' },
              { value: 'Public view', label: 'Public view' },
            ]}
          />
        </Card>

        {error ? (
          <Card variant="warn">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Icon name="warning" size={18} />
                <span>{error}</span>
              </div>
              <Button variant="sm" onClick={() => setRevision((n) => n + 1)}>
                Retry
              </Button>
            </div>
          </Card>
        ) : !impact || !reviews ? (
          <MentorImpactSkeleton />
        ) : tab === 'My impact' ? (
          <>
            {/* KPI Stat Row */}
            <div className="fm-row">
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Startups mentored"
                  icon="team"
                  value={impact.startups_mentored}
                  hint={`${impact.active_startups} active`}
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Sessions delivered"
                  icon="calendar"
                  value={impact.sessions_delivered}
                  hint="Completed sessions"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Current sign-offs"
                  icon="deliverables"
                  value={impact.current_signoffs}
                  hint="Currently signed off"
                />
              </div>
              <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                <StatCard
                  label="Investment Ready badges helped earn"
                  icon="hires"
                  value={undefined}
                  hint="Attribution unavailable"
                />
              </div>
            </div>

            {/* Content Row (1.5 : 1) */}
            <div className="fm-row">
              <div style={{ flex: '1.5 1 380px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <Card variant="lg">
                  <h2 className="fm-section-title" style={{ fontSize: 16, marginBottom: 8 }}>Startup outcomes</h2>
                  <p className="fm-muted" style={{ fontSize: 13, margin: 0 }}>
                    Consented startup outcomes are not available yet.
                  </p>
                </Card>

                <Card variant="lg">
                  <h2 className="fm-section-title" style={{ fontSize: 16, marginBottom: 8 }}>Readiness progress</h2>
                  <p className="fm-muted" style={{ fontSize: 13, margin: 0 }}>
                    Historical readiness trends are not available yet.
                  </p>
                </Card>

                <Card variant="lg">
                  <h2 className="fm-section-title" style={{ fontSize: 16, marginBottom: 8 }}>Expertise and milestones</h2>
                  <p className="fm-muted" style={{ fontSize: 13, margin: 0 }}>
                    Attributable milestones are not available yet.
                  </p>
                </Card>
              </div>

              <aside style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <Card variant="lg">
                  <h2 className="fm-section-title" style={{ fontSize: 16, marginBottom: 8 }}>Time &amp; responsiveness</h2>
                  <p className="fm-muted" style={{ fontSize: 13, margin: 0 }}>
                    Responsiveness metrics are not available yet.
                  </p>
                </Card>

                <Card variant="soft">
                  <h2 className="fm-section-title" style={{ fontSize: 16, marginBottom: 8 }}>Testimonials</h2>
                  <p className="fm-muted" style={{ fontSize: 13, margin: '0 0 12px' }}>
                    See publicly shared reviews in the Reviews tab.
                  </p>
                  <Button variant="sm" onClick={() => setTab('Reviews')}>
                    Open Reviews
                  </Button>
                </Card>
              </aside>
            </div>
          </>
        ) : tab === 'Reviews' ? (
          <div className="fm-row">
            <div style={{ flex: '1.5 1 380px', minWidth: 0 }}>
              <Card variant="lg">
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 8 }}>
                  <h2 className="fm-section-title">Reviews</h2>
                  <Badge variant="neutral">
                    {profile?.rating != null ? `${profile.rating} public average` : 'No public average yet'} · {reviews.total} reviews
                  </Badge>
                </div>
                <p className="fm-muted" style={{ fontSize: 12, margin: '0 0 16px' }}>
                  Public ratings use only reviews explicitly shared publicly and appear after three public reviews.
                </p>

                {reviews.items.length === 0 ? (
                  <EmptyState
                    icon="message"
                    title="No reviews yet"
                    description="Feedback from completed sessions will appear here."
                  />
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                    {reviews.items.map((r, idx) => (
                      <article
                        key={r.id}
                        style={{
                          padding: '16px 0',
                          borderTop: '1px solid var(--fm-border)',
                          borderBottom: idx === reviews.items.length - 1 ? '1px solid var(--fm-border)' : 'none',
                          fontSize: 13,
                        }}
                      >
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                            <Badge variant="warn">{r.rating} / 5</Badge>
                            <span className="fm-muted" style={{ fontSize: 12 }}>
                              {r.startup_name || 'Startup'} · {r.session_topic || 'Session'} · {new Date(r.created_at).toLocaleDateString()}
                            </span>
                          </div>
                          <Badge variant={r.public_consent ? 'green' : 'neutral'}>
                            {r.public_consent ? 'Publicly shared' : 'Private review'}
                          </Badge>
                        </div>

                        {r.public_text && (
                          <p style={{ margin: '10px 0 0', whiteSpace: 'pre-wrap', lineHeight: 1.5 }}>
                            {r.public_text}
                          </p>
                        )}
                        {r.private_feedback && (
                          <div style={{ marginTop: 10, padding: 12, borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-bg)', fontSize: 12 }}>
                            <strong>Private feedback:</strong> {r.private_feedback}
                          </div>
                        )}
                      </article>
                    ))}
                  </div>
                )}

                {reviews.total > 0 && (
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 14, fontSize: 12 }} className="fm-muted">
                    <Button
                      variant="sm"
                      disabled={!offset}
                      onClick={() => setOffset(Math.max(0, offset - 10))}
                    >
                      Previous
                    </Button>
                    <span>
                      {reviews.total ? offset + 1 : 0}–{offset + reviews.items.length} of {reviews.total}
                    </span>
                    <Button
                      variant="sm"
                      disabled={offset + reviews.items.length >= reviews.total}
                      onClick={() => setOffset(offset + 10)}
                    >
                      Next
                    </Button>
                  </div>
                )}
              </Card>
            </div>

            <aside style={{ flex: '1 1 250px', minWidth: 0 }}>
              <Card variant="lg">
                <h2 className="fm-section-title" style={{ fontSize: 16, marginBottom: 8 }}>Private feedback</h2>
                <p className="fm-muted" style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>
                  Private feedback is shown only to you alongside each review.
                </p>
              </Card>
            </aside>
          </div>
        ) : (
          <div className="fm-row">
            <Card variant="lg" style={{ flex: '1 1 280px', minWidth: 0 }}>
              <h2 className="fm-section-title" style={{ fontSize: 16, marginBottom: 8 }}>Public impact preview</h2>
              <p className="fm-muted" style={{ fontSize: 13, margin: 0 }}>
                A public impact preview is not available yet.
              </p>
            </Card>
            <Card variant="lg" style={{ flex: '1 1 280px', minWidth: 0 }}>
              <h2 className="fm-section-title" style={{ fontSize: 16, marginBottom: 8 }}>Public visibility</h2>
              <p className="fm-muted" style={{ fontSize: 13, margin: 0 }}>
                Impact visibility settings are not available yet.
              </p>
            </Card>
          </div>
        )}
      </div>
    </AppShell>
  );
}

export default function MentorImpactPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<MentorImpactSkeleton />}>
        <MentorImpactContent />
      </Suspense>
    </ToastProvider>
  );
}
