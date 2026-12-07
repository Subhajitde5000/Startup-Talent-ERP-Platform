'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  AppShell,
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHeader,
  SkeletonRow,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import {
  api,
  ApiError,
  browserStorageUrl,
  fileFieldErrors,
  type OrganizationRead,
  type UserMeRead,
} from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { jobError, jobLabel } from '@/components/employer-jobs-workspace';
import {
  ScheduleInterviewModal,
  CreateOfferModal,
} from '@/components/employer-applicant-pipeline';
import { dateLabel, stageLabels, useCareerResource } from '@/components/career-data';
import { ApplicantDetailSkeletonContent } from './loading';

type ApplicantDetailData = Awaited<ReturnType<typeof api.applicants.get>>;
type OfferItem = Awaited<ReturnType<typeof api.jobOffers.list>>['items'][number];
type InterviewItem = Awaited<ReturnType<typeof api.interviews.list>>['items'][number];
type MemberItem = Awaited<ReturnType<typeof api.organizations.members>>['items'][number];
type NoteItem = Awaited<ReturnType<typeof api.applicants.notes>>['items'][number];
type HistoryItem = Awaited<ReturnType<typeof api.applicants.history>>['items'][number];
type ScorecardItem = Awaited<ReturnType<typeof api.scorecards.list>>['items'][number];
type AuthUser = UserMeRead & {
  organizations?: Array<{ type?: string; membership_type?: string }>;
};

const REVIEW_STAGES = ['applied', 'review', 'shortlisted', 'interview'];
const REASONS = ['skills_mismatch', 'experience', 'role_filled', 'compensation', 'timing', 'other'];
const TERMINAL = ['withdrawn', 'rejected', 'hired'];

function stageLabel(value: string): string {
  return (stageLabels as Record<string, string>)[value] || jobLabel(value);
}

function stageBadgeVariant(stage: string): 'soft' | 'warn' | 'neutral' {
  if (stage === 'shortlisted' || stage === 'offered' || stage === 'hired' || stage === 'confirmed' || stage === 'completed') {
    return 'soft';
  }
  if (stage === 'interview' || stage === 'rejected' || stage === 'withdrawn' || stage === 'scheduled') {
    return 'warn';
  }
  return 'neutral';
}

function errorText(error: unknown): string {
  if (error instanceof ApiError && error.status === 404) {
    return 'This application or job is unavailable, or you do not have access.';
  }
  if (error instanceof ApiError && error.status === 403) {
    return 'You do not have permission to review these applicants.';
  }
  return error instanceof Error ? error.message : 'Could not connect. Please try again.';
}

function money(row: { salary_expectation?: number | string | null; currency?: string | null }): string {
  if (row.salary_expectation == null) return 'Not provided';
  return `${row.currency || 'INR'} ${String(row.salary_expectation).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

function isReadOnly(context: { archived?: boolean; status?: string }): boolean {
  return Boolean(context.archived || context.status === 'closed');
}

function ApplicantInterviewsSection({
  orgId,
  jobId,
  applicationId,
  onSchedule,
}: {
  orgId: string;
  jobId: string;
  applicationId: string;
  onSchedule?: () => void;
}) {
  const resource = useCareerResource(
    `applicant-interviews:${orgId}:${jobId}:${applicationId}`,
    (signal: AbortSignal) => api.interviews.list(orgId, { job_id: jobId, limit: 50 }, signal),
  );
  const items: InterviewItem[] = ((resource.data?.items || []) as InterviewItem[]).filter(
    (item) => item.application_id === applicationId,
  );

  if (resource.loading && !resource.data) {
    return <SkeletonRow />;
  }
  if (resource.error) {
    return (
      <Banner
        action={
          <Button variant="sm" onClick={resource.reload}>
            Retry
          </Button>
        }
      >
        <strong>Could not load interviews.</strong>{' '}
        {resource.error instanceof ApiError ? resource.error.message : 'Could not load interviews.'}
      </Banner>
    );
  }
  if (items.length === 0) {
    return (
      <EmptyState
        icon="calendar"
        title="No interviews scheduled yet"
        description="Schedule an interview round or open Interview Management to coordinate panelists."
        actionLabel={onSchedule ? 'Schedule interview' : 'Open Interview Management'}
        onAction={onSchedule}
        actionHref={onSchedule ? undefined : `/employer/interviews?jobId=${jobId}&applicationId=${applicationId}`}
      />
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
      <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 8, borderBottom: '1px solid var(--fm-border)', paddingBottom: 10 }}>
        <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
          {items.length} {items.length === 1 ? 'round scheduled' : 'rounds scheduled'}
        </span>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          {onSchedule && (
            <Button variant="sm" onClick={onSchedule}>
              <Icon name="add" size={14} />
              Schedule another round
            </Button>
          )}
          <Link
            href={`/employer/interviews?jobId=${jobId}&applicationId=${applicationId}`}
            className="fm-link"
            style={{ fontSize: 13 }}
          >
            Manage in calendar
          </Link>
        </div>
      </div>

      {items.map((item) => {
        const when = new Date(item.scheduled_at);
        const panelists = item.participants
          .filter((p) => p.side === 'interviewer')
          .map((p) => p.display_name);
        return (
          <div
            key={item.id}
            style={{
              display: 'flex',
              flexWrap: 'wrap',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 10,
              borderRadius: 'var(--fm-r-sm)',
              border: '1px solid var(--fm-border)',
              background: 'var(--fm-bg)',
              padding: 12,
            }}
          >
            <div>
              <strong style={{ fontSize: 14, color: 'var(--fm-ink)' }}>
                {item.round_name || 'Interview'} ·{' '}
                {when.toLocaleString('en-IN', {
                  day: '2-digit',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </strong>
              <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                {panelists.length > 0 ? panelists.join(', ') : 'No panelists'} · {item.duration_min} min · {item.format}
                {item.meeting_url && (
                  <>
                    {' '}
                    ·{' '}
                    <a
                      href={item.meeting_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="fm-link"
                    >
                      Join link
                    </a>
                  </>
                )}
              </p>
            </div>
            <Badge variant={stageBadgeVariant(item.status)}>
              {item.status.charAt(0).toUpperCase() + item.status.slice(1)}
            </Badge>
          </div>
        );
      })}
    </div>
  );
}

function ApplicantResumeSection({
  row,
  orgId,
  jobId,
  applicationId,
  busy,
  onDownloadMessage,
}: {
  row: ApplicantDetailData;
  orgId: string;
  jobId: string;
  applicationId: string;
  busy: boolean;
  onDownloadMessage: (msg: string, isError?: boolean) => void;
}) {
  const [preview, setPreview] = useState({ active: false, loading: false, url: '', error: '' });

  if (row.is_blind) {
    return (
      <Card>
        <h2 className="fm-card-title" style={{ margin: '0 0 8px' }}>
          Submitted Resume
        </h2>
        <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
          Resume access is hidden during blind review. Move the candidate to interview stage to unlock their resume and identity.
        </p>
      </Card>
    );
  }

  if (!row.resume_available) {
    return (
      <Card>
        <EmptyState
          icon="documents"
          title="No Resume Attached"
          description="The candidate did not attach a verified resume file when submitting this application."
        />
      </Card>
    );
  }

  const fileName = row.resume_file_name || 'candidate_resume.pdf';
  const isPdf =
    !row.resume_content_type ||
    row.resume_content_type === 'application/pdf' ||
    fileName.toLowerCase().endsWith('.pdf');

  async function togglePreview() {
    if (preview.active) {
      setPreview((prev) => ({ ...prev, active: false }));
      return;
    }
    if (preview.url) {
      setPreview((prev) => ({ ...prev, active: true }));
      return;
    }
    setPreview({ active: true, loading: true, url: '', error: '' });
    try {
      const result = await api.applicants.resume(orgId, jobId, applicationId, {
        disposition: 'inline',
      });
      setPreview({ active: true, loading: false, url: browserStorageUrl(result.url), error: '' });
    } catch {
      setPreview({
        active: true,
        loading: false,
        url: '',
        error: 'Could not generate secure preview link. Try downloading directly.',
      });
    }
  }

  async function download() {
    try {
      const result = await api.applicants.resume(orgId, jobId, applicationId, {
        disposition: 'attachment',
      });
      window.open(browserStorageUrl(result.url), '_blank', 'noopener,noreferrer');
      onDownloadMessage('Resume download opened.');
    } catch {
      onDownloadMessage('Resume not available.', true);
    }
  }

  return (
    <Card>
      <h2 className="fm-card-title" style={{ margin: '0 0 12px' }}>
        Submitted Resume
      </h2>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div
          style={{
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 12,
            borderRadius: 'var(--fm-r-sm)',
            border: '1px solid var(--fm-border)',
            background: 'var(--fm-bg)',
            padding: 14,
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0 }}>
            <Icon name="documents" size={20} />
            <div style={{ minWidth: 0 }}>
              <strong style={{ fontSize: 13, color: 'var(--fm-ink)', display: 'block' }} title={fileName}>
                {fileName}
              </strong>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 4 }}>
                <Badge variant="neutral">{isPdf ? 'PDF' : 'DOCX'}</Badge>
                <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Clean scan verified · Private link</span>
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            <Button
              variant={preview.active ? 'ghost' : 'primary'}
              loading={preview.loading}
              disabled={busy}
              onClick={togglePreview}
            >
              {preview.active ? 'Hide preview' : 'Preview resume'}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={download}>
              <Icon name="download" size={16} />
              Download
            </Button>
          </div>
        </div>

        {preview.active && (
          <div style={{ borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)', padding: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, fontSize: 13 }}>
              <strong>Resume Preview</strong>
              {preview.url && (
                <a href={preview.url} target="_blank" rel="noopener noreferrer" className="fm-link">
                  Open in new tab
                </a>
              )}
            </div>

            {preview.loading && <SkeletonRow />}
            {preview.error && (
              <Banner
                action={
                  <Button variant="sm" onClick={togglePreview}>
                    Retry preview
                  </Button>
                }
              >
                {preview.error}
              </Banner>
            )}
            {preview.url && isPdf && (
              <iframe
                src={preview.url}
                style={{ width: '100%', height: 600, borderRadius: 'var(--fm-r-sm)', border: '1px solid var(--fm-border)' }}
                title={`Resume preview for ${row.label}`}
              />
            )}
            {preview.url && !isPdf && (
              <EmptyState
                icon="documents"
                title="Microsoft Word Document (.docx)"
                description="Web browsers cannot display Microsoft Word documents inline. Download the resume to view it locally."
                actionLabel={`Download ${fileName}`}
                onAction={download}
              />
            )}
          </div>
        )}
      </div>
    </Card>
  );
}

function PrivateNotesSection({
  orgId,
  row,
  locked,
}: {
  orgId: string;
  row: ApplicantDetailData;
  locked: boolean;
}) {
  const { toast } = useToast();
  const [offset, setOffset] = useState(0);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState('');

  const resource = useCareerResource(`notes:${orgId}:${row.id}:${offset}`, (signal: AbortSignal) =>
    api.applicants.notes(orgId, row.job_id, row.id, { limit: 20, offset }, signal),
  );

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setActionError('');
    try {
      await api.applicants.addNote(orgId, row.job_id, row.id, { body });
      setBody('');
      setOffset(0);
      resource.reload();
      toast({ title: 'Private note saved.' });
    } catch (error) {
      setActionError(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  async function remove(note: NoteItem) {
    if (!window.confirm('Delete your private note?')) return;
    setBusy(true);
    setActionError('');
    try {
      await api.applicants.deleteNote(orgId, row.job_id, row.id, note.id);
      setOffset(0);
      resource.reload();
      toast({ title: 'Private note deleted.' });
    } catch (error) {
      setActionError(errorText(error));
    } finally {
      setBusy(false);
    }
  }

  const notes: NoteItem[] = resource.data?.items || [];

  return (
    <Card>
      <h2 className="fm-card-title" style={{ margin: '0 0 6px' }}>
        Your Private Notes
      </h2>
      <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--fm-muted)' }}>
        Only you can read these notes—even other owners/admins cannot. They are not shared with the hiring panel or candidate.
      </p>

      <form onSubmit={save} style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <textarea
          aria-label="Private note"
          maxLength={5000}
          required
          value={body}
          onChange={(e) => setBody(e.target.value)}
          disabled={locked || busy}
          className="fm-input"
          style={{ minHeight: 84, paddingTop: 10, paddingBottom: 10 }}
          rows={3}
          placeholder="Add a private note..."
        />
        <div>
          <Button type="submit" variant="primary" loading={busy} disabled={locked || !body.trim()}>
            Save Note
          </Button>
        </div>
      </form>

      {actionError && (
        <div style={{ marginTop: 12 }}>
          <Banner>{actionError}</Banner>
        </div>
      )}

      <div style={{ marginTop: 16 }}>
        {resource.loading ? (
          <SkeletonRow />
        ) : resource.error ? (
          <Banner
            action={
              <Button variant="sm" onClick={resource.reload}>
                Retry
              </Button>
            }
          >
            {errorText(resource.error)}
          </Banner>
        ) : notes.length === 0 ? (
          <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
            You have no private notes for this application.
          </p>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {notes.map((note) => (
              <div
                key={note.id}
                style={{
                  borderTop: '1px solid var(--fm-border)',
                  padding: '12px 0',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                  You · {dateLabel(note.created_at)}
                </span>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-ink)', whiteSpace: 'pre-wrap' }}>
                  {note.body}
                </p>
                <div>
                  <Button variant="sm" disabled={locked || busy} onClick={() => remove(note)}>
                    Delete note
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}

function StageHistorySection({
  orgId,
  jobId,
  applicationId,
}: {
  orgId: string;
  jobId: string;
  applicationId: string;
}) {
  const [offset, setOffset] = useState(0);
  const resource = useCareerResource(`history:${orgId}:${applicationId}:${offset}`, (signal: AbortSignal) =>
    api.applicants.history(orgId, jobId, applicationId, { limit: 20, offset }, signal),
  );
  const events: HistoryItem[] = resource.data?.items || [];

  return (
    <Card>
      <h2 className="fm-card-title" style={{ margin: '0 0 6px' }}>
        Stage History
      </h2>
      <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--fm-muted)' }}>
        Actual stage changes only; no actor names or communication events are inferred.
      </p>

      {resource.loading ? (
        <SkeletonRow />
      ) : resource.error ? (
        <Banner
          action={
            <Button variant="sm" onClick={resource.reload}>
              Retry
            </Button>
          }
        >
          {errorText(resource.error)}
        </Banner>
      ) : events.length === 0 ? (
        <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>No stage history is available.</p>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {events.map((ev) => (
            <div
              key={ev.id}
              style={{
                borderTop: '1px solid var(--fm-border)',
                padding: '10px 0',
                display: 'flex',
                justifyContent: 'space-between',
                gap: 10,
                fontSize: 13,
              }}
            >
              <strong style={{ color: 'var(--fm-ink)' }}>
                {ev.from_stage ? stageLabel(ev.from_stage) : 'Application received'} →{' '}
                {stageLabel(ev.to_stage)}
              </strong>
              <span style={{ color: 'var(--fm-muted)' }}>{dateLabel(ev.created_at)}</span>
            </div>
          ))}
          {resource.data && resource.data.total > 0 && (
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 10, borderTop: '1px solid var(--fm-border)', fontSize: 12, color: 'var(--fm-muted)' }}>
              <span>
                {offset + 1}–{Math.min(offset + resource.data.limit, resource.data.total)} of {resource.data.total}
              </span>
              <div style={{ display: 'flex', gap: 8 }}>
                <Button variant="sm" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - resource.data!.limit))}>
                  Previous
                </Button>
                <Button variant="sm" disabled={!resource.data.has_more} onClick={() => setOffset(offset + resource.data!.limit)}>
                  Next
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </Card>
  );
}

function EvaluationScoreSection({
  orgId,
  jobId,
  applicationId,
  locked,
}: {
  orgId: string;
  jobId: string;
  applicationId: string;
  locked: boolean;
}) {
  const { toast } = useToast();
  const cardsRes = useCareerResource(`scorecards:${orgId}`, (signal: AbortSignal) =>
    api.scorecards.list(orgId, { limit: 20 }, signal),
  );
  const scoresRes = useCareerResource(`scores:${orgId}:${jobId}:${applicationId}`, (signal: AbortSignal) =>
    api.scorecards.scores(orgId, jobId, applicationId, signal),
  );
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!scoresRes.data) return;
    const next: Record<string, string> = {};
    for (const item of scoresRes.data.items) {
      next[item.criterion_id] = item.my_score == null ? '' : String(item.my_score);
    }
    setEdits(next);
  }, [scoresRes.data]);

  const cards = (cardsRes.data?.items || []) as ScorecardItem[];
  const card = cards.find((c) => c.job_id === jobId) || cards.find((c) => !c.job_id) || cards[0];

  const save = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const scores = Object.entries(edits)
        .filter(([, value]) => value !== '')
        .map(([criterionId, value]) => ({ criterion_id: criterionId, score: Number(value) }));
      await api.scorecards.putScores(orgId, jobId, applicationId, { scores });
      toast({ title: 'Evaluation scores saved.' });
      scoresRes.reload();
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not save scores.',
        variant: 'warn',
      });
    } finally {
      setBusy(false);
    }
  };

  if (cardsRes.loading || (scoresRes.loading && !scoresRes.data)) {
    return <SkeletonRow />;
  }
  if (cardsRes.error || scoresRes.error) {
    return (
      <Banner
        action={
          <Button
            variant="sm"
            onClick={() => {
              if (cardsRes.error) cardsRes.reload();
              if (scoresRes.error) scoresRes.reload();
            }}
          >
            Retry
          </Button>
        }
      >
        Scorecard unavailable.
      </Banner>
    );
  }
  if (!card) {
    return (
      <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)' }}>
        No scorecard template yet. Create an organization scorecard in Templates to start scoring.
      </p>
    );
  }
  if (card.criteria.length === 0) {
    return (
      <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)' }}>
        The “{card.name}” scorecard has no criteria yet.
      </p>
    );
  }

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {card.criteria.map((c) => (
        <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
          <span style={{ fontSize: 12, color: 'var(--fm-ink)' }}>{c.name}</span>
          <select
            aria-label={`Score for ${c.name}`}
            disabled={locked || busy}
            value={edits[c.id] ?? ''}
            onChange={(e) => setEdits((prev) => ({ ...prev, [c.id]: e.target.value }))}
            className="fm-input"
            style={{ width: 84, minHeight: 34, fontSize: 12 }}
          >
            <option value="">—</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={String(n)}>
                {n} / 5
              </option>
            ))}
          </select>
        </div>
      ))}
      <Button variant="sm" loading={busy} disabled={locked} onClick={save}>
        Save Scores
      </Button>
    </div>
  );
}

function ApplicantDetailInner({
  org,
  user,
  jobId,
  applicationId,
  canWrite,
  href,
}: {
  org: OrganizationRead;
  user: AuthUser | null;
  jobId: string;
  applicationId: string;
  canWrite: boolean;
  href: (path: string) => string;
}) {
  const router = useRouter();
  const { toast } = useToast();
  const [tab, setTab] = useState('Overview');
  const [rejection, setRejection] = useState(false);
  const [reason, setReason] = useState('skills_mismatch');
  const [detail, setDetail] = useState('');
  const [action, setAction] = useState<{
    busy: boolean;
    error: string;
    fields: Record<string, string>;
    message: string;
  }>({ busy: false, error: '', fields: {}, message: '' });
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [showOfferModal, setShowOfferModal] = useState(false);
  const [interviewKey, setInterviewKey] = useState(0);
  const [assignee, setAssignee] = useState('');

  const resource = useCareerResource(`applicant:${org.id}:${jobId}:${applicationId}`, (signal: AbortSignal) =>
    api.applicants.get(org.id, jobId, applicationId, signal),
  );
  const offersRes = useCareerResource(`applicant-offers:${org.id}:${applicationId}`, (signal: AbortSignal) =>
    !canWrite
      ? Promise.resolve(null)
      : api.jobOffers.list(org.id, { application_id: applicationId, limit: 10 }, signal),
  );
  const membersRes = useCareerResource(`hiring-members:${org.id}`, (signal: AbortSignal) =>
    api.organizations.members(org.id, { limit: 100, status: 'active' }, signal),
  );

  const row: ApplicantDetailData | undefined = resource.data;

  useEffect(() => {
    if (row) setAssignee(row.assignee_id || '');
  }, [row]);

  const activeOffer: OfferItem | null = useMemo(() => {
    const list = (offersRes.data?.items || []) as OfferItem[];
    return list.find((o) => !['declined', 'expired', 'withdrawn'].includes(o.status)) || list[0] || null;
  }, [offersRes.data]);

  const isShortlisted = row?.stage === 'shortlisted';
  const locked = !row || isReadOnly(row.context) || TERMINAL.includes(row.stage);
  const canMove = !locked && (canWrite || row?.context.owner_id === user?.id);

  async function mutate(body: Parameters<typeof api.applicants.update>[3]) {
    if (action.busy) return;
    setAction({ busy: true, error: '', fields: {}, message: '' });
    try {
      await api.applicants.update(org.id, jobId, applicationId, body);
      setRejection(false);
      setAction({ busy: false, error: '', fields: {}, message: 'Application updated.' });
      toast({ title: 'Application updated.' });
      resource.reload();
    } catch (error) {
      setAction({
        busy: false,
        error: errorText(error),
        fields: fileFieldErrors(error) as Record<string, string>,
        message: '',
      });
      if (error instanceof ApiError && [403, 404, 409].includes(error.status)) {
        resource.reload();
      }
    }
  }

  function move(stage: string) {
    if (!row) return;
    if (stage === 'rejected') {
      setRejection(true);
      return;
    }
    if (
      row.is_blind &&
      stage === 'interview' &&
      !window.confirm('Moving to interview permanently reveals this applicant’s identity. Continue?')
    ) {
      return;
    }
    mutate({
      stage: stage as Parameters<typeof api.applicants.update>[3]['stage'],
      expected_stage: row.stage,
    });
  }

  if (org.my_role === 'viewer') {
    return <Banner>Viewers cannot access candidate personal data.</Banner>;
  }

  if (resource.loading) {
    return <ApplicantDetailSkeletonContent />;
  }

  if (resource.error || !row) {
    return (
      <Banner
        action={
          <Button variant="sm" onClick={resource.reload}>
            Retry
          </Button>
        }
      >
        <strong>Could not load applicant.</strong> {errorText(resource.error)}
      </Banner>
    );
  }

  const nonViewerMembers = ((membersRes.data?.items || []) as MemberItem[]).filter(
    (m) => m.role !== 'viewer',
  );

  return (
    <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Employer', href: '/employer/dashboard' },
          { label: row.context.title, href: href(`/employer/jobs/${jobId}?tab=pipeline`) },
          { label: row.label },
        ]}
        title={row.label}
        subtitle={`${row.is_blind ? 'Identity hidden during screening' : row.profile?.headline || 'Headline not provided'} · Applied ${dateLabel(row.created_at)} · Targeting: ${row.context.title}`}
        actions={
          <>
            <Badge variant={stageBadgeVariant(row.stage)}>{stageLabel(row.stage)}</Badge>
            <Button
              variant={isShortlisted ? 'ghost' : 'primary'}
              disabled={!canMove || action.busy || row.stage === 'offered' || isShortlisted}
              aria-pressed={isShortlisted}
              onClick={() => move('shortlisted')}
            >
              <Icon name={isShortlisted ? 'done' : 'candidates'} size={16} />
              {isShortlisted ? 'Shortlisted' : 'Shortlist'}
            </Button>
            <Button
              variant="ghost"
              disabled={!canMove || action.busy}
              onClick={() => setShowScheduleModal(true)}
            >
              <Icon name="calendar" size={16} />
              Schedule interview
            </Button>
            {activeOffer ? (
              <Link
                href={`/employer/offers/${activeOffer.id}`}
                className={`fm-btn ${activeOffer.status === 'draft' ? 'fm-btn--primary' : 'fm-btn--ghost'}`}
                style={activeOffer.status === 'draft' ? { color: '#fff' } : undefined}
              >
                <Icon name="offers" size={16} />
                View Offer ({activeOffer.status})
              </Link>
            ) : (
              <Button
                variant={row.stage === 'interview' ? 'primary' : 'ghost'}
                disabled={!canMove || action.busy || TERMINAL.includes(row.stage)}
                onClick={() => setShowOfferModal(true)}
              >
                <Icon name="offers" size={16} />
                Make offer
              </Button>
            )}
            <Button variant="ghost" disabled={!canMove || action.busy} onClick={() => setRejection(true)}>
              <Icon name="close" size={16} />
              Decline
            </Button>
          </>
        }
      />

      {locked && (
        <Banner>
          This application or job is read-only. Stage, assignment and note changes are unavailable.
        </Banner>
      )}

      {row.is_blind && (
        <Banner>
          Blind review: identifying profile text, contact, links, free-text answers and resume access are hidden until interview. Rejection does not reveal identity.
        </Banner>
      )}

      {action.error && <Banner>{action.error}</Banner>}

      {action.message && (
        <Banner
          action={
            row.stage !== 'interview' && !TERMINAL.includes(row.stage) && canMove ? (
              <Button variant="sm" onClick={() => move('interview')}>
                Move to Interview stage now
              </Button>
            ) : undefined
          }
        >
          {action.message}
        </Banner>
      )}

      {/* Main Content 1.5:1 */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <div style={{ flex: '1.5 1 420px', minWidth: 0 }}>
          <Tabs
            value={tab}
            onValueChange={setTab}
            items={[
              {
                value: 'Overview',
                label: 'Overview',
                content: (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 12 }}>
                    <Card>
                      <h2 className="fm-card-title" style={{ margin: '0 0 10px' }}>
                        Professional Summary
                      </h2>
                      <p style={{ margin: 0, fontSize: 14, color: 'var(--fm-ink)', lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
                        {row.is_blind
                          ? 'Hidden during blind review.'
                          : row.profile?.summary || 'Not provided.'}
                      </p>

                      <div style={{ marginTop: 16 }}>
                        <h3 style={{ margin: '0 0 8px', fontSize: 12, fontWeight: 700, color: 'var(--fm-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                          Relevant Core Skills
                        </h3>
                        {row.is_blind ? (
                          <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                            Hidden during blind review.
                          </p>
                        ) : row.profile?.skills.length ? (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                            {row.profile.skills.map((skill) => (
                              <Badge key={skill} variant="soft">
                                {skill}
                              </Badge>
                            ))}
                          </div>
                        ) : (
                          <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>Not provided.</p>
                        )}
                      </div>

                      <div style={{ marginTop: 16 }}>
                        <h3 style={{ margin: '0 0 6px', fontSize: 12, fontWeight: 700, color: 'var(--fm-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                          Cover note
                        </h3>
                        <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-ink)', whiteSpace: 'pre-wrap', lineHeight: 1.55 }}>
                          {row.is_blind
                            ? 'Hidden during blind review.'
                            : row.cover_note || 'Not provided.'}
                        </p>
                      </div>
                    </Card>

                    <Card>
                      <h2 className="fm-card-title" style={{ margin: '0 0 12px' }}>
                        Candidate Screening Responses
                      </h2>
                      {row.screening_answers.length ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                          {row.screening_answers.map((answer) => (
                            <div
                              key={answer.key}
                              style={{
                                borderRadius: 'var(--fm-r-sm)',
                                border: '1px solid var(--fm-border)',
                                background: 'var(--fm-bg)',
                                padding: 12,
                              }}
                            >
                              <strong style={{ fontSize: 13, color: 'var(--fm-ink)' }}>
                                {answer.prompt}
                              </strong>
                              <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)', whiteSpace: 'pre-wrap' }}>
                                {typeof answer.value === 'boolean'
                                  ? answer.value
                                    ? 'Yes'
                                    : 'No'
                                  : answer.type === 'choice'
                                    ? jobLabel(String(answer.value))
                                    : String(answer.value)}
                              </p>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                          {row.is_blind
                            ? 'No non-identifying answers to show during blind review.'
                            : 'No screening answers submitted.'}
                        </p>
                      )}
                    </Card>
                  </div>
                ),
              },
              {
                value: 'Resume',
                label: 'Resume',
                content: (
                  <div style={{ marginTop: 12 }}>
                    <ApplicantResumeSection
                      row={row}
                      orgId={org.id}
                      jobId={jobId}
                      applicationId={applicationId}
                      busy={action.busy}
                      onDownloadMessage={(msg, isErr) =>
                        toast({ title: msg, variant: isErr ? 'warn' : 'default' })
                      }
                    />
                  </div>
                ),
              },
              {
                value: 'Interview practice',
                label: 'Interview practice',
                content: (
                  <Card style={{ marginTop: 12 }}>
                    <EmptyState
                      icon="practice"
                      title="Interview practice"
                      description="Shared practice results are not connected. No practice score or consent is inferred."
                    />
                  </Card>
                ),
              },
              {
                value: 'Interviews and feedback',
                label: 'Interviews & feedback',
                content: (
                  <Card style={{ marginTop: 12 }}>
                    <h2 className="fm-card-title" style={{ margin: '0 0 12px' }}>
                      Interviews and Feedback
                    </h2>
                    <ApplicantInterviewsSection
                      key={interviewKey}
                      orgId={org.id}
                      jobId={jobId}
                      applicationId={applicationId}
                      onSchedule={canMove ? () => setShowScheduleModal(true) : undefined}
                    />
                  </Card>
                ),
              },
              {
                value: 'Notes',
                label: 'Notes',
                content: (
                  <div style={{ marginTop: 12 }}>
                    <PrivateNotesSection orgId={org.id} row={row} locked={locked} />
                  </div>
                ),
              },
              {
                value: 'Messages',
                label: 'Messages',
                content: (
                  <Card style={{ marginTop: 12 }}>
                    <EmptyState
                      icon="message"
                      title="Candidate messaging is not connected"
                      description="No messages are sent by this page."
                    />
                  </Card>
                ),
              },
              {
                value: 'Activity',
                label: 'Activity',
                content: (
                  <div style={{ marginTop: 12 }}>
                    <StageHistorySection orgId={org.id} jobId={jobId} applicationId={applicationId} />
                  </div>
                ),
              },
            ]}
          />
        </div>

        {/* Right Sidebar */}
        <aside style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
              <Avatar name={row.is_blind ? '?' : row.label} size={44} />
              <div>
                <h2 className="fm-card-title" style={{ margin: 0 }}>
                  Decision Box
                </h2>
                <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>{row.context.title}</span>
              </div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label htmlFor="move-stage" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                  Move Pipeline Stage
                </label>
                <select
                  id="move-stage"
                  className="fm-input"
                  value={row.stage}
                  disabled={!canMove || action.busy}
                  onChange={(e) => move(e.target.value)}
                >
                  {[
                    ...new Set([
                      row.stage,
                      ...(row.stage === 'offered' ? [] : REVIEW_STAGES),
                      'rejected',
                    ]),
                  ].map((s) => (
                    <option key={s} value={s}>
                      {stageLabel(s)}
                    </option>
                  ))}
                </select>
              </div>

              <div style={{ borderTop: '1px solid var(--fm-border)', paddingTop: 12 }}>
                {activeOffer ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong>Formal Offer</strong>
                      <Badge variant={stageBadgeVariant(activeOffer.status)}>
                        {activeOffer.status.toUpperCase()}
                      </Badge>
                    </div>
                    <span style={{ color: 'var(--fm-muted)' }}>
                      {activeOffer.currency} {Number(activeOffer.base_salary).toLocaleString('en-IN')} base
                      {activeOffer.equity_pct ? ` · ${activeOffer.equity_pct}% equity` : ''}
                    </span>
                    <Link href={`/employer/offers/${activeOffer.id}`} className="fm-link" style={{ fontSize: 13 }}>
                      Manage Offer in Hub
                    </Link>
                  </div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                      Ready to extend a formal offer to this candidate?
                    </span>
                    <Button
                      variant="primary"
                      disabled={!canMove || action.busy || TERMINAL.includes(row.stage)}
                      onClick={() => setShowOfferModal(true)}
                    >
                      <Icon name="offers" size={16} />
                      Make Formal Offer
                    </Button>
                  </div>
                )}
              </div>

              <div style={{ borderTop: '1px solid var(--fm-border)', paddingTop: 12 }}>
                <h3 className="fm-card-title" style={{ margin: '0 0 10px' }}>
                  Quick Evaluation Score
                </h3>
                <EvaluationScoreSection
                  orgId={org.id}
                  jobId={jobId}
                  applicationId={applicationId}
                  locked={locked}
                />
              </div>
            </div>
          </Card>

          <Card>
            <h2 className="fm-card-title" style={{ margin: '0 0 12px' }}>
              Application Details
            </h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
              {[
                ['Experience', row.experience_years == null ? 'Not provided' : `${row.experience_years} years`],
                ['Location', row.is_blind ? 'Hidden during blind review' : row.profile?.current_location || 'Not provided'],
                ['Email', row.is_blind ? 'Hidden during blind review' : row.profile?.contact.email || 'Not provided'],
                ['Phone', row.is_blind ? 'Hidden during blind review' : row.profile?.contact.phone || 'Not provided'],
                ['Expected pay', money(row)],
                ['Source', jobLabel(row.source)],
                ['Last stage change', dateLabel(row.stage_changed_at)],
              ].map(([key, val], idx) => (
                <div
                  key={key}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    gap: 10,
                    paddingTop: idx === 0 ? 0 : 8,
                    borderTop: idx === 0 ? 'none' : '1px solid var(--fm-border)',
                  }}
                >
                  <span style={{ color: 'var(--fm-muted)' }}>{key}</span>
                  <strong style={{ color: 'var(--fm-ink)', textAlign: 'right' }}>{val}</strong>
                </div>
              ))}
            </div>

            {!row.is_blind && row.profile && (
              <div style={{ marginTop: 12, display: 'flex', flexWrap: 'wrap', gap: 10, fontSize: 12 }}>
                {(['linkedin_url', 'portfolio_url', 'github_url'] as const).map((key) => {
                  const url = row.profile?.contact[key];
                  return url ? (
                    <a key={key} href={url} rel="noopener noreferrer" target="_blank" className="fm-link">
                      {jobLabel(key.replace('_url', ''))}
                    </a>
                  ) : null;
                })}
              </div>
            )}

            {row.rejected_reason && (
              <p style={{ margin: '12px 0 0', fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                Internal rejection reason: {row.rejected_reason}
              </p>
            )}
          </Card>

          <Card>
            <h2 className="fm-card-title" style={{ margin: '0 0 10px' }}>
              Assignee
            </h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <select
                aria-label="Assign hiring member"
                className="fm-input"
                disabled={locked || !canWrite || action.busy}
                value={assignee}
                onChange={(e) => setAssignee(e.target.value)}
              >
                <option value="">Unassigned</option>
                {nonViewerMembers.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.display_name} ({m.role})
                  </option>
                ))}
              </select>
              <Button
                variant="sm"
                disabled={
                  locked ||
                  !canWrite ||
                  action.busy ||
                  assignee === (row.assignee_id || '')
                }
                onClick={() => mutate({ assignee_id: assignee || null })}
              >
                Save assignee
              </Button>
            </div>
          </Card>

          <Card variant="soft">
            <h2 className="fm-card-title" style={{ margin: '0 0 6px' }}>
              Candidate Comparison
            </h2>
            <p style={{ margin: '0 0 10px', fontSize: 13, color: 'var(--fm-muted)' }}>
              Compare this applicant side-by-side with other candidates on this job.
            </p>
            <Link href={href(`/employer/jobs/${jobId}/compare`)} className="fm-btn fm-btn--sm">
              Compare Candidates
            </Link>
          </Card>
        </aside>
      </div>

      {/* Reject Application Modal */}
      <Modal
        open={rejection}
        onOpenChange={(open) => {
          if (!action.busy) setRejection(open);
        }}
        title="Reject application"
        description="This is terminal and records an internal reason. It does not send a message to the candidate."
      >
        <form
          style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (window.confirm('Reject this application? This cannot be undone here.')) {
              mutate({
                stage: 'rejected',
                expected_stage: row.stage,
                rejected_reason: reason as Parameters<typeof api.applicants.update>[3]['rejected_reason'],
                rejection_detail: detail || undefined,
              });
            }
          }}
        >
          <div>
            <label htmlFor="reject-reason" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
              Reason
            </label>
            <select
              id="reject-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              className="fm-input"
            >
              {REASONS.map((value) => (
                <option key={value} value={value}>
                  {jobLabel(value)}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="reject-detail" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
              Internal detail {reason === 'other' ? '(required)' : '(optional)'}
            </label>
            <textarea
              id="reject-detail"
              value={detail}
              onChange={(e) => setDetail(e.target.value)}
              maxLength={1000}
              required={reason === 'other'}
              className="fm-input"
              style={{ minHeight: 84, paddingTop: 10, paddingBottom: 10 }}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button variant="ghost" onClick={() => setRejection(false)} disabled={action.busy}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={action.busy} disabled={!canMove}>
              Confirm rejection
            </Button>
          </div>
        </form>
      </Modal>

      {showScheduleModal && (
        <ScheduleInterviewModal
          open={showScheduleModal}
          onClose={() => setShowScheduleModal(false)}
          orgId={org.id}
          jobId={jobId}
          applicationId={applicationId}
          candidateLabel={row.label}
          onSuccess={() => {
            setInterviewKey((k) => k + 1);
            toast({ title: 'Interview scheduled successfully.' });
            resource.reload();
          }}
        />
      )}

      {showOfferModal && (
        <CreateOfferModal
          open={showOfferModal}
          onClose={() => setShowOfferModal(false)}
          orgId={org.id}
          jobId={jobId}
          jobTitle={row.context.title}
          applicationId={applicationId}
          candidateLabel={row.label}
          defaultCurrency={(row as ApplicantDetailData & { currency?: string }).currency || 'INR'}
          defaultExpectedSalary={row.salary_expectation}
          onSuccess={(createdOffer: { id: string }) => {
            setShowOfferModal(false);
            offersRes.reload();
            resource.reload();
            router.push(`/employer/offers/${createdOffer.id}`);
          }}
        />
      )}
    </div>
  );
}

function ApplicantDetailContent() {
  const params = useParams();
  const jobId = String(params?.jobId || '');
  const applicantId = String(params?.applicantId || '');
  const { user, loading: authLoading, hasRole } = useAuth() as {
    user: AuthUser | null;
    loading: boolean;
    hasRole: (role: string) => boolean;
  };
  const searchParams = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const selectedOrgId = searchParams.get('org_id');

  const allowed =
    hasRole('employer') ||
    Boolean(
      user?.organizations?.some((o) =>
        ['employer'].includes(String(o.type || o.membership_type || '')),
      ),
    );

  const [orgState, setOrgState] = useState<{
    loading: boolean;
    orgs: OrganizationRead[];
    error: string;
  }>({ loading: true, orgs: [], error: '' });
  const [orgRetry, setOrgRetry] = useState(0);

  useEffect(() => {
    if (authLoading) return;
    if (!user || !allowed) {
      setOrgState({ loading: false, orgs: [], error: '' });
      return;
    }
    const controller = new AbortController();
    setOrgState({ loading: true, orgs: [], error: '' });
    api.organizations
      .mine(controller.signal)
      .then((orgs) => {
        if (!controller.signal.aborted) {
          setOrgState({
            loading: false,
            orgs: orgs.filter((o) => o.type === 'employer' && o.status === 'active'),
            error: '',
          });
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setOrgState({ loading: false, orgs: [], error: jobError(err) });
        }
      });
    return () => controller.abort();
  }, [authLoading, user, allowed, orgRetry]);

  const org = useMemo(() => {
    if (selectedOrgId) {
      return orgState.orgs.find((o) => o.id === selectedOrgId) ?? null;
    }
    return orgState.orgs.length === 1 ? orgState.orgs[0] : null;
  }, [orgState.orgs, selectedOrgId]);

  const href = useCallback(
    (path: string) =>
      org ? `${path}${path.includes('?') ? '&' : '?'}org_id=${encodeURIComponent(org.id)}` : path,
    [org],
  );

  const canWrite = Boolean(org && ['owner', 'admin'].includes(org.my_role ?? ''));

  if (authLoading || orgState.loading) {
    return <ApplicantDetailSkeletonContent />;
  }

  if (orgState.error) {
    return (
      <Banner
        action={
          <Button variant="sm" onClick={() => setOrgRetry((n) => n + 1)}>
            Retry
          </Button>
        }
      >
        <strong>Could not load your organizations.</strong> {orgState.error}
      </Banner>
    );
  }

  if (!orgState.orgs.length) {
    return (
      <Card variant="lg">
        <EmptyState
          icon="candidates"
          title="No active employer organization"
          description="Create or activate an employer organization before reviewing applicants."
          actionLabel="View Organization Profile"
          actionHref="/employer/profile"
        />
      </Card>
    );
  }

  if (!org) {
    return (
      <Card variant="lg">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 420 }}>
          <label htmlFor="applicant-org-select" style={{ fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)' }}>
            Organization
          </label>
          <select
            id="applicant-org-select"
            value=""
            onChange={(e) => router.push(`${pathname}?org_id=${encodeURIComponent(e.target.value)}`)}
            className="fm-input"
          >
            <option value="" disabled>
              Select an organization
            </option>
            {orgState.orgs.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </div>
      </Card>
    );
  }

  return (
    <ApplicantDetailInner
      org={org}
      user={user}
      jobId={jobId}
      applicationId={applicantId}
      canWrite={canWrite}
      href={href}
    />
  );
}

export default function CandidateProfilePage() {
  return (
    <ToastProvider>
      <AppShell role="employer">
        <Suspense fallback={<ApplicantDetailSkeletonContent />}>
          <ApplicantDetailContent />
        </Suspense>
      </AppShell>
    </ToastProvider>
  );
}
