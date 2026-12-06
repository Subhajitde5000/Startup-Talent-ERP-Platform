'use client';

import React, { Suspense } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  SkeletonCard,
  SkeletonRow,
  SkeletonStat,
  StatCard,
  ToastProvider,
} from '@/components/ui/index';
import { api, type UserMeRead } from '@/lib/api/client';
import { useCareerResource, dateLabel, errorLabel } from '@/components/career-data';
import { useAuth } from '@/lib/auth-context';
import { PracticeHomeSkeletonContent } from './loading';

function readinessTier(avgScore?: number | null) {
  if (avgScore == null) return 'Not scored';
  if (avgScore >= 85) return 'Strong';
  if (avgScore >= 70) return 'Solid';
  return 'Developing';
}

function TrainerHomeContent() {
  const { user } = useAuth() as { user: UserMeRead | null };

  const summaryRes = useCareerResource('practice:summary', (signal) =>
    api.practice.summary(signal)
  );
  const sessionsRes = useCareerResource('practice:recent', (signal) =>
    api.practice.listSessions({ limit: 5, sort: 'created_at', order: 'desc' }, signal)
  );
  const drillsRes = useCareerResource('practice:hub-drills', (signal) =>
    api.practice.listDrills({ limit: 3 }, signal)
  );

  const summary = summaryRes.data;
  const sessions = sessionsRes.data?.items || [];
  const totalSessions = sessionsRes.data?.total ?? 0;
  const drills = drillsRes.data?.items || [];

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      <div className="space-y-6" style={{ maxWidth: 1040, paddingBottom: 40 }}>
        <PageHeader
          title="AI Interview Trainer"
          subtitle="Simulate high-stakes founder interviews, practice responses, and get instant rubric scoring."
          actions={
            <>
              <Link href="/jobseeker/practice/new" className="fm-btn fm-btn--primary" style={{ color: '#fff' }}>
                <Icon name="practice" size={16} />
                Start New Session
              </Link>
              <Link href="/jobseeker/practice/drills" className="fm-btn fm-btn--ghost">
                Quick Drills
              </Link>
            </>
          }
        />

        {/* Metric Strip */}
        <section aria-label="Practice summary" className="fm-row">
          <div style={{ flex: '1 1 180px', minWidth: 0 }}>
            {summaryRes.loading ? (
              <SkeletonStat />
            ) : (
              <StatCard
                icon="practice"
                label="Sessions Completed"
                value={summary ? summary.completed_sessions : '—'}
                hint={summary ? `${summary.total_sessions} total started` : undefined}
              />
            )}
          </div>
          <div style={{ flex: '1 1 180px', minWidth: 0 }}>
            {summaryRes.loading ? (
              <SkeletonStat />
            ) : (
              <StatCard
                icon="analytics"
                label="Average Rubric Score"
                value={summary?.avg_score != null ? `${summary.avg_score}%` : '—'}
                hint={summary?.best_score != null ? `Best: ${summary.best_score}%` : 'Complete a session'}
              />
            )}
          </div>
          <div style={{ flex: '1 1 180px', minWidth: 0 }}>
            {summaryRes.loading ? (
              <SkeletonStat />
            ) : (
              <StatCard
                icon="calendar"
                label="Practice Time"
                value={summary ? `${summary.total_practice_min} min` : '—'}
                hint="Recorded practice"
              />
            )}
          </div>
          <div style={{ flex: '1 1 180px', minWidth: 0 }}>
            {summaryRes.loading ? (
              <SkeletonStat />
            ) : (
              <StatCard
                icon="readiness"
                label="Readiness Level"
                value={readinessTier(summary?.avg_score)}
                actionLabel="View breakdown"
                actionHref="/jobseeker/readiness"
              />
            )}
          </div>
        </section>

        {/* Sub-nav */}
        <nav aria-label="Interview trainer sections" style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <Link href="/jobseeker/practice" className="fm-chip fm-chip--active" aria-current="page">
            Practice Hub
          </Link>
          <Link href="/jobseeker/practice/drills" className="fm-chip">
            Skill Drills
          </Link>
          <Link href="/jobseeker/practice/history" className="fm-chip">
            Past Sessions
          </Link>
          <Link href="/jobseeker/practice/rubric" className="fm-chip">
            Scoring Rubric
          </Link>
          <Link href="/jobseeker/readiness" className="fm-chip">
            Readiness Index
          </Link>
        </nav>

        {/* Main 2-column Hub Content */}
        <div className="fm-row" style={{ alignItems: 'flex-start' }}>
          {/* Recent Practice Sessions */}
          <div style={{ flex: '2 1 520px', minWidth: 0 }} className="space-y-4">
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                Recent Practice Sessions
              </h2>
              <Link href="/jobseeker/practice/history" className="fm-btn fm-btn--ghost fm-btn--sm">
                View all ({totalSessions})
              </Link>
            </div>

            {sessionsRes.loading ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <SkeletonCard />
                <SkeletonCard />
              </div>
            ) : sessionsRes.error ? (
              <Banner
                action={
                  <Button variant="ghost" className="fm-btn--sm" onClick={sessionsRes.reload}>
                    Retry
                  </Button>
                }
              >
                <strong>Could not load sessions:</strong> {errorLabel(sessionsRes.error)}
              </Banner>
            ) : sessions.length === 0 ? (
              <Card>
                <EmptyState
                  icon="practice"
                  title="No practice sessions yet"
                  description="Launch your first AI mock interview to get rubric scores and actionable feedback."
                  actionLabel="Start New Session"
                  actionHref="/jobseeker/practice/new"
                />
              </Card>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                {sessions.map((session) => {
                  const isCompleted = session.status === 'completed';
                  const mins =
                    session.duration_sec != null
                      ? `${Math.max(1, Math.round(session.duration_sec / 60))} min`
                      : '—';
                  return (
                    <Card key={session.id}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: 'var(--fm-ink)', overflowWrap: 'anywhere' }}>
                              {session.title || session.target_role || 'Practice Session'}
                            </h3>
                            {session.score != null ? (
                              <Badge variant="soft">Score: {session.score}%</Badge>
                            ) : (
                              <Badge variant="neutral">{session.status.replace('_', ' ')}</Badge>
                            )}
                          </div>
                          <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                            {session.focus_area || 'General'} · {mins} · {dateLabel(session.created_at)}
                          </p>
                        </div>

                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                          {isCompleted && (
                            <Link
                              href={`/jobseeker/practice/${session.id}/report`}
                              className="fm-btn fm-btn--ghost fm-btn--sm"
                            >
                              Feedback Report
                            </Link>
                          )}
                          <Link
                            href={
                              isCompleted
                                ? `/jobseeker/practice/new${session.drill_id ? `?drill=${session.drill_id}` : ''}`
                                : `/jobseeker/practice/${session.id}`
                            }
                            className="fm-btn fm-btn--primary fm-btn--sm"
                            style={{ backgroundColor: 'var(--fm-green)', color: '#fff' }}
                          >
                            {isCompleted ? 'Practice Again' : 'Resume'}
                            <Icon name="practice" size={14} />
                          </Link>
                        </div>
                      </div>
                    </Card>
                  );
                })}
              </div>
            )}
          </div>

          {/* Quick Skill Drills Column */}
          <aside style={{ flex: '1 1 280px', minWidth: 0 }}>
            <Card>
              <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fm-muted)', marginBottom: 8 }}>
                Quick Skill Drills
              </div>
              <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--fm-muted)', lineHeight: 1.5 }}>
                Sharpen specific behavioral answers and technical pitch responses before your calls.
              </p>

              {drillsRes.loading ? (
                <div className="space-y-2">
                  <SkeletonRow />
                  <SkeletonRow />
                </div>
              ) : drillsRes.error ? (
                <Banner
                  action={
                    <Button variant="ghost" className="fm-btn--sm" onClick={drillsRes.reload}>
                      Retry
                    </Button>
                  }
                >
                  {errorLabel(drillsRes.error)}
                </Banner>
              ) : drills.length === 0 ? (
                <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)' }}>No drills available yet.</p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {drills.slice(0, 3).map((drill) => (
                    <Link
                      key={drill.id}
                      href={`/jobseeker/practice/new?drill=${drill.id}`}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 8,
                        padding: 12,
                        borderRadius: 'var(--fm-r-sm)',
                        border: '1px solid var(--fm-border)',
                        background: 'var(--fm-bg)',
                        textDecoration: 'none',
                      }}
                    >
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--fm-ink)', overflowWrap: 'anywhere' }}>
                          {drill.title}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--fm-muted)', marginTop: 2 }}>
                          {drill.category} · {drill.duration_min ? `${drill.duration_min} min` : drill.difficulty}
                        </div>
                      </div>
                      <Icon name="chevronRight" size={14} />
                    </Link>
                  ))}
                </div>
              )}

              <div style={{ marginTop: 14 }}>
                <Link href="/jobseeker/practice/drills" className="fm-btn fm-btn--ghost fm-btn--sm" style={{ width: '100%' }}>
                  Browse All Drills
                </Link>
              </div>
            </Card>
          </aside>
        </div>
      </div>
    </AppShell>
  );
}

export default function TrainerHomePage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><PracticeHomeSkeletonContent /></AppShell>}>
        <TrainerHomeContent />
      </Suspense>
    </ToastProvider>
  );
}
