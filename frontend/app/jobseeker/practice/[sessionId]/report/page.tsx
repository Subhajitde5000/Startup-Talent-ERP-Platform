'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  ProgressRing,
  Tabs,
  ToastProvider,
} from '@/components/ui/index';
import { api, type UserMeRead } from '@/lib/api/client';
import { useCareerResource, dateLabel, errorLabel } from '@/components/career-data';
import { useAuth } from '@/lib/auth-context';
import { PracticeReportSkeletonContent } from './loading';

function scoreTier(score?: number | null) {
  if (score == null) return 'Pending';
  if (score >= 85) return 'Strong';
  if (score >= 70) return 'Solid';
  return 'Developing';
}

function FeedbackReportContent() {
  const params = useParams();
  const { user } = useAuth() as { user: UserMeRead | null };
  const sessionId = typeof params?.sessionId === 'string' ? params.sessionId : '';
  const [activeTab, setActiveTab] = useState('Rubric');
  const [mentorNotice, setMentorNotice] = useState(false);

  const reportRes = useCareerResource(
    sessionId ? `practice:report:${sessionId}` : '',
    (signal) => api.practice.getReport(sessionId, signal)
  );

  const report = reportRes.data;
  const session = report?.session;
  const dimensions = report?.dimensions || [];

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      {reportRes.loading ? (
        <PracticeReportSkeletonContent />
      ) : reportRes.error ? (
        <div className="space-y-6" style={{ maxWidth: 1040, paddingBottom: 40 }}>
          <PageHeader
            title="Session Feedback Report"
            breadcrumbs={[
              { label: 'Interview practice', href: '/jobseeker/practice' },
              { label: 'Session Feedback Report' },
            ]}
          />
          <Banner
            action={
              <Button variant="ghost" className="fm-btn--sm" onClick={reportRes.reload}>
                Retry
              </Button>
            }
          >
            <strong>Could not load report:</strong> {errorLabel(reportRes.error)}
          </Banner>
        </div>
      ) : !report || !session ? (
        <div className="space-y-6" style={{ maxWidth: 1040, paddingBottom: 40 }}>
          <PageHeader
            title="Report not available"
            breadcrumbs={[
              { label: 'Interview practice', href: '/jobseeker/practice' },
              { label: 'Session Feedback Report' },
            ]}
          />
          <Card>
            <EmptyState
              icon="analytics"
              title="Report not available"
              description="Complete and score this practice session first to view your evaluation report."
              actionLabel="Back to Practice"
              actionHref="/jobseeker/practice"
            />
          </Card>
        </div>
      ) : (
        <div className="space-y-6" style={{ maxWidth: 1040, paddingBottom: 40 }}>
          <PageHeader
            title={session.title || session.target_role || 'Practice Session'}
            subtitle={`Completed on ${dateLabel(session.completed_at || session.updated_at)} · Duration: ${
              session.duration_sec != null ? `${Math.max(1, Math.round(session.duration_sec / 60))} min` : '—'
            } · ${session.question_count} Questions`}
            breadcrumbs={[
              { label: 'Interview practice', href: '/jobseeker/practice' },
              { label: 'Session Feedback Report' },
            ]}
            actions={
              <>
                {session.is_video_mode && <Badge variant="soft">Video Mode (7 Dimensions)</Badge>}
                <Link
                  href={`/jobseeker/practice/new${session.drill_id ? `?drill=${session.drill_id}` : ''}`}
                  className="fm-btn fm-btn--primary"
                  style={{ color: '#fff' }}
                >
                  Practice Again
                </Link>
                <Link href="/jobseeker/practice/rubric" className="fm-btn fm-btn--ghost">
                  View Full Rubric
                </Link>
              </>
            }
          />

          {/* Overall Score Card */}
          <Card>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 16, minWidth: 0, flex: 1 }}>
                <ProgressRing
                  value={session.score ?? 0}
                  label={session.score != null ? `${session.score}%` : '—'}
                  size={104}
                  strokeWidth={10}
                />
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ fontSize: 16, fontWeight: 700, color: 'var(--fm-ink)' }}>
                    Overall Readiness Score: {scoreTier(session.score)}
                  </div>
                  <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)', lineHeight: 1.55, overflowWrap: 'anywhere' }}>
                    {session.feedback || 'Evaluated across the 4 Forma interview dimensions.'}
                  </p>
                </div>
              </div>

              <div>
                {mentorNotice ? (
                  <Badge variant="warn">
                    Human mentor review requests arrive in Step 8 (Mentorships).
                  </Badge>
                ) : (
                  <Button variant="ghost" className="fm-btn--sm" onClick={() => setMentorNotice(true)}>
                    Request Human Mentor Review
                    <Icon name="next" size={14} />
                  </Button>
                )}
              </div>
            </div>
          </Card>

          {report.ai_notice && (
            <Banner>
              <span>{report.ai_notice}</span>
            </Banner>
          )}

          {session.is_video_mode && session.confidence_score != null && (
            <div className="fm-row">
              {[
                { label: 'Confidence & Presence', value: session.confidence_score },
                { label: 'Body Language & Posture', value: session.body_language_score },
                { label: 'Delivery & Pacing', value: session.communication_score },
              ].map((item) => (
                <Card key={item.label} variant="soft" style={{ flex: '1 1 200px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                  <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--fm-ink)' }}>{item.label}</span>
                  <Badge variant="neutral">{item.value ?? '—'}%</Badge>
                </Card>
              ))}
            </div>
          )}

          <Tabs
            value={activeTab}
            onValueChange={setActiveTab}
            items={[
              {
                value: 'Rubric',
                label: 'Rubric Breakdown',
                content: (
                  <div className="fm-row">
                    {dimensions.map((dim) => (
                      <div key={dim.key} style={{ flex: '1 1 320px', minWidth: 0, display: 'flex' }}>
                        <Card style={{ width: '100%' }}>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 8 }}>
                            <h3 className="fm-display" style={{ margin: 0, fontSize: 15, fontWeight: 700, color: 'var(--fm-ink)' }}>
                              {dim.label}
                            </h3>
                            <Badge variant="soft">
                              {dim.score}% ({dim.weight_pct}%)
                            </Badge>
                          </div>
                          <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)', lineHeight: 1.55, overflowWrap: 'anywhere' }}>
                            {dim.note}
                          </p>
                        </Card>
                      </div>
                    ))}
                  </div>
                ),
              },
              {
                value: 'Transcript',
                label: `Transcript (${(session.turns || []).length})`,
                content: (
                  <Card>
                    {(session.turns || []).length === 0 ? (
                      <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>No transcript turns recorded.</p>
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
                  </Card>
                ),
              },
            ]}
          />
        </div>
      )}
    </AppShell>
  );
}

export default function FeedbackReportPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><PracticeReportSkeletonContent /></AppShell>}>
        <FeedbackReportContent />
      </Suspense>
    </ToastProvider>
  );
}
