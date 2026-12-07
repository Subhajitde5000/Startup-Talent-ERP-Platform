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
import {
  api,
  useCareerResource,
  jobView,
  stageLabels,
  errorLabel,
} from '@/components/career-data';
import type { MarketplaceJob, UserMeRead } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { JobDetailSkeletonContent } from './loading';

function JobApplicationCTA({
  job,
  user,
  hasRole,
}: {
  job: MarketplaceJob;
  user: UserMeRead | null;
  hasRole: (role: string) => boolean;
}) {
  if (job.own_application_id) {
    return (
      <Link href={`/jobseeker/applications/${job.own_application_id}`} className="fm-btn fm-btn--ghost">
        {(job.own_application_stage && stageLabels[job.own_application_stage as keyof typeof stageLabels]) ||
          'View application'}
      </Link>
    );
  }
  if (!user) {
    return (
      <Link
        href={`/login?next=${encodeURIComponent(`/jobseeker/jobs/${job.id}/apply`)}`}
        className="fm-btn fm-btn--primary"
        style={{ color: '#fff' }}
      >
        Sign in to apply
      </Link>
    );
  }
  if (!hasRole('jobseeker')) {
    return <Badge variant="neutral">Job-seeker role required to apply</Badge>;
  }
  if (!job.can_apply) {
    return <Badge variant="neutral">Not eligible or not accepting applications</Badge>;
  }
  return (
    <Link
      href={`/jobseeker/jobs/${job.id}/apply`}
      className="fm-btn fm-btn--primary"
      style={{ color: '#fff' }}
    >
      Apply Now
      <Icon name="next" size={16} />
    </Link>
  );
}

function JobDetailContent() {
  const params = useParams();
  const router = useRouter();
  const { toast } = useToast();
  const rawId = String(params?.jobId || '');
  const { user, hasRole } = useAuth() as {
    user: UserMeRead | null;
    hasRole: (role: string) => boolean;
  };
  const resource = useCareerResource(`job:${rawId}`, (signal) =>
    api.careers.job(rawId, Boolean(user), signal)
  );
  const rawJob = resource.data as (MarketplaceJob & { fit?: string }) | undefined;
  const job = rawJob ? { ...jobView(rawJob), fit: rawJob.fit } : null;

  const [copied, setCopied] = useState(false);
  const [isSaved, setIsSaved] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');

  useEffect(() => {
    if (!user || !hasRole('jobseeker') || !rawId) {
      setIsSaved(false);
      return;
    }
    let active = true;
    api.savedJobs
      .get(rawId)
      .then(() => {
        if (active) setIsSaved(true);
      })
      .catch(() => {
        if (active) setIsSaved(false);
      });
    return () => {
      active = false;
    };
  }, [user, hasRole, rawId]);

  const handleToggleSave = async () => {
    if (!user) {
      router.push(`/login?next=${encodeURIComponent(`/jobseeker/jobs/${rawId}`)}`);
      return;
    }
    if (!hasRole('jobseeker')) {
      setSaveError('Job-seeker role required to save jobs');
      return;
    }
    if (saving) return;

    setSaving(true);
    setSaveError('');
    const prevSaved = isSaved;
    setIsSaved(!prevSaved);

    try {
      if (prevSaved) {
        await api.savedJobs.delete(rawId);
        toast({ title: 'Removed from saved jobs.' });
      } else {
        await api.savedJobs.create({ job_id: rawId });
        toast({ title: 'Saved job to your bookmarks.' });
      }
    } catch (err) {
      setIsSaved(prevSaved);
      const msg = errorLabel(err);
      setSaveError(msg);
      toast({ title: msg, variant: 'warn' });
    } finally {
      setSaving(false);
    }
  };

  const handleShare = () => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(window.location.href);
      setCopied(true);
      toast({ title: 'Job link copied to clipboard.' });
      setTimeout(() => setCopied(false), 2500);
    }
  };

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      {resource.loading ? (
        <JobDetailSkeletonContent />
      ) : resource.error ? (
        <div className="space-y-6" style={{ maxWidth: 1040 }}>
          <PageHeader
            title="Role details"
            breadcrumbs={[
              { label: 'Jobs', href: '/jobseeker/jobs' },
              { label: 'Role' },
            ]}
          />
          <Banner
            action={
              <Button variant="ghost" className="fm-btn--sm" onClick={resource.reload}>
                Retry
              </Button>
            }
          >
            <strong>Could not load job details:</strong> {errorLabel(resource.error)}
          </Banner>
        </div>
      ) : !job || !rawJob ? (
        <div className="space-y-6" style={{ maxWidth: 1040 }}>
          <PageHeader
            title="Role not found"
            breadcrumbs={[
              { label: 'Jobs', href: '/jobseeker/jobs' },
              { label: 'Not found' },
            ]}
          />
          <Card>
            <EmptyState
              icon="search"
              title="This job posting is unavailable"
              description="It may have been closed or removed by the employer."
              actionLabel="Browse open roles"
              actionHref="/jobseeker/jobs"
            />
          </Card>
        </div>
      ) : (
        <div className="space-y-6" style={{ maxWidth: 1040 }}>
          <PageHeader
            title={job.title}
            subtitle={`${job.company?.name || 'Company'} · ${job.loc} · ${job.type} (${job.mode})`}
            breadcrumbs={[
              { label: 'Jobs', href: '/jobseeker/jobs' },
              { label: job.title },
            ]}
            actions={
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 6 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                  <Button
                    variant="ghost"
                    onClick={handleToggleSave}
                    disabled={saving}
                    aria-pressed={isSaved}
                  >
                    <Icon name="shortlist" size={16} />
                    {isSaved ? 'Saved' : 'Save'}
                  </Button>
                  <Button variant="ghost" onClick={handleShare}>
                    <Icon name="openElsewhere" size={16} />
                    {copied ? 'Link Copied!' : 'Share'}
                  </Button>
                  <JobApplicationCTA job={rawJob} user={user} hasRole={hasRole} />
                </div>
                {saveError && (
                  <span style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }} role="alert">
                    {saveError}
                  </span>
                )}
              </div>
            }
          />

          {/* Role badges & quick metrics */}
          <Card>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                paddingBottom: 14,
                borderBottom: '1px solid var(--fm-border)',
              }}
            >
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
                  {job.logo || job.company?.name?.[0] || 'J'}
                </span>
                <div>
                  <Link
                    href={`/jobseeker/companies/${job.company.id}`}
                    style={{ fontSize: 15, fontWeight: 700, color: 'var(--fm-ink)', textDecoration: 'none' }}
                  >
                    {job.company?.name || 'Company'}
                  </Link>
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>{job.industry}</div>
                </div>
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {job.verified && <Badge variant="soft">Verified</Badge>}
                <Badge variant="neutral">{job.stage || job.company.type}</Badge>
                <Badge variant="neutral">{job.type}</Badge>
                <Badge variant="neutral">{job.mode}</Badge>
              </div>
            </div>

            <div className="fm-row" style={{ marginTop: 14 }}>
              {[
                { icon: 'commitments' as const, label: 'Offered Salary', value: job.salary },
                { icon: 'calendar' as const, label: 'Date Posted', value: job.posted },
                { icon: 'activity' as const, label: 'Applications Close', value: job.closes || 'Rolling basis' },
                { icon: 'startupProfile' as const, label: 'Company Industry', value: job.industry },
              ].map((item) => (
                <div
                  key={item.label}
                  style={{
                    flex: '1 1 180px',
                    minWidth: 0,
                    padding: 12,
                    borderRadius: 'var(--fm-r-sm)',
                    background: 'var(--fm-bg)',
                    border: '1px solid var(--fm-border)',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, color: 'var(--fm-muted)' }}>
                    <Icon name={item.icon} size={14} />
                    <span>{item.label}</span>
                  </div>
                  <div
                    style={{
                      marginTop: 6,
                      fontSize: 14,
                      fontWeight: 700,
                      color: 'var(--fm-ink)',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {item.value}
                  </div>
                </div>
              ))}
            </div>
          </Card>

          {/* AI Match Overview Banner */}
          {job.fit && (
            <Card variant="hero">
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                <Icon name="readiness" size={20} />
                <div>
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                    Why You Match This Role
                  </h2>
                  <p style={{ margin: '6px 0 0', fontSize: 13, lineHeight: 1.55 }}>{job.fit}</p>
                </div>
              </div>
            </Card>
          )}

          {/* 2-Column Body Content */}
          <div className="fm-row" style={{ alignItems: 'flex-start' }}>
            {/* Left Details Column */}
            <div style={{ flex: '2 1 520px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
              <Card>
                <h2 className="fm-display" style={{ margin: '0 0 10px', fontSize: 18, fontWeight: 700 }}>
                  About the Role
                </h2>
                <p style={{ margin: 0, fontSize: 14, color: 'var(--fm-muted)', lineHeight: 1.65, overflowWrap: 'anywhere' }}>
                  {job.description || 'No description provided.'}
                </p>
              </Card>

              {job.responsibilities && job.responsibilities.length > 0 && (
                <Card>
                  <h2 className="fm-display" style={{ margin: '0 0 10px', fontSize: 18, fontWeight: 700 }}>
                    What You Will Do
                  </h2>
                  <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 14, color: 'var(--fm-muted)', lineHeight: 1.6, overflowWrap: 'anywhere' }}>
                    {job.responsibilities.map((r, i) => (
                      <li key={i}>{r}</li>
                    ))}
                  </ul>
                </Card>
              )}

              {job.mustHave && job.mustHave.length > 0 && (
                <Card>
                  <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
                    Qualifications & Skills
                  </h2>
                  <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fm-muted)', marginBottom: 10 }}>
                    Role Skills
                  </div>
                  <div className="fm-row" style={{ gap: 10 }}>
                    {job.mustHave.map((item, idx) => (
                      <div
                        key={idx}
                        style={{
                          flex: '1 1 200px',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '10px 12px',
                          borderRadius: 'var(--fm-r-sm)',
                          border: '1px solid var(--fm-border)',
                          background: item.have ? 'var(--fm-green-soft)' : 'var(--fm-bg)',
                          fontSize: 13,
                        }}
                      >
                        <span style={{ fontWeight: 600, color: 'var(--fm-ink)' }}>{item.skill}</span>
                        {item.have ? (
                          <Badge variant="soft">Match</Badge>
                        ) : (
                          <Badge variant="neutral">{item.required ? 'Required' : 'Optional'}</Badge>
                        )}
                      </div>
                    ))}
                  </div>
                </Card>
              )}

              {job.requirements && (
                <Card>
                  <h2 className="fm-display" style={{ margin: '0 0 10px', fontSize: 18, fontWeight: 700 }}>
                    Requirements
                  </h2>
                  <p style={{ margin: 0, fontSize: 14, color: 'var(--fm-muted)', lineHeight: 1.65, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                    {job.requirements}
                  </p>
                </Card>
              )}

              {(job.what_we_offer || job.benefits.length > 0) && (
                <Card>
                  <h2 className="fm-display" style={{ margin: '0 0 10px', fontSize: 18, fontWeight: 700 }}>
                    Benefits & offer
                  </h2>
                  {job.what_we_offer && (
                    <p style={{ margin: '0 0 10px', fontSize: 14, color: 'var(--fm-muted)', lineHeight: 1.65, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                      {job.what_we_offer}
                    </p>
                  )}
                  {job.benefits.length > 0 && (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                      {job.benefits.map((b) => (
                        <Badge key={b.id || b.label} variant="soft">
                          {b.label}
                        </Badge>
                      ))}
                    </div>
                  )}
                </Card>
              )}

              <Card>
                <h2 className="fm-display" style={{ margin: '0 0 10px', fontSize: 18, fontWeight: 700 }}>
                  Screening questions
                </h2>
                {job.screening_questions.length ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
                    {job.screening_questions.map((q) => (
                      <p key={q.key} style={{ margin: 0, fontSize: 13, color: 'var(--fm-ink)' }}>
                        {q.prompt}{' '}
                        <span style={{ color: 'var(--fm-muted)' }}>
                          {q.required ? '(required)' : '(optional)'}
                        </span>
                      </p>
                    ))}
                  </div>
                ) : (
                  <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--fm-muted)' }}>
                    No screening questions configured.
                  </p>
                )}
                <div style={{ fontSize: 12, color: 'var(--fm-muted)', paddingTop: 10, borderTop: '1px solid var(--fm-border)' }}>
                  Openings: {job.openings} · Equity: {job.equity_min_pct ?? '—'}–{job.equity_max_pct ?? '—'}% · Experience:{' '}
                  {job.experience_min_yrs ?? '—'}–{job.experience_max_yrs ?? '—'} years
                </div>
              </Card>

              <Banner>
                <span>
                  <strong>Platform safety:</strong> Verified employers never request payment, deposits, or off-platform financial details during hiring.
                </span>
              </Banner>
            </div>

            {/* Right Sidebar Column */}
            <aside style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
              <Card>
                <div style={{ fontSize: 11, fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fm-muted)', marginBottom: 12 }}>
                  About the Company
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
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
                      fontWeight: 700,
                      fontSize: 15,
                      color: 'var(--fm-ink)',
                      flexShrink: 0,
                    }}
                  >
                    {job.company?.name?.[0] || 'C'}
                  </span>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 700, color: 'var(--fm-ink)' }}>
                      {job.company?.name || 'Company'}
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>{job.industry}</div>
                  </div>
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
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                    <span style={{ color: 'var(--fm-muted)', flexShrink: 0 }}>Location</span>
                    <strong style={{ color: 'var(--fm-ink)', minWidth: 0, textAlign: 'right', overflowWrap: 'anywhere' }}>{job.loc}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                    <span style={{ color: 'var(--fm-muted)', flexShrink: 0 }}>Work Model</span>
                    <strong style={{ color: 'var(--fm-ink)', minWidth: 0, textAlign: 'right', overflowWrap: 'anywhere' }}>{job.mode}</strong>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                    <span style={{ color: 'var(--fm-muted)', flexShrink: 0 }}>Stage</span>
                    <strong style={{ color: 'var(--fm-ink)', minWidth: 0, textAlign: 'right', overflowWrap: 'anywhere' }}>{job.stage || 'Not provided'}</strong>
                  </div>
                </div>

                <div style={{ marginTop: 14 }}>
                  <Link href={`/jobseeker/companies/${job.company.id}`} className="fm-btn fm-btn--ghost fm-btn--sm" style={{ width: '100%' }}>
                    View Company Profile
                    <Icon name="next" size={14} />
                  </Link>
                </div>
              </Card>

              <Card variant="soft">
                <h3 className="fm-display" style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 700 }}>
                  Ready to apply?
                </h3>
                <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--fm-muted)', lineHeight: 1.55 }}>
                  Review the role and share your contact details, optional resume, and configured screening answers.
                </p>
                <JobApplicationCTA job={rawJob} user={user} hasRole={hasRole} />
              </Card>
            </aside>
          </div>
        </div>
      )}
    </AppShell>
  );
}

export default function JobDetailPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><JobDetailSkeletonContent /></AppShell>}>
        <JobDetailContent />
      </Suspense>
    </ToastProvider>
  );
}
