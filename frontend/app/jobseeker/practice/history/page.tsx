'use client';

import React, { Suspense, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  SkeletonCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, type UserMeRead } from '@/lib/api/client';
import { useCareerResource, dateLabel, errorLabel } from '@/components/career-data';
import { useAuth } from '@/lib/auth-context';
import { PracticeHistorySkeletonContent } from './loading';

function PracticeHistoryContent() {
  const { user } = useAuth() as { user: UserMeRead | null };
  const { toast } = useToast();
  const [search, setSearch] = useState('');
  const [offset, setOffset] = useState(0);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionError, setActionError] = useState('');

  const sessionsRes = useCareerResource(
    `practice:history:${offset}`,
    (signal) =>
      api.practice.listSessions(
        { limit: 20, offset, sort: 'created_at', order: 'desc' },
        signal
      )
  );

  const sessions = useMemo(() => sessionsRes.data?.items || [], [sessionsRes.data]);
  const total = sessionsRes.data?.total ?? 0;

  const filtered = useMemo(() => {
    if (!search.trim()) return sessions;
    const q = search.toLowerCase();
    return sessions.filter((s) =>
      `${s.title || ''} ${s.target_role || ''} ${s.focus_area || ''}`.toLowerCase().includes(q)
    );
  }, [sessions, search]);

  const handleDelete = async (id: string) => {
    setBusyId(id);
    setActionError('');
    try {
      await api.practice.deleteSession(id);
      toast({ title: 'Practice session deleted.' });
      sessionsRes.reload();
    } catch (err) {
      const msg = errorLabel(err);
      setActionError(msg);
      toast({ title: msg, variant: 'warn' });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      <div className="space-y-6" style={{ maxWidth: 1040, paddingBottom: 40 }}>
        <PageHeader
          title="Past Practice Sessions"
          subtitle="Review your historical transcripts, AI rubrics, and track delivery improvements over time."
          breadcrumbs={[
            { label: 'Interview practice', href: '/jobseeker/practice' },
            { label: 'Session History' },
          ]}
          actions={
            <Link href="/jobseeker/practice/new" className="fm-btn fm-btn--primary" style={{ color: '#fff' }}>
              <Icon name="add" size={16} />
              New Practice Session
            </Link>
          }
        />

        <Card>
          <div style={{ maxWidth: 360, position: 'relative' }}>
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
              aria-label="Search past sessions"
              placeholder="Search by role or focus area..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="fm-input"
              style={{ paddingLeft: 40 }}
            />
          </div>
        </Card>

        {actionError && (
          <Banner>
            <strong>Action error:</strong> {actionError}
          </Banner>
        )}

        {sessionsRes.loading ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <SkeletonCard />
            <SkeletonCard />
            <SkeletonCard />
          </div>
        ) : sessionsRes.error ? (
          <Banner
            action={
              <Button variant="ghost" className="fm-btn--sm" onClick={sessionsRes.reload}>
                Retry
              </Button>
            }
          >
            <strong>Could not load sessions:</strong> {errorLabel(sessionsRes.error)}
          </Banner>
        ) : filtered.length === 0 ? (
          <Card>
            <EmptyState
              icon="practice"
              title="No practice sessions found"
              description="Start a new AI practice session to build your history."
              actionLabel={search.trim() ? 'Clear search' : 'New Practice Session'}
              actionHref={search.trim() ? undefined : '/jobseeker/practice/new'}
              onAction={search.trim() ? () => setSearch('') : undefined}
            />
          </Card>
        ) : (
          <>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {filtered.map((s) => {
                const isCompleted = s.status === 'completed';
                const mins =
                  s.duration_sec != null ? `${Math.max(1, Math.round(s.duration_sec / 60))} min` : '—';
                return (
                  <Card key={s.id}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                          <h2 className="fm-display" style={{ margin: 0, fontSize: 15, fontWeight: 700, color: 'var(--fm-ink)', overflowWrap: 'anywhere' }}>
                            {s.title || s.target_role || 'Practice Session'}
                          </h2>
                          {s.score != null ? (
                            <Badge variant="soft">Score: {s.score}%</Badge>
                          ) : (
                            <Badge variant="neutral">{s.status.replace('_', ' ')}</Badge>
                          )}
                          {s.focus_area && <Badge variant="neutral">{s.focus_area}</Badge>}
                        </div>
                        <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                          {dateLabel(s.created_at)} · Duration: {mins} · {s.question_count} questions
                        </p>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <Link
                          href={
                            isCompleted
                              ? `/jobseeker/practice/${s.id}/report`
                              : `/jobseeker/practice/${s.id}`
                          }
                          className="fm-btn fm-btn--primary fm-btn--sm"
                          style={{ backgroundColor: 'var(--fm-green)', color: '#fff' }}
                        >
                          {isCompleted ? 'View Report' : 'Continue'}
                          <Icon name={isCompleted ? 'documents' : 'practice'} size={14} />
                        </Link>
                        <Button
                          variant="ghost"
                          className="fm-btn--sm"
                          disabled={busyId === s.id}
                          onClick={() => handleDelete(s.id)}
                          aria-label="Delete session"
                          title="Delete session"
                        >
                          <Icon name="delete" size={14} />
                        </Button>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>

            {total > 20 && (
              <nav
                aria-label="Sessions pagination"
                style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, fontSize: 12, color: 'var(--fm-muted)' }}
              >
                <Button
                  variant="ghost"
                  className="fm-btn--sm"
                  disabled={!offset}
                  onClick={() => setOffset(Math.max(0, offset - 20))}
                >
                  Previous
                </Button>
                <span>
                  {offset + 1}–{Math.min(offset + 20, total)} of {total}
                </span>
                <Button
                  variant="ghost"
                  className="fm-btn--sm"
                  disabled={offset + 20 >= total}
                  onClick={() => setOffset(offset + 20)}
                >
                  Next
                </Button>
              </nav>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}

export default function PracticeHistoryPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><PracticeHistorySkeletonContent /></AppShell>}>
        <PracticeHistoryContent />
      </Suspense>
    </ToastProvider>
  );
}
