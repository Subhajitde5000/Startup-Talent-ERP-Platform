'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AppShell,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  ToastProvider,
} from '@/components/ui/index';
import { api, type UserMeRead } from '@/lib/api/client';
import { errorLabel } from '@/components/career-data';
import { fieldErrorsFrom } from '@/components/async-state';
import { useAuth } from '@/lib/auth-context';
import { NewResumeSkeletonContent } from './loading';

type CreationMethod = null | 'profile' | 'import' | 'scratch';

const TEMPLATES = ['Modern Clean', 'Minimalist Tech', 'Executive Classic'] as const;

function ResumeBuilderContent() {
  const router = useRouter();
  const { user } = useAuth() as { user: UserMeRead | null };
  const [method, setMethod] = useState<CreationMethod>(null);
  const [title, setTitle] = useState('My Tailored Resume');
  const [targetRole, setTargetRole] = useState('Senior Product Designer');
  const [template, setTemplate] = useState<string>('Modern Clean');
  const [isGenerating, setIsGenerating] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const handleCreate = async () => {
    setIsGenerating(true);
    setError('');
    setFieldErrors({});
    try {
      const created = await api.resumes.create({
        title: title.trim() || targetRole.trim() || 'Untitled Resume',
        target_role: targetRole.trim() || null,
        template,
      });
      router.push(`/jobseeker/resumes/${created.id}`);
    } catch (err) {
      setFieldErrors(fieldErrorsFrom(err) as Record<string, string>);
      setError(errorLabel(err));
      setIsGenerating(false);
    }
  };

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      <div className="space-y-6" style={{ maxWidth: 880, paddingBottom: 40 }}>
        <PageHeader
          title="Create a New Resume"
          subtitle="Build a targeted, ATS-optimized resume tailored to startup design and engineering roles."
          breadcrumbs={[
            { label: 'Resumes', href: '/jobseeker/resumes' },
            { label: 'New Resume' },
          ]}
          actions={
            <Link href="/jobseeker/resumes" className="fm-btn fm-btn--ghost">
              Back to Resumes
            </Link>
          }
        />

        {!method ? (
          <Card>
            <h2 className="fm-display" style={{ margin: '0 0 16px', fontSize: 18, fontWeight: 700 }}>
              How would you like to build this resume?
            </h2>

            <div className="fm-row">
              <button
                type="button"
                onClick={() => setMethod('profile')}
                style={{
                  flex: '1 1 220px',
                  textAlign: 'left',
                  borderRadius: 'var(--fm-r-sm)',
                  border: '1px solid var(--fm-border)',
                  background: 'var(--fm-bg)',
                  padding: 18,
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 10,
                    background: 'var(--fm-green-soft)',
                    color: 'var(--fm-green-deep)',
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  <Icon name="candidates" size={20} />
                </span>
                <strong style={{ fontSize: 14, color: 'var(--fm-ink)' }}>Start with Details</strong>
                <span style={{ fontSize: 12, color: 'var(--fm-muted)', lineHeight: 1.55 }}>
                  Create a structured resume workspace and fill in your summary, experience, education, and skills.
                </span>
              </button>

              <button
                type="button"
                onClick={() => setMethod('import')}
                style={{
                  flex: '1 1 220px',
                  textAlign: 'left',
                  borderRadius: 'var(--fm-r-sm)',
                  border: '1px solid var(--fm-border)',
                  background: 'var(--fm-bg)',
                  padding: 18,
                  cursor: 'pointer',
                  opacity: 0.78,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 10,
                    background: 'var(--fm-track)',
                    color: 'var(--fm-ink)',
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  <Icon name="upload" size={20} />
                </span>
                <strong style={{ fontSize: 14, color: 'var(--fm-ink)' }}>Import Existing</strong>
                <span style={{ fontSize: 12, color: 'var(--fm-muted)', lineHeight: 1.55 }}>
                  File import requires document upload integration (coming soon).
                </span>
              </button>

              <button
                type="button"
                onClick={() => setMethod('scratch')}
                style={{
                  flex: '1 1 220px',
                  textAlign: 'left',
                  borderRadius: 'var(--fm-r-sm)',
                  border: '1px solid var(--fm-border)',
                  background: 'var(--fm-bg)',
                  padding: 18,
                  cursor: 'pointer',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 10,
                }}
              >
                <span
                  aria-hidden="true"
                  style={{
                    width: 40,
                    height: 40,
                    borderRadius: 10,
                    background: 'var(--fm-amber-bg)',
                    color: 'var(--fm-amber-ink)',
                    display: 'grid',
                    placeItems: 'center',
                  }}
                >
                  <Icon name="readiness" size={20} />
                </span>
                <strong style={{ fontSize: 14, color: 'var(--fm-ink)' }}>ATS &amp; Tailor Ready</strong>
                <span style={{ fontSize: 12, color: 'var(--fm-muted)', lineHeight: 1.55 }}>
                  Start from scratch, then run ATS compatibility scoring and AI tailoring against live job postings.
                </span>
              </button>
            </div>
          </Card>
        ) : (
          <Card>
            <div className="space-y-5">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                  Configure Resume Details
                </h2>
                <Button
                  variant="ghost"
                  className="fm-btn--sm"
                  onClick={() => {
                    setMethod(null);
                    setError('');
                    setFieldErrors({});
                  }}
                >
                  Change creation method
                </Button>
              </div>

              {error && (
                <Banner>
                  <strong>Error:</strong> {error}
                </Banner>
              )}

              {method === 'import' ? (
                <EmptyState
                  icon="upload"
                  title="Resume file import is not available yet"
                  description='Please choose "Start with Details" or "ATS & Tailor Ready" to create your resume in the editor.'
                  actionLabel="Choose another method"
                  onAction={() => setMethod(null)}
                />
              ) : (
                <>
                  <div className="space-y-4">
                    <div>
                      <label htmlFor="resumeTitle" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                        Resume Title
                      </label>
                      <input
                        id="resumeTitle"
                        type="text"
                        value={title}
                        onChange={(e) => setTitle(e.target.value)}
                        placeholder="E.g. Senior Product Designer (Primary)"
                        className="fm-input"
                      />
                      {fieldErrors.title && (
                        <p role="alert" style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                          {fieldErrors.title}
                        </p>
                      )}
                    </div>

                    <div>
                      <label htmlFor="targetRole" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4 }}>
                        Target Role Title
                      </label>
                      <input
                        id="targetRole"
                        type="text"
                        value={targetRole}
                        onChange={(e) => setTargetRole(e.target.value)}
                        placeholder="E.g. Senior Frontend Engineer, Product Designer..."
                        className="fm-input"
                      />
                      {fieldErrors.target_role && (
                        <p role="alert" style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                          {fieldErrors.target_role}
                        </p>
                      )}
                      <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                        Targeting a specific role helps compute accurate ATS keyword relevance.
                      </p>
                    </div>

                    <div>
                      <span style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 8 }}>
                        Select Layout Template
                      </span>
                      <div className="fm-row" style={{ gap: 10 }}>
                        {TEMPLATES.map((t) => {
                          const isSelected = template === t;
                          return (
                            <button
                              key={t}
                              type="button"
                              aria-pressed={isSelected}
                              onClick={() => setTemplate(t)}
                              style={{
                                flex: '1 1 160px',
                                borderRadius: 'var(--fm-r-sm)',
                                border: `1px solid ${isSelected ? 'var(--fm-green)' : 'var(--fm-border)'}`,
                                background: isSelected ? 'var(--fm-bg)' : 'var(--fm-surface)',
                                padding: 12,
                                textAlign: 'center',
                                fontSize: 13,
                                fontWeight: isSelected ? 700 : 500,
                                color: isSelected ? 'var(--fm-ink)' : 'var(--fm-muted)',
                                cursor: 'pointer',
                              }}
                            >
                              {t}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'flex-end', paddingTop: 8 }}>
                    <Button variant="primary" onClick={handleCreate} disabled={isGenerating}>
                      {isGenerating ? 'Creating Resume...' : 'Create Resume & Open Editor'}
                    </Button>
                  </div>
                </>
              )}
            </div>
          </Card>
        )}
      </div>
    </AppShell>
  );
}

export default function ResumeBuilderPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><NewResumeSkeletonContent /></AppShell>}>
        <ResumeBuilderContent />
      </Suspense>
    </ToastProvider>
  );
}
