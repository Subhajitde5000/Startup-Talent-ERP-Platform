'use client';

import { Suspense, useEffect, useState } from 'react';
import { useParams } from 'next/navigation';
import Link from 'next/link';
import {
  AppShell,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  ProgressBar,
  ProgressRing,
  ToastProvider,
} from '@/components/ui/index';
import { api, ApiError } from '@/lib/api/client';
import { StartupReadinessSkeleton } from './loading';

function StartupReadinessContent() {
  const params = useParams();
  const mentorshipId = params?.mentorshipId;

  const [mentorship, setMentorship] = useState(null);
  const [readiness, setReadiness] = useState(null);
  const [phase, setPhase] = useState('loading'); // loading|ready|error|notfound
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    if (!mentorshipId) {
      setPhase('notfound');
      return undefined;
    }
    let alive = true;
    setPhase('loading');
    setError('');

    (async () => {
      try {
        const m = await api.mentorships.get(mentorshipId);
        if (!alive) return;
        setMentorship(m);

        if (m.startup_org_id) {
          try {
            const r = await api.readiness.board(m.startup_org_id);
            if (alive) setReadiness(r);
          } catch {
            // ignore readiness load failure
          }
        }
        setPhase('ready');
      } catch (err) {
        if (!alive) return;
        if (err instanceof ApiError && err.status === 404) {
          setPhase('notfound');
          setError('Mentorship not found.');
        } else {
          setPhase('error');
          setError(err instanceof ApiError ? err.message : 'Could not load readiness board.');
        }
      }
    })();

    return () => {
      alive = false;
    };
  }, [mentorshipId, reload]);

  const startup = mentorship?.startup;
  const startupName = startup?.display_name || 'Startup';
  const signedCount = readiness?.summary?.criteria_signed_off || 0;
  const totalCount = readiness?.summary?.criteria_total || 6;
  const scorePct =
    readiness?.summary?.readiness_pct ?? Math.round((signedCount / totalCount) * 100);

  return (
    <AppShell role="mentor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Mentor workspace', href: '/mentor/dashboard' },
            { label: 'My startups', href: '/mentor/startups' },
            { label: startupName, href: mentorshipId ? `/mentor/startups/${mentorshipId}` : '/mentor/startups' },
            { label: 'Readiness sign-off' },
          ]}
          title="Readiness sign-off"
          subtitle={`Review evidence and track milestone decisions for ${startupName}.`}
          actions={
            mentorship ? (
              <Link href={`/mentor/startups/${mentorship.id}`} className="fm-btn fm-btn--ghost">
                Workspace
              </Link>
            ) : undefined
          }
        />

        {phase === 'loading' && <StartupReadinessSkeleton />}

        {phase === 'notfound' && (
          <Card variant="lg">
            <EmptyState
              icon="readiness"
              title="Readiness board not found"
              description="This mentorship engagement does not exist or you do not have permission to view it."
              action={
                <Link href="/mentor/startups" className="fm-btn fm-btn--primary">
                  Back to my startups
                </Link>
              }
            />
          </Card>
        )}

        {phase === 'error' && (
          <Card variant="warn">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Icon name="warning" size={18} />
                <span>{error || 'Could not load readiness board.'}</span>
              </div>
              <Button variant="sm" onClick={() => setReload((n) => n + 1)}>
                Retry
              </Button>
            </div>
          </Card>
        )}

        {phase === 'ready' && mentorship && (
          <>
            {/* Hero Row (1 : 2): Readiness Score + Sign-off Progress */}
            <div className="fm-row">
              <Card variant="hero" style={{ flex: '1 1 280px', minWidth: 0 }}>
                <div className="fm-eyebrow" style={{ color: 'var(--fm-gold)', marginBottom: 12 }}>
                  Readiness score
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
                  <ProgressRing value={scorePct} size={108} strokeWidth={10} />
                  <div>
                    <div style={{ fontSize: 12, color: 'rgba(246, 241, 231, 0.78)' }}>out of 100</div>
                    <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--fm-cream)', marginTop: 4 }}>
                      {signedCount} of {totalCount} signed off
                    </div>
                    <div style={{ marginTop: 10 }}>
                      <Badge variant={readiness?.summary?.is_ready ? 'green' : 'warn'}>
                        {readiness?.summary?.is_ready ? 'Investment Ready' : 'Badge not yet earned'}
                      </Badge>
                    </div>
                  </div>
                </div>
              </Card>

              <Card variant="lg" style={{ flex: '2 1 360px', minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}>
                <div>
                  <h2 className="fm-section-title">Sign-off progress</h2>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 13, marginTop: 14, marginBottom: 8 }}>
                    <span>{signedCount} of {totalCount} items signed off</span>
                    <strong>{scorePct}%</strong>
                  </div>
                  <ProgressBar value={scorePct} label="Sign-off progress" />
                </div>
                <p className="fm-muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>
                  Sign off criteria as your mentee completes deliverables and provides reviewed evidence. Decisions update the startup&apos;s investment readiness status.
                </p>
              </Card>
            </div>

            {/* Content Row (1.5 : 1) */}
            <div className="fm-row">
              <div style={{ flex: '1.5 1 400px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
                {readiness?.items && readiness.items.length > 0 ? (
                  readiness.items.map((item) => {
                    const isSigned = item.status === 'signed_off';
                    const isSubmitted = item.status === 'submitted';
                    return (
                      <Card key={item.id || item.criterion_id}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 12 }}>
                          <span
                            style={{
                              width: 34,
                              height: 34,
                              borderRadius: '50%',
                              display: 'grid',
                              placeItems: 'center',
                              flexShrink: 0,
                              background: isSigned
                                ? 'var(--fm-green-soft)'
                                : isSubmitted
                                  ? 'var(--fm-amber-bg)'
                                  : 'var(--fm-bg)',
                              color: isSigned
                                ? 'var(--fm-green)'
                                : isSubmitted
                                  ? 'var(--fm-amber-ink)'
                                  : 'var(--fm-muted)',
                            }}
                            aria-hidden="true"
                          >
                            <Icon name={isSigned ? 'done' : isSubmitted ? 'runway' : 'stageToolkit'} size={16} />
                          </span>

                          <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                              <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: 'var(--fm-ink)' }}>
                                {item.title}
                              </h3>
                              <Badge variant={isSigned ? 'green' : isSubmitted ? 'warn' : 'neutral'}>
                                {item.status.replace('_', ' ')}
                              </Badge>
                            </div>
                            <p className="fm-muted" style={{ margin: '6px 0 0', fontSize: 13, lineHeight: 1.5 }}>
                              {item.description || 'Verified evidence demonstrating startup readiness.'}
                            </p>
                          </div>
                        </div>
                      </Card>
                    );
                  })
                ) : (
                  <Card variant="lg">
                    <EmptyState
                      icon="readiness"
                      title="No readiness criteria configured yet"
                      description={`Readiness criteria for ${startupName} will appear here once configured.`}
                      action={
                        <Link href={`/mentor/startups/${mentorship.id}`} className="fm-btn fm-btn--primary">
                          Open full workspace
                        </Link>
                      }
                    />
                  </Card>
                )}
              </div>

              <aside style={{ flex: '1 1 250px', minWidth: 0 }}>
                <Card variant="lg">
                  <h2 className="fm-section-title" style={{ fontSize: 16 }}>Startup details</h2>
                  <div style={{ marginTop: 10 }}>
                    <strong style={{ fontSize: 15 }}>{startupName}</strong>
                    <div className="fm-muted" style={{ fontSize: 13, marginTop: 4 }}>
                      {startup?.stage ? startup.stage : 'Stage not specified'}
                    </div>
                  </div>
                  <div style={{ marginTop: 14, borderTop: '1px solid var(--fm-border)', paddingTop: 12 }}>
                    <Link href={`/mentor/startups/${mentorship.id}`} className="fm-link" style={{ fontSize: 13 }}>
                      Open full workspace
                    </Link>
                  </div>
                </Card>
              </aside>
            </div>
          </>
        )}
      </div>
    </AppShell>
  );
}

export default function StartupReadinessPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<StartupReadinessSkeleton />}>
        <StartupReadinessContent />
      </Suspense>
    </ToastProvider>
  );
}
