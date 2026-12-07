'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  SkeletonCard,
  SkeletonTable,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, type UserMeRead } from '@/lib/api/client';
import { useCareerResource, errorLabel } from '@/components/career-data';
import { fieldErrorsFrom } from '@/components/async-state';
import { useAuth } from '@/lib/auth-context';
import { SavedJobsSkeletonContent } from './loading';

interface SavedJobView {
  id: string;
  title: string;
  status: string;
  company: string;
  logo: string;
  loc: string;
  type: string;
  note: string;
  salary: string;
  deadline?: string | null;
  available: boolean;
}

function SavedJobsContent() {
  const { user } = useAuth() as { user: UserMeRead | null };
  const { toast } = useToast();
  const [tab, setTab] = useState('All');
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [editingNoteId, setEditingNoteId] = useState<string | null>(null);
  const [noteDraft, setNoteDraft] = useState('');
  const [offset, setOffset] = useState(0);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [pending, setPending] = useState(false);

  const resource = useCareerResource(`saved-jobs:${offset}`, (signal) =>
    api.savedJobs.list({ limit: 20, offset }, signal)
  );

  const savedList: SavedJobView[] = (resource.data?.items || []).map((row) => ({
    id: row.job_id,
    title: row.job?.title || 'Job unavailable',
    status: row.status,
    company: row.job?.org_name || '',
    logo: row.job?.org_name?.[0] || 'J',
    loc: row.job?.location || 'Location not specified',
    type: row.job?.employment_type?.replaceAll('_', ' ') || '',
    note: row.note || '',
    salary:
      row.job?.salary_min || row.job?.salary_max
        ? `${row.job.currency} ${row.job.salary_min || '—'} – ${row.job.salary_max || '—'} / ${row.job.salary_period}`
        : 'Salary not disclosed',
    deadline: row.job?.application_deadline,
    available: Boolean(row.job),
  }));

  const filtered = savedList.filter((j) => {
    if (tab === 'Open') return j.status === 'open';
    if (tab === 'Closing soon') {
      return (
        j.status === 'open' &&
        Boolean(j.deadline) &&
        new Date(j.deadline as string) >= new Date() &&
        new Date(j.deadline as string) <= new Date(Date.now() + 7 * 86400000)
      );
    }
    return true;
  });

  const handleRemove = async (id: string) => {
    setPending(true);
    setError('');
    try {
      await api.savedJobs.delete(id);
      toast({ title: 'Removed from saved jobs.' });
      if (savedList.length === 1 && offset) setOffset(Math.max(0, offset - 20));
      else resource.reload();
    } catch (err) {
      const msg = errorLabel(err);
      setError(msg);
      toast({ title: msg, variant: 'warn' });
    } finally {
      setPending(false);
    }
  };

  const handleSaveNote = async (id: string, text: string) => {
    setPending(true);
    setError('');
    setFieldErrors({});
    try {
      await api.savedJobs.update(id, { note: text || null });
      setEditingNoteId(null);
      toast({ title: 'Note saved.' });
      resource.reload();
    } catch (err) {
      const msg = errorLabel(err);
      setError(msg);
      setFieldErrors(fieldErrorsFrom(err) as Record<string, string>);
      toast({ title: msg, variant: 'warn' });
    } finally {
      setPending(false);
    }
  };

  const totalCount = resource.data?.total ?? 0;
  const pageData = resource.data;

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      <div className="space-y-6" style={{ maxWidth: 1040 }}>
        <PageHeader
          title="Saved Jobs & Bookmarks"
          subtitle="Keep track of roles you're considering and attach private application notes."
          actions={
            <>
              <Button
                variant={viewMode === 'cards' ? 'dark' : 'ghost'}
                className="fm-btn--sm"
                aria-label="Card view"
                aria-pressed={viewMode === 'cards'}
                onClick={() => setViewMode('cards')}
              >
                <Icon name="shortlist" size={14} />
                Cards
              </Button>
              <Button
                variant={viewMode === 'table' ? 'dark' : 'ghost'}
                className="fm-btn--sm"
                aria-label="Table view"
                aria-pressed={viewMode === 'table'}
                onClick={() => setViewMode('table')}
              >
                <Icon name="tasks" size={14} />
                Table
              </Button>
              <Link
                href="/jobseeker/jobs"
                className="fm-btn fm-btn--primary fm-btn--sm"
                style={{ backgroundColor: 'var(--fm-green-soft)', color: 'var(--fm-green-deep)' }}
              >
                <Icon name="search" size={14} />
                Discover Open Roles
              </Link>
            </>
          }
        />

        <FilterChips
          ariaLabel="Filter saved jobs"
          value={tab}
          onChange={setTab}
          options={[
            { value: 'All', label: resource.loading ? 'All' : `All (${totalCount})` },
            { value: 'Open', label: 'Open' },
            { value: 'Closing soon', label: 'Closing soon' },
          ]}
        />

        {error && (
          <Banner>
            <strong>Action error:</strong> {error}
          </Banner>
        )}

        {resource.loading ? (
          viewMode === 'table' ? (
            <Card>
              <SkeletonTable rows={4} />
            </Card>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <SkeletonCard />
              <SkeletonCard />
              <SkeletonCard />
            </div>
          )
        ) : resource.error ? (
          <Banner
            action={
              <Button variant="ghost" className="fm-btn--sm" onClick={resource.reload}>
                Retry
              </Button>
            }
          >
            <strong>Could not load saved jobs:</strong> {errorLabel(resource.error)}
          </Banner>
        ) : filtered.length === 0 ? (
          <Card>
            <EmptyState
              icon="shortlist"
              title="No saved jobs found"
              description={
                tab !== 'All' && savedList.length > 0
                  ? 'No saved roles on this page match the selected filter.'
                  : 'Bookmark open roles while browsing to compare them and keep private notes here.'
              }
              actionLabel={tab !== 'All' && savedList.length > 0 ? 'Show all saved' : 'Discover Open Roles'}
              actionHref={tab !== 'All' && savedList.length > 0 ? undefined : '/jobseeker/jobs'}
              onAction={tab !== 'All' && savedList.length > 0 ? () => setTab('All') : undefined}
            />
          </Card>
        ) : viewMode === 'cards' ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {tab !== 'All' && totalCount > 20 && (
              <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)' }}>
                Filters apply to the current page.
              </p>
            )}
            {filtered.map((job) => {
              const isEditing = editingNoteId === job.id;
              const statusLabel = job.status ? job.status[0].toUpperCase() + job.status.slice(1) : 'Unavailable';
              const badgeVariant = job.status === 'open' ? 'soft' : 'neutral';
              return (
                <Card key={job.id}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flex: 1, minWidth: 0 }}>
                      <span
                        aria-hidden="true"
                        style={{
                          width: 44,
                          height: 44,
                          borderRadius: 'var(--fm-r-sm)',
                          background: 'var(--fm-track)',
                          border: '1px solid var(--fm-border)',
                          display: 'grid',
                          placeItems: 'center',
                          fontWeight: 700,
                          fontSize: 16,
                          color: 'var(--fm-ink)',
                          flexShrink: 0,
                        }}
                      >
                        {job.logo}
                      </span>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                          {job.available ? (
                            <Link
                              href={`/jobseeker/jobs/${job.id}`}
                              style={{ fontSize: 15, fontWeight: 700, color: 'var(--fm-ink)', textDecoration: 'none', overflowWrap: 'anywhere' }}
                            >
                              {job.title}
                            </Link>
                          ) : (
                            <span style={{ fontSize: 15, fontWeight: 700, color: 'var(--fm-ink)' }}>{job.title}</span>
                          )}
                          <Badge variant={badgeVariant}>{statusLabel}</Badge>
                        </div>
                        <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-muted)', overflowWrap: 'anywhere' }}>
                          {[job.company, job.loc, job.type].filter(Boolean).join(' · ')}
                        </p>
                        <p style={{ margin: '4px 0 0', fontSize: 13, fontWeight: 600, color: 'var(--fm-ink)' }}>
                          {job.salary}
                        </p>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      {job.available && job.status === 'open' && (
                        <Link
                          href={`/jobseeker/jobs/${job.id}/apply`}
                          className="fm-btn fm-btn--primary fm-btn--sm"
                          style={{ color: '#fff' }}
                        >
                          Apply
                          <Icon name="next" size={14} />
                        </Link>
                      )}
                      <Button
                        variant="ghost"
                        className="fm-btn--sm"
                        disabled={pending}
                        onClick={() => handleRemove(job.id)}
                        aria-label="Remove bookmark"
                        title="Remove bookmark"
                      >
                        <Icon name="delete" size={14} />
                      </Button>
                    </div>
                  </div>

                  {/* Private Note Section */}
                  <div
                    style={{
                      marginTop: 14,
                      borderRadius: 'var(--fm-r-sm)',
                      border: '1px solid var(--fm-border)',
                      background: 'var(--fm-bg)',
                      padding: 12,
                      fontSize: 12,
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 6 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, color: 'var(--fm-muted)' }}>
                        <Icon name="edit" size={13} />
                        Private Note
                      </span>
                      {!isEditing && (
                        <Button
                          variant="ghost"
                          className="fm-btn--sm"
                          onClick={() => {
                            setEditingNoteId(job.id);
                            setNoteDraft(job.note);
                            setFieldErrors({});
                          }}
                        >
                          {job.note ? 'Edit Note' : '+ Add Note'}
                        </Button>
                      )}
                    </div>

                    {isEditing ? (
                      <div className="space-y-2">
                        <input
                          type="text"
                          aria-label="Private note"
                          value={noteDraft}
                          onChange={(e) => setNoteDraft(e.target.value)}
                          maxLength={2000}
                          placeholder="Add a private note"
                          className="fm-input"
                        />
                        {fieldErrors.note && (
                          <p role="alert" style={{ margin: 0, fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                            {fieldErrors.note}
                          </p>
                        )}
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                          <Button variant="ghost" className="fm-btn--sm" onClick={() => setEditingNoteId(null)}>
                            Cancel
                          </Button>
                          <Button
                            variant="primary"
                            className="fm-btn--sm"
                            disabled={pending}
                            onClick={() => handleSaveNote(job.id, noteDraft)}
                          >
                            Save
                          </Button>
                        </div>
                      </div>
                    ) : (
                      <p style={{ margin: 0, color: 'var(--fm-muted)', fontStyle: 'italic', overflowWrap: 'anywhere' }}>
                        {job.note || 'No notes added yet. Click to keep private notes for this role.'}
                      </p>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        ) : (
          <Card>
            <div style={{ overflowX: 'auto', minWidth: 0 }}>
              <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--fm-border)', color: 'var(--fm-muted)', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                    <th style={{ padding: '10px 12px' }}>Role & Company</th>
                    <th style={{ padding: '10px 12px' }}>Location</th>
                    <th style={{ padding: '10px 12px' }}>Compensation</th>
                    <th style={{ padding: '10px 12px' }}>Status</th>
                    <th style={{ padding: '10px 12px', textAlign: 'right' }}>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((job) => {
                    const statusLabel = job.status ? job.status[0].toUpperCase() + job.status.slice(1) : 'Unavailable';
                    return (
                      <tr key={job.id} style={{ borderBottom: '1px solid var(--fm-border)' }}>
                        <td style={{ padding: '12px' }}>
                          {job.available ? (
                            <Link href={`/jobseeker/jobs/${job.id}`} style={{ fontWeight: 700, color: 'var(--fm-ink)', textDecoration: 'none', display: 'block' }}>
                              {job.title}
                            </Link>
                          ) : (
                            <span style={{ fontWeight: 700, color: 'var(--fm-ink)', display: 'block' }}>{job.title}</span>
                          )}
                          <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>{job.company}</span>
                        </td>
                        <td style={{ padding: '12px', color: 'var(--fm-muted)' }}>{job.loc}</td>
                        <td style={{ padding: '12px', fontWeight: 600, color: 'var(--fm-ink)' }}>{job.salary}</td>
                        <td style={{ padding: '12px' }}>
                          <Badge variant={job.status === 'open' ? 'soft' : 'neutral'}>{statusLabel}</Badge>
                        </td>
                        <td style={{ padding: '12px', textAlign: 'right' }}>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                            {job.available && job.status === 'open' && (
                              <Link
                                href={`/jobseeker/jobs/${job.id}/apply`}
                                className="fm-btn fm-btn--primary fm-btn--sm"
                                style={{ color: '#fff' }}
                              >
                                Apply
                              </Link>
                            )}
                            <Button
                              variant="ghost"
                              className="fm-btn--sm"
                              disabled={pending}
                              onClick={() => handleRemove(job.id)}
                              aria-label="Remove"
                              title="Remove"
                            >
                              <Icon name="delete" size={14} />
                            </Button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        )}

        {pageData && pageData.total > pageData.limit && (
          <nav
            aria-label="Saved jobs pagination"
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
    </AppShell>
  );
}

export default function SavedJobsPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><SavedJobsSkeletonContent /></AppShell>}>
        <SavedJobsContent />
      </Suspense>
    </ToastProvider>
  );
}
