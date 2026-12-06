'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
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
  SkeletonCard,
  SkeletonStat,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, type UserMeRead } from '@/lib/api/client';
import { useCareerResource, errorLabel } from '@/components/career-data';
import { useAuth } from '@/lib/auth-context';
import { exportResumeAsPdf, exportResumeAsDocx } from '@/lib/resume-export';
import { ResumesSkeletonContent } from './loading';

interface ResumeRow {
  id: string;
  title: string;
  target_role?: string | null;
  is_default?: boolean;
  ats_score?: number | null;
  updated_at: string;
}

interface UserContact {
  display_name: string;
  email: string;
  phone: string;
  location: string;
  linkedin_url: string;
  github_url: string;
}

function MyResumesContent() {
  const { user } = useAuth() as { user: UserMeRead | null };
  const { toast } = useToast();

  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<'updated_at' | 'created_at'>('updated_at');
  const [offset, setOffset] = useState(0);
  const [actionError, setActionError] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [previewResume, setPreviewResume] = useState<Record<string, unknown> | null>(null);
  const [exporting, setExporting] = useState(false);
  const [userContact, setUserContact] = useState<UserContact | null>(null);

  useEffect(() => {
    const ctrl = new AbortController();
    Promise.all([
      api.users.me(ctrl.signal).catch(() => null),
      api.talentProfile.me(ctrl.signal).catch(() => null),
    ]).then(([u, tp]) => {
      if (ctrl.signal.aborted || !u) return;
      setUserContact({
        display_name: u.display_name || '',
        email: u.email || '',
        phone: u.phone || '',
        location: tp?.current_location || u.region || '',
        linkedin_url: u.linkedin_url || '',
        github_url: u.github_url || '',
      });
    });
    return () => ctrl.abort();
  }, []);

  const listRes = useCareerResource(
    `resumes:${search}:${sort}:${offset}`,
    (signal) =>
      api.resumes.list(
        { q: search.trim() || undefined, sort, order: 'desc', limit: 12, offset },
        signal
      )
  );
  const summaryRes = useCareerResource('resumes:summary', (signal) => api.resumes.summary(signal));

  const reloadAll = () => {
    listRes.reload();
    summaryRes.reload();
  };

  const setPrimary = async (id: string) => {
    setBusyId(id);
    setActionError('');
    try {
      await api.resumes.setDefault(id);
      toast({ title: 'Primary resume updated.' });
      reloadAll();
    } catch (err) {
      const msg = errorLabel(err);
      setActionError(msg);
      toast({ title: msg, variant: 'warn' });
    } finally {
      setBusyId(null);
    }
  };

  const handleDuplicate = async (id: string) => {
    setBusyId(id);
    setActionError('');
    try {
      await api.resumes.duplicate(id);
      toast({ title: 'Resume duplicated.' });
      reloadAll();
    } catch (err) {
      const msg = errorLabel(err);
      setActionError(msg);
      toast({ title: msg, variant: 'warn' });
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setBusyId(id);
    setActionError('');
    try {
      await api.resumes.remove(id);
      toast({ title: 'Resume deleted.' });
      reloadAll();
    } catch (err) {
      const msg = errorLabel(err);
      setActionError(msg);
      toast({ title: msg, variant: 'warn' });
    } finally {
      setBusyId(null);
    }
  };

  const handleView = async (id: string) => {
    setBusyId(id);
    setActionError('');
    try {
      const full = await api.resumes.get(id);
      setPreviewResume(full as unknown as Record<string, unknown>);
    } catch (err) {
      const msg = errorLabel(err);
      setActionError(msg);
      toast({ title: msg, variant: 'warn' });
    } finally {
      setBusyId(null);
    }
  };

  const handleExportPdf = () => {
    if (!previewResume) return;
    setExporting(true);
    try {
      exportResumeAsPdf(previewResume as never, userContact as never);
    } catch (err) {
      setActionError(errorLabel(err));
    } finally {
      setExporting(false);
    }
  };

  const handleExportDocx = async () => {
    if (!previewResume) return;
    setExporting(true);
    try {
      await exportResumeAsDocx(previewResume as never, userContact as never);
    } catch (err) {
      setActionError(errorLabel(err));
    } finally {
      setExporting(false);
    }
  };

  const resumeList = (listRes.data?.items || []) as ResumeRow[];
  const total = listRes.data?.total ?? 0;
  const summary = summaryRes.data;

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      <div className="space-y-6" style={{ maxWidth: 1040 }}>
        <PageHeader
          title="Resume Studio & ATS Optimizer"
          subtitle="Build role-specific resumes, test ATS compatibility, and tailor descriptions to match job postings."
          actions={
            <Link href="/jobseeker/resumes/new" className="fm-btn fm-btn--primary" style={{ color: '#fff' }}>
              <Icon name="add" size={16} />
              New Resume
            </Link>
          }
        />

        {/* Quick Metric Cards */}
        <section aria-label="Resume summary" className="fm-row">
          <div style={{ flex: '1 1 200px', minWidth: 0 }}>
            {summaryRes.loading ? (
              <SkeletonStat />
            ) : (
              <StatCard
                icon="documents"
                label="Total Resumes"
                value={summary ? summary.total : '—'}
                hint={summary ? `${summary.primary_count} primary active` : undefined}
              />
            )}
          </div>
          <div style={{ flex: '1 1 200px', minWidth: 0 }}>
            {summaryRes.loading ? (
              <SkeletonStat />
            ) : (
              <StatCard
                icon="analytics"
                label="Average ATS Score"
                value={summary?.avg_ats_score != null ? `${summary.avg_ats_score}%` : '—'}
                hint={summary?.avg_ats_score != null ? 'Across scored resumes' : 'Run an ATS check to score'}
              />
            )}
          </div>
          <div style={{ flex: '1 1 200px', minWidth: 0 }}>
            {listRes.loading ? (
              <SkeletonStat />
            ) : (
              <StatCard
                icon="readiness"
                label="Showing"
                value={resumeList.length}
                hint={`of ${total} total resumes`}
              />
            )}
          </div>
        </section>

        {/* Search & Sort */}
        <Card>
          <div className="fm-row" style={{ alignItems: 'center' }}>
            <div style={{ flex: '2 1 240px', position: 'relative' }}>
              <span
                aria-hidden="true"
                style={{
                  position: 'absolute',
                  left: 14,
                  top: '50%',
                  transform: 'translateY(-50%)',
                  color: 'var(--fm-muted)',
                  display: 'inline-flex',
                  pointerEvents: 'none',
                }}
              >
                <Icon name="search" size={15} />
              </span>
              <input
                type="text"
                aria-label="Search resumes"
                placeholder="Search by resume title or role..."
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setOffset(0);
                }}
                className="fm-input"
                style={{ paddingLeft: 40 }}
              />
            </div>

            <div style={{ flex: '0 0 auto', display: 'flex', alignItems: 'center', gap: 10 }}>
              <label htmlFor="sort-resumes" style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                Sort by:
              </label>
              <select
                id="sort-resumes"
                aria-label="Sort resumes"
                value={sort}
                onChange={(e) => {
                  setSort(e.target.value as 'updated_at' | 'created_at');
                  setOffset(0);
                }}
                className="fm-select"
                style={{ width: 'auto', minHeight: 38 }}
              >
                <option value="updated_at">Recently Updated</option>
                <option value="created_at">Recently Created</option>
              </select>
            </div>
          </div>
        </Card>

        {actionError && (
          <Banner>
            <strong>Action error:</strong> {actionError}
          </Banner>
        )}

        {listRes.loading ? (
          <div className="fm-row">
            <div style={{ flex: '1 1 280px' }}><SkeletonCard /></div>
            <div style={{ flex: '1 1 280px' }}><SkeletonCard /></div>
            <div style={{ flex: '1 1 280px' }}><SkeletonCard /></div>
          </div>
        ) : listRes.error ? (
          <Banner
            action={
              <Button variant="ghost" className="fm-btn--sm" onClick={reloadAll}>
                Retry
              </Button>
            }
          >
            <strong>Could not load resumes:</strong> {errorLabel(listRes.error)}
          </Banner>
        ) : resumeList.length === 0 ? (
          <Card>
            <EmptyState
              icon="documents"
              title="No resumes yet"
              description="Create your first tailored resume to run ATS checks and apply faster."
              actionLabel="New Resume"
              actionHref="/jobseeker/resumes/new"
            />
          </Card>
        ) : (
          <>
            <div className="fm-row">
              {resumeList.map((res) => {
                const isPrimary = Boolean(res.is_default);
                const score = res.ats_score;
                const isBusy = busyId === res.id;
                return (
                  <div key={res.id} style={{ flex: '1 1 280px', minWidth: 0, display: 'flex' }}>
                    <Card style={{ width: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}>
                      <div>
                        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 10 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                            <span
                              aria-hidden="true"
                              style={{
                                width: 40,
                                height: 40,
                                borderRadius: 'var(--fm-r-sm)',
                                background: 'var(--fm-track)',
                                border: '1px solid var(--fm-border)',
                                display: 'grid',
                                placeItems: 'center',
                                color: 'var(--fm-ink)',
                                flexShrink: 0,
                              }}
                            >
                              <Icon name="documents" size={18} />
                            </span>
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <Link
                                href={`/jobseeker/resumes/${res.id}`}
                                style={{ fontSize: 15, fontWeight: 700, color: 'var(--fm-ink)', textDecoration: 'none', display: 'block', overflowWrap: 'anywhere' }}
                              >
                                {res.title}
                              </Link>
                              <span style={{ fontSize: 12, color: 'var(--fm-muted)', display: 'block', overflowWrap: 'anywhere' }}>
                                {res.target_role || 'No target role set'}
                              </span>
                            </div>
                          </div>
                          {isPrimary && <Badge variant="warn">Primary</Badge>}
                        </div>

                        <div
                          style={{
                            marginTop: 12,
                            paddingTop: 12,
                            borderTop: '1px solid var(--fm-border)',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: 6,
                            fontSize: 12,
                          }}
                        >
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                            <span style={{ color: 'var(--fm-muted)' }}>ATS Compatibility</span>
                            {score != null ? (
                              <strong
                                style={{
                                  color:
                                    score >= 80
                                      ? 'var(--fm-green)'
                                      : score >= 65
                                        ? 'var(--fm-amber-ink)'
                                        : 'var(--fm-ink)',
                                }}
                              >
                                {score}/100
                              </strong>
                            ) : (
                              <span style={{ color: 'var(--fm-muted)' }}>Not scored yet</span>
                            )}
                          </div>
                          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, color: 'var(--fm-muted)' }}>
                            <span>Last updated</span>
                            <span>{new Date(res.updated_at).toLocaleDateString()}</span>
                          </div>
                        </div>
                      </div>

                      <div style={{ paddingTop: 12, borderTop: '1px solid var(--fm-border)', display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                          <Button
                            variant="ghost"
                            className="fm-btn--sm"
                            style={{ flex: '1 1 70px' }}
                            disabled={isBusy}
                            onClick={() => handleView(res.id)}
                          >
                            View
                          </Button>
                          <Link
                            href={`/jobseeker/resumes/${res.id}`}
                            className="fm-btn fm-btn--ghost fm-btn--sm"
                            style={{ flex: '1 1 70px' }}
                          >
                            Edit
                          </Link>
                          <Link
                            href={`/jobseeker/resumes/${res.id}/tailor`}
                            className="fm-btn fm-btn--primary fm-btn--sm"
                            style={{ flex: '1 1 80px', backgroundColor: 'var(--fm-green)', color: '#fff' }}
                          >
                            <Icon name="readiness" size={13} />
                            Tailor
                          </Link>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 12 }}>
                          <Link
                            href={`/jobseeker/resumes/${res.id}/ats`}
                            style={{ color: 'var(--fm-green)', fontWeight: 600, textDecoration: 'none' }}
                          >
                            ATS Breakdown
                          </Link>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            {!isPrimary && (
                              <Button
                                variant="ghost"
                                className="fm-btn--sm"
                                disabled={isBusy}
                                onClick={() => setPrimary(res.id)}
                              >
                                Set Primary
                              </Button>
                            )}
                            <Button
                              variant="ghost"
                              className="fm-btn--sm"
                              disabled={isBusy}
                              onClick={() => handleDuplicate(res.id)}
                              aria-label={`Duplicate ${res.title}`}
                              title={`Duplicate ${res.title}`}
                            >
                              <Icon name="add" size={13} />
                            </Button>
                            <Button
                              variant="ghost"
                              className="fm-btn--sm"
                              disabled={isBusy}
                              onClick={() => handleDelete(res.id)}
                              aria-label={`Delete ${res.title}`}
                              title={`Delete ${res.title}`}
                            >
                              <Icon name="delete" size={13} />
                            </Button>
                          </div>
                        </div>
                      </div>
                    </Card>
                  </div>
                );
              })}
            </div>

            {total > 12 && (
              <nav
                aria-label="Resumes pagination"
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, fontSize: 12, color: 'var(--fm-muted)' }}
              >
                <Button
                  variant="ghost"
                  className="fm-btn--sm"
                  disabled={!offset}
                  onClick={() => setOffset(Math.max(0, offset - 12))}
                >
                  Previous
                </Button>
                <span>
                  {offset + 1}–{Math.min(offset + 12, total)} of {total}
                </span>
                <Button
                  variant="ghost"
                  className="fm-btn--sm"
                  disabled={offset + 12 >= total}
                  onClick={() => setOffset(offset + 12)}
                >
                  Next
                </Button>
              </nav>
            )}
          </>
        )}
      </div>

      {/* Smooth Resume Preview Modal */}
      <Modal
        open={Boolean(previewResume)}
        onOpenChange={(open) => {
          if (!open) setPreviewResume(null);
        }}
        title={String(previewResume?.title || 'Resume Preview')}
        description={previewResume?.target_role ? String(previewResume.target_role) : undefined}
        footer={
          <>
            <Button variant="ghost" className="fm-btn--sm" disabled={exporting} onClick={handleExportPdf}>
              <Icon name="download" size={14} />
              Export PDF
            </Button>
            <Button variant="ghost" className="fm-btn--sm" disabled={exporting} onClick={handleExportDocx}>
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
            {userContact && (
              <div style={{ color: 'var(--fm-muted)' }}>
                {[
                  userContact.display_name,
                  userContact.email,
                  userContact.phone,
                  userContact.location,
                  userContact.linkedin_url,
                  userContact.github_url,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </div>
            )}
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

export default function MyResumesPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><ResumesSkeletonContent /></AppShell>}>
        <MyResumesContent />
      </Suspense>
    </ToastProvider>
  );
}
