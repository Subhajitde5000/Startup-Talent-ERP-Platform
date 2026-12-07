'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import {
  INTERVIEW_FORMAT_OPTIONS,
  REVIEWER_MOVE_STAGES,
  STAGE_LABELS,
  errorMessage,
  extractFieldErrors,
  formatDate,
  formatDateTime,
  formatMoney,
} from '../../../startup-hiring-shared';
import {
  AppShell,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  Modal,
  PageHeader,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { ApplicantDetailSkeleton } from './loading';

type CandTab = 'Overview' | 'Resume' | 'Interviews & feedback' | 'Notes' | 'Activity';

function stageBadgeVariant(stage: string): 'soft' | 'warn' | 'neutral' {
  if (stage === 'hired' || stage === 'offered' || stage === 'shortlisted') return 'soft';
  if (stage === 'rejected' || stage === 'withdrawn') return 'warn';
  return 'neutral';
}

function ApplicantDetailContent({ jobId, applicantId }: { jobId: string; applicantId: string }) {
  const { user } = useAuth() as { user: { id?: string; display_name?: string; avatar_url?: string } | null };
  const { toast } = useToast();

  const [org, setOrg] = useState<any>(null);
  const [orgState, setOrgState] = useState<'loading' | 'ready' | 'error' | 'empty'>('loading');
  const [orgError, setOrgError] = useState('');
  const [orgReloadKey, setOrgReloadKey] = useState(0);

  const [candTab, setCandTab] = useState<CandTab>('Overview');
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [err, setErr] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  const [app, setApp] = useState<any>(null);
  const [notes, setNotes] = useState<any[]>([]);
  const [events, setEvents] = useState<any[]>([]);
  const [interviews, setInterviews] = useState<any[]>([]);
  const [noteBody, setNoteBody] = useState('');
  const [savingNote, setSavingNote] = useState(false);

  // Schedule interview modal state
  const [scheduleOpen, setScheduleOpen] = useState(false);
  const [members, setMembers] = useState<any[]>([]);
  const [panelistIds, setPanelistIds] = useState<string[]>([]);
  const [schedDate, setSchedDate] = useState('');
  const [schedTime, setSchedTime] = useState('11:00');
  const [schedDuration, setSchedDuration] = useState(45);
  const [schedRound, setSchedRound] = useState('Technical interview');
  const [schedFormat, setSchedFormat] = useState('video');
  const [schedUrl, setSchedUrl] = useState('');
  const [schedSaving, setSchedSaving] = useState(false);
  const [schedErr, setSchedErr] = useState('');
  const [schedFieldErrors, setSchedFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    const controller = new AbortController();
    setOrgState('loading');
    setOrgError('');
    api.organizations
      .mine(controller.signal)
      .then((orgs) => {
        if (controller.signal.aborted) return;
        const found = (orgs || []).find((o) => o.type === 'startup') || null;
        setOrg(found);
        setOrgState(found ? 'ready' : 'empty');
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setOrgError(errorMessage(e, 'Could not load your startup organization.'));
        setOrgState('error');
      });
    return () => controller.abort();
  }, [orgReloadKey]);

  const myRole = org?.my_role || 'viewer';
  const isReviewer = myRole === 'owner' || myRole === 'admin' || myRole === 'member';

  useEffect(() => {
    if (!org?.id) return undefined;
    if (!isReviewer) {
      setState('ready');
      return undefined;
    }
    const controller = new AbortController();
    setState('loading');
    setErr('');
    Promise.all([
      api.applicants.get(org.id, jobId, applicantId, controller.signal),
      api.applicants.notes(org.id, jobId, applicantId, { limit: 50 }, controller.signal),
      api.applicants.history(org.id, jobId, applicantId, { limit: 50 }, controller.signal),
      api.interviews.list(org.id, { job_id: jobId, limit: 50 }, controller.signal),
    ])
      .then(([appRes, notesRes, histRes, ivRes]) => {
        if (controller.signal.aborted) return;
        setApp(appRes);
        setNotes(notesRes.items || []);
        setEvents(histRes.items || []);
        setInterviews((ivRes.items || []).filter((iv: any) => iv.application_id === applicantId));
        setState('ready');
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setErr(errorMessage(e, 'Could not load applicant details.'));
        setState('error');
      });
    return () => controller.abort();
  }, [org?.id, jobId, applicantId, isReviewer, reloadKey]);

  useEffect(() => {
    if (!scheduleOpen || !org?.id) return undefined;
    const controller = new AbortController();
    api.organizations
      .members(org.id, { limit: 100, status: 'active' })
      .then((res) => {
        if (controller.signal.aborted) return;
        const eligible = (res.items || []).filter((m) => m.role !== 'viewer');
        setMembers(eligible);
        if (eligible.length > 0 && panelistIds.length === 0) setPanelistIds([eligible[0].user_id]);
      })
      .catch(() => {});
    return () => controller.abort();
  }, [scheduleOpen, org?.id, panelistIds.length]);

  const handleStageUpdate = async (nextStage: string) => {
    if (!org?.id || !app || nextStage === app.stage) return;
    try {
      const updated = await api.applicants.update(org.id, jobId, app.id, {
        stage: nextStage as any,
        expected_stage: app.stage,
      });
      setApp(updated);
      toast({ title: `Stage updated to ${(STAGE_LABELS as Record<string, string>)[nextStage] || nextStage}.` });
      setReloadKey((k) => k + 1);
    } catch (e) {
      toast({ title: errorMessage(e, 'Could not update stage.'), variant: 'warn' });
    }
  };

  const handleAddNote = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!org?.id || !noteBody.trim()) return;
    setSavingNote(true);
    try {
      const created = await api.applicants.addNote(org.id, jobId, applicantId, {
        body: noteBody.trim(),
      });
      setNotes((prev) => [created, ...prev]);
      setNoteBody('');
      toast({ title: 'Note added.' });
    } catch (e2) {
      toast({ title: errorMessage(e2, 'Could not add note.'), variant: 'warn' });
    } finally {
      setSavingNote(false);
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    if (!org?.id) return;
    try {
      await api.applicants.deleteNote(org.id, jobId, applicantId, noteId);
      setNotes((prev) => prev.filter((n) => n.id !== noteId));
      toast({ title: 'Note deleted.' });
    } catch (e) {
      toast({ title: errorMessage(e, 'Could not delete note.'), variant: 'warn' });
    }
  };

  const handleResumeDownload = async () => {
    if (!org?.id) return;
    try {
      const dl = await api.applicants.resume(org.id, jobId, applicantId, { disposition: 'inline' });
      if (dl?.url && typeof window !== 'undefined') {
        window.open(dl.url, '_blank', 'noopener,noreferrer');
      }
    } catch (e) {
      toast({ title: errorMessage(e, 'Could not open resume.'), variant: 'warn' });
    }
  };

  const handleScheduleSubmit = async () => {
    if (!org?.id || !schedDate || !schedTime) {
      setSchedErr('Pick a date and time.');
      return;
    }
    setSchedSaving(true);
    setSchedErr('');
    setSchedFieldErrors({});
    try {
      const scheduledAt = new Date(`${schedDate}T${schedTime}:00`).toISOString();
      await api.interviews.schedule(org.id, jobId, applicantId, {
        round_name: schedRound.trim() || null,
        format: schedFormat as any,
        scheduled_at: scheduledAt,
        duration_min: Number(schedDuration) || 45,
        meeting_url: schedUrl.trim() || null,
        interviewer_ids: panelistIds,
      });
      setScheduleOpen(false);
      toast({ title: 'Interview scheduled.' });
      setReloadKey((k) => k + 1);
    } catch (e) {
      setSchedFieldErrors(extractFieldErrors(e) as Record<string, string>);
      setSchedErr(errorMessage(e, 'Could not schedule interview.'));
    } finally {
      setSchedSaving(false);
    }
  };

  const displayName = app ? (app.is_blind ? app.label : app.profile?.full_name || app.label) : 'Applicant';

  const inputStyle: React.CSSProperties = {
    width: '100%',
    minHeight: 40,
    padding: '0 12px',
    borderRadius: 'var(--fm-r-sm)',
    border: '1px solid var(--fm-border)',
    background: 'var(--fm-surface)',
    color: 'var(--fm-ink)',
    fontSize: 13,
    marginTop: 6,
  };

  return (
    <AppShell
      role="startup"
      userName={user?.display_name || undefined}
      userAvatarUrl={user?.avatar_url || undefined}
    >
      {orgState === 'loading' || (orgState === 'ready' && isReviewer && state === 'loading') ? (
        <ApplicantDetailSkeleton />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          {orgState === 'error' ? (
            <>
              <PageHeader
                breadcrumbs={[
                  { label: 'Startup', href: '/startup/dashboard' },
                  { label: 'Hiring', href: '/startup/hiring' },
                  { label: 'Applicant' },
                ]}
                title="Applicant"
              />
              <Card variant="warn">
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <Icon name="warning" size={18} />
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 15 }}>Could not load your startup organization</div>
                      <div style={{ fontSize: 13, color: 'var(--fm-amber-ink)', marginTop: 2 }}>{orgError}</div>
                    </div>
                  </div>
                  <Button variant="dark" onClick={() => setOrgReloadKey((k) => k + 1)}>
                    Retry
                  </Button>
                </div>
              </Card>
            </>
          ) : orgState === 'empty' || !org ? (
            <>
              <PageHeader
                breadcrumbs={[
                  { label: 'Startup', href: '/startup/dashboard' },
                  { label: 'Hiring', href: '/startup/hiring' },
                  { label: 'Applicant' },
                ]}
                title="Applicant"
              />
              <Card variant="lg">
                <EmptyState
                  icon="hiring"
                  title="No startup workspace yet"
                  description="Create or join a startup organization to review applicants."
                  actionLabel="Set up your startup"
                  actionHref="/onboarding"
                />
              </Card>
            </>
          ) : !isReviewer ? (
            <>
              <PageHeader
                breadcrumbs={[
                  { label: 'Startup', href: '/startup/dashboard' },
                  { label: 'Hiring', href: '/startup/hiring' },
                  { label: 'Applicant' },
                ]}
                title="Applicant"
              />
              <Card variant="lg">
                <EmptyState
                  icon="candidates"
                  title="Restricted"
                  description="Viewers cannot access applicant details."
                  actionLabel="Back to job"
                  actionHref={`/startup/hiring/${jobId}`}
                />
              </Card>
            </>
          ) : state === 'error' ? (
            <>
              <PageHeader
                breadcrumbs={[
                  { label: 'Startup', href: '/startup/dashboard' },
                  { label: 'Hiring', href: '/startup/hiring' },
                  { label: 'Applicant' },
                ]}
                title="Applicant"
                actions={
                  <Link href={`/startup/hiring/${jobId}`} className="fm-btn fm-btn--ghost">
                    Back to job
                  </Link>
                }
              />
              <Card variant="warn">
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <Icon name="warning" size={18} />
                    <div>
                      <div style={{ fontWeight: 700, fontSize: 15 }}>Could not load applicant details</div>
                      <div style={{ fontSize: 13, color: 'var(--fm-amber-ink)', marginTop: 2 }}>{err}</div>
                    </div>
                  </div>
                  <Button variant="dark" onClick={() => setReloadKey((k) => k + 1)}>
                    Retry
                  </Button>
                </div>
              </Card>
            </>
          ) : app ? (
            <>
              <PageHeader
                breadcrumbs={[
                  { label: 'Startup', href: '/startup/dashboard' },
                  { label: 'Hiring', href: '/startup/hiring' },
                  { label: 'Job', href: `/startup/hiring/${jobId}` },
                  { label: displayName },
                ]}
                title={displayName}
                subtitle={`${app.profile?.headline || 'Candidate'} · ${app.profile?.location || 'Location hidden'} · Applied ${formatDate(
                  app.created_at
                )}`}
                actions={
                  <>
                    <Link href={`/startup/hiring/${jobId}`} className="fm-btn fm-btn--ghost">
                      Back to job
                    </Link>
                    <Button variant="ghost" disabled title="Direct messaging arrives with Messages">
                      <Icon name="message" size={15} />
                      <span>Message</span>
                    </Button>
                    <Button variant="ghost" onClick={() => setScheduleOpen(true)}>
                      <Icon name="calendar" size={15} />
                      <span>Schedule interview</span>
                    </Button>
                    {(app.stage === 'applied' || app.stage === 'review') && (
                      <Button variant="dark" onClick={() => handleStageUpdate('shortlisted')}>
                        <Icon name="done" size={15} />
                        <span>Shortlist</span>
                      </Button>
                    )}
                  </>
                }
              />

              {/* Hero row (2:1) */}
              <div className="fm-row">
                <Card variant="hero" style={{ flex: '2 1 520px', minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                    <Avatar name={displayName} size={52} />
                    <div style={{ minWidth: 0 }}>
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                        <span className="fm-display" style={{ fontSize: 22, fontWeight: 800 }}>
                          {displayName}
                        </span>
                        <Badge variant={stageBadgeVariant(app.stage)}>
                          {(STAGE_LABELS as Record<string, string>)[app.stage] || app.stage}
                        </Badge>
                        {app.is_blind && <Badge variant="neutral">Blind review</Badge>}
                      </div>
                      <div style={{ fontSize: 13, opacity: 0.88, marginTop: 4 }}>
                        {app.profile?.headline || 'Candidate'} · {app.experience_years || 'Experience not specified'}
                      </div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginTop: 18 }}>
                    <Button variant="light" onClick={() => setScheduleOpen(true)}>
                      <Icon name="calendar" size={16} />
                      <span>Schedule interview</span>
                    </Button>
                    {app.resume_available && (
                      <Button
                        variant="ghost"
                        onClick={handleResumeDownload}
                        style={{
                          borderColor: 'rgba(246,241,231,0.34)',
                          color: 'var(--fm-cream)',
                          background: 'transparent',
                        }}
                      >
                        <Icon name="documents" size={15} />
                        <span>Open resume</span>
                      </Button>
                    )}
                  </div>
                </Card>

                <Card variant="lg" style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12 }}>
                  <div>
                    <div className="fm-eyebrow">Decision</div>
                    <div className="fm-muted" style={{ fontSize: 12, marginTop: 6 }}>
                      Current stage
                    </div>
                    {REVIEWER_MOVE_STAGES.includes(app.stage) ? (
                      <select
                        value={app.stage}
                        aria-label="Current stage"
                        onChange={(e) => handleStageUpdate(e.target.value)}
                        style={{
                          width: '100%',
                          minHeight: 42,
                          padding: '0 12px',
                          borderRadius: 'var(--fm-r-sm)',
                          border: '1px solid var(--fm-border)',
                          background: 'var(--fm-surface)',
                          fontSize: 14,
                          marginTop: 6,
                        }}
                      >
                        {REVIEWER_MOVE_STAGES.filter((s) => s !== 'rejected').map((s) => (
                          <option key={s} value={s}>
                            {(STAGE_LABELS as Record<string, string>)[s] || s}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <div style={{ fontWeight: 700, fontSize: 15, marginTop: 6 }}>
                        {(STAGE_LABELS as Record<string, string>)[app.stage] || app.stage}
                      </div>
                    )}
                  </div>
                </Card>
              </div>

              {/* Content row (1.5:1) */}
              <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                <Card variant="lg" style={{ flex: '1.5 1 520px', minWidth: 0 }}>
                  <div style={{ marginBottom: 16 }}>
                    <FilterChips
                      ariaLabel="Applicant sections"
                      value={candTab}
                      onChange={(v) => setCandTab(v as CandTab)}
                      options={[
                        { value: 'Overview', label: 'Overview' },
                        { value: 'Resume', label: 'Resume' },
                        { value: 'Interviews & feedback', label: 'Interviews & feedback', count: interviews.length },
                        { value: 'Notes', label: 'Notes', count: notes.length },
                        { value: 'Activity', label: 'Activity' },
                      ]}
                    />
                  </div>

                  {candTab === 'Overview' ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                      <div>
                        <div style={{ fontWeight: 700, fontSize: 14 }}>Profile &amp; background</div>
                        <p className="fm-muted" style={{ fontSize: 14, margin: '6px 0 0', lineHeight: 1.5 }}>
                          {app.experience_years ? `${app.experience_years} of experience` : 'Experience not specified.'}
                        </p>
                      </div>

                      {app.cover_note && (
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 14 }}>Cover note</div>
                          <p className="fm-muted" style={{ fontSize: 13, margin: '6px 0 0', whiteSpace: 'pre-line', lineHeight: 1.55 }}>
                            {app.cover_note}
                          </p>
                        </div>
                      )}

                      {app.screening_answers?.length > 0 && (
                        <div>
                          <div style={{ fontWeight: 700, fontSize: 14, marginBottom: 8 }}>Screening answers</div>
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                            {app.screening_answers.map((ans: any) => (
                              <div
                                key={ans.key}
                                style={{
                                  padding: 12,
                                  borderRadius: 'var(--fm-r-sm)',
                                  background: 'var(--fm-bg)',
                                  fontSize: 13,
                                }}
                              >
                                <div style={{ fontWeight: 600 }}>{ans.prompt || ans.key}</div>
                                <div className="fm-muted" style={{ marginTop: 4 }}>{String(ans.answer ?? '—')}</div>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      <div className="fm-muted" style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                        <Icon name="info" size={14} />
                        <span>Contact information and resume shown according to candidate consent.</span>
                      </div>
                    </div>
                  ) : candTab === 'Resume' ? (
                    app.resume_available ? (
                      <EmptyState
                        icon="documents"
                        title={app.resume_file_name || 'Attached resume'}
                        description="Open the candidate's attached resume in a new tab."
                        actionLabel="Open resume"
                        onAction={handleResumeDownload}
                      />
                    ) : (
                      <EmptyState
                        icon="documents"
                        title="No resume attached"
                        description="This candidate applied with their platform profile."
                      />
                    )
                  ) : candTab === 'Interviews & feedback' ? (
                    interviews.length === 0 ? (
                      <EmptyState
                        icon="calendar"
                        title="No interviews scheduled"
                        description="Schedule an interview to invite the candidate and collect team feedback."
                        actionLabel="Schedule interview"
                        onAction={() => setScheduleOpen(true)}
                      />
                    ) : (
                      <div className="fm-list">
                        {interviews.map((iv) => (
                          <div key={iv.id} className="fm-list-row" style={{ padding: '14px 0' }}>
                            <div>
                              <div style={{ fontWeight: 700, fontSize: 14 }}>{iv.round_name || 'Interview'}</div>
                              <div className="fm-muted" style={{ fontSize: 12, marginTop: 3 }}>
                                {formatDateTime(iv.scheduled_at)} · {iv.format} · {iv.duration_min} min
                              </div>
                            </div>
                            <Badge variant="neutral">{iv.status}</Badge>
                          </div>
                        ))}
                      </div>
                    )
                  ) : candTab === 'Notes' ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                      <form onSubmit={handleAddNote} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <textarea
                          value={noteBody}
                          onChange={(e) => setNoteBody(e.target.value)}
                          placeholder="Add a private team note…"
                          rows={3}
                          style={{
                            width: '100%',
                            padding: '10px 12px',
                            borderRadius: 'var(--fm-r-sm)',
                            border: '1px solid var(--fm-border)',
                            fontSize: 14,
                          }}
                        />
                        <div>
                          <Button type="submit" variant="dark" loading={savingNote} disabled={!noteBody.trim()}>
                            {savingNote ? 'Saving…' : 'Add note'}
                          </Button>
                        </div>
                      </form>

                      {notes.length === 0 ? (
                        <p className="fm-muted" style={{ fontSize: 13, margin: 0 }}>No notes yet.</p>
                      ) : (
                        <div className="fm-list">
                          {notes.map((n) => (
                            <div key={n.id} className="fm-list-row" style={{ padding: '12px 0', alignItems: 'flex-start' }}>
                              <div style={{ flex: 1 }}>
                                <p style={{ fontSize: 13, margin: 0, whiteSpace: 'pre-line', lineHeight: 1.5 }}>{n.body}</p>
                                <div className="fm-muted" style={{ fontSize: 11, marginTop: 4 }}>
                                  {n.author_name || 'Team member'} · {formatDateTime(n.created_at)}
                                </div>
                              </div>
                              {n.can_delete && (
                                <Button
                                  variant="sm"
                                  aria-label="Delete note"
                                  onClick={() => handleDeleteNote(n.id)}
                                >
                                  <Icon name="delete" size={14} />
                                </Button>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ) : events.length === 0 ? (
                    <p className="fm-muted" style={{ fontSize: 13, margin: 0 }}>No stage activity recorded yet.</p>
                  ) : (
                    <div className="fm-list">
                      {events.map((ev) => (
                        <div key={ev.id} className="fm-list-row" style={{ padding: '12px 0' }}>
                          <div>
                            <div style={{ fontWeight: 600, fontSize: 13 }}>
                              {ev.from_stage ? `${(STAGE_LABELS as Record<string, string>)[ev.from_stage] || ev.from_stage} → ` : ''}
                              {(STAGE_LABELS as Record<string, string>)[ev.to_stage] || ev.to_stage}
                            </div>
                            <div className="fm-muted" style={{ fontSize: 11, marginTop: 2 }}>
                              {formatDateTime(ev.created_at)}
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>

                <aside style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
                  <Card>
                    <div className="fm-eyebrow" style={{ marginBottom: 10 }}>Candidate details</div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <span className="fm-muted">Source</span>
                        <strong>{app.source}</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <span className="fm-muted">Experience</span>
                        <strong>{app.experience_years || '—'}</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <span className="fm-muted">Location</span>
                        <strong>{app.profile?.location || '—'}</strong>
                      </div>
                      {app.salary_expectation != null && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                          <span className="fm-muted">Expected comp</span>
                          <strong>{formatMoney(app.salary_expectation, app.currency)}</strong>
                        </div>
                      )}
                      {!app.is_blind && app.profile?.email && (
                        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                          <span className="fm-muted">Email</span>
                          <strong>{app.profile.email}</strong>
                        </div>
                      )}
                    </div>
                  </Card>
                </aside>
              </div>
            </>
          ) : null}

          {/* Schedule interview modal */}
          <Modal
            open={scheduleOpen}
            onOpenChange={(open) => {
              setScheduleOpen(open);
              if (!open) {
                setSchedErr('');
                setSchedFieldErrors({});
              }
            }}
            title="Schedule interview"
            description={`Invite ${displayName} for an interview round.`}
            footer={
              <>
                <Button variant="ghost" onClick={() => setScheduleOpen(false)}>
                  Cancel
                </Button>
                <Button variant="dark" loading={schedSaving} onClick={handleScheduleSubmit}>
                  {schedSaving ? 'Scheduling…' : 'Schedule'}
                </Button>
              </>
            }
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label htmlFor="fm-cand-date" style={{ fontSize: 13, fontWeight: 600 }}>Date</label>
                  <input id="fm-cand-date" type="date" value={schedDate} onChange={(e) => setSchedDate(e.target.value)} style={inputStyle} />
                </div>
                <div>
                  <label htmlFor="fm-cand-time" style={{ fontSize: 13, fontWeight: 600 }}>Time</label>
                  <input id="fm-cand-time" type="time" value={schedTime} onChange={(e) => setSchedTime(e.target.value)} style={inputStyle} />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label htmlFor="fm-cand-round" style={{ fontSize: 13, fontWeight: 600 }}>Round name</label>
                  <input id="fm-cand-round" value={schedRound} onChange={(e) => setSchedRound(e.target.value)} style={inputStyle} />
                </div>
                <div>
                  <label htmlFor="fm-cand-format" style={{ fontSize: 13, fontWeight: 600 }}>Format</label>
                  <select id="fm-cand-format" value={schedFormat} onChange={(e) => setSchedFormat(e.target.value)} style={inputStyle}>
                    {INTERVIEW_FORMAT_OPTIONS.map((o) => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label htmlFor="fm-cand-dur" style={{ fontSize: 13, fontWeight: 600 }}>Duration (min)</label>
                  <input id="fm-cand-dur" type="number" min={15} max={240} value={schedDuration} onChange={(e) => setSchedDuration(Number(e.target.value))} style={inputStyle} />
                </div>
                <div>
                  <label htmlFor="fm-cand-url" style={{ fontSize: 13, fontWeight: 600 }}>Meeting link</label>
                  <input id="fm-cand-url" value={schedUrl} onChange={(e) => setSchedUrl(e.target.value)} placeholder="https://…" style={inputStyle} />
                </div>
              </div>

              {members.length > 0 && (
                <div>
                  <label htmlFor="fm-cand-iv" style={{ fontSize: 13, fontWeight: 600 }}>Interviewer</label>
                  <select
                    id="fm-cand-iv"
                    value={panelistIds[0] || ''}
                    onChange={(e) => setPanelistIds(e.target.value ? [e.target.value] : [])}
                    style={inputStyle}
                  >
                    {members.map((m) => (
                      <option key={m.user_id} value={m.user_id}>
                        {m.display_name || m.email}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {(schedErr || schedFieldErrors.scheduled_at) && (
                <div role="alert" style={{ padding: '10px 12px', borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-amber-bg)', color: 'var(--fm-amber-ink)', fontSize: 12 }}>
                  {schedFieldErrors.scheduled_at || schedErr}
                </div>
              )}
            </div>
          </Modal>
        </div>
      )}
    </AppShell>
  );
}

export default function StartupApplicantDetailPage({
  jobId,
  applicantId,
}: {
  jobId: string;
  applicantId: string;
}) {
  return (
    <ToastProvider>
      <ApplicantDetailContent jobId={jobId} applicantId={applicantId} />
    </ToastProvider>
  );
}
