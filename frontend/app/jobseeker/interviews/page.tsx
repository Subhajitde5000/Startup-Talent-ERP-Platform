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
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { useCareerResource } from '@/components/career-data';
import { api, ApiError, type UserMeRead } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { InterviewsSkeletonContent } from './loading';

interface InterviewParticipant {
  user_id?: string | null;
  side?: string;
  display_name?: string;
  response?: string | null;
}

interface InterviewRecord {
  id: string;
  application_id?: string;
  job_title: string;
  company_name: string;
  format: string;
  status: string;
  scheduled_at: string;
  duration_min?: number | null;
  location?: string | null;
  meeting_url?: string | null;
  participants: InterviewParticipant[];
}

const formatLabel = (format: string) =>
  ({ video: 'Video Call', phone: 'Phone Call', onsite: 'On-site', async: 'Async' })[format] || format;

const whenLabel = (iso: string) => {
  const d = new Date(iso);
  return {
    date: d.toLocaleDateString('en-IN', { weekday: 'long', day: '2-digit', month: 'short', year: 'numeric' }),
    time: d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }),
  };
};

const LIVE = ['scheduled', 'confirmed'];

function InterviewsContent() {
  const { user } = useAuth() as { user: UserMeRead | null };
  const { toast } = useToast();
  const [tab, setTab] = useState('Upcoming');
  const [search, setSearch] = useState('');
  const [responding, setResponding] = useState({ id: '', busy: false, error: '' });

  const resource = useCareerResource('jobseeker-interviews', async (signal) => {
    const apps = await api.careers.applications({ limit: 100 }, signal);
    const pages = await Promise.all(
      apps.items.map((app) => api.interviews.candidateList(app.id, { limit: 100 }, signal))
    );
    return pages.flatMap((page, i) =>
      page.items.map((item) => ({ ...item, application_id: apps.items[i].id }))
    ) as InterviewRecord[];
  });

  const interviews = resource.data || [];
  const myResponse = (item: InterviewRecord) =>
    item.participants.find((p) => p.user_id === user?.id)?.response ?? null;
  const upcoming = interviews.filter((i) => LIVE.includes(i.status) && new Date(i.scheduled_at) > new Date());
  const needsAction = upcoming.filter((i) => myResponse(i) === null);
  const past = interviews.filter((i) => !LIVE.includes(i.status) || new Date(i.scheduled_at) <= new Date());

  const filtered = (tab === 'Upcoming' ? upcoming : tab === 'Needs action' ? needsAction : past).filter((i) => {
    if (!search.trim()) return true;
    const hay = `${i.job_title} ${i.company_name}`.toLowerCase();
    return hay.includes(search.toLowerCase());
  });

  const respond = async (item: InterviewRecord, response: 'accepted' | 'tentative' | 'declined') => {
    setResponding({ id: item.id, busy: true, error: '' });
    try {
      await api.interviews.respond(item.id, { response });
      toast({ title: `Response "${response}" recorded.` });
      resource.reload();
    } catch (error) {
      const msg = error instanceof ApiError ? error.message : 'Could not send your response. Please try again.';
      setResponding({ id: item.id, busy: false, error: msg });
      toast({ title: msg, variant: 'warn' });
    }
  };

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      <div className="space-y-6" style={{ maxWidth: 1040 }}>
        <PageHeader
          title="Interview Schedule & Preparation"
          subtitle="Confirmed video calls, slot confirmations, and tailored AI interview prep sessions."
          actions={
            <Link href="/jobseeker/practice/new" className="fm-btn fm-btn--primary" style={{ color: '#fff' }}>
              <Icon name="practice" size={16} />
              Start AI Practice
            </Link>
          }
        />

        {/* Filter Card */}
        <Card>
          <div style={{ overflowX: 'auto', minWidth: 0, paddingBottom: 4 }}>
            <FilterChips
              ariaLabel="Filter interviews"
              value={tab}
              onChange={setTab}
              options={[
                { value: 'Upcoming', label: `Upcoming (${upcoming.length})` },
                { value: 'Needs action', label: `Needs action (${needsAction.length})` },
                { value: 'Past', label: `Past (${past.length})` },
              ]}
            />
          </div>

          <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--fm-border)', maxWidth: 360, position: 'relative' }}>
            <span
              aria-hidden="true"
              style={{
                position: 'absolute',
                left: 14,
                top: 'calc(50% + 6px)',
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
              aria-label="Search interviews"
              placeholder="Search by role or company..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="fm-input"
              style={{ paddingLeft: 40 }}
            />
          </div>
        </Card>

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
            <strong>Could not load interviews:</strong>{' '}
            {resource.error instanceof ApiError
              ? resource.error.message
              : 'Could not load your interviews. Please try again.'}
          </Banner>
        ) : filtered.length === 0 ? (
          <Card>
            <EmptyState
              icon="calendar"
              title={`No ${tab.toLowerCase()} interviews`}
              description={
                tab === 'Upcoming'
                  ? 'When employers shortlist your profile and propose interview slots, they will appear here.'
                  : tab === 'Needs action'
                    ? 'All clear! No pending interview actions required.'
                    : 'Completed and cancelled interviews will appear here.'
              }
              actionLabel="Prepare with AI Practice"
              actionHref="/jobseeker/practice"
            />
          </Card>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {filtered.map((item) => {
              const { date, time } = whenLabel(item.scheduled_at);
              const interviewers = item.participants
                .filter((p) => p.side === 'interviewer')
                .map((p) => p.display_name)
                .filter(Boolean);
              const pending = LIVE.includes(item.status) && myResponse(item) === null;

              return (
                <Card key={item.id}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                        <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700, color: 'var(--fm-ink)', overflowWrap: 'anywhere' }}>
                          {item.job_title}
                        </h2>
                        <Badge variant="soft">{formatLabel(item.format)}</Badge>
                        <Badge variant="neutral">{item.status}</Badge>
                      </div>
                      <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)', overflowWrap: 'anywhere' }}>
                        with <strong style={{ color: 'var(--fm-ink)' }}>{item.company_name}</strong>
                        {interviewers.length > 0 ? ` · ${interviewers.join(', ')}` : ''}
                      </p>
                    </div>

                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                      {item.meeting_url && (
                        <a
                          href={item.meeting_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="fm-btn fm-btn--primary fm-btn--sm"
                          style={{ color: '#fff' }}
                        >
                          <Icon name="openElsewhere" size={14} />
                          Join Call
                        </a>
                      )}
                      <Link
                        href={`/jobseeker/practice/new?role=${encodeURIComponent(item.job_title)}`}
                        className="fm-btn fm-btn--ghost fm-btn--sm"
                      >
                        <Icon name="practice" size={14} />
                        AI Prep Drill
                      </Link>
                    </div>
                  </div>

                  {pending && (
                    <div
                      style={{
                        marginTop: 14,
                        borderRadius: 'var(--fm-r-sm)',
                        border: '1px solid var(--fm-border)',
                        background: 'var(--fm-bg)',
                        padding: 14,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 10,
                      }}
                    >
                      <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: 'var(--fm-ink)' }}>
                        The employer is waiting for your response to this slot.
                      </p>
                      {responding.id === item.id && responding.error && (
                        <p role="alert" style={{ margin: 0, fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                          {responding.error}
                        </p>
                      )}
                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                        {(
                          [
                            ['accepted', 'Accept'],
                            ['tentative', 'Maybe'],
                            ['declined', 'Decline'],
                          ] as const
                        ).map(([value, label]) => (
                          <Button
                            key={value}
                            variant={value === 'accepted' ? 'primary' : 'ghost'}
                            className="fm-btn--sm"
                            disabled={responding.busy}
                            onClick={() => respond(item, value)}
                          >
                            {label}
                          </Button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div
                    style={{
                      marginTop: 14,
                      paddingTop: 12,
                      borderTop: '1px solid var(--fm-border)',
                      display: 'flex',
                      flexWrap: 'wrap',
                      alignItems: 'center',
                      gap: 12,
                      fontSize: 12,
                      color: 'var(--fm-muted)',
                    }}
                  >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <Icon name="calendar" size={14} />
                      {date}
                    </span>
                    <span>·</span>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <Icon name="activity" size={14} />
                      {time} ({item.duration_min} mins)
                    </span>
                    {item.location && (
                      <>
                        <span>·</span>
                        <span style={{ fontWeight: 600, color: 'var(--fm-ink)', overflowWrap: 'anywhere' }}>
                          {item.location}
                        </span>
                      </>
                    )}
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </div>
    </AppShell>
  );
}

export default function InterviewsPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><InterviewsSkeletonContent /></AppShell>}>
        <InterviewsContent />
      </Suspense>
    </ToastProvider>
  );
}
