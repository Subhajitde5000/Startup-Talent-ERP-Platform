'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  ChecklistRow,
  EmptyState,
  Icon,
  PageHeader,
  ProgressBar,
  ProgressRing,
  StatCard,
  Switch,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, ApiError, type TalentReadinessRead } from '@/lib/api/client';
import { ReadinessSkeletonContent } from './loading';

function levelFor(score: number): string {
  if (score >= 80) return 'Excellent';
  if (score >= 60) return 'Solid';
  if (score >= 40) return 'Getting there';
  return 'Just started';
}

function ReadinessContent() {
  const { toast } = useToast();
  const [shareEnabled, setShareEnabled] = useState(false);
  const [scores, setScores] = useState<TalentReadinessRead | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setStatus('loading');
    setError('');
    try {
      const data = await api.users.readiness();
      setScores(data);
      setStatus('ready');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not load your readiness scores.');
      setStatus('error');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const handleToggleBadge = (next: boolean) => {
    setShareEnabled(next);
    toast({
      title: next ? 'Profile readiness badge enabled' : 'Profile readiness badge hidden',
      description: next
        ? 'Verified startups can see your readiness signal on direct applications.'
        : 'Your readiness badge is currently private.',
      variant: 'default',
    });
  };

  const hasAnyScore =
    scores != null &&
    (scores.overall_score > 0 ||
      scores.profile_complete > 0 ||
      scores.resume_score > 0 ||
      scores.practice_score > 0);

  if (status === 'loading') {
    return <ReadinessSkeletonContent />;
  }

  return (
    <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Job Seeker', href: '/jobseeker/dashboard' },
          { label: 'Job Readiness & Verification' },
        ]}
        title="Job Readiness & Verification"
        subtitle="A composite benchmark of your practical interview readiness across verified core pillars."
        actions={
          <Link href="/jobseeker/practice/new" className="fm-btn fm-btn--primary" style={{ color: '#fff' }}>
            <Icon name="practice" size={16} />
            Practice to Boost Score
          </Link>
        }
      />

      {status === 'error' && (
        <Banner
          action={
            <Button variant="sm" onClick={load}>
              Retry
            </Button>
          }
        >
          <strong>Could not load readiness scores.</strong> {error}
        </Banner>
      )}

      {status === 'ready' && !hasAnyScore && (
        <Card variant="lg">
          <EmptyState
            icon="readiness"
            title="Build your readiness index"
            description="Complete your profile, upload a resume, or run your first AI interview practice session to generate your readiness score."
            actionLabel="Start Practice Session"
            actionHref="/jobseeker/practice/new"
          />
        </Card>
      )}

      {status === 'ready' && scores && hasAnyScore && (
        <>
          {/* Hero Row (2:1) */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
            <Card variant="hero" style={{ flex: '2 1 380px', minWidth: 0 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16, height: '100%', justifyContent: 'space-between' }}>
                <div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <span className="fm-eyebrow">Overall Readiness</span>
                    <Badge variant="soft">
                      <Icon name="readiness" size={14} />
                      {levelFor(scores.overall_score)}
                    </Badge>
                  </div>
                  <div className="fm-hero-stat" style={{ marginTop: 8 }}>
                    {scores.overall_score}%
                  </div>
                  <p style={{ margin: '8px 0 0', fontSize: 14, color: 'rgba(246, 241, 231, 0.85)', maxWidth: 520 }}>
                    Profile {scores.profile_complete}% · Resume {scores.resume_score}% · Practice {scores.practice_score}%
                  </p>
                </div>

                <div>
                  <ProgressBar value={scores.overall_score} label="Overall readiness score" />
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                  <Link
                    href="/jobseeker/practice/new"
                    className="fm-btn fm-btn--light"
                    style={{ color: 'var(--fm-green-deep)' }}
                  >
                    <Icon name="readiness" size={16} />
                    Practice to Boost Score
                  </Link>
                  <Link
                    href="/jobseeker/practice/drills"
                    className="fm-btn fm-btn--ghost"
                    style={{
                      background: 'transparent',
                      color: 'var(--fm-cream)',
                      borderColor: 'rgba(246, 241, 231, 0.28)',
                    }}
                  >
                    <Icon name="next" size={16} />
                    Explore Skill Drills
                  </Link>
                </div>
              </div>
            </Card>

            <Card style={{ flex: '1 1 280px', minWidth: 0 }}>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 16, textAlign: 'center' }}>
                <ProgressRing
                  value={scores.overall_score}
                  label={`${scores.overall_score}%`}
                  sublabel={levelFor(scores.overall_score)}
                />

                <div
                  style={{
                    width: '100%',
                    borderTop: '1px solid var(--fm-border)',
                    paddingTop: 14,
                    textAlign: 'left',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 8,
                  }}
                >
                  <Switch
                    checked={shareEnabled}
                    onCheckedChange={handleToggleBadge}
                    label="Profile Readiness Badge"
                  />
                  <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)', lineHeight: 1.5 }}>
                    When enabled, verified startups see your “Interview Ready” badge on direct applications.
                  </p>
                </div>
              </div>
            </Card>
          </div>

          {/* 3 Stat Cards */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
            <StatCard
              className="fm-stat-flex"
              label="Profile Completeness"
              value={scores.profile_complete > 0 ? `${scores.profile_complete}%` : null}
              icon="users"
              actionLabel={scores.profile_complete >= 100 ? 'Review profile' : 'Complete profile'}
              actionHref="/jobseeker/profile/edit"
            />
            <StatCard
              className="fm-stat-flex"
              label="Resume Score"
              value={scores.resume_score > 0 ? `${scores.resume_score}%` : null}
              icon="documents"
              actionLabel={scores.resume_score > 0 ? 'Optimize in Studio' : 'Upload resume'}
              actionHref="/jobseeker/resumes"
            />
            <StatCard
              className="fm-stat-flex"
              label="Interview Practice"
              value={scores.practice_score > 0 ? `${scores.practice_score}%` : null}
              icon="practice"
              actionLabel="Start mock session"
              actionHref="/jobseeker/practice/new"
            />
          </div>

          {/* Content Row (1.5:1) */}
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
            <Card style={{ flex: '1.5 1 360px', minWidth: 0 }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div>
                  <h2 className="fm-section-title" style={{ margin: 0 }}>
                    Readiness Pillars
                  </h2>
                  <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                    Live breakdown calculated from your profile, resume ATS checks, and AI practice sessions.
                  </p>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div>
                    <ChecklistRow
                      label={`Profile Completeness (${scores.profile_complete}%)`}
                      done={scores.profile_complete >= 80}
                      actionLabel="Edit Profile"
                      actionHref="/jobseeker/profile/edit"
                    />
                    <div style={{ marginTop: 6 }}>
                      <ProgressBar value={scores.profile_complete} label="Profile completeness" />
                    </div>
                  </div>

                  <div>
                    <ChecklistRow
                      label={`Resume & ATS Score (${scores.resume_score}%)`}
                      done={scores.resume_score >= 75}
                      actionLabel="Open Resumes"
                      actionHref="/jobseeker/resumes"
                    />
                    <div style={{ marginTop: 6 }}>
                      <ProgressBar value={scores.resume_score} label="Resume score" />
                    </div>
                  </div>

                  <div>
                    <ChecklistRow
                      label={`AI Interview Practice (${scores.practice_score}%)`}
                      done={scores.practice_score >= 75}
                      actionLabel="Practice Now"
                      actionHref="/jobseeker/practice/new"
                    />
                    <div style={{ marginTop: 6 }}>
                      <ProgressBar value={scores.practice_score} label="Interview practice score" />
                    </div>
                  </div>
                </div>
              </div>
            </Card>

            <Card variant="soft" style={{ flex: '1 1 260px', minWidth: 0 }}>
              <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 16, height: '100%' }}>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Icon name="readiness" size={18} />
                    <h2 className="fm-card-title" style={{ margin: 0 }}>
                      Competency Drills
                    </h2>
                  </div>
                  <p style={{ margin: '8px 0 0', fontSize: 13, color: 'var(--fm-muted)', lineHeight: 1.55 }}>
                    Sharpen specific competencies—communication, technical depth, and startup alignment—with focused AI interview drills.
                  </p>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
                  <Link href="/jobseeker/practice/drills" className="fm-btn fm-btn--primary" style={{ color: '#fff' }}>
                    <Icon name="next" size={16} />
                    Open Skill Drills
                  </Link>
                  <Link href="/jobseeker/practice/rubric" className="fm-btn fm-btn--ghost">
                    View Scoring Rubric
                  </Link>
                </div>
              </div>
            </Card>
          </div>
        </>
      )}

      {/* Disclaimer */}
      <Card>
        <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 13, color: 'var(--fm-muted)' }}>
          <Icon name="trust" size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <p style={{ margin: 0, lineHeight: 1.55 }}>
            The platform Readiness Index is an objective preparation diagnostic. It helps candidates identify blind spots before live interviews; each employer evaluates candidates independently against their unique requirements.
          </p>
        </div>
      </Card>
    </div>
  );
}

export default function ReadinessPage() {
  return (
    <ToastProvider>
      <AppShell role="jobseeker">
        <Suspense fallback={<ReadinessSkeletonContent />}>
          <ReadinessContent />
        </Suspense>
      </AppShell>
    </ToastProvider>
  );
}
