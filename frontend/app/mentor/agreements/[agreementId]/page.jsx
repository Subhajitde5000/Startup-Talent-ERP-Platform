'use client';

import { Suspense, useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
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
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, ApiError } from '@/lib/api/client';
import { formatDate, formatInstant, formatMoney } from '@/lib/mentorship-labels';
import {
  AGREEMENT_CADENCE_LABEL,
  AGREEMENT_TYPE_LABEL,
  AgreementTermsDialog,
  SignAgreementDialog,
  TerminateAgreementDialog,
  agreementEquityText,
  agreementFeeText,
  agreementStatusLabel,
} from '@/components/agreement-ui';
import { MentorAgreementDetailSkeleton } from './loading';

function durationText(a) {
  if (!a.starts_on && !a.ends_on) return 'Open-ended';
  return `${a.starts_on ? formatDate(a.starts_on) : 'Open start'} – ${a.ends_on ? formatDate(a.ends_on) : 'open-ended'}`;
}

function nextActionText(a) {
  if (a.status === 'draft') return 'Draft — the startup cannot see it until you send it.';
  if (a.status === 'sent') {
    if (a.can_sign) return 'Waiting for your signature.';
    if (a.mentor_signed_at) return 'You have signed. Waiting for the startup to sign.';
    return 'Awaiting signatures. Signing is possible while the mentorship is active.';
  }
  if (a.status === 'signed') {
    if (a.phase === 'scheduled') return `Signed by both sides. Takes effect on ${formatDate(a.starts_on)}.`;
    if (a.phase === 'expired') return `Signed by both sides. Ended on ${formatDate(a.ends_on)}.`;
    return 'Signed by both sides and in force. New sessions use these terms.';
  }
  if (a.status === 'superseded') return 'Replaced by a newer version.';
  return `Ended on ${formatDate(a.ended_at)}${a.end_reason ? `: ${a.end_reason}` : '.'}`;
}

function agreementBadgeVariant(a) {
  if (a.status === 'signed') return 'green';
  if (a.can_sign || a.status === 'sent' || a.status === 'draft') return 'warn';
  return 'neutral';
}

function MentorAgreementDetailContent() {
  const params = useParams();
  const router = useRouter();
  const { toast } = useToast();
  const agreementId = params?.agreementId;

  const [modal, setModal] = useState('');
  const [agreement, setAgreement] = useState(null);
  const [history, setHistory] = useState(null);
  const [phase, setPhase] = useState('loading'); // loading|ready|error|notfound
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [busy, setBusy] = useState(false);

  const notify = (x, variant = 'success') => {
    toast({ title: x, variant });
  };

  useEffect(() => {
    if (!agreementId) {
      setPhase('notfound');
      return undefined;
    }
    const controller = new AbortController();
    setPhase('loading');
    setError('');
    (async () => {
      try {
        const a = await api.agreements.get(agreementId, controller.signal);
        const h = await api.agreements.forMentorship(a.mentorship_id, { limit: 50 }, controller.signal);
        if (controller.signal.aborted) return;
        setAgreement(a);
        setHistory(h.items);
        setPhase('ready');
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof ApiError && err.status === 404) setPhase('notfound');
        else {
          setError(err instanceof ApiError ? err.message : 'Could not load this agreement.');
          setPhase('error');
        }
      }
    })();
    return () => controller.abort();
  }, [agreementId, revision]);

  const after = (a, msg) => {
    setModal('');
    notify(msg);
    if (a && a.id !== agreementId) router.push(`/mentor/agreements/${a.id}`);
    else setRevision((n) => n + 1);
  };

  const run = async (fn, msg) => {
    setBusy(true);
    try {
      await fn();
      notify(msg);
      setRevision((n) => n + 1);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Something went wrong.', 'error');
    } finally {
      setBusy(false);
    }
  };

  const discard = async () => {
    if (!window.confirm('Discard this draft? It has not been shared with the startup.')) return;
    setBusy(true);
    try {
      await api.agreements.discard(agreement.id);
      notify('Draft discarded.');
      router.push('/mentor/agreements');
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not discard the draft.', 'error');
      setBusy(false);
    }
  };

  const a = agreement;
  const fee = a?.fee_breakdown;
  const startupName = a?.party?.startup_name || 'Startup';
  const canPropose = a && (a.status === 'signed' || a.status === 'sent') && a.phase !== 'expired';

  return (
    <AppShell role="mentor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Mentor workspace', href: '/mentor/dashboard' },
            { label: 'Agreements', href: '/mentor/agreements' },
            { label: startupName },
          ]}
          title={phase === 'ready' && a ? `${startupName} · Agreement` : 'Agreement'}
          subtitle={
            phase === 'ready' && a
              ? `${agreementStatusLabel(a)} · ${a.version ? `Version ${a.version}` : 'Not sent yet'}${a.starts_on ? ` · Starts ${formatDate(a.starts_on)}` : ''}`
              : undefined
          }
          actions={
            phase === 'ready' && a ? (
              <>
                <Link href="/mentor/agreements" className="fm-btn fm-btn--ghost">
                  <Icon name="documents" size={16} />
                  Agreements
                </Link>
                {a.can_edit && (
                  <>
                    <Button variant="ghost" disabled={busy} onClick={discard}>
                      Discard draft
                    </Button>
                    <Button variant="ghost" disabled={busy} onClick={() => setModal('edit')}>
                      Edit draft
                    </Button>
                    <Button
                      variant="primary"
                      loading={busy}
                      disabled={busy}
                      onClick={() => run(() => api.agreements.send(a.id), 'Proposal sent for signature.')}
                    >
                      Send for signature
                    </Button>
                  </>
                )}
                {a.can_sign && (
                  <Button variant="dark" onClick={() => setModal('sign')}>
                    <Icon name="done" size={16} />
                    Review &amp; sign
                  </Button>
                )}
                {canPropose && (
                  <Button variant={a.can_sign ? 'ghost' : 'dark'} onClick={() => setModal('change')}>
                    <Icon name="edit" size={16} />
                    Propose change
                  </Button>
                )}
                {a.can_terminate && (
                  <Button
                    variant="ghost"
                    onClick={() => setModal('terminate')}
                    style={{ color: 'var(--fm-amber-ink)', borderColor: 'var(--fm-amber-border)' }}
                  >
                    End agreement
                  </Button>
                )}
              </>
            ) : (
              <Link href="/mentor/agreements" className="fm-btn fm-btn--ghost">
                Back to agreements
              </Link>
            )
          }
        />

        {phase === 'loading' && <MentorAgreementDetailSkeleton />}

        {phase === 'error' && (
          <Card variant="warn">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Icon name="warning" size={18} />
                <span>{error || 'Could not load this agreement.'}</span>
              </div>
              <Button variant="sm" onClick={() => setRevision((n) => n + 1)}>
                Retry
              </Button>
            </div>
          </Card>
        )}

        {phase === 'notfound' && (
          <Card variant="lg">
            <EmptyState
              icon="policies"
              title="Agreement not found"
              description="This agreement does not exist or you do not have permission to see it."
              action={
                <Link href="/mentor/agreements" className="fm-btn fm-btn--primary">
                  Back to agreements
                </Link>
              }
            />
          </Card>
        )}

        {phase === 'ready' && a && (
          <>
            <div className="fm-row">
              <div style={{ flex: '1.5 1 400px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <Card variant="lg">
                  <h2 className="fm-section-title" style={{ marginBottom: 14 }}>Agreement summary</h2>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(190px, 1fr))', gap: 12 }}>
                    {[
                      ['Status', agreementStatusLabel(a)],
                      ['Fee model', agreementFeeText(a)],
                      ['Cadence', a.cadence ? AGREEMENT_CADENCE_LABEL[a.cadence] : 'Not fixed'],
                      ['Duration', durationText(a)],
                      ['Equity / advisory share', agreementEquityText(a)],
                      ['Agreement type', AGREEMENT_TYPE_LABEL[a.agreement_type] || a.agreement_type],
                    ].map(([x, y]) => (
                      <div
                        key={x}
                        style={{
                          padding: 12,
                          borderRadius: 'var(--fm-r-sm)',
                          background: 'var(--fm-bg)',
                        }}
                      >
                        <div className="fm-muted" style={{ fontSize: 12 }}>{x}</div>
                        <div style={{ fontWeight: 700, fontSize: 14, marginTop: 4 }}>{y}</div>
                      </div>
                    ))}
                  </div>
                </Card>

                <Card variant="lg">
                  <h2 className="fm-section-title" style={{ marginBottom: 12 }}>Fees and payments</h2>
                  {fee ? (
                    <>
                      <div style={{ display: 'flex', flexDirection: 'column' }}>
                        {[
                          ['Session fee', formatMoney(fee.gross_amount, fee.currency)],
                          ['Platform commission', `− ${formatMoney(fee.commission_amount, fee.currency)}`],
                          ['TDS', `− ${formatMoney(fee.tds_amount, fee.currency)}`],
                          ['Net to mentor', formatMoney(fee.net_amount, fee.currency)],
                        ].map(([x, y], idx) => (
                          <div
                            key={x}
                            style={{
                              display: 'flex',
                              justifyContent: 'space-between',
                              padding: '10px 0',
                              borderBottom: idx < 3 ? '1px solid var(--fm-border)' : 'none',
                              fontSize: 13,
                            }}
                          >
                            <span className="fm-muted">{x}</span>
                            <strong>{y}</strong>
                          </div>
                        ))}
                      </div>
                      <p className="fm-muted" style={{ fontSize: 12, margin: '12px 0 0' }}>
                        Per session at the current platform rates · Payment after session completion and release period.
                      </p>
                    </>
                  ) : (
                    <p className="fm-muted" style={{ fontSize: 13, margin: 0 }}>
                      Pro bono — sessions under this agreement carry no fee.
                    </p>
                  )}
                </Card>

                <Card variant="lg">
                  <h2 className="fm-section-title" style={{ marginBottom: 10 }}>Scope &amp; responsibilities</h2>
                  {a.terms ? (
                    <p style={{ margin: 0, fontSize: 13, lineHeight: 1.6, whiteSpace: 'pre-wrap' }}>
                      {a.terms}
                    </p>
                  ) : (
                    <p className="fm-muted" style={{ margin: 0, fontSize: 13 }}>
                      No written scope was recorded for this version.
                    </p>
                  )}
                </Card>

                <Card variant="lg">
                  <h2 className="fm-section-title" style={{ marginBottom: 10 }}>Confidentiality &amp; conduct</h2>
                  <p className="fm-muted" style={{ margin: 0, fontSize: 13, lineHeight: 1.6 }}>
                    Confidentiality applies to shared startup documents. Conflicts of interest must be disclosed. Sign-offs must be based on evidence reviewed and cannot be exchanged for benefits.
                  </p>
                </Card>

                <Card variant="lg">
                  <h2 className="fm-section-title" style={{ marginBottom: 10 }}>Acceptance &amp; version history</h2>
                  <p style={{ margin: 0, fontSize: 13 }}>
                    Mentor: {a.mentor_signed_at ? `signed ${formatInstant(a.mentor_signed_at)}` : 'not signed'}
                    {' · '}
                    Startup:{' '}
                    {a.startup_signed_at
                      ? `signed ${formatInstant(a.startup_signed_at)}${a.startup_signed_by_name ? ` by ${a.startup_signed_by_name}` : ''}`
                      : 'not signed'}
                  </p>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 12 }}>
                    {(history || []).map((v) => (
                      <p
                        key={v.id}
                        className={v.id === a.id ? undefined : 'fm-muted'}
                        style={{ margin: 0, fontSize: 12, fontWeight: v.id === a.id ? 700 : 400 }}
                      >
                        {v.id === a.id ? (
                          <span>{v.version ? `Version ${v.version}` : 'Draft'}</span>
                        ) : (
                          <Link href={`/mentor/agreements/${v.id}`} className="fm-link">
                            {v.version ? `Version ${v.version}` : 'Draft'}
                          </Link>
                        )}
                        {' · '}{agreementStatusLabel(v)}
                        {' · '}Proposed by {v.proposed_by_side === 'mentor' ? 'you' : v.party?.startup_name || 'the startup'}
                        {v.sent_at ? ` · sent ${formatDate(v.sent_at)}` : ''}
                        {v.change_reason ? ` · ${v.change_reason}` : ''}
                      </p>
                    ))}
                  </div>
                </Card>
              </div>

              {/* Right Sidebar */}
              <aside style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <Card variant="hero">
                  <div className="fm-eyebrow" style={{ color: 'var(--fm-gold)', marginBottom: 10 }}>
                    Status &amp; next action
                  </div>
                  <Badge variant={agreementBadgeVariant(a)}>
                    {agreementStatusLabel(a)}
                  </Badge>
                  <p style={{ margin: '12px 0 14px', fontSize: 13, color: 'rgba(246, 241, 231, 0.88)', lineHeight: 1.5 }}>
                    {nextActionText(a)}
                  </p>
                  <Link
                    href={`/mentor/startups/${a.mentorship_id}`}
                    className="fm-btn fm-btn--light"
                    style={{ color: 'var(--fm-green-deep)' }}
                  >
                    <Icon name="dashboard" size={15} />
                    <span>Open mentorship workspace</span>
                  </Link>
                </Card>

                <Card variant="lg">
                  <h2 className="fm-section-title" style={{ fontSize: 16, marginBottom: 8 }}>Linked records</h2>
                  <p style={{ margin: 0, fontSize: 13 }}>
                    {a.linked_records.completed_sessions} completed session{a.linked_records.completed_sessions === 1 ? '' : 's'}
                    {' · '}
                    {formatMoney(a.linked_records.billed_amount, a.linked_records.currency)} billed under this version
                  </p>
                  <div style={{ marginTop: 12 }}>
                    <Link href="/mentor/earnings" className="fm-link" style={{ fontSize: 13 }}>
                      View earnings
                    </Link>
                  </div>
                </Card>

                <Card variant="soft">
                  <h2 className="fm-section-title" style={{ fontSize: 16, marginBottom: 6 }}>Need help?</h2>
                  <p className="fm-muted" style={{ margin: 0, fontSize: 12, lineHeight: 1.5 }}>
                    Review equity terms with a lawyer. The platform records agreement terms and does not give legal advice.
                  </p>
                </Card>
              </aside>
            </div>

            <Banner>
              The platform records agreement terms and payment activity; it does not provide tax, legal or accounting advice. Confirm obligations with a qualified professional.
            </Banner>

            {modal === 'edit' && (
              <AgreementTermsDialog
                title="Edit draft"
                mentorshipId={a.mentorship_id}
                draft={a}
                onClose={() => setModal('')}
                onDone={after}
              />
            )}
            {modal === 'change' && (
              <AgreementTermsDialog
                title="Propose agreement change"
                mentorshipId={a.mentorship_id}
                basis={a}
                onClose={() => setModal('')}
                onDone={after}
              />
            )}
            {modal === 'sign' && (
              <SignAgreementDialog agreement={a} onClose={() => setModal('')} onDone={after} />
            )}
            {modal === 'terminate' && (
              <TerminateAgreementDialog agreement={a} onClose={() => setModal('')} onDone={after} />
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}

export default function MentorAgreementDetailPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<MentorAgreementDetailSkeleton />}>
        <MentorAgreementDetailContent />
      </Suspense>
    </ToastProvider>
  );
}
