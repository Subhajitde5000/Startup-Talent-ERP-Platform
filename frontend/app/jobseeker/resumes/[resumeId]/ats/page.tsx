'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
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
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, type UserMeRead } from '@/lib/api/client';
import { useCareerResource, errorLabel } from '@/components/career-data';
import { useAuth } from '@/lib/auth-context';
import { AtsSkeletonContent } from './loading';

function AtsCheckContent() {
  const params = useParams();
  const { user } = useAuth() as { user: UserMeRead | null };
  const { toast } = useToast();
  const resumeId = typeof params?.resumeId === 'string' ? params.resumeId : '';

  const resumeRes = useCareerResource(
    resumeId ? `resume:${resumeId}` : '',
    (signal) => api.resumes.get(resumeId, signal)
  );
  const runsRes = useCareerResource(
    resumeId ? `resume-ats:${resumeId}` : '',
    (signal) => api.resumes.listAtsRuns(resumeId, { limit: 20 }, signal)
  );
  const jobsRes = useCareerResource('ats-jobs', (signal) =>
    api.careers.jobs({ limit: 20 }, true, signal)
  );

  const [selectedJobId, setSelectedJobId] = useState('');
  const [jobDescription, setJobDescription] = useState('');
  const [running, setRunning] = useState(false);
  const [runError, setRunError] = useState('');

  const jobsList = useMemo(() => jobsRes.data?.items || [], [jobsRes.data]);
  useEffect(() => {
    if (!selectedJobId && jobsList.length > 0) {
      setSelectedJobId(jobsList[0].id);
    }
  }, [jobsList, selectedJobId]);

  const atsRuns = (runsRes.data?.items || []).filter((r) => r.run_type === 'ats');
  const latestRun = atsRuns[0] || null;

  const handleRunCheck = async () => {
    if (!resumeId) return;
    setRunning(true);
    setRunError('');
    try {
      await api.resumes.createAtsRun(resumeId, {
        job_id: selectedJobId || null,
        job_description: jobDescription.trim() || null,
      });
      toast({ title: 'ATS scan completed.' });
      runsRes.reload();
      resumeRes.reload();
    } catch (err) {
      const msg = errorLabel(err);
      setRunError(msg);
      toast({ title: msg, variant: 'warn' });
    } finally {
      setRunning(false);
    }
  };

  const resume = resumeRes.data;
  const atsScore = latestRun?.score ?? resume?.ats_score ?? null;

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      {resumeRes.loading ? (
        <AtsSkeletonContent />
      ) : resumeRes.error ? (
        <div className="space-y-6" style={{ maxWidth: 1040, paddingBottom: 40 }}>
          <PageHeader
            title="ATS Compatibility Report"
            breadcrumbs={[
              { label: 'Resumes', href: '/jobseeker/resumes' },
              { label: 'Editor', href: `/jobseeker/resumes/${resumeId}` },
              { label: 'ATS Check' },
            ]}
          />
          <Banner
            action={
              <Button variant="ghost" className="fm-btn--sm" onClick={resumeRes.reload}>
                Retry
              </Button>
            }
          >
            <strong>Could not load resume:</strong> {errorLabel(resumeRes.error)}
          </Banner>
        </div>
      ) : !resume ? (
        <div className="space-y-6" style={{ maxWidth: 1040, paddingBottom: 40 }}>
          <PageHeader
            title="Resume not found"
            breadcrumbs={[
              { label: 'Resumes', href: '/jobseeker/resumes' },
              { label: 'ATS Check' },
            ]}
          />
          <Card>
            <EmptyState
              icon="documents"
              title="Resume not found"
              description="This resume could not be loaded."
              actionLabel="Back to Resumes"
              actionHref="/jobseeker/resumes"
            />
          </Card>
        </div>
      ) : (
        <div className="space-y-6" style={{ maxWidth: 1040, paddingBottom: 40 }}>
          <PageHeader
            title="ATS Compatibility Report"
            subtitle={`Analysis for ${resume.title} against startup hiring filters.`}
            breadcrumbs={[
              { label: 'Resumes', href: '/jobseeker/resumes' },
              { label: resume.title, href: `/jobseeker/resumes/${resume.id}` },
              { label: 'ATS Check' },
            ]}
            actions={
              <>
                <Button variant="primary" onClick={handleRunCheck} disabled={running}>
                  <Icon name="analytics" size={16} />
                  {running ? 'Scanning...' : 'Run ATS Check'}
                </Button>
                <Link
                  href={`/jobseeker/resumes/${resume.id}/tailor${selectedJobId ? `?job=${selectedJobId}` : ''}`}
                  className="fm-btn fm-btn--ghost"
                >
                  <Icon name="readiness" size={16} />
                  AI Tailor
                </Link>
              </>
            }
          />

          {/* Target Job Selector */}
          <Card>
            <div className="space-y-3">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                <label htmlFor="ats-job-select" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
                  Scan against job:
                </label>
                <select
                  id="ats-job-select"
                  aria-label="Select job to check against"
                  value={selectedJobId}
                  onChange={(e) => setSelectedJobId(e.target.value)}
                  className="fm-select"
                  style={{ width: 'auto', minWidth: 260, minHeight: 38 }}
                >
                  <option value="">General check (no specific job)</option>
                  {jobsList.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.title} · {j.company?.name || 'Company'}
                    </option>
                  ))}
                </select>
              </div>
              <textarea
                rows={2}
                value={jobDescription}
                onChange={(e) => setJobDescription(e.target.value)}
                placeholder="Optional: paste additional job description text to check keywords against..."
                className="fm-textarea"
              />
            </div>
          </Card>

          {runError && (
            <Banner>
              <strong>Scan error:</strong> {runError}
            </Banner>
          )}

          {!latestRun ? (
            <Card>
              <EmptyState
                icon="analytics"
                title="No ATS scans run yet"
                description='Select a target job above and click "Run ATS Check" to compute your keyword match score.'
                actionLabel={running ? 'Scanning...' : 'Run ATS Check'}
                onAction={handleRunCheck}
              />
            </Card>
          ) : (
            <div className="fm-row" style={{ alignItems: 'flex-start' }}>
              {/* Score Card */}
              <div style={{ flex: '1 1 280px', minWidth: 0 }}>
                <Card>
                  <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fm-muted)', textAlign: 'center', marginBottom: 12 }}>
                    Overall ATS Score
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', padding: '8px 0 14px' }}>
                    <ProgressRing
                      value={atsScore ?? 0}
                      label={atsScore != null ? `${atsScore}%` : '—'}
                      size={136}
                      strokeWidth={12}
                    />
                    <p style={{ margin: '12px 0 0', fontSize: 13, fontWeight: 600, color: 'var(--fm-green)', textAlign: 'center' }}>
                      {(atsScore ?? 0) >= 80
                        ? 'Strong ATS alignment'
                        : (atsScore ?? 0) >= 60
                          ? 'Moderate alignment — review missing keywords'
                          : 'Needs improvement — add missing skills and sections'}
                    </p>
                  </div>

                  <div
                    style={{
                      borderTop: '1px solid var(--fm-border)',
                      paddingTop: 12,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 8,
                      fontSize: 13,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ color: 'var(--fm-muted)' }}>Matched Keywords</span>
                      <strong style={{ color: 'var(--fm-ink)' }}>{latestRun.matched_keywords.length}</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ color: 'var(--fm-muted)' }}>Missing Keywords</span>
                      <strong style={{ color: 'var(--fm-amber-ink)' }}>{latestRun.missing_keywords.length}</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ color: 'var(--fm-muted)' }}>Last Scanned</span>
                      <strong style={{ color: 'var(--fm-ink)' }}>
                        {new Date(latestRun.created_at).toLocaleDateString()}
                      </strong>
                    </div>
                  </div>
                </Card>
              </div>

              {/* Breakdown & Recommendations */}
              <div style={{ flex: '2 1 480px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <Card>
                  <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 700 }}>
                    Keyword Match Analysis
                  </h2>
                  <div className="space-y-4">
                    <div>
                      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--fm-green)', marginBottom: 8 }}>
                        Matched Keywords Found in Resume
                      </div>
                      {latestRun.matched_keywords.length === 0 ? (
                        <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>No keyword matches found.</p>
                      ) : (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {latestRun.matched_keywords.map((kw) => (
                            <Badge key={kw} variant="soft">
                              {kw}
                            </Badge>
                          ))}
                        </div>
                      )}
                    </div>

                    <div style={{ paddingTop: 12, borderTop: '1px solid var(--fm-border)' }}>
                      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--fm-amber-ink)', marginBottom: 8 }}>
                        Missing Keywords Found in Job Description
                      </div>
                      {latestRun.missing_keywords.length === 0 ? (
                        <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>No missing keywords detected.</p>
                      ) : (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          {latestRun.missing_keywords.map((kw) => (
                            <Badge key={kw} variant="warn">
                              {kw}
                            </Badge>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </Card>

                <Card>
                  <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
                    Recommended Adjustments
                  </h2>
                  {latestRun.suggestions.length === 0 ? (
                    <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                      No additional adjustments recommended.
                    </p>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {latestRun.suggestions.map((sug, idx) => (
                        <div
                          key={idx}
                          style={{
                            padding: 12,
                            borderRadius: 'var(--fm-r-sm)',
                            border: '1px solid var(--fm-border)',
                            background: 'var(--fm-bg)',
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: 10,
                            fontSize: 13,
                          }}
                        >
                          <Icon name="readiness" size={16} />
                          <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                            <Badge variant="neutral">{sug.section}</Badge>{' '}
                            <span style={{ color: 'var(--fm-ink)' }}>{sug.rationale}</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>
              </div>
            </div>
          )}
        </div>
      )}
    </AppShell>
  );
}

export default function AtsCheckPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><AtsSkeletonContent /></AppShell>}>
        <AtsCheckContent />
      </Suspense>
    </ToastProvider>
  );
}
