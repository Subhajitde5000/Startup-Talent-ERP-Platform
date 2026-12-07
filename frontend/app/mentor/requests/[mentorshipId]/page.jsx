'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  AppShell,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHeader,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, ApiError } from '@/lib/api/client';
import { MENTORSHIP_STATUS_LABEL, STAGE_LABEL, formatDate, formatMoney } from '@/lib/mentorship-labels';
import { MentorRequestDetailSkeleton } from './loading';

function statusVariant(status) {
  if (status === 'active' || status === 'completed') return 'green';
  if (status === 'requested' || status === 'paused') return 'warn';
  return 'neutral';
}

function MentorRequestDetailContent() {
  const { mentorshipId } = useParams();
  const router = useRouter();
  const { toast } = useToast();
  const [request, setRequest] = useState(null);
  const [phase, setPhase] = useState('loading');
  const [error, setError] = useState('');
  const [declineOpen, setDeclineOpen] = useState(false);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!mentorshipId || Array.isArray(mentorshipId)) {
      setPhase('notfound');
      return undefined;
    }

    const controller = new AbortController();
    (async () => {
      setPhase('loading');
      setError('');
      try {
        const result = await api.mentorships.get(mentorshipId, controller.signal);
        if (controller.signal.aborted) return;
        setRequest(result);
        setPhase(result.viewer_side === 'mentor' ? 'ready' : 'notfound');
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError && err.status === 404) setPhase('notfound');
        else {
          setError(err instanceof ApiError ? err.message : 'Could not load this mentorship request.');
          setPhase('error');
        }
      }
    })();
    return () => controller.abort();
  }, [mentorshipId]);

  const submit = async (action) => {
    if (!request || request.status !== 'requested' || saving) return;
    setSaving(true);
    try {
      const updated = action === 'accept'
        ? await api.mentorships.accept(request.id, { note: note.trim() || null })
        : await api.mentorships.decline(request.id, { note: note.trim() || null });
      setRequest(updated);
      setDeclineOpen(false);
      if (action === 'accept') {
        toast({ title: 'Request accepted. Opening the mentorship workspace.', variant: 'success' });
        router.replace(`/mentor/startups/${updated.id}`);
      } else {
        toast({ title: 'Request declined.', variant: 'success' });
      }
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'That action could not be completed. Please try again.',
        variant: 'warn',
      });
    } finally {
      setSaving(false);
    }
  };

  const startup = request?.startup;
  const canRespond = request?.status === 'requested';
  const fee = request ? formatMoney(request.fee_amount, request.currency) : '';

  return (
    <AppShell role="mentor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Mentor workspace', href: '/mentor/dashboard' },
            { label: 'Requests', href: '/mentor/requests' },
            { label: startup?.display_name || 'Request' },
          ]}
          title={startup?.display_name ? `Review request from ${startup.display_name}` : 'Review mentorship request'}
          subtitle="Review the startup's requested mentorship terms before making a decision."
          actions={<Link href="/mentor/requests" className="fm-btn fm-btn--ghost">Back to requests</Link>}
        />

        {phase === 'loading' && <MentorRequestDetailSkeleton />}

        {phase === 'notfound' && (
          <Card variant="lg">
            <EmptyState
              icon="requests"
              title="Request not found"
              description="This request does not exist or you do not have permission to review it."
              action={<Link href="/mentor/requests" className="fm-btn fm-btn--primary">Return to requests</Link>}
            />
          </Card>
        )}

        {phase === 'error' && (
          <Card variant="warn">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <Icon name="warning" size={18} />
              <span>{error}</span>
            </div>
          </Card>
        )}

        {phase === 'ready' && request && startup && (
          <div className="fm-row" style={{ alignItems: 'flex-start' }}>
            <div style={{ flex: '1.5 1 460px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
              <Card variant="hero">
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 14 }}>
                  <Avatar name={startup.display_name || 'Startup'} size={58} />
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                      <h2 className="fm-display" style={{ margin: 0, fontSize: 24, color: 'var(--fm-cream)' }}>{startup.display_name}</h2>
                      <Badge variant="warn">{MENTORSHIP_STATUS_LABEL[request.status] || request.status}</Badge>
                    </div>
                    <p style={{ margin: '6px 0 0', fontSize: 13, color: 'rgba(246, 241, 231, 0.8)' }}>
                      {[startup.stage && (STAGE_LABEL[startup.stage] || startup.stage), startup.sector, startup.city].filter(Boolean).join(' · ') || 'Startup mentorship request'}
                    </p>
                  </div>
                </div>
                <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid rgba(246, 241, 231, 0.16)' }}>
                  <Link
                    href={`/mentor/discover/${encodeURIComponent(startup.handle || startup.user_id)}?from_request=${encodeURIComponent(request.id)}`}
                    className="fm-btn fm-btn--light"
                    style={{ color: 'var(--fm-green-deep)' }}
                  >
                    <span>See startup profile</span>
                    <Icon name="startupProfile" size={16} />
                  </Link>
                </div>
              </Card>

              <Card>
                <h2 className="fm-section-title">What the startup needs</h2>
                <p style={{ margin: '10px 0 0', fontSize: 14, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
                  {request.goal || 'No specific mentorship goal was provided.'}
                </p>
                {request.needs.length > 0 && (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 14 }}>
                    {request.needs.map((need) => <Badge key={need} variant="neutral">{need}</Badge>)}
                  </div>
                )}
              </Card>

              {request.terms && (
                <Card>
                  <h2 className="fm-section-title">Message and proposed terms</h2>
                  <p className="fm-muted" style={{ margin: '10px 0 0', fontSize: 14, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>{request.terms}</p>
                </Card>
              )}
            </div>

            <aside style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
              <Card>
                <h2 className="fm-section-title" style={{ fontSize: 16 }}>Request summary</h2>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 12, fontSize: 13 }}>
                  <div><span className="fm-muted">Requested </span><strong>{formatDate(request.created_at) || '—'}</strong></div>
                  <div><span className="fm-muted">Cadence </span><strong>{request.cadence || 'Not specified'}</strong></div>
                  <div><span className="fm-muted">Fee </span><strong>{fee ? `${fee} per session` : 'Not specified'}</strong></div>
                  {request.equity_pct && <div><span className="fm-muted">Equity </span><strong>{request.equity_pct}%</strong></div>}
                  <div><span className="fm-muted">Status </span><Badge variant={statusVariant(request.status)}>{MENTORSHIP_STATUS_LABEL[request.status] || request.status}</Badge></div>
                </div>
              </Card>

              {canRespond ? (
                <Card variant="soft">
                  <h2 className="fm-section-title" style={{ fontSize: 16 }}>Your decision</h2>
                  <p className="fm-muted" style={{ margin: '8px 0 14px', fontSize: 13, lineHeight: 1.5 }}>Accept only if the requested scope and your capacity are a good fit.</p>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <Button variant="primary" loading={saving} disabled={saving} onClick={() => submit('accept')}>Accept request</Button>
                    <Button variant="ghost" disabled={saving} onClick={() => { setNote(''); setDeclineOpen(true); }}>Decline request</Button>
                  </div>
                </Card>
              ) : request.status === 'active' || request.status === 'paused' ? (
                <Link href={`/mentor/startups/${request.id}`} className="fm-btn fm-btn--primary">Open mentorship workspace</Link>
              ) : null}
            </aside>
          </div>
        )}
      </div>

      <Modal
        open={declineOpen}
        onOpenChange={setDeclineOpen}
        title="Decline mentorship request"
        footer={<><Button variant="ghost" disabled={saving} onClick={() => setDeclineOpen(false)}>Cancel</Button><Button variant="primary" loading={saving} disabled={saving} onClick={() => submit('decline')}>Decline request</Button></>}
      >
        <p className="fm-muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.5 }}>You may leave a brief, professional note for the startup. This is optional.</p>
        <label style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 14, fontSize: 13, fontWeight: 600 }}>
          Response note
          <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} rows={4} placeholder="For example: My current capacity is full." style={{ width: '100%', borderRadius: 12, border: '1px solid var(--fm-border)', padding: 12, font: 'inherit', resize: 'vertical' }} />
        </label>
      </Modal>
    </AppShell>
  );
}

export default function MentorRequestDetailPage() {
  return <ToastProvider><MentorRequestDetailContent /></ToastProvider>;
}
