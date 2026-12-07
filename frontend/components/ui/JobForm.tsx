'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Banner,
  Button,
  Card,
  Icon,
  PageHeader,
  useToast,
} from '@/components/ui/index';
import { api, fileFieldErrors, type OrganizationRead } from '@/lib/api/client';
import type { components } from '@/lib/api/schema';
import { jobError, jobLabel } from '@/components/employer-jobs-workspace';

type JobRead = components['schemas']['JobRead'];

const DEPARTMENTS = [
  'engineering',
  'product',
  'design',
  'sales',
  'marketing',
  'operations',
  'finance',
  'people',
  'legal',
  'support',
  'other',
];

export function parseJobMoney(value: string, field: string): string | null {
  if (!value.trim()) return null;
  const cleaned = value
    .trim()
    .replace(/^(?:₹|INR\s*|Rs\.?\s*)/i, '')
    .replaceAll(',', '')
    .trim();
  const match = cleaned.match(/^(\d+)(?:\.(\d{1,2}))?\s*(LPA|L|lakhs?)?$/i);
  if (!match) {
    throw Object.assign(
      new Error('Enter an amount with up to two decimals (for example 2200000 or ₹22L).'),
      { field },
    );
  }
  const scale = match[3] ? BigInt(100000) : BigInt(1);
  const cents =
    (BigInt(match[1]) * BigInt(100) + BigInt((match[2] || '').padEnd(2, '0'))) * scale;
  return `${cents / BigInt(100)}.${String(cents % BigInt(100)).padStart(2, '0')}`;
}

interface JobFormState {
  title: string;
  department: string;
  location: string;
  work_mode: string;
  employment_type: string;
  salary_min: string | number;
  salary_max: string | number;
  currency: string;
  salary_period: string;
  equity_min_pct: string | number;
  equity_max_pct: string | number;
  description: string;
  requirements: string;
  visibility: string;
  show_salary_publicly: boolean;
  fair_hiring_confirmed: boolean;
}

function initialForm(job: JobRead | null): JobFormState {
  return {
    title: job?.title || '',
    department: job?.department || '',
    location: job?.location || '',
    work_mode: job?.work_mode || 'onsite',
    employment_type: job?.employment_type || 'full_time',
    salary_min: job?.salary_min ?? '',
    salary_max: job?.salary_max ?? '',
    currency: job?.currency || 'INR',
    salary_period: job?.salary_period || 'annual',
    equity_min_pct: job?.equity_min_pct ?? '',
    equity_max_pct: job?.equity_max_pct ?? '',
    description: job?.description || '',
    requirements: job?.requirements || '',
    visibility: job?.visibility || 'public',
    show_salary_publicly: job?.show_salary_publicly ?? true,
    fair_hiring_confirmed: job?.fair_hiring_confirmed ?? false,
  };
}

export function JobForm({
  org,
  canWrite,
  href,
  job = null,
}: {
  org: OrganizationRead;
  canWrite: boolean;
  href: (path: string) => string;
  job?: JobRead | null;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [form, setForm] = useState<JobFormState>(() => initialForm(job));
  const [saved, setSaved] = useState<JobRead | null>(job);
  const [baseline, setBaseline] = useState<JobFormState>(() => initialForm(job));
  const [band, setBand] = useState(
    job ? `${job.salary_min ?? ''} – ${job.salary_max ?? ''}` : '',
  );
  const [status, setStatus] = useState<string>(job?.status || 'draft');
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [partial, setPartial] = useState(false);

  const back = href(job ? `/employer/jobs/${job.id}` : '/employer/hiring');

  const change = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>,
  ) => {
    const target = e.target;
    const { name, value } = target;
    const isCheckbox = target instanceof HTMLInputElement && target.type === 'checkbox';
    setForm((prev) => ({
      ...prev,
      [name]: isCheckbox ? target.checked : value,
    }));
    setErrors((prev) => ({ ...prev, [name]: '' }));
  };

  if (!canWrite) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Employer', href: '/employer/dashboard' },
            { label: 'Hiring', href: href('/employer/hiring') },
            { label: job ? job.title : 'New Job' },
          ]}
          title={job ? 'Edit Job Opening' : 'Create a New Job Opening'}
          subtitle={`${org.name} · Job management`}
        />
        <Banner
          action={
            <Link href={back} className="fm-btn fm-btn--sm">
              Back to {job ? 'job details' : 'jobs'}
            </Link>
          }
        >
          Only an organization owner or admin can {job ? 'edit' : 'create'} jobs. Members and viewers have read-only access.
        </Banner>
      </div>
    );
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const nativeEvent = event.nativeEvent as SubmitEvent;
    const submitter = nativeEvent.submitter as HTMLButtonElement | null;
    const intent = submitter?.value || 'save';
    setBusy(true);
    setErrors({});
    setError('');
    setPartial(false);
    let stored = saved;
    let contentSaved = false;

    try {
      const current: Record<string, unknown> = { ...form };
      if (job && band !== `${baseline.salary_min} – ${baseline.salary_max}`) {
        const parts = band.split(/\s*[–—-]\s*/);
        if (parts.length !== 2) {
          throw Object.assign(
            new Error(
              'Enter a minimum and maximum separated by a dash, for example 2200000 – 2800000.',
            ),
            { field: 'salary_min' },
          );
        }
        current.salary_min = parts[0];
        current.salary_max = parts[1];
      }

      const payload: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(current)) {
        if (stored && value === (baseline as unknown as Record<string, unknown>)[key]) continue;
        if (key === 'salary_min' || key === 'salary_max') {
          payload[key] = parseJobMoney(String(value), key);
        } else if (key === 'equity_min_pct' || key === 'equity_max_pct') {
          payload[key] = value === '' ? null : String(value);
        } else if (['department', 'location', 'description', 'requirements'].includes(key)) {
          payload[key] = String(value).trim() || null;
        } else {
          payload[key] = value;
        }
      }

      stored = stored
        ? Object.keys(payload).length
          ? await api.jobs.update(
              org.id,
              stored.id,
              payload as Parameters<typeof api.jobs.update>[2],
            )
          : stored
        : await api.jobs.create(
            org.id,
            payload as Parameters<typeof api.jobs.create>[1],
          );

      contentSaved = true;
      setSaved(stored);
      setBaseline(initialForm(stored));
      setForm(initialForm(stored));
      if (job) setBand(`${stored.salary_min ?? ''} – ${stored.salary_max ?? ''}`);

      const nextStatus = intent === 'publish' ? 'open' : job ? status : 'draft';
      if (stored.status !== nextStatus) {
        const action = (
          { open: 'publish', paused: 'pause', closed: 'close' } as Record<
            string,
            'publish' | 'pause' | 'close'
          >
        )[nextStatus];
        if (action) {
          stored = await api.jobs[action](org.id, stored.id);
        }
      }
      toast({ title: job ? 'Job opening updated.' : 'Job opening saved.' });
      router.push(href(`/employer/jobs/${stored.id}`));
    } catch (failure: unknown) {
      const f = failure as { field?: string; message?: string };
      setErrors(
        f.field
          ? { [f.field]: f.message || 'Invalid value' }
          : (fileFieldErrors(failure) as Record<string, string>),
      );
      setPartial(contentSaved);
      const msg = `${contentSaved ? 'Your changes were saved, but the status change failed. ' : ''}${f.field ? f.message : jobError(failure)}`;
      setError(msg);
      toast({ title: msg, variant: 'warn' });
    } finally {
      setBusy(false);
    }
  }

  const statusOptions =
    saved?.status === 'closed'
      ? ['closed']
      : saved?.status === 'draft' || !saved
        ? ['draft', 'open']
        : ['open', 'paused', 'closed'];

  const renderControl = (
    name: keyof JobFormState,
    label: string,
    options?: Array<[string, string]>,
  ) => (
    <div style={{ flex: '1 1 220px', minWidth: 0 }}>
      <label
        htmlFor={name}
        style={{
          display: 'block',
          fontSize: 12,
          fontWeight: 600,
          color: 'var(--fm-muted)',
          marginBottom: 6,
        }}
      >
        {label}
      </label>
      {options ? (
        <select
          id={name}
          name={name}
          value={String(form[name])}
          onChange={change}
          className="fm-input"
          aria-invalid={Boolean(errors[name])}
          aria-describedby={errors[name] ? `${name}-error` : undefined}
        >
          {options.map(([value, text]) => (
            <option key={value} value={value}>
              {text}
            </option>
          ))}
        </select>
      ) : (
        <input
          id={name}
          name={name}
          value={String(form[name])}
          onChange={change}
          maxLength={name === 'title' || name === 'location' ? 200 : undefined}
          className="fm-input"
          aria-invalid={Boolean(errors[name])}
          aria-describedby={errors[name] ? `${name}-error` : undefined}
        />
      )}
      {errors[name] && (
        <p
          id={`${name}-error`}
          role="alert"
          style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--fm-amber-ink)' }}
        >
          {errors[name]}
        </p>
      )}
    </div>
  );

  const renderTextarea = (name: keyof JobFormState, label: string, rows: number) => (
    <div>
      <label
        htmlFor={name}
        style={{
          display: 'block',
          fontSize: 12,
          fontWeight: 600,
          color: 'var(--fm-muted)',
          marginBottom: 6,
        }}
      >
        {label}
      </label>
      <textarea
        id={name}
        name={name}
        rows={rows}
        maxLength={10000}
        value={String(form[name])}
        onChange={change}
        className="fm-input"
        style={{ minHeight: rows * 28, paddingTop: 10, paddingBottom: 10 }}
        aria-invalid={Boolean(errors[name])}
        aria-describedby={errors[name] ? `${name}-error` : undefined}
      />
      {errors[name] && (
        <p
          id={`${name}-error`}
          role="alert"
          style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--fm-amber-ink)' }}
        >
          {errors[name]}
        </p>
      )}
    </div>
  );

  return (
    <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Employer', href: '/employer/dashboard' },
          { label: job ? 'Job Details' : 'Hiring', href: back },
          { label: job ? `Edit: ${job.title}` : 'Create New Job' },
        ]}
        title={job ? 'Edit Job Opening' : 'Create a New Job Opening'}
        subtitle={
          job
            ? 'Update role parameters, compensation limits, or pause new applications.'
            : 'Post roles with clear responsibilities and transparent compensation.'
        }
        actions={
          <Link href={back} className="fm-btn fm-btn--ghost">
            Cancel
          </Link>
        }
      />

      {error && (
        <Banner
          action={
            partial && saved ? (
              <Link href={href(`/employer/jobs/${saved.id}`)} className="fm-btn fm-btn--sm">
                View saved job
              </Link>
            ) : undefined
          }
        >
          {error}
        </Banner>
      )}

      <form onSubmit={submit} noValidate>
        <fieldset
          disabled={busy}
          style={{ border: 0, padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 16 }}
        >
          {/* Section 1: Role Settings */}
          <Card>
            <h2 className="fm-card-title" style={{ margin: '0 0 14px' }}>
              {job ? 'Role Settings' : 'Role Details & Categorization'}
            </h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {renderControl('title', 'Job Title *')}

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
                {renderControl('department', 'Department', [
                  ['', 'Not specified'],
                  ...DEPARTMENTS.map((d) => [d, jobLabel(d)] as [string, string]),
                ])}
                {job ? (
                  <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                    <label
                      htmlFor="job-status"
                      style={{
                        display: 'block',
                        fontSize: 12,
                        fontWeight: 600,
                        color: 'var(--fm-muted)',
                        marginBottom: 6,
                      }}
                    >
                      Job Status
                    </label>
                    <select
                      id="job-status"
                      value={status}
                      onChange={(e) => setStatus(e.target.value)}
                      className="fm-input"
                    >
                      {statusOptions.map((s) => (
                        <option key={s} value={s}>
                          {jobLabel(s)}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  renderControl(
                    'employment_type',
                    'Employment Type',
                    ['full_time', 'part_time', 'contract', 'internship', 'temporary'].map((v) => [
                      v,
                      jobLabel(v),
                    ]),
                  )
                )}
              </div>

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
                {renderControl('location', 'Office Location')}
                {renderControl(
                  'work_mode',
                  'Work Arrangement',
                  ['onsite', 'hybrid', 'remote'].map((v) => [v, jobLabel(v)]),
                )}
              </div>

              {job && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
                  {renderControl(
                    'employment_type',
                    'Employment Type',
                    ['full_time', 'part_time', 'contract', 'internship', 'temporary'].map((v) => [
                      v,
                      jobLabel(v),
                    ]),
                  )}
                  <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                    <label
                      htmlFor="salary-band"
                      style={{
                        display: 'block',
                        fontSize: 12,
                        fontWeight: 600,
                        color: 'var(--fm-muted)',
                        marginBottom: 6,
                      }}
                    >
                      Salary Band (min – max)
                    </label>
                    <input
                      id="salary-band"
                      value={band}
                      onChange={(e) => {
                        setBand(e.target.value);
                        setErrors((prev) => ({ ...prev, salary_min: '', salary_max: '' }));
                      }}
                      className="fm-input"
                      aria-invalid={Boolean(errors.salary_min || errors.salary_max)}
                    />
                    {(errors.salary_min || errors.salary_max) && (
                      <p
                        role="alert"
                        style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--fm-amber-ink)' }}
                      >
                        {errors.salary_min || errors.salary_max}
                      </p>
                    )}
                  </div>
                </div>
              )}
            </div>
          </Card>

          {/* Section 2: Compensation */}
          <Card>
            <h2 className="fm-card-title" style={{ margin: '0 0 14px' }}>
              Transparent Compensation
            </h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {!job && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
                  {renderControl('salary_min', 'Minimum Base Pay')}
                  {renderControl('salary_max', 'Maximum Base Pay')}
                </div>
              )}
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
                {renderControl('currency', 'Currency (ISO code)')}
                {renderControl('salary_period', 'Salary Period', [
                  ['annual', 'Annual'],
                  ['monthly', 'Monthly'],
                ])}
              </div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14 }}>
                {renderControl('equity_min_pct', 'Minimum Equity (%)')}
                {renderControl('equity_max_pct', 'Maximum Equity (%)')}
              </div>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13, color: 'var(--fm-ink)' }}>
                <input
                  type="checkbox"
                  name="show_salary_publicly"
                  checked={form.show_salary_publicly}
                  onChange={change}
                />
                Show salary publicly
              </label>
            </div>
          </Card>

          {/* Section 3: Scope & Requirements */}
          <Card>
            <h2 className="fm-card-title" style={{ margin: '0 0 14px' }}>
              Job Scope & Requirements
            </h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {renderTextarea('description', 'Role Overview & Responsibilities', 4)}
              {renderTextarea('requirements', 'Must-have Skills & Qualifications', 3)}
              {renderControl('visibility', 'Visibility', [
                ['public', 'Public on Jobs marketplace'],
                ['platform_members', 'Platform members only'],
                ['link_only', 'Link only'],
              ])}
            </div>
          </Card>

          {/* Section 4: Fair Hiring */}
          <Card variant="soft">
            <label style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 13, color: 'var(--fm-muted)', lineHeight: 1.55 }}>
              <input
                name="fair_hiring_confirmed"
                type="checkbox"
                checked={form.fair_hiring_confirmed}
                onChange={change}
                style={{ marginTop: 3 }}
              />
              <span>
                I confirm that this job opening adheres to platform fair hiring policies, does not collect application fees, and offers legitimate employment terms.
              </span>
            </label>
            {errors.fair_hiring_confirmed && (
              <p role="alert" style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                {errors.fair_hiring_confirmed}
              </p>
            )}
          </Card>

          {/* Footer */}
          <Card>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'flex-end', gap: 10 }}>
              <Link href={back} className="fm-btn fm-btn--ghost">
                Cancel
              </Link>
              {!job && (
                <Button type="submit" value="save" variant="ghost" loading={busy}>
                  Save Draft
                </Button>
              )}
              <Button type="submit" value={job ? 'save' : 'publish'} variant="primary" loading={busy}>
                <Icon name="done" size={16} />
                {busy
                  ? 'Saving…'
                  : job
                    ? 'Save Job Opening'
                    : saved
                      ? 'Retry Publish'
                      : 'Publish Job Post'}
              </Button>
            </div>
          </Card>
        </fieldset>
      </form>
    </div>
  );
}
