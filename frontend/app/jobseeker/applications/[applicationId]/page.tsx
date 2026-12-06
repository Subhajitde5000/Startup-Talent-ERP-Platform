'use client';

import React, { Suspense, useState } from 'react';
import { useParams } from 'next/navigation';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHeader,
  SkeletonRow,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import {
  api,
  useCareerResource,
  applicationView,
  stageLabels,
  dateLabel,
  errorLabel,
} from '@/components/career-data';
import type { ApplicationRead, UserMeRead } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { ApplicationDetailSkeletonContent } from './loading';

function stageBadgeVariant(stageKey: string): 'soft' | 'warn' | 'neutral' {
  if (stageKey === 'interview' || stageKey === 'offered' || stageKey === 'hired') return 'soft';
  if (stageKey === 'shortlisted') return 'warn';
  return 'neutral';
}

function ApplicationDetailContent() {
  const params = useParams();
  const { user } = useAuth() as { user: UserMeRead | null };
  const { toast } = useToast();
  const rawId = String(params?.applicationId || '');

  const resource = useCareerResource(`application:${rawId}`, (signal) =>
    api.careers.application(rawId, signal)
  );
  const [historyOffset, setHistoryOffset] = useState(0);
  const history = useCareerResource(`history:${rawId}:${historyOffset}`, (signal) =>
    api.careers.history(rawId, { limit: 20, offset: historyOffset }, signal)
  );
  const [updated, setUpdated] = useState<ApplicationRead | null>(null);
  const activeRecord = updated?.id === rawId ? updated : resource.data;
  const app = activeRecord ? applicationView(activeRecord) : null;

  const [tab, setTab] = useState('Overview');
  const [showWithdrawModal, setShowWithdrawModal] = useState(false);
  const [withdrawing, setWithdrawing] = useState(false);
  const [actionError, setActionError] = useState('');
  const [resumeError, setResumeError] = useState('');

  const handleWithdraw = async () => {
    if (withdrawing) return;
    setWithdrawing(true);
    setActionError('');
    try {
      const next = await api.careers.withdraw(rawId);
      setUpdated(next);
      setShowWithdrawModal(false);
      toast({ title: 'Application withdrawn.' });
      history.reload();
    } catch (error) {
      const msg = errorLabel(error);
      setActionError(msg);
      toast({ title: msg, variant: 'warn' });
    } finally {
      setWithdrawing(false);
    }
  };

  const downloadResume = async () => {
    if (!app?.resume_file_id) return;
    setResumeError('');
    try {
      const result = await api.files.download(app.resume_file_id);
      window.open(result.url, '_blank', 'noopener,noreferrer');
    } catch (error) {
      const msg = errorLabel(error);
      setResumeError(msg);
      toast({ title: msg, variant: 'warn' });
    }
  };

  const withdrawn = app?.stageKey === 'withdrawn';
  const historyPage = history.data;

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      {resource.loading ? (
        <ApplicationDetailSkeletonContent />
      ) : resource.error ? (
        <div className="space-y-6" style={{ maxWidth: 1040 }}>
          <PageHeader
            title="Application Details"
            breadcrumbs={[
              { label: 'Applications', href: '/jobseeker/applications' },
              { label: 'Details' },
            ]}
          />
          <Banner
            action={
              <Button variant="ghost" className="fm-btn--sm" onClick={resource.reload}>
                Retry
              </Button>
            }
          >
            <strong>Could not load application:</strong> {errorLabel(resource.error)}
          </Banner>
        </div>
      ) : !app ? (
        <div className="space-y-6" style={{ maxWidth: 1040 }}>
          <PageHeader
            title="Application not found"
            breadcrumbs={[
              { label: 'Applications', href: '/jobseeker/applications' },
              { label: 'Not found' },
            ]}
          />
          <Card>
            <EmptyState
              icon="hiring"
              title="Application unavailable"
              description="This application could not be found."
              actionLabel="Back to Applications"
              actionHref="/jobseeker/applications"
            />
          </Card>
        </div>
      ) : (
        <div className="space-y-6" style={{ maxWidth: 1040 }}>
          <PageHeader
            title={app.title}
            subtitle={app.company}
            breadcrumbs={[
              { label: 'Applications', href: '/jobseeker/applications' },
              { label: app.title },
            ]}
            actions={
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Messaging unavailable</span>
                {!['withdrawn', 'hired', 'rejected'].includes(app.stageKey) && (
                  <Button
                    variant="ghost"
                    className="fm-btn--sm"
                    onClick={() => setShowWithdrawModal(true)}
                  >
                    Withdraw
                  </Button>
                )}
              </div>
            }
          />

          {/* Summary & Stage History Card */}
          <Card>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingBottom: 14, borderBottom: '1px solid var(--fm-border)' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span
                  aria-hidden="true"
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: 'var(--fm-r-sm)',
                    background: 'var(--fm-track)',
                    border: '1px solid var(--fm-border)',
                    display: 'grid',
                    placeItems: 'center',
                    fontWeight: 700,
                    fontSize: 18,
                    color: 'var(--fm-ink)',
                    flexShrink: 0,
                  }}
                >
                  {app.logo || app.company?.[0] || 'A'}
                </span>
                <div>
                  <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--fm-ink)' }}>{app.company}</div>
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Applied {app.appliedDate}</div>
                </div>
              </div>
              <Badge variant={withdrawn ? 'neutral' : stageBadgeVariant(app.stageKey)}>
                {withdrawn ? 'Withdrawn' : app.stage}
              </Badge>
            </div>

            <div style={{ marginTop: 14 }}>
              <h2 style={{ margin: '0 0 10px', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fm-muted)' }}>
                Application stage history
              </h2>
              {history.loading ? (
                <SkeletonRow />
              ) : history.error ? (
                <Banner
                  action={
                    <Button variant="ghost" className="fm-btn--sm" onClick={history.reload}>
                      Retry
                    </Button>
                  }
                >
                  {errorLabel(history.error)}
                </Banner>
              ) : !history.data?.items.length ? (
                <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                  No stage history available.
                </p>
              ) : (
                <ol style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: 'var(--fm-ink)' }}>
                  {history.data.items.map((event) => (
                    <li key={event.id}>
                      <span style={{ color: 'var(--fm-muted)' }}>{dateLabel(event.created_at)}</span> ·{' '}
                      {event.from_stage
                        ? `${stageLabels[event.from_stage as keyof typeof stageLabels] || event.from_stage} → `
                        : ''}
                      <strong>{stageLabels[event.to_stage as keyof typeof stageLabels] || event.to_stage}</strong>
                    </li>
                  ))}
                </ol>
              )}

              {historyPage && historyPage.total > historyPage.limit && (
                <nav
                  aria-label="Stage history pagination"
                  style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 12, fontSize: 12, color: 'var(--fm-muted)' }}
                >
                  <Button
                    variant="ghost"
                    className="fm-btn--sm"
                    disabled={!historyPage.offset}
                    onClick={() => setHistoryOffset(Math.max(0, historyPage.offset - historyPage.limit))}
                  >
                    Previous
                  </Button>
                  <span>
                    {historyPage.offset + 1}–{Math.min(historyPage.offset + historyPage.limit, historyPage.total)} of{' '}
                    {historyPage.total}
                  </span>
                  <Button
                    variant="ghost"
                    className="fm-btn--sm"
                    disabled={!(historyPage.has_more ?? historyPage.offset + historyPage.limit < historyPage.total)}
                    onClick={() => setHistoryOffset(historyPage.offset + historyPage.limit)}
                  >
                    Next
                  </Button>
                </nav>
              )}
            </div>
          </Card>

          {actionError && !showWithdrawModal && (
            <Banner>
              <strong>Error:</strong> {actionError}
            </Banner>
          )}

          {/* Tabs */}
          <Tabs
            value={tab}
            onValueChange={setTab}
            items={[
              {
                value: 'Overview',
                label: 'Overview',
                content: (
                  <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                    <div style={{ flex: '2 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                      <Card>
                        <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
                          Current Status
                        </h2>
                        <div
                          style={{
                            borderRadius: 'var(--fm-r-sm)',
                            border: '1px solid var(--fm-border)',
                            background: 'var(--fm-green-soft)',
                            padding: 14,
                            color: 'var(--fm-green-deep)',
                            fontSize: 13,
                          }}
                        >
                          <strong style={{ display: 'block', marginBottom: 4 }}>
                            Application Status: {withdrawn ? 'Withdrawn' : app.stage}
                          </strong>
                          <p style={{ margin: 0 }}>
                            This is the latest recorded stage. Interview scheduling and feedback are unavailable in this step.
                          </p>
                        </div>

                        <div style={{ marginTop: 14, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
                          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, paddingBottom: 8, borderBottom: '1px solid var(--fm-border)' }}>
                            <span style={{ color: 'var(--fm-muted)' }}>Application ID</span>
                            <strong style={{ color: 'var(--fm-ink)', overflowWrap: 'anywhere' }}>{app.id}</strong>
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, paddingBottom: 8, borderBottom: '1px solid var(--fm-border)' }}>
                            <span style={{ color: 'var(--fm-muted)' }}>Submission Date</span>
                            <span style={{ color: 'var(--fm-ink)' }}>{app.appliedDate}</span>
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, paddingBottom: 8, borderBottom: '1px solid var(--fm-border)' }}>
                            <span style={{ color: 'var(--fm-muted)' }}>Last Activity</span>
                            <span style={{ color: 'var(--fm-ink)' }}>{app.lastUpdate}</span>
                          </div>
                          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 }}>
                            <span style={{ color: 'var(--fm-muted)' }}>Source</span>
                            <span style={{ color: 'var(--fm-ink)' }}>{app.source}</span>
                          </div>
                        </div>
                      </Card>

                      <Banner>
                        <span>
                          <strong>Platform safety:</strong> Verified employers never request payment, deposits, or off-platform financial details during hiring.
                        </span>
                      </Banner>
                    </div>

                    <aside style={{ flex: '1 1 280px', minWidth: 0 }}>
                      <Card>
                        <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fm-muted)', marginBottom: 10 }}>
                          Hiring Contacts
                        </div>
                        <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                          Hiring contacts and messaging — unavailable in this step.
                        </p>
                      </Card>
                    </aside>
                  </div>
                ),
              },
              {
                value: 'Shared Materials',
                label: 'Shared Materials',
                content: (
                  <Card>
                    <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 700 }}>
                      Submitted materials
                    </h2>
                    <dl style={{ margin: 0, fontSize: 13, overflowWrap: 'anywhere' }}>
                      <dt style={{ fontWeight: 600, color: 'var(--fm-muted)' }}>Contact</dt>
                      <dd style={{ margin: '2px 0 10px', color: 'var(--fm-ink)' }}>
                        {app.profile_snapshot.contact.name} · {app.profile_snapshot.contact.email} ·{' '}
                        {app.profile_snapshot.contact.phone || 'No phone'}
                      </dd>
                      <dt style={{ fontWeight: 600, color: 'var(--fm-muted)' }}>Links</dt>
                      <dd style={{ margin: '2px 0 10px', color: 'var(--fm-ink)' }}>
                        {[
                          app.profile_snapshot.contact.linkedin_url,
                          app.profile_snapshot.contact.portfolio_url,
                          app.profile_snapshot.contact.github_url,
                        ]
                          .filter(Boolean)
                          .join(' · ') || 'None provided'}
                      </dd>
                      <dt style={{ fontWeight: 600, color: 'var(--fm-muted)' }}>Profile headline</dt>
                      <dd style={{ margin: '2px 0 10px', color: 'var(--fm-ink)' }}>
                        {app.profile_snapshot.headline || 'Not provided'}
                      </dd>
                      <dt style={{ fontWeight: 600, color: 'var(--fm-muted)' }}>Profile summary</dt>
                      <dd style={{ margin: '2px 0 10px', color: 'var(--fm-ink)', whiteSpace: 'pre-wrap' }}>
                        {app.profile_snapshot.summary || 'Not provided'}
                      </dd>
                      <dt style={{ fontWeight: 600, color: 'var(--fm-muted)' }}>Experience / location</dt>
                      <dd style={{ margin: '2px 0 10px', color: 'var(--fm-ink)' }}>
                        {app.profile_snapshot.experience_years ?? 'Not provided'} years ·{' '}
                        {app.profile_snapshot.current_location || 'Not provided'}
                      </dd>
                      <dt style={{ fontWeight: 600, color: 'var(--fm-muted)' }}>Skills</dt>
                      <dd style={{ margin: '2px 0 10px', color: 'var(--fm-ink)' }}>
                        {app.profile_snapshot.skills.join(', ') || 'None provided'}
                      </dd>
                      <dt style={{ fontWeight: 600, color: 'var(--fm-muted)' }}>Cover note</dt>
                      <dd style={{ margin: '2px 0 10px', color: 'var(--fm-ink)', whiteSpace: 'pre-wrap' }}>
                        {app.cover_note || 'Not provided'}
                      </dd>
                      <dt style={{ fontWeight: 600, color: 'var(--fm-muted)' }}>Annual salary expectation</dt>
                      <dd style={{ margin: '2px 0 10px', color: 'var(--fm-ink)' }}>{app.salaryExpectation}</dd>
                      {app.screening_answers.map((answer) => (
                        <React.Fragment key={answer.key}>
                          <dt style={{ fontWeight: 600, color: 'var(--fm-muted)' }}>{answer.prompt}</dt>
                          <dd style={{ margin: '2px 0 10px', color: 'var(--fm-ink)' }}>
                            {typeof answer.value === 'boolean'
                              ? answer.value
                                ? 'Yes'
                                : 'No'
                              : String(answer.value)}
                          </dd>
                        </React.Fragment>
                      ))}
                      <dt style={{ fontWeight: 600, color: 'var(--fm-muted)' }}>Sharing consent recorded</dt>
                      <dd style={{ margin: '2px 0 10px', color: 'var(--fm-ink)' }}>{dateLabel(app.consent_shared_at)}</dd>
                      <dt style={{ fontWeight: 600, color: 'var(--fm-muted)' }}>Accuracy confirmed</dt>
                      <dd style={{ margin: '2px 0 14px', color: 'var(--fm-ink)' }}>{dateLabel(app.accuracy_confirmed_at)}</dd>
                    </dl>

                    {app.resume_file_id ? (
                      <Button variant="ghost" className="fm-btn--sm" onClick={downloadResume}>
                        <Icon name="download" size={14} />
                        Download submitted resume
                      </Button>
                    ) : (
                      <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)' }}>No resume was attached.</p>
                    )}

                    {resumeError && (
                      <p role="alert" style={{ margin: '8px 0 0', fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                        {resumeError}
                      </p>
                    )}
                  </Card>
                ),
              },
              {
                value: 'Interviews',
                label: 'Interviews',
                content: (
                  <Card>
                    <EmptyState
                      icon="calendar"
                      title="Interview scheduling"
                      description="Interview scheduling — unavailable in this step."
                      actionLabel="View Interviews"
                      actionHref="/jobseeker/interviews"
                    />
                  </Card>
                ),
              },
              {
                value: 'Notes',
                label: 'Notes',
                content: (
                  <Card>
                    <EmptyState
                      icon="edit"
                      title="Private candidate notes"
                      description="Private candidate notes — unavailable in this step."
                      actionLabel="Back to Overview"
                      onAction={() => setTab('Overview')}
                    />
                  </Card>
                ),
              },
            ]}
          />

          {/* Withdraw Confirmation Modal */}
          <Modal
            open={showWithdrawModal}
            onOpenChange={setShowWithdrawModal}
            title="Withdraw Application?"
            description="This action cannot be undone."
            footer={
              <>
                <Button variant="ghost" onClick={() => setShowWithdrawModal(false)}>
                  Cancel
                </Button>
                <Button variant="primary" disabled={withdrawing} onClick={handleWithdraw}>
                  {withdrawing ? 'Withdrawing…' : 'Confirm Withdrawal'}
                </Button>
              </>
            }
          >
            <div className="space-y-3">
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 13, color: 'var(--fm-ink)' }}>
                <Icon name="warning" size={18} />
                <p style={{ margin: 0, lineHeight: 1.55 }}>
                  Are you sure you want to withdraw your application for <strong>{app.title}</strong> at {app.company}?
                  This changes the application stage to Withdrawn. You cannot submit a new application for this job.
                </p>
              </div>
              {actionError && (
                <p role="alert" style={{ margin: 0, fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                  {actionError}
                </p>
              )}
            </div>
          </Modal>
        </div>
      )}
    </AppShell>
  );
}

export default function ApplicationDetailPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><ApplicationDetailSkeletonContent /></AppShell>}>
        <ApplicationDetailContent />
      </Suspense>
    </ToastProvider>
  );
}
