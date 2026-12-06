'use client';

import React, { Suspense, useEffect, useRef, useState } from 'react';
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
  Modal,
  PageHeader,
  SkeletonRow,
  StageStepper,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import {
  api,
  useCareerResource,
  jobView,
  errorLabel,
} from '@/components/career-data';
import { ApiError, type UserMeRead } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import {
  buildResumePdfFile,
  exportResumeAsDocx,
  exportResumeAsPdf,
} from '@/lib/resume-export';
import { ApplySkeletonContent } from './loading';

const APPLY_STEPS = [
  { id: 'resume', label: 'Resume' },
  { id: 'details', label: 'Details' },
  { id: 'preferences', label: 'Preferences' },
  { id: 'review', label: 'Review' },
];

interface StudioResumeItem {
  id: string;
  title: string;
  target_role?: string | null;
  is_default?: boolean;
  ats_score?: number | null;
}

interface PersonalFileItem {
  id: string;
  file_name: string;
  upload_status: string;
  scan_status: string;
}

type SelectedResumeState =
  | null
  | { type: 'studio'; resume: StudioResumeItem }
  | { type: 'file'; file: PersonalFileItem };

async function uploadAndPollResumeFile(
  file: File,
  onStatus?: (msg: string) => void
): Promise<PersonalFileItem | null> {
  let saved = await api.files.uploadPersonal('resume', file);
  for (let attempt = 0; attempt < 20 && saved.upload_status !== 'ready'; attempt++) {
    onStatus?.('Uploaded. Validating and scanning…');
    await new Promise((resolve) => setTimeout(resolve, 1000));
    saved = await api.files.get(saved.id);
    if (
      saved.upload_status === 'rejected' ||
      saved.upload_status === 'expired' ||
      saved.scan_status === 'infected'
    ) {
      throw new Error(
        'The resume failed validation or security scan. Please choose a different file.'
      );
    }
    if (saved.scan_status === 'failed') {
      throw new Error('Security scanning is temporarily unavailable. Please retry later.');
    }
  }
  return saved.upload_status === 'ready' && saved.scan_status === 'clean'
    ? (saved as PersonalFileItem)
    : null;
}

function JobApplyContent() {
  const params = useParams();
  const { user } = useAuth() as { user: UserMeRead | null };
  const { toast } = useToast();
  const rawId = String(params?.jobId || '');

  const resource = useCareerResource(`apply:${rawId}`, async (signal) => {
    const [job, context] = await Promise.all([
      api.careers.job(rawId, true, signal),
      api.careers.context(rawId, signal),
    ]);
    return { job, context };
  });

  const job = resource.data ? jobView(resource.data.job) : null;
  const context = resource.data?.context;
  const [step, setStep] = useState(1);
  const [fileOffset, setFileOffset] = useState(0);

  const files = useCareerResource(`personal-resumes:${fileOffset}`, (signal) =>
    api.files.listPersonal({ kind: 'resume', limit: 20, offset: fileOffset }, signal)
  );
  const studioResumes = useCareerResource('apply-studio-resumes', (signal) =>
    api.resumes.list({ sort: 'updated_at', order: 'desc', limit: 50 }, signal)
  );

  const [selectedResume, setSelectedResume] = useState<SelectedResumeState>(null);
  const [saveToResumes, setSaveToResumes] = useState(true);
  const [previewResume, setPreviewResume] = useState<Record<string, unknown> | null>(null);
  const [previewBusyId, setPreviewBusyId] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);

  const [formData, setFormData] = useState({
    fullName: '',
    email: '',
    phone: '',
    portfolio: '',
    linkedin: '',
    github: '',
    salaryExpectation: '',
    currency: 'INR',
    coverNote: '',
  });
  const [answers, setAnswers] = useState<Record<string, string | boolean>>({});
  const [accuracy, setAccuracy] = useState(false);
  const [consent, setConsent] = useState(false);
  const [submitted, setSubmitted] = useState<{ id?: string } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadMessage, setUploadMessage] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState('');
  const locked = useRef(false);

  useEffect(() => {
    if (context) {
      setFormData((v) => ({
        ...v,
        fullName: context.contact.name,
        email: context.contact.email,
        phone: context.contact.phone || '',
        portfolio: context.contact.portfolio_url || '',
        linkedin: context.contact.linkedin_url || '',
        github: context.contact.github_url || '',
      }));
    }
  }, [context]);

  const handleInputChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>
  ) => setFormData((v) => ({ ...v, [e.target.name]: e.target.value }));

  const fieldError = (key: string) =>
    errors[key] ? (
      <p
        id={`error-${key}`}
        role="alert"
        style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-amber-ink)', fontWeight: 500 }}
      >
        {errors[key]}
      </p>
    ) : null;

  const handleNext = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    setStep((v) => Math.min(4, v + 1));
  };

  const handleBack = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    setStep((v) => Math.max(1, v - 1));
  };

  const upload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || uploading) return;
    setUploading(true);
    setUploadMessage('Uploading resume to private storage…');
    try {
      const saved = await uploadAndPollResumeFile(file, setUploadMessage);
      if (saved) {
        setSelectedResume({ type: 'file', file: saved });
        if (saveToResumes) {
          const cleanTitle =
            file.name.replace(/\.[^/.]+$/, '').trim().slice(0, 120) || 'Uploaded Resume';
          await api.resumes.create({
            title: cleanTitle,
            target_role: job?.title ? String(job.title).slice(0, 120) : null,
            summary: `Uploaded resume file: ${file.name}`,
          });
          studioResumes.reload();
          setUploadMessage('Resume uploaded, saved to My Resumes, and selected.');
        } else {
          setUploadMessage('Resume uploaded and selected for this application only.');
        }
        toast({ title: 'Resume uploaded and ready.' });
      } else {
        setUploadMessage(
          'Upload received. Still processing; refresh the list shortly to select it.'
        );
      }
      files.reload();
    } catch (error) {
      const msg = errorLabel(error);
      setUploadMessage(msg);
      toast({ title: msg, variant: 'warn' });
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const contactSnapshot = {
    display_name: formData.fullName,
    email: formData.email,
    phone: formData.phone,
    linkedin_url: formData.linkedin,
    github_url: formData.github,
  };

  const handlePreviewStudioResume = async (resumeId: string) => {
    setPreviewBusyId(resumeId);
    setUploadMessage('');
    try {
      const full = await api.resumes.get(resumeId);
      setPreviewResume(full as unknown as Record<string, unknown>);
    } catch (err) {
      setUploadMessage(errorLabel(err));
    } finally {
      setPreviewBusyId(null);
    }
  };

  const handlePreviewFile = async (fileId: string) => {
    setPreviewBusyId(fileId);
    setUploadMessage('');
    try {
      const link = await api.files.download(fileId);
      window.open(link.url, '_blank', 'noopener,noreferrer');
    } catch (err) {
      setUploadMessage(errorLabel(err));
    } finally {
      setPreviewBusyId(null);
    }
  };

  const handleSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (step !== 4 || locked.current || !context?.can_apply) return;
    locked.current = true;
    setIsSubmitting(true);
    setErrors({});
    setSubmitError('');
    try {
      let resumeFileId: string | null = null;
      if (selectedResume?.type === 'file') {
        resumeFileId = selectedResume.file.id;
      } else if (selectedResume?.type === 'studio') {
        const full = await api.resumes.get(selectedResume.resume.id);
        const pdfFile = buildResumePdfFile(full, contactSnapshot as never);
        const uploaded = await uploadAndPollResumeFile(pdfFile);
        if (!uploaded) {
          throw new Error('Could not prepare your selected resume for submission. Please try again.');
        }
        resumeFileId = uploaded.id;
      }

      const result = await api.careers.submit(rawId, {
        contact: {
          name: formData.fullName,
          email: formData.email,
          phone: formData.phone || null,
          portfolio_url: formData.portfolio || null,
          linkedin_url: formData.linkedin || null,
          github_url: formData.github || null,
        },
        resume_file_id: resumeFileId,
        cover_note: formData.coverNote || null,
        salary_expectation: formData.salaryExpectation || null,
        currency: formData.currency,
        screening_answers: Object.entries(answers)
          .filter(([, v]) => v !== '')
          .map(([key, value]) => ({
            key: key as 'notice_period' | 'remote_comfort' | 'relevant_experience' | 'work_authorization',
            value,
          })),
        accuracy_confirmed: accuracy,
        consent_share: consent,
      });
      setSubmitted(result as { id?: string });
      toast({ title: 'Application submitted!' });
    } catch (error) {
      setSubmitError(errorLabel(error));
      const mapped: Record<string, string> = {};
      if (error instanceof ApiError && Array.isArray(error.details)) {
        for (const detail of error.details as Array<{ loc?: unknown[]; msg?: string }>) {
          const path = (detail.loc || []).filter((v) => v !== 'body').join('.');
          if (detail.msg) mapped[path] = detail.msg;
        }
      }
      setErrors(mapped);
      const keys = Object.keys(mapped);
      if (keys.some((k) => k === 'resume_file_id')) setStep(1);
      else if (
        keys.some(
          (k) =>
            k.startsWith('contact') ||
            k.startsWith('cover_note') ||
            k.startsWith('screening_answers')
        )
      ) {
        setStep(2);
      } else if (
        keys.some((k) => k.startsWith('salary_expectation') || k === 'currency')
      ) {
        setStep(3);
      }
    } finally {
      locked.current = false;
      setIsSubmitting(false);
    }
  };

  const studioItems = (studioResumes.data?.items || []) as StudioResumeItem[];
  const fileItems = (files.data?.items || []) as PersonalFileItem[];
  const filesPage = files.data;

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      {resource.loading ? (
        <ApplySkeletonContent />
      ) : resource.error ? (
        <div className="space-y-6" style={{ maxWidth: 880 }}>
          <PageHeader
            title="Job Application"
            breadcrumbs={[
              { label: 'Jobs', href: '/jobseeker/jobs' },
              { label: 'Apply' },
            ]}
          />
          <Banner
            action={
              <Button variant="ghost" className="fm-btn--sm" onClick={resource.reload}>
                Retry
              </Button>
            }
          >
            <strong>Could not load application form:</strong> {errorLabel(resource.error)}
          </Banner>
        </div>
      ) : !job || !context ? (
        <div className="space-y-6" style={{ maxWidth: 880 }}>
          <PageHeader
            title="Job Application"
            breadcrumbs={[
              { label: 'Jobs', href: '/jobseeker/jobs' },
              { label: 'Apply' },
            ]}
          />
          <Card>
            <EmptyState
              icon="search"
              title="Role unavailable"
              description="This job posting could not be found or is no longer accepting applications."
              actionLabel="Browse open roles"
              actionHref="/jobseeker/jobs"
            />
          </Card>
        </div>
      ) : !context.can_apply && !submitted ? (
        <div className="space-y-6" style={{ maxWidth: 880 }}>
          <PageHeader
            title={`Applying to ${job.title}`}
            subtitle={`at ${job.company?.name || 'Company'}`}
            breadcrumbs={[
              { label: 'Jobs', href: '/jobseeker/jobs' },
              { label: job.title, href: `/jobseeker/jobs/${job.id}` },
              { label: 'Apply' },
            ]}
          />
          <Card>
            <EmptyState
              icon="info"
              title="Cannot apply right now"
              description={context.ineligible_reason || 'You are not eligible to apply to this role.'}
              actionLabel={context.existing_application_id ? 'View application' : 'Back to job'}
              actionHref={
                context.existing_application_id
                  ? `/jobseeker/applications/${context.existing_application_id}`
                  : `/jobseeker/jobs/${job.id}`
              }
            />
          </Card>
        </div>
      ) : (
        <div className="space-y-6" style={{ maxWidth: 880, paddingBottom: 48 }}>
          <PageHeader
            title={`Applying to ${job.title}`}
            subtitle={`at ${job.company?.name || 'Company'} · ${job.loc} · ${job.salary}`}
            breadcrumbs={[
              { label: 'Jobs', href: '/jobseeker/jobs' },
              { label: job.title, href: `/jobseeker/jobs/${job.id}` },
              { label: 'Apply' },
            ]}
            actions={
              !submitted ? (
                <Badge variant="neutral">Step {step} of 4</Badge>
              ) : undefined
            }
          />

          {/* Stepper */}
          <Card>
            <StageStepper
              steps={APPLY_STEPS}
              currentIndex={submitted ? APPLY_STEPS.length : step - 1}
              className="fm-stepper--light"
            />
          </Card>

          {submitted ? (
            <Card variant="hero">
              <div style={{ textAlign: 'center', padding: '16px 8px' }}>
                <span
                  aria-hidden="true"
                  style={{
                    width: 56,
                    height: 56,
                    borderRadius: '50%',
                    background: 'var(--fm-surface)',
                    color: 'var(--fm-green)',
                    display: 'inline-grid',
                    placeItems: 'center',
                    marginBottom: 14,
                  }}
                >
                  <Icon name="done" size={28} />
                </span>
                <h2 className="fm-display" style={{ margin: 0, fontSize: 22, fontWeight: 700 }}>
                  Application Submitted Successfully!
                </h2>
                <p style={{ margin: '10px auto 0', maxWidth: 480, fontSize: 14, lineHeight: 1.55 }}>
                  Your contact details, profile snapshot, selected materials, and answers have been shared with{' '}
                  {job.company?.name || 'the hiring team'}.
                </p>
                <div style={{ marginTop: 20, display: 'flex', flexWrap: 'wrap', justifyContent: 'center', gap: 10 }}>
                  <Link
                    href={`/jobseeker/applications/${submitted?.id}`}
                    className="fm-btn fm-btn--primary"
                    style={{ color: '#fff' }}
                  >
                    Track in Applications
                    <Icon name="next" size={16} />
                  </Link>
                  <Link
                    href="/jobseeker/jobs"
                    className="fm-btn fm-btn--light"
                    style={{ color: 'var(--fm-green-deep)' }}
                  >
                    <Icon name="search" size={16} />
                    Search More Jobs
                  </Link>
                </div>
              </div>
            </Card>
          ) : (
            <form onSubmit={handleSubmit} noValidate className="space-y-6">
              {submitError && (
                <Banner>
                  <strong>Submission error:</strong> {submitError}
                </Banner>
              )}

              {/* Step 1: Resume */}
              {step === 1 && (
                <Card>
                  <div className="space-y-5">
                    <div>
                      <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                        1. Select Your Application Resume
                      </h2>
                      <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                        Choose an existing resume from My Resumes, pick an uploaded file, or upload a new one.
                      </p>
                    </div>

                    <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14, cursor: 'pointer' }}>
                      <input
                        type="radio"
                        name="resume"
                        checked={!selectedResume}
                        onChange={() => setSelectedResume(null)}
                      />
                      <span>Apply without a resume</span>
                    </label>

                    {selectedResume && (
                      <div
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 10,
                          borderRadius: 'var(--fm-r-sm)',
                          border: '1px solid var(--fm-border)',
                          background: 'var(--fm-green-soft)',
                          padding: '10px 14px',
                          fontSize: 13,
                        }}
                      >
                        <span>
                          Selected:{' '}
                          <strong>
                            {selectedResume.type === 'studio'
                              ? selectedResume.resume.title
                              : selectedResume.file.file_name}
                          </strong>
                        </span>
                        <Button
                          variant="ghost"
                          className="fm-btn--sm"
                          disabled={
                            previewBusyId ===
                            (selectedResume.type === 'studio'
                              ? selectedResume.resume.id
                              : selectedResume.file.id)
                          }
                          onClick={() =>
                            selectedResume.type === 'studio'
                              ? handlePreviewStudioResume(selectedResume.resume.id)
                              : handlePreviewFile(selectedResume.file.id)
                          }
                        >
                          <Icon name="openElsewhere" size={14} />
                          Preview
                        </Button>
                      </div>
                    )}

                    {/* Saved Resumes */}
                    <div style={{ borderTop: '1px solid var(--fm-border)', paddingTop: 16 }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 10 }}>
                        <h3 style={{ margin: 0, fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fm-muted)' }}>
                          Saved Resumes (My Resumes)
                        </h3>
                        <Link href="/jobseeker/resumes" className="fm-btn fm-btn--ghost fm-btn--sm">
                          Open Resume Studio
                          <Icon name="next" size={14} />
                        </Link>
                      </div>

                      {studioResumes.loading ? (
                        <div className="space-y-2">
                          <SkeletonRow />
                          <SkeletonRow />
                        </div>
                      ) : studioResumes.error ? (
                        <Banner
                          action={
                            <Button variant="ghost" className="fm-btn--sm" onClick={studioResumes.reload}>
                              Retry
                            </Button>
                          }
                        >
                          {errorLabel(studioResumes.error)}
                        </Banner>
                      ) : studioItems.length === 0 ? (
                        <EmptyState
                          icon="documents"
                          title="No saved resumes yet"
                          description="Create a resume in Resume Studio or upload a PDF/DOCX below."
                          actionLabel="Open Resume Studio"
                          actionHref="/jobseeker/resumes"
                        />
                      ) : (
                        <div className="fm-row" style={{ gap: 10 }}>
                          {studioItems.map((res) => {
                            const isSelected =
                              selectedResume?.type === 'studio' && selectedResume.resume.id === res.id;
                            return (
                              <div
                                key={res.id}
                                style={{
                                  flex: '1 1 260px',
                                  minWidth: 0,
                                  display: 'flex',
                                  alignItems: 'flex-start',
                                  justifyContent: 'space-between',
                                  gap: 8,
                                  borderRadius: 'var(--fm-r-sm)',
                                  border: `1px solid ${isSelected ? 'var(--fm-green)' : 'var(--fm-border)'}`,
                                  background: isSelected ? 'var(--fm-bg)' : 'var(--fm-surface)',
                                  padding: 12,
                                }}
                              >
                                <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, cursor: 'pointer', flex: 1, minWidth: 0 }}>
                                  <input
                                    type="radio"
                                    name="resume"
                                    checked={isSelected}
                                    onChange={() => setSelectedResume({ type: 'studio', resume: res })}
                                    style={{ marginTop: 3 }}
                                  />
                                  <div style={{ minWidth: 0 }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 13, fontWeight: 600, color: 'var(--fm-ink)' }}>
                                      <Icon name="documents" size={14} />
                                      <span className="truncate">{res.title}</span>
                                    </div>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 6 }}>
                                      {res.target_role && (
                                        <span style={{ fontSize: 11, color: 'var(--fm-muted)' }}>{res.target_role}</span>
                                      )}
                                      {res.is_default && <Badge variant="warn">Primary</Badge>}
                                      {res.ats_score != null && <Badge variant="soft">ATS {res.ats_score}%</Badge>}
                                    </div>
                                  </div>
                                </label>
                                <Button
                                  variant="ghost"
                                  className="fm-btn--sm"
                                  disabled={previewBusyId === res.id}
                                  onClick={() => handlePreviewStudioResume(res.id)}
                                >
                                  Preview
                                </Button>
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Uploaded Resume Files */}
                    <div style={{ borderTop: '1px solid var(--fm-border)', paddingTop: 16 }}>
                      <h3 style={{ margin: '0 0 10px', fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fm-muted)' }}>
                        Uploaded Resume Files
                      </h3>
                      {files.loading ? (
                        <SkeletonRow />
                      ) : files.error ? (
                        <Banner
                          action={
                            <Button variant="ghost" className="fm-btn--sm" onClick={files.reload}>
                              Retry
                            </Button>
                          }
                        >
                          {errorLabel(files.error)}
                        </Banner>
                      ) : fileItems.length === 0 ? (
                        <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                          No uploaded resume files yet.
                        </p>
                      ) : (
                        <div className="fm-row" style={{ gap: 10 }}>
                          {fileItems.map((file) => {
                            const readyClean =
                              file.upload_status === 'ready' && file.scan_status === 'clean';
                            const isSelected =
                              selectedResume?.type === 'file' && selectedResume.file.id === file.id;
                            return (
                              <div
                                key={file.id}
                                style={{
                                  flex: '1 1 260px',
                                  minWidth: 0,
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: 8,
                                  borderRadius: 'var(--fm-r-sm)',
                                  border: `1px solid ${isSelected ? 'var(--fm-green)' : 'var(--fm-border)'}`,
                                  background: isSelected ? 'var(--fm-bg)' : 'var(--fm-surface)',
                                  padding: 12,
                                  fontSize: 13,
                                }}
                              >
                                <label style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 0, cursor: readyClean ? 'pointer' : 'not-allowed' }}>
                                  <input
                                    type="radio"
                                    name="resume"
                                    checked={isSelected}
                                    disabled={!readyClean}
                                    onChange={() => setSelectedResume({ type: 'file', file })}
                                  />
                                  <span className="truncate">
                                    {file.file_name} · {file.upload_status} / {file.scan_status}
                                  </span>
                                </label>
                                {readyClean && (
                                  <Button
                                    variant="ghost"
                                    className="fm-btn--sm"
                                    disabled={previewBusyId === file.id}
                                    onClick={() => handlePreviewFile(file.id)}
                                  >
                                    Preview
                                  </Button>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {filesPage && filesPage.total > filesPage.limit && (
                        <nav
                          aria-label="Uploaded resumes pagination"
                          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 12, fontSize: 12, color: 'var(--fm-muted)' }}
                        >
                          <Button
                            variant="ghost"
                            className="fm-btn--sm"
                            disabled={!filesPage.offset}
                            onClick={() => setFileOffset(Math.max(0, filesPage.offset - filesPage.limit))}
                          >
                            Previous
                          </Button>
                          <span>
                            {filesPage.offset + 1}–{Math.min(filesPage.offset + filesPage.limit, filesPage.total)} of{' '}
                            {filesPage.total}
                          </span>
                          <Button
                            variant="ghost"
                            className="fm-btn--sm"
                            disabled={filesPage.offset + filesPage.limit >= filesPage.total}
                            onClick={() => setFileOffset(filesPage.offset + filesPage.limit)}
                          >
                            Next
                          </Button>
                        </nav>
                      )}
                    </div>

                    {/* Upload New Resume */}
                    <div
                      style={{
                        borderRadius: 'var(--fm-r-sm)',
                        border: '1px dashed var(--fm-border)',
                        background: 'var(--fm-bg)',
                        padding: 16,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 12,
                      }}
                    >
                      <label style={{ fontSize: 13, fontWeight: 600, color: 'var(--fm-ink)' }}>
                        {uploading ? 'Uploading…' : 'Upload a personal resume (PDF/DOCX, up to 10 MiB)'}
                        <input
                          aria-label="Upload personal resume"
                          type="file"
                          accept=".pdf,.docx"
                          disabled={uploading}
                          onChange={upload}
                          style={{ display: 'block', marginTop: 8, fontSize: 12 }}
                        />
                      </label>
                      <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--fm-ink)', cursor: 'pointer' }}>
                        <input
                          type="checkbox"
                          checked={saveToResumes}
                          onChange={(e) => setSaveToResumes(e.target.checked)}
                        />
                        <span>
                          <strong>Save to My Resumes</strong> (store in Resume Studio so you can reuse and preview it on /jobseeker/resumes)
                        </span>
                      </label>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
                        <Button
                          variant="ghost"
                          className="fm-btn--sm"
                          onClick={() => {
                            files.reload();
                            studioResumes.reload();
                          }}
                        >
                          <Icon name="upload" size={14} />
                          Refresh resume list
                        </Button>
                        {uploadMessage && (
                          <p role="status" style={{ margin: 0, fontSize: 12, color: 'var(--fm-ink)' }}>
                            {uploadMessage}
                          </p>
                        )}
                      </div>
                    </div>
                    {fieldError('resume_file_id')}
                  </div>
                </Card>
              )}

              {/* Step 2: Contact & Screening Details */}
              {step === 2 && (
                <Card>
                  <div className="space-y-5">
                    <div>
                      <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                        2. Contact Information & Screening Questions
                      </h2>
                      <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                        Information shared directly with the hiring team upon submission.
                      </p>
                    </div>

                    <div className="fm-row">
                      <div style={{ flex: '1 1 260px' }}>
                        <label htmlFor="fullName" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                          Full Legal Name
                        </label>
                        <input
                          id="fullName"
                          name="fullName"
                          type="text"
                          aria-invalid={Boolean(errors['contact.name'])}
                          aria-describedby="error-contact.name"
                          value={formData.fullName}
                          onChange={handleInputChange}
                          className="fm-input"
                        />
                        {fieldError('contact.name')}
                      </div>

                      <div style={{ flex: '1 1 260px' }}>
                        <label htmlFor="email" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                          Email Address
                        </label>
                        <input
                          id="email"
                          name="email"
                          type="email"
                          aria-invalid={Boolean(errors['contact.email'])}
                          aria-describedby="error-contact.email"
                          value={formData.email}
                          onChange={handleInputChange}
                          className="fm-input"
                        />
                        {fieldError('contact.email')}
                      </div>

                      <div style={{ flex: '1 1 260px' }}>
                        <label htmlFor="phone" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                          Phone Number
                        </label>
                        <input
                          id="phone"
                          name="phone"
                          type="tel"
                          aria-invalid={Boolean(errors['contact.phone'])}
                          aria-describedby="error-contact.phone"
                          value={formData.phone}
                          onChange={handleInputChange}
                          className="fm-input"
                        />
                        {fieldError('contact.phone')}
                      </div>

                      <div style={{ flex: '1 1 260px' }}>
                        <label htmlFor="portfolio" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                          Portfolio URL (HTTPS)
                        </label>
                        <input
                          id="portfolio"
                          name="portfolio"
                          type="url"
                          aria-invalid={Boolean(errors['contact.portfolio_url'])}
                          aria-describedby="error-contact.portfolio_url"
                          value={formData.portfolio}
                          onChange={handleInputChange}
                          className="fm-input"
                        />
                        {fieldError('contact.portfolio_url')}
                      </div>

                      {(['linkedin', 'github'] as const).map((name) => (
                        <div key={name} style={{ flex: '1 1 260px' }}>
                          <label htmlFor={name} style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                            {name === 'linkedin' ? 'LinkedIn' : 'GitHub'} URL (HTTPS)
                          </label>
                          <input
                            id={name}
                            name={name}
                            value={formData[name]}
                            onChange={handleInputChange}
                            aria-invalid={Boolean(errors[`contact.${name}_url`])}
                            className="fm-input"
                          />
                          {fieldError(`contact.${name}_url`)}
                        </div>
                      ))}
                    </div>

                    <div style={{ borderTop: '1px solid var(--fm-border)', paddingTop: 16 }} className="space-y-4">
                      <h3 style={{ margin: 0, fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fm-muted)' }}>
                        Cover Note & Screening Questions
                      </h3>

                      <div>
                        <label htmlFor="coverNote" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                          Why do you want to join {job.company?.name || 'this company'}?
                        </label>
                        <textarea
                          id="coverNote"
                          aria-invalid={Boolean(errors.cover_note)}
                          aria-describedby="error-cover_note"
                          name="coverNote"
                          rows={3}
                          maxLength={1000}
                          value={formData.coverNote}
                          onChange={handleInputChange}
                          className="fm-textarea"
                        />
                        {fieldError('cover_note')}
                      </div>

                      {context.questions.map((q) => (
                        <div key={q.key}>
                          <label htmlFor={q.key} style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-ink)', marginBottom: 4 }}>
                            {q.prompt} {q.required ? '(required)' : '(optional)'}
                          </label>
                          {q.type === 'text' ? (
                            <textarea
                              id={q.key}
                              maxLength={1000}
                              value={typeof answers[q.key] === 'string' ? (answers[q.key] as string) : ''}
                              onChange={(e) =>
                                setAnswers((v) => ({ ...v, [q.key]: e.target.value }))
                              }
                              className="fm-textarea"
                            />
                          ) : (
                            <select
                              id={q.key}
                              value={
                                typeof answers[q.key] === 'boolean'
                                  ? String(answers[q.key])
                                  : ((answers[q.key] as string) ?? '')
                              }
                              onChange={(e) =>
                                setAnswers((v) => ({
                                  ...v,
                                  [q.key]:
                                    q.type === 'boolean' && e.target.value
                                      ? e.target.value === 'true'
                                      : e.target.value,
                                }))
                              }
                              className="fm-select"
                            >
                              <option value="">Choose an answer</option>
                              {q.type === 'boolean' ? (
                                <>
                                  <option value="true">Yes</option>
                                  <option value="false">No</option>
                                </>
                              ) : (
                                q.options.map((option: string) => (
                                  <option key={option} value={option}>
                                    {option.replaceAll('_', ' ')}
                                  </option>
                                ))
                              )}
                            </select>
                          )}
                        </div>
                      ))}

                      {Object.keys(errors)
                        .filter((k) => k.startsWith('screening_answers'))
                        .map((k) => (
                          <React.Fragment key={k}>{fieldError(k)}</React.Fragment>
                        ))}
                    </div>
                  </div>
                </Card>
              )}

              {/* Step 3: Compensation & Availability */}
              {step === 3 && (
                <Card>
                  <div className="space-y-5">
                    <div>
                      <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                        3. Compensation & Availability
                      </h2>
                      <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                        Align expectations early to streamline the founder review process.
                      </p>
                    </div>

                    <div className="fm-row">
                      <div style={{ flex: '1 1 260px' }}>
                        <label htmlFor="salaryExpectation" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                          Annual Salary Expectation (CTC)
                        </label>
                        <input
                          id="salaryExpectation"
                          aria-invalid={Boolean(errors.salary_expectation)}
                          aria-describedby="error-salary_expectation"
                          name="salaryExpectation"
                          type="text"
                          value={formData.salaryExpectation}
                          onChange={handleInputChange}
                          className="fm-input"
                        />
                        {fieldError('salary_expectation')}
                        <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                          Optional annual expectation, in full currency units (for example 1800000.50).
                        </p>
                      </div>

                      <div style={{ flex: '1 1 200px' }}>
                        <label htmlFor="currency" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                          Currency (ISO code)
                        </label>
                        <input
                          id="currency"
                          aria-invalid={Boolean(errors.currency)}
                          aria-describedby="error-currency"
                          name="currency"
                          maxLength={3}
                          value={formData.currency}
                          onChange={handleInputChange}
                          className="fm-input"
                        />
                        {fieldError('currency')}
                      </div>
                    </div>

                    <Banner>
                      <span>
                        <strong>Platform safety:</strong> Verified employers never request payment, deposits, or off-platform financial details during hiring.
                      </span>
                    </Banner>
                  </div>
                </Card>
              )}

              {/* Step 4: Final Review */}
              {step === 4 && (
                <Card>
                  <div className="space-y-5">
                    <div>
                      <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                        4. Review Your Application
                      </h2>
                      <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                        Verify all information before final submission.
                      </p>
                    </div>

                    <div
                      style={{
                        borderRadius: 'var(--fm-r-sm)',
                        border: '1px solid var(--fm-border)',
                        background: 'var(--fm-bg)',
                        padding: 16,
                        fontSize: 13,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 10,
                      }}
                    >
                      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, borderBottom: '1px solid var(--fm-border)', paddingBottom: 8 }}>
                        <span style={{ color: 'var(--fm-muted)', flexShrink: 0 }}>Role & Company</span>
                        <strong style={{ color: 'var(--fm-ink)', minWidth: 0, textAlign: 'right', overflowWrap: 'anywhere' }}>
                          {job.title} at {job.company?.name || 'Company'}
                        </strong>
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, borderBottom: '1px solid var(--fm-border)', paddingBottom: 8 }}>
                        <span style={{ color: 'var(--fm-muted)', flexShrink: 0 }}>Selected Resume</span>
                        <strong style={{ color: 'var(--fm-ink)', minWidth: 0, textAlign: 'right', overflowWrap: 'anywhere' }}>
                          {selectedResume
                            ? selectedResume.type === 'studio'
                              ? selectedResume.resume.title
                              : selectedResume.file.file_name
                            : 'No resume attached'}
                        </strong>
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, borderBottom: '1px solid var(--fm-border)', paddingBottom: 8 }}>
                        <span style={{ color: 'var(--fm-muted)', flexShrink: 0 }}>Applicant</span>
                        <span style={{ color: 'var(--fm-ink)', minWidth: 0, textAlign: 'right', overflowWrap: 'anywhere' }}>
                          {formData.fullName} ({formData.email})
                        </span>
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, borderBottom: '1px solid var(--fm-border)', paddingBottom: 8 }}>
                        <span style={{ color: 'var(--fm-muted)', flexShrink: 0 }}>Expected CTC</span>
                        <span style={{ color: 'var(--fm-ink)', minWidth: 0, textAlign: 'right', overflowWrap: 'anywhere' }}>
                          {formData.salaryExpectation
                            ? `${formData.currency} ${formData.salaryExpectation}`
                            : 'Not provided'}
                        </span>
                      </div>
                      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 }}>
                        <span style={{ color: 'var(--fm-muted)', flexShrink: 0 }}>Availability</span>
                        <span style={{ color: 'var(--fm-ink)', minWidth: 0, textAlign: 'right', overflowWrap: 'anywhere' }}>
                          {context.questions.find((q) => q.key === 'notice_period')
                            ? String(answers.notice_period || 'Not answered')
                            : 'Not requested'}
                        </span>
                      </div>
                    </div>

                    <dl className="space-y-2" style={{ fontSize: 13, margin: 0 }}>
                      <dt style={{ fontWeight: 600, color: 'var(--fm-muted)' }}>Contact links and phone</dt>
                      <dd style={{ margin: '0 0 8px', color: 'var(--fm-ink)', overflowWrap: 'anywhere' }}>
                        {[formData.phone, formData.portfolio, formData.linkedin, formData.github]
                          .filter(Boolean)
                          .join(' · ') || 'None provided'}
                      </dd>
                      <dt style={{ fontWeight: 600, color: 'var(--fm-muted)' }}>Cover note</dt>
                      <dd style={{ margin: '0 0 8px', color: 'var(--fm-ink)', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                        {formData.coverNote || 'Not provided'}
                      </dd>
                      {context.questions.map((q) => (
                        <React.Fragment key={q.key}>
                          <dt style={{ fontWeight: 600, color: 'var(--fm-muted)' }}>{q.prompt}</dt>
                          <dd style={{ margin: '0 0 8px', color: 'var(--fm-ink)', overflowWrap: 'anywhere' }}>
                            {typeof answers[q.key] === 'boolean'
                              ? answers[q.key]
                                ? 'Yes'
                                : 'No'
                              : String(answers[q.key] || 'Not answered')}
                          </dd>
                        </React.Fragment>
                      ))}
                    </dl>

                    <dl
                      className="space-y-2"
                      style={{
                        margin: 0,
                        borderRadius: 'var(--fm-r-sm)',
                        border: '1px solid var(--fm-border)',
                        padding: 16,
                        fontSize: 13,
                      }}
                    >
                      <dt style={{ fontWeight: 600, color: 'var(--fm-muted)' }}>Current profile headline</dt>
                      <dd style={{ margin: '0 0 8px', color: 'var(--fm-ink)' }}>
                        {context.profile.headline || 'Not provided'}
                      </dd>
                      <dt style={{ fontWeight: 600, color: 'var(--fm-muted)' }}>Summary</dt>
                      <dd style={{ margin: '0 0 8px', color: 'var(--fm-ink)', whiteSpace: 'pre-wrap' }}>
                        {context.profile.summary || 'Not provided'}
                      </dd>
                      <dt style={{ fontWeight: 600, color: 'var(--fm-muted)' }}>Experience / location</dt>
                      <dd style={{ margin: '0 0 8px', color: 'var(--fm-ink)' }}>
                        {context.profile.experience_years ?? 'Not provided'} years ·{' '}
                        {context.profile.current_location || 'Not provided'}
                      </dd>
                      <dt style={{ fontWeight: 600, color: 'var(--fm-muted)' }}>Skills</dt>
                      <dd style={{ margin: 0, color: 'var(--fm-ink)' }}>
                        {context.profile.skills.join(', ') || 'None provided'}
                      </dd>
                    </dl>

                    <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)' }}>
                      Your current profile headline, summary, experience, location and skills are snapshotted by the
                      server on submission. This form is not saved as a draft.
                    </p>

                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={accuracy}
                        onChange={(e) => setAccuracy(e.target.checked)}
                        style={{ marginTop: 3 }}
                      />
                      <span>I confirm the information is accurate.</span>
                    </label>
                    {fieldError('accuracy_confirmed')}

                    <label style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13, cursor: 'pointer' }}>
                      <input
                        type="checkbox"
                        checked={consent}
                        onChange={(e) => setConsent(e.target.checked)}
                        style={{ marginTop: 3 }}
                      />
                      <span>
                        I consent to share my submitted contact details, profile snapshot, selected resume and answers
                        with this employer.
                      </span>
                    </label>
                    {fieldError('consent_share')}
                  </div>
                </Card>
              )}

              {/* Stepper Controls */}
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: 4 }}>
                {step > 1 ? (
                  <Button variant="ghost" onClick={handleBack}>
                    <span aria-hidden="true" style={{ display: 'inline-flex', transform: 'rotate(180deg)' }}>
                      <Icon name="chevronRight" size={16} />
                    </span>
                    Back
                  </Button>
                ) : (
                  <div />
                )}

                {step < 4 ? (
                  <Button key="continue" variant="primary" onClick={handleNext}>
                    Continue
                    <Icon name="next" size={16} />
                  </Button>
                ) : (
                  <Button
                    key="submit"
                    type="submit"
                    variant="primary"
                    disabled={isSubmitting || uploading}
                  >
                    {isSubmitting ? 'Submitting...' : 'Submit Application'}
                  </Button>
                )}
              </div>
            </form>
          )}
        </div>
      )}

      <Modal
        open={Boolean(previewResume)}
        onOpenChange={(open) => {
          if (!open) setPreviewResume(null);
        }}
        title={String(previewResume?.title || 'Resume Preview')}
        description={previewResume?.target_role ? String(previewResume.target_role) : undefined}
        footer={
          <>
            <Button
              variant="ghost"
              className="fm-btn--sm"
              disabled={exporting}
              onClick={() => {
                if (!previewResume) return;
                setExporting(true);
                try {
                  exportResumeAsPdf(previewResume as never, contactSnapshot as never);
                } finally {
                  setExporting(false);
                }
              }}
            >
              <Icon name="download" size={14} />
              Export PDF
            </Button>
            <Button
              variant="ghost"
              className="fm-btn--sm"
              disabled={exporting}
              onClick={async () => {
                if (!previewResume) return;
                setExporting(true);
                try {
                  await exportResumeAsDocx(previewResume as never, contactSnapshot as never);
                } finally {
                  setExporting(false);
                }
              }}
            >
              <Icon name="documents" size={14} />
              Export DOCX
            </Button>
            <Button variant="primary" className="fm-btn--sm" onClick={() => setPreviewResume(null)}>
              Close
            </Button>
          </>
        }
      >
        {previewResume && (
          <div className="space-y-4" style={{ fontSize: 13, overflowWrap: 'anywhere' }}>
            <div style={{ color: 'var(--fm-muted)' }}>
              {[
                contactSnapshot.display_name,
                contactSnapshot.email,
                contactSnapshot.phone,
                contactSnapshot.linkedin_url,
                contactSnapshot.github_url,
              ]
                .filter(Boolean)
                .join(' · ')}
            </div>
            {Boolean(previewResume.summary) && (
              <div>
                <div style={{ fontWeight: 700, color: 'var(--fm-ink)', marginBottom: 4 }}>Summary</div>
                <p style={{ margin: 0, color: 'var(--fm-muted)', whiteSpace: 'pre-wrap' }}>
                  {String(previewResume.summary)}
                </p>
              </div>
            )}
            {Array.isArray(previewResume.skills) && previewResume.skills.length > 0 && (
              <div>
                <div style={{ fontWeight: 700, color: 'var(--fm-ink)', marginBottom: 6 }}>Skills</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {previewResume.skills.map((s: unknown, i: number) => {
                    const label = typeof s === 'string' ? s : (s as { name?: string })?.name || '';
                    return label ? (
                      <Badge key={`${label}-${i}`} variant="neutral">
                        {label}
                      </Badge>
                    ) : null;
                  })}
                </div>
              </div>
            )}
            {!previewResume.summary &&
              (!Array.isArray(previewResume.experiences) || previewResume.experiences.length === 0) &&
              (!Array.isArray(previewResume.education) || previewResume.education.length === 0) &&
              (!Array.isArray(previewResume.skills) || previewResume.skills.length === 0) && (
                <p style={{ margin: 0, color: 'var(--fm-muted)' }}>
                  No detailed sections added to this resume yet.
                </p>
              )}
          </div>
        )}
      </Modal>
    </AppShell>
  );
}

export default function JobApplyPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><ApplySkeletonContent /></AppShell>}>
        <JobApplyContent />
      </Suspense>
    </ToastProvider>
  );
}
