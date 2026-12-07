'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  StageStepper,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, type MarketplaceJob, type UserMeRead } from '@/lib/api/client';
import { useCareerResource, errorLabel } from '@/components/career-data';
import { useAuth } from '@/lib/auth-context';
import { TailorSkeletonContent } from './loading';

const TAILOR_STEPS = [
  { id: 'target', label: 'Select Target' },
  { id: 'review', label: 'Review Suggestions' },
];

interface SuggestionItem {
  id: string;
  section: string;
  original: string;
  tailored: string;
  rationale: string;
  accepted: boolean;
}

function JobTailoringContent() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const { user } = useAuth() as { user: UserMeRead | null };
  const { toast } = useToast();
  const resumeId = typeof params?.resumeId === 'string' ? params.resumeId : '';
  const initialJob = searchParams?.get('job') || '';

  const resumeRes = useCareerResource(
    resumeId ? `resume:${resumeId}` : '',
    (signal) => api.resumes.get(resumeId, signal)
  );
  const jobsRes = useCareerResource('tailor-jobs', (signal) =>
    api.careers.jobs({ limit: 20 }, true, signal)
  );

  const [selectedJobId, setSelectedJobId] = useState(initialJob);
  const [jobDescription, setJobDescription] = useState('');
  const [step, setStep] = useState(1);
  const [suggestions, setSuggestions] = useState<SuggestionItem[]>([]);
  const [aiNotice, setAiNotice] = useState('');
  const [generating, setGenerating] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState('');

  const jobsList = useMemo(() => (jobsRes.data?.items || []) as MarketplaceJob[], [jobsRes.data]);
  useEffect(() => {
    if (!selectedJobId && jobsList.length > 0 && !jobDescription.trim()) {
      setSelectedJobId(jobsList[0].id);
    }
  }, [jobsList, selectedJobId, jobDescription]);

  const selectedJob = jobsList.find((j) => j.id === selectedJobId) || null;
  const resume = resumeRes.data;

  const handleGenerate = async () => {
    if (!resumeId) return;
    setGenerating(true);
    setError('');
    try {
      const run = await api.resumes.tailor(resumeId, {
        job_id: selectedJobId || null,
        job_description: jobDescription.trim() || null,
      });
      setSuggestions(
        (run.suggestions || []).map((s, idx) => ({
          id: `sug-${idx}`,
          section: s.section,
          original: s.original || '',
          tailored: s.tailored || '',
          rationale: s.rationale,
          accepted: idx === 0 && Boolean(s.tailored),
        }))
      );
      setAiNotice(run.ai_notice || '');
      setStep(2);
    } catch (err) {
      const msg = errorLabel(err);
      setError(msg);
      toast({ title: msg, variant: 'warn' });
    } finally {
      setGenerating(false);
    }
  };

  const toggleAccept = (id: string) => {
    setSuggestions((prev) =>
      prev.map((s) => (s.id === id ? { ...s, accepted: !s.accepted } : s))
    );
  };

  const normalizeText = (text: string) =>
    String(text || '').replace(/[\u2010-\u2015]/g, '-');

  const cleanBulletLines = (text: string) =>
    normalizeText(text)
      .split('\n')
      .map((line) => line.replace(/^[\s•\-*]+/, '').trim())
      .filter(Boolean);

  const handleFinishTailoring = async () => {
    if (!resumeId || !resume) return;
    setApplying(true);
    setError('');
    try {
      const accepted = suggestions.filter((s) => s.accepted && s.tailored);

      const acceptedSummary = accepted.find((s) => s.section === 'summary');
      const acceptedGenerals = accepted.filter((s) => s.section === 'general');
      if (acceptedSummary || acceptedGenerals.length > 0) {
        let nextSummary = acceptedSummary
          ? acceptedSummary.tailored.trim()
          : (resume.summary || '').trim();
        for (const gen of acceptedGenerals) {
          const addition = gen.tailored.trim();
          if (addition && !nextSummary.includes(addition)) {
            nextSummary = nextSummary ? `${nextSummary}\n\n${addition}` : addition;
          }
        }
        if (nextSummary) {
          await api.resumes.update(resumeId, { summary: nextSummary });
        }
      }

      const acceptedExps = accepted.filter((s) => s.section === 'experience');
      if (acceptedExps.length > 0) {
        const updatedExps = (resume.experiences || []).map((exp) => ({
          role_title: exp.role_title || '',
          company: exp.company || '',
          period_label: exp.period_label || null,
          bullets: [...(exp.bullets || [])],
        }));

        if (updatedExps.length === 0) {
          updatedExps.push({
            role_title: resume.target_role || 'Relevant Experience',
            company: 'Experience Highlights',
            period_label: null,
            bullets: [],
          });
        }

        for (const sug of acceptedExps) {
          const origNorm = normalizeText(sug.original || '').trim().toLowerCase();
          const newBullets = cleanBulletLines(sug.tailored);
          if (newBullets.length === 0) continue;

          let matched = false;
          if (origNorm) {
            for (const exp of updatedExps) {
              const bIdx = exp.bullets.findIndex((b) => {
                const bNorm = normalizeText(b).trim().toLowerCase();
                return bNorm === origNorm || bNorm.includes(origNorm) || origNorm.includes(bNorm);
              });
              if (bIdx !== -1) {
                exp.bullets.splice(bIdx, 1, ...newBullets);
                exp.bullets = exp.bullets.slice(0, 15);
                matched = true;
                break;
              }
            }
          }

          if (!matched) {
            const roleExp =
              updatedExps.find(
                (exp) =>
                  origNorm &&
                  (origNorm.includes(exp.role_title.toLowerCase()) ||
                    origNorm.includes(exp.company.toLowerCase()))
              ) || updatedExps[0];
            for (const nb of newBullets) {
              if (roleExp.bullets.length < 15 && !roleExp.bullets.includes(nb)) {
                roleExp.bullets.push(nb);
              }
            }
          }
        }

        await api.resumes.replaceExperiences(resumeId, { items: updatedExps });
      }

      const acceptedSkills = accepted.filter((s) => s.section === 'skills');
      if (acceptedSkills.length > 0) {
        const existingSkills = resume.skills || [];
        const existingIds = existingSkills.map((s) => s.id);
        const existingByName = new Map(
          existingSkills.map((s) => [normalizeText(s.name).toLowerCase(), s.id])
        );

        const candidateNames = acceptedSkills
          .flatMap((s) =>
            normalizeText(s.tailored)
              .split(/[,;\n•|]+/)
              .map((n) =>
                n
                  .replace(/^[\s\-*]+/, '')
                  .replace(/\s*\([^)]*\)\s*/g, ' ')
                  .trim()
              )
              .filter((n) => n.length > 0 && n.length <= 60)
          )
          .slice(0, 25);

        const orderedIds: string[] = [];
        const seen = new Set<string>();
        for (const name of candidateNames) {
          const localId = existingByName.get(name.toLowerCase());
          if (localId) {
            if (!seen.has(localId)) {
              seen.add(localId);
              orderedIds.push(localId);
            }
            continue;
          }
          try {
            const matches = await api.skills.search({ q: name, limit: 5 });
            const exact = (matches || []).find(
              (m) => normalizeText(m.name).toLowerCase() === name.toLowerCase()
            );
            const pick = exact || (matches && matches.length === 1 ? matches[0] : null);
            if (pick && !seen.has(pick.id)) {
              seen.add(pick.id);
              orderedIds.push(pick.id);
            }
          } catch {
            // ignore individual skill lookup errors
          }
        }

        for (const id of existingIds) {
          if (!seen.has(id)) {
            seen.add(id);
            orderedIds.push(id);
          }
        }

        const changed =
          orderedIds.length !== existingIds.length ||
          orderedIds.some((id, idx) => id !== existingIds[idx]);
        if (changed && orderedIds.length > 0) {
          await api.resumes.replaceSkills(resumeId, { skill_ids: orderedIds });
        }
      }

      toast({ title: 'Tailoring changes applied.' });
      router.push(`/jobseeker/resumes/${resumeId}`);
      router.refresh();
    } catch (err) {
      const msg = errorLabel(err);
      setError(msg);
      toast({ title: msg, variant: 'warn' });
      setApplying(false);
    }
  };

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      {resumeRes.loading ? (
        <TailorSkeletonContent />
      ) : resumeRes.error ? (
        <div className="space-y-6" style={{ maxWidth: 1040, paddingBottom: 40 }}>
          <PageHeader
            title="AI Resume Tailoring"
            breadcrumbs={[
              { label: 'Resumes', href: '/jobseeker/resumes' },
              { label: 'Editor', href: `/jobseeker/resumes/${resumeId}` },
              { label: 'Tailor Resume' },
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
              { label: 'Tailor Resume' },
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
            title={`Tailoring: ${resume.title}`}
            subtitle={
              selectedJob
                ? `Optimizing impact statements for ${selectedJob.title} at ${selectedJob.company?.name || 'Company'}.`
                : 'Select a job posting or paste a job description to tailor your resume.'
            }
            breadcrumbs={[
              { label: 'Resumes', href: '/jobseeker/resumes' },
              { label: resume.title, href: `/jobseeker/resumes/${resume.id}` },
              { label: 'Tailor Resume' },
            ]}
            actions={<Badge variant="neutral">Step {step} of 2</Badge>}
          />

          <Card>
            <StageStepper
              steps={TAILOR_STEPS}
              currentIndex={step - 1}
              className="fm-stepper--light"
            />
          </Card>

          {error && (
            <Banner>
              <strong>Error:</strong> {error}
            </Banner>
          )}

          {step === 1 && (
            <Card>
              <div className="space-y-5">
                <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                  1. Select Job Posting or Paste Description
                </h2>

                {jobsList.length > 0 && (
                  <div className="fm-row" style={{ gap: 10 }}>
                    {jobsList.map((job) => {
                      const isSelected = selectedJobId === job.id;
                      return (
                        <button
                          key={job.id}
                          type="button"
                          aria-pressed={isSelected}
                          onClick={() => setSelectedJobId(isSelected ? '' : job.id)}
                          style={{
                            flex: '1 1 280px',
                            minWidth: 0,
                            textAlign: 'left',
                            borderRadius: 'var(--fm-r-sm)',
                            border: `1px solid ${isSelected ? 'var(--fm-green)' : 'var(--fm-border)'}`,
                            background: isSelected ? 'var(--fm-green-soft)' : 'var(--fm-bg)',
                            padding: 14,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'flex-start',
                            justifyContent: 'space-between',
                            gap: 10,
                          }}
                        >
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--fm-ink)', overflowWrap: 'anywhere' }}>
                              {job.title}
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                              {job.company?.name || 'Company'} · {job.location || job.work_mode}
                            </div>
                          </div>
                          {isSelected && <Icon name="done" size={16} />}
                        </button>
                      );
                    })}
                  </div>
                )}

                <div>
                  <label htmlFor="tailorJd" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                    Job Description (optional if a job is selected above)
                  </label>
                  <textarea
                    id="tailorJd"
                    rows={4}
                    value={jobDescription}
                    onChange={(e) => setJobDescription(e.target.value)}
                    placeholder="Paste target job description here..."
                    className="fm-textarea"
                  />
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <Button
                    variant="primary"
                    disabled={generating || (!selectedJobId && !jobDescription.trim())}
                    onClick={handleGenerate}
                  >
                    {generating ? 'Generating via AI...' : 'Generate Suggestions'}
                    <Icon name="next" size={16} />
                  </Button>
                </div>
              </div>
            </Card>
          )}

          {step === 2 && (
            <div className="space-y-4">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <div>
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                    2. Review Tailored Suggestions
                  </h2>
                  <p style={{ margin: '2px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                    Accept suggestions to update your resume draft with targeted wording.
                  </p>
                </div>
                <Button variant="ghost" className="fm-btn--sm" onClick={() => setStep(1)}>
                  Change Target Job
                </Button>
              </div>

              {aiNotice && (
                <Banner>
                  <span>{aiNotice}</span>
                </Banner>
              )}

              {suggestions.length === 0 ? (
                <Card>
                  <EmptyState
                    icon="readiness"
                    title="No suggestions returned"
                    description="No tailoring suggestions were returned for this job target."
                    actionLabel="Try another target"
                    onAction={() => setStep(1)}
                  />
                </Card>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  {suggestions.map((item) => (
                    <Card key={item.id}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 10 }}>
                        <Badge variant="neutral">Section: {item.section}</Badge>
                        {item.tailored && (
                          <Button
                            variant={item.accepted ? 'primary' : 'ghost'}
                            className="fm-btn--sm"
                            aria-pressed={item.accepted}
                            onClick={() => toggleAccept(item.id)}
                          >
                            {item.accepted && <Icon name="done" size={14} />}
                            {item.accepted ? 'Accepted' : 'Accept Suggestion'}
                          </Button>
                        )}
                      </div>

                      <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--fm-muted)' }}>{item.rationale}</p>

                      {(item.original || item.tailored) && (
                        <div className="fm-row" style={{ gap: 12 }}>
                          <div
                            style={{
                              flex: '1 1 260px',
                              minWidth: 0,
                              padding: 12,
                              borderRadius: 'var(--fm-r-sm)',
                              border: '1px solid var(--fm-border)',
                              background: 'var(--fm-bg)',
                              fontSize: 13,
                            }}
                          >
                            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--fm-muted)', marginBottom: 4 }}>
                              Current Wording
                            </div>
                            <p style={{ margin: 0, color: 'var(--fm-ink)', overflowWrap: 'anywhere' }}>
                              {item.original || '—'}
                            </p>
                          </div>

                          <div
                            style={{
                              flex: '1 1 260px',
                              minWidth: 0,
                              padding: 12,
                              borderRadius: 'var(--fm-r-sm)',
                              border: '1px solid var(--fm-border)',
                              background: 'var(--fm-green-soft)',
                              fontSize: 13,
                            }}
                          >
                            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--fm-green-deep)', marginBottom: 4 }}>
                              AI Tailored Wording
                            </div>
                            <p style={{ margin: 0, color: 'var(--fm-ink)', fontWeight: 600, overflowWrap: 'anywhere' }}>
                              {item.tailored || '—'}
                            </p>
                          </div>
                        </div>
                      )}
                    </Card>
                  ))}
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: 8 }}>
                <Button variant="primary" onClick={handleFinishTailoring} disabled={applying}>
                  {applying ? 'Applying Changes...' : 'Save & Update Resume'}
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </AppShell>
  );
}

export default function JobTailoringPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><TailorSkeletonContent /></AppShell>}>
        <JobTailoringContent />
      </Suspense>
    </ToastProvider>
  );
}
