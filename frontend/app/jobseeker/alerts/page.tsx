'use client';

import React, { Suspense, useState } from 'react';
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
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, type UserMeRead } from '@/lib/api/client';
import { useCareerResource, errorLabel } from '@/components/career-data';
import { fieldErrorsFrom } from '@/components/async-state';
import { useAuth } from '@/lib/auth-context';
import { AlertsSkeletonContent } from './loading';

interface AlertFormState {
  id?: string;
  title: string;
  keywords?: string;
  location?: string;
  salary_min?: string | number;
  currency?: string;
  work_mode?: string;
  employment_type?: string;
  frequency: 'instant' | 'daily' | 'weekly';
  remote_only?: boolean | null;
}

interface AlertItem {
  id: string;
  title: string;
  is_active: boolean;
  frequency: 'instant' | 'daily' | 'weekly';
  last_sent_at?: string | null;
  criteria?: Record<string, unknown> | null;
}

function AlertsContent() {
  const { user } = useAuth() as { user: UserMeRead | null };
  const { toast } = useToast();
  const [tab, setTab] = useState('Saved Searches');
  const [offset, setOffset] = useState(0);
  const [form, setForm] = useState<AlertFormState | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);

  const resource = useCareerResource(`job-alerts:${offset}`, (signal) =>
    api.jobAlerts.list({ limit: 20, offset }, signal)
  );
  const alertList = (resource.data?.items || []) as AlertItem[];
  const totalCount = resource.data?.total ?? 0;
  const pageData = resource.data;

  const run = async (action: () => Promise<unknown>, successMsg: string) => {
    setError('');
    setPending(true);
    try {
      await action();
      toast({ title: successMsg });
      resource.reload();
    } catch (e) {
      const msg = errorLabel(e);
      setError(msg);
      toast({ title: msg, variant: 'warn' });
    } finally {
      setPending(false);
    }
  };

  const togglePauseAlert = (a: AlertItem) =>
    run(
      () => api.jobAlerts.update(a.id, { is_active: !a.is_active }),
      a.is_active ? 'Alert paused.' : 'Alert resumed.'
    );

  const deleteAlert = (a: AlertItem) =>
    run(async () => {
      await api.jobAlerts.delete(a.id);
      if (alertList.length === 1 && offset) setOffset(Math.max(0, offset - 20));
    }, 'Alert deleted.');

  const submit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (!form) return;
    setErrors({});
    setError('');
    setPending(true);
    const criteria = {
      keywords: form.keywords || null,
      location: form.location || null,
      work_mode: (form.work_mode || null) as 'onsite' | 'hybrid' | 'remote' | null,
      employment_type: (form.employment_type || null) as
        | 'full_time'
        | 'part_time'
        | 'contract'
        | 'internship'
        | 'temporary'
        | null,
      salary_min: form.salary_min || null,
      currency: form.currency || null,
      remote_only: form.remote_only ?? null,
    };
    try {
      if (form.id) {
        await api.jobAlerts.update(form.id, {
          title: form.title,
          criteria,
          frequency: form.frequency,
        });
        toast({ title: 'Alert updated.' });
      } else {
        await api.jobAlerts.create({
          title: form.title,
          criteria,
          frequency: form.frequency,
        });
        toast({ title: 'Search alert created.' });
      }
      setForm(null);
      resource.reload();
    } catch (err) {
      setErrors(fieldErrorsFrom(err) as Record<string, string>);
      const msg = errorLabel(err);
      setError(msg);
      toast({ title: msg, variant: 'warn' });
    } finally {
      setPending(false);
    }
  };

  const savedSearchesContent = (
    <div className="space-y-4">
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
        <div>
          <h2 className="fm-display" style={{ margin: 0, fontSize: 17, fontWeight: 700 }}>
            Search Alerts ({totalCount})
          </h2>
          <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
            Manage your saved search criteria and desired frequency.
          </p>
        </div>
        <Button
          variant="primary"
          className="fm-btn--sm"
          onClick={() => {
            setErrors({});
            setForm({ title: '', frequency: 'daily' });
          }}
        >
          <Icon name="add" size={14} />
          New Search Alert
        </Button>
      </div>

      {resource.loading ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <SkeletonCard />
          <SkeletonCard />
        </div>
      ) : resource.error ? (
        <Banner
          action={
            <Button variant="ghost" className="fm-btn--sm" onClick={resource.reload}>
              Retry
            </Button>
          }
        >
          <strong>Could not load alerts:</strong> {errorLabel(resource.error)}
        </Banner>
      ) : alertList.length === 0 ? (
        <Card>
          <EmptyState
            icon="notifications"
            title="No saved search alerts"
            description="You have no saved search alerts. Create one to store your criteria."
            actionLabel="New Search Alert"
            onAction={() => {
              setErrors({});
              setForm({ title: '', frequency: 'daily' });
            }}
          />
        </Card>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {alertList.map((a) => {
            const criteriaText =
              Object.entries(a.criteria || {})
                .filter(([, v]) => v !== null && v !== false && v !== '')
                .map(([k, v]) => `${k.replaceAll('_', ' ')}: ${v}`)
                .join(' · ') || 'Any job';

            return (
              <Card key={a.id}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                      <h3 style={{ margin: 0, fontSize: 15, fontWeight: 700, color: 'var(--fm-ink)', overflowWrap: 'anywhere' }}>
                        {a.title}
                      </h3>
                      <Badge variant={a.is_active ? 'soft' : 'neutral'}>
                        {a.is_active ? 'Active' : 'Paused'}
                      </Badge>
                    </div>
                    <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--fm-muted)', overflowWrap: 'anywhere' }}>
                      Criteria: {criteriaText}
                    </p>
                  </div>

                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <Button
                      variant="ghost"
                      className="fm-btn--sm"
                      onClick={() => {
                        setErrors({});
                        setForm({
                          id: a.id,
                          title: a.title,
                          frequency: a.frequency,
                          keywords: (a.criteria?.keywords as string) || '',
                          location: (a.criteria?.location as string) || '',
                          salary_min: (a.criteria?.salary_min as string | number) || '',
                          currency: (a.criteria?.currency as string) || '',
                          work_mode: (a.criteria?.work_mode as string) || '',
                          employment_type: (a.criteria?.employment_type as string) || '',
                          remote_only: (a.criteria?.remote_only as boolean | null) ?? null,
                        });
                      }}
                    >
                      <Icon name="edit" size={14} />
                      Edit
                    </Button>
                    <Button
                      variant="ghost"
                      className="fm-btn--sm"
                      disabled={pending}
                      onClick={() => togglePauseAlert(a)}
                      aria-label={!a.is_active ? 'Resume alert' : 'Pause alert'}
                      title={!a.is_active ? 'Resume' : 'Pause'}
                    >
                      {!a.is_active ? 'Resume' : 'Pause'}
                    </Button>
                    <Button
                      variant="ghost"
                      className="fm-btn--sm"
                      disabled={pending}
                      onClick={() => deleteAlert(a)}
                      aria-label="Delete alert"
                      title="Delete alert"
                    >
                      <Icon name="delete" size={14} />
                    </Button>
                  </div>
                </div>

                <div
                  style={{
                    marginTop: 12,
                    paddingTop: 10,
                    borderTop: '1px solid var(--fm-border)',
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'center',
                    gap: 10,
                    fontSize: 12,
                    color: 'var(--fm-muted)',
                  }}
                >
                  <span>Delivery not yet available</span>
                  <span>·</span>
                  <span>Frequency: {a.frequency}</span>
                  <span>·</span>
                  <span>Last run: {a.last_sent_at ? new Date(a.last_sent_at).toLocaleString() : 'Not sent'}</span>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {pageData && pageData.total > pageData.limit && (
        <nav
          aria-label="Job alerts pagination"
          style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, fontSize: 12, color: 'var(--fm-muted)' }}
        >
          <Button
            variant="ghost"
            className="fm-btn--sm"
            disabled={!pageData.offset}
            onClick={() => setOffset(Math.max(0, pageData.offset - pageData.limit))}
          >
            Previous
          </Button>
          <span>
            {pageData.offset + 1}–{Math.min(pageData.offset + pageData.limit, pageData.total)} of {pageData.total}
          </span>
          <Button
            variant="ghost"
            className="fm-btn--sm"
            disabled={pageData.offset + pageData.limit >= pageData.total}
            onClick={() => setOffset(pageData.offset + pageData.limit)}
          >
            Next
          </Button>
        </nav>
      )}
    </div>
  );

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      <div className="space-y-6" style={{ maxWidth: 1040 }}>
        <PageHeader
          title="Job Alerts & Saved Searches"
          subtitle="Save search criteria and track desired notification frequency."
          actions={
            <Button
              variant="primary"
              onClick={() => {
                setErrors({});
                setForm({ title: '', frequency: 'daily' });
              }}
            >
              <Icon name="add" size={16} />
              New Search Alert
            </Button>
          }
        />

        <Banner>
          <span>Saved searches are stored here. Delivery of alerts is not available yet.</span>
        </Banner>

        {error && (
          <Banner>
            <strong>Action error:</strong> {error}
          </Banner>
        )}

        <Tabs
          value={tab}
          onValueChange={setTab}
          items={[
            {
              value: 'Recommended',
              label: 'Recommended',
              content: (
                <Card>
                  <EmptyState
                    icon="readiness"
                    title="Recommendations are not available yet"
                    description="Check back once personalized role matching is enabled for your account."
                    actionLabel="Browse open roles"
                    actionHref="/jobseeker/jobs"
                  />
                </Card>
              ),
            },
            {
              value: 'Saved Searches',
              label: resource.loading ? 'Saved Searches' : `Saved Searches (${totalCount})`,
              content: savedSearchesContent,
            },
            {
              value: 'Alerts Feed',
              label: 'Alerts Feed',
              content: (
                <Card>
                  <EmptyState
                    icon="notifications"
                    title="Alert delivery is not available yet"
                    description="Matching job notifications will appear here once alert delivery launches."
                    actionLabel="View Saved Searches"
                    onAction={() => setTab('Saved Searches')}
                  />
                </Card>
              ),
            },
            {
              value: 'Preferences',
              label: 'Preferences',
              content: (
                <Card>
                  <EmptyState
                    icon="settings"
                    title="Delivery preferences are not available yet"
                    description="Email and push delivery schedules will be configurable here soon."
                    actionLabel="View Saved Searches"
                    onAction={() => setTab('Saved Searches')}
                  />
                </Card>
              ),
            },
          ]}
        />

        {/* Create / Edit Search Alert Modal */}
        <Modal
          open={Boolean(form)}
          onOpenChange={(open) => {
            if (!open) setForm(null);
          }}
          title={form?.id ? 'Edit alert' : 'New search alert'}
          description="Save keywords, location, compensation, and frequency."
          footer={
            <>
              <Button variant="ghost" onClick={() => setForm(null)}>
                Cancel
              </Button>
              <Button type="submit" form="alert-form" variant="primary" disabled={pending}>
                Save alert
              </Button>
            </>
          }
        >
          {form && (
            <form id="alert-form" onSubmit={submit} className="space-y-4">
              {(['title', 'keywords', 'location', 'salary_min', 'currency'] as const).map((name) => (
                <div key={name}>
                  <label
                    htmlFor={`alert-${name}`}
                    style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4, textTransform: 'capitalize' }}
                  >
                    {name.replaceAll('_', ' ')}
                  </label>
                  <input
                    id={`alert-${name}`}
                    value={String(form[name] ?? '')}
                    onChange={(e) => setForm({ ...form, [name]: e.target.value })}
                    className="fm-input"
                  />
                  {errors[name] && (
                    <p role="alert" style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                      {errors[name]}
                    </p>
                  )}
                </div>
              ))}

              {(
                [
                  ['work_mode', ['onsite', 'hybrid', 'remote']],
                  ['employment_type', ['full_time', 'part_time', 'contract', 'internship', 'temporary']],
                  ['frequency', ['instant', 'daily', 'weekly']],
                ] as const
              ).map(([name, values]) => (
                <div key={name}>
                  <label
                    htmlFor={`alert-${name}`}
                    style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 4, textTransform: 'capitalize' }}
                  >
                    {name.replaceAll('_', ' ')}
                  </label>
                  <select
                    id={`alert-${name}`}
                    value={String(form[name] ?? '')}
                    onChange={(e) => setForm({ ...form, [name]: e.target.value })}
                    className="fm-select"
                  >
                    {name !== 'frequency' && <option value="">Any</option>}
                    {values.map((v) => (
                      <option value={v} key={v}>
                        {v.replaceAll('_', ' ')}
                      </option>
                    ))}
                  </select>
                  {errors[name] && (
                    <p role="alert" style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                      {errors[name]}
                    </p>
                  )}
                </div>
              ))}
            </form>
          )}
        </Modal>
      </div>
    </AppShell>
  );
}

export default function AlertsPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><AlertsSkeletonContent /></AppShell>}>
        <AlertsContent />
      </Suspense>
    </ToastProvider>
  );
}
