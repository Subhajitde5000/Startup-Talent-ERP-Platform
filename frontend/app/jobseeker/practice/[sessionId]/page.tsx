'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, type UserMeRead } from '@/lib/api/client';
import { useCareerResource, errorLabel } from '@/components/career-data';
import { fieldErrorsFrom } from '@/components/async-state';
import { useAuth } from '@/lib/auth-context';
import { PracticeSessionSkeletonContent } from './loading';

function formatTimer(sec: number) {
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem}`;
}

function LivePracticeSessionContent() {
  const params = useParams();
  const router = useRouter();
  const { user } = useAuth() as { user: UserMeRead | null };
  const { toast } = useToast();
  const sessionId = typeof params?.sessionId === 'string' ? params.sessionId : '';

  const sessionRes = useCareerResource(
    sessionId ? `practice:session:${sessionId}` : '',
    (signal) => api.practice.getSession(sessionId, signal)
  );

  const [answer, setAnswer] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [scoring, setScoring] = useState(false);
  const [starting, setStarting] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const [aiNotice, setAiNotice] = useState('');
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const session = sessionRes.data;
  const isInProgress = session?.status === 'in_progress';

  useEffect(() => {
    if (!isInProgress) return undefined;
    const interval = setInterval(() => setSeconds((prev) => prev + 1), 1000);
    return () => clearInterval(interval);
  }, [isInProgress]);

  const handleStart = async () => {
    if (!sessionId) return;
    setStarting(true);
    setError('');
    try {
      await api.practice.startSession(sessionId);
      sessionRes.reload();
    } catch (err) {
      const msg = errorLabel(err);
      setError(msg);
      toast({ title: msg, variant: 'warn' });
    } finally {
      setStarting(false);
    }
  };

  const handleSubmitTurn = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!sessionId || !answer.trim()) return;
    setSubmitting(true);
    setError('');
    setFieldErrors({});
    try {
      const resp = await api.practice.submitTurn(sessionId, {
        content: answer.trim(),
      });
      setAnswer('');
      if (resp.ai_notice) setAiNotice(resp.ai_notice);
      sessionRes.reload();
    } catch (err) {
      setFieldErrors(fieldErrorsFrom(err) as Record<string, string>);
      const msg = errorLabel(err);
      setError(msg);
      toast({ title: msg, variant: 'warn' });
    } finally {
      setSubmitting(false);
    }
  };

  const handleScore = async () => {
    if (!sessionId) return;
    setScoring(true);
    setError('');
    try {
      await api.practice.scoreSession(sessionId, { duration_sec: seconds });
      router.push(`/jobseeker/practice/${sessionId}/report`);
    } catch (err) {
      const msg = errorLabel(err);
      setError(msg);
      toast({ title: msg, variant: 'warn' });
      setScoring(false);
    }
  };

  const candidateTurnsCount = (session?.turns || []).filter((t) => t.speaker === 'candidate').length;
  const currentQuestionNum = Math.min(candidateTurnsCount + 1, session?.question_count || 1);

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      {sessionRes.loading ? (
        <PracticeSessionSkeletonContent />
      ) : sessionRes.error ? (
        <div className="space-y-6" style={{ maxWidth: 880, paddingBottom: 40 }}>
          <PageHeader
            title="Practice Session"
            breadcrumbs={[
              { label: 'Interview practice', href: '/jobseeker/practice' },
              { label: 'Session' },
            ]}
          />
          <Banner
            action={
              <Button variant="ghost" className="fm-btn--sm" onClick={sessionRes.reload}>
                Retry
              </Button>
            }
          >
            <strong>Could not load session:</strong> {errorLabel(sessionRes.error)}
          </Banner>
        </div>
      ) : !session ? (
        <div className="space-y-6" style={{ maxWidth: 880, paddingBottom: 40 }}>
          <PageHeader
            title="Practice session not found"
            breadcrumbs={[
              { label: 'Interview practice', href: '/jobseeker/practice' },
              { label: 'Not found' },
            ]}
          />
          <Card>
            <EmptyState
              icon="practice"
              title="Practice session not found"
              description="This session may have been deleted or belongs to another account."
              actionLabel="Back to Practice Hub"
              actionHref="/jobseeker/practice"
            />
          </Card>
        </div>
      ) : (
        <div className="space-y-6" style={{ maxWidth: 880, paddingBottom: 40 }}>
          <PageHeader
            title={session.title || session.target_role || 'Practice Session'}
            subtitle={`Question ${currentQuestionNum} of ${session.question_count} · ${session.status.replace('_', ' ')}`}
            breadcrumbs={[
              { label: 'Interview practice', href: '/jobseeker/practice' },
              { label: session.title || session.target_role || 'Session' },
            ]}
            actions={
              <>
                {session.is_video_mode && session.status !== 'completed' && (
                  <Link
                    href={`/jobseeker/practice/${session.id}/video`}
                    className="fm-btn fm-btn--primary fm-btn--sm"
                    style={{ backgroundColor: 'var(--fm-green)', color: '#fff' }}
                  >
                    <Icon name="monitor" size={14} />
                    Open Video Studio
                  </Link>
                )}
                <Link href="/jobseeker/practice" className="fm-btn fm-btn--ghost fm-btn--sm">
                  Exit Studio
                </Link>
              </>
            }
          />

          {/* Live Studio Hero Bar */}
          <Card variant="hero">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div>
                <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', opacity: 0.85 }}>
                  Live AI Practice Studio
                </div>
                <div className="fm-display" style={{ fontSize: 18, fontWeight: 700, marginTop: 4 }}>
                  Question {currentQuestionNum} of {session.question_count}
                </div>
              </div>
              <Badge variant="neutral">
                <Icon name="calendar" size={13} />
                {formatTimer(seconds)}
              </Badge>
            </div>
          </Card>

          {error && (
            <Banner>
              <strong>Error:</strong> {error}
            </Banner>
          )}

          {aiNotice && (
            <Banner>
              <span>{aiNotice}</span>
            </Banner>
          )}

          {session.status === 'scheduled' && (
            <Card>
              <EmptyState
                icon="practice"
                title="Ready to begin your mock interview?"
                description={`Your AI interviewer will ask ${session.question_count} targeted questions and adapt based on your responses.`}
                actionLabel={starting ? 'Starting...' : 'Start Session'}
                onAction={handleStart}
              />
            </Card>
          )}

          {session.status === 'completed' && (
            <Banner
              action={
                <Link
                  href={`/jobseeker/practice/${session.id}/report`}
                  className="fm-btn fm-btn--primary fm-btn--sm"
                  style={{ color: '#fff' }}
                >
                  View Feedback Report
                </Link>
              }
            >
              <span>
                <strong>Session completed</strong> (Score: {session.score ?? '—'}%).
              </span>
            </Banner>
          )}

          {/* Transcript Feed */}
          <Card>
            <div className="space-y-4">
              <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                Interview Transcript
              </h2>

              {(session.turns || []).length === 0 ? (
                <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                  Click &ldquo;Start Session&rdquo; to receive your first interview question.
                </p>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {session.turns.map((turn) => {
                    const isInterviewer = turn.speaker === 'interviewer';
                    return (
                      <div
                        key={turn.id}
                        style={{
                          borderRadius: 'var(--fm-r-sm)',
                          border: '1px solid var(--fm-border)',
                          background: isInterviewer ? 'var(--fm-bg)' : 'var(--fm-green-soft)',
                          marginLeft: isInterviewer ? 0 : 24,
                          padding: 14,
                          fontSize: 13,
                          lineHeight: 1.55,
                          overflowWrap: 'anywhere',
                        }}
                      >
                        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.05em', color: isInterviewer ? 'var(--fm-muted)' : 'var(--fm-green-deep)', marginBottom: 4 }}>
                          {isInterviewer ? 'AI Interviewer' : 'Your Response'}
                        </div>
                        <p style={{ margin: 0, whiteSpace: 'pre-line', color: 'var(--fm-ink)' }}>{turn.content}</p>
                      </div>
                    );
                  })}
                </div>
              )}

              {session.status !== 'completed' && session.status !== 'abandoned' && (
                <form
                  onSubmit={handleSubmitTurn}
                  style={{ paddingTop: 14, borderTop: '1px solid var(--fm-border)' }}
                  className="space-y-3"
                >
                  <label htmlFor="candidateAnswer" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
                    Your Response
                  </label>
                  <textarea
                    id="candidateAnswer"
                    rows={4}
                    value={answer}
                    onChange={(e) => setAnswer(e.target.value)}
                    placeholder="Write your structured response here (e.g. Situation, Task, Action, Result)..."
                    className="fm-textarea"
                  />
                  {fieldErrors.content && (
                    <p role="alert" style={{ margin: 0, fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                      {fieldErrors.content}
                    </p>
                  )}

                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                    <Button
                      variant="ghost"
                      className="fm-btn--sm"
                      type="button"
                      disabled={scoring || candidateTurnsCount === 0}
                      onClick={handleScore}
                    >
                      <Icon name="readiness" size={14} />
                      {scoring ? 'Evaluating via AI...' : 'Finish & Score Session'}
                    </Button>

                    <Button
                      variant="primary"
                      className="fm-btn--sm"
                      type="submit"
                      disabled={submitting || !answer.trim()}
                    >
                      {submitting ? 'Sending...' : 'Submit Response'}
                      <Icon name="next" size={14} />
                    </Button>
                  </div>
                </form>
              )}
            </div>
          </Card>
        </div>
      )}
    </AppShell>
  );
}

export default function LivePracticeSessionPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><PracticeSessionSkeletonContent /></AppShell>}>
        <LivePracticeSessionContent />
      </Suspense>
    </ToastProvider>
  );
}
