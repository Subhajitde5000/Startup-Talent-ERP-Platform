'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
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
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, ApiError } from '@/lib/api/client';
import { InvestorDisclaimer } from '../../investor-data';
import InvestorCommitmentDetailLoading, { CommitmentDetailSkeleton } from './loading';

function statusBadgeVariant(status) {
  if (status === 'funded') return 'green';
  if (status === 'cancelled') return 'warn';
  return 'neutral';
}

function formatShortDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

function CommitmentDetailContent() {
  const params = useParams();
  const commitmentId = String(params?.commitmentId || '');
  const { toast } = useToast();

  const [commitment, setCommitment] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [modalOpen, setModalOpen] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!commitmentId) {
      setError('No commitment id in the URL.');
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const data = await api.commitments.get(commitmentId);
      setCommitment(data);
    } catch (err) {
      setError(err?.message || 'Could not load this commitment.');
      setCommitment(null);
    } finally {
      setLoading(false);
    }
  }, [commitmentId]);

  useEffect(() => {
    load();
  }, [load]);

  const transition = async (status) => {
    if (!commitment || busy) return;
    setBusy(true);
    try {
      const updated = await api.commitments.changeStatus(commitment.id, status);
      setCommitment(updated);
      setModalOpen(false);
      toast({
        title: status === 'funded' ? 'Funds marked as sent.' : 'Commitment marked documented.',
        variant: 'success',
      });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not update this commitment.';
      setModalOpen(false);
      setError(msg);
      toast({ title: msg, variant: 'error' });
    } finally {
      setBusy(false);
    }
  };

  const canDocument = commitment?.status === 'pledged';
  const canFund = commitment?.status === 'documented';

  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Deal flow', href: '/investor/dashboard' },
            { label: 'Commitments', href: '/investor/commitments' },
            { label: commitment ? commitment.startup_name : 'Commitment' },
          ]}
          title={commitment ? `Commitment · ${commitment.startup_name}` : 'Commitment execution'}
          subtitle="Closing checklist, legal documentation execution and funds transfer records."
          actions={
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Link href="/investor/commitments" className="fm-btn fm-btn--ghost">
                Back to commitments
              </Link>
              {commitment && canFund && (
                <Button variant="primary" onClick={() => setModalOpen(true)} disabled={busy}>
                  <Icon name="commitments" size={16} />
                  Record funds sent
                </Button>
              )}
              {commitment && canDocument && (
                <Button
                  variant="primary"
                  loading={busy}
                  onClick={() => transition('documented')}
                >
                  {busy ? 'Updating…' : 'Mark documented'}
                </Button>
              )}
            </div>
          }
        />

        {loading && <CommitmentDetailSkeleton />}

        {!loading && error && !commitment && (
          <Card variant="warn">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 16,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <Icon name="warning" size={20} />
                <div>
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                    Could not load this commitment
                  </h2>
                  <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                    {error}
                  </p>
                </div>
              </div>
              <Button variant="primary" onClick={load}>
                Retry
              </Button>
            </div>
          </Card>
        )}

        {!loading && commitment && (
          <>
            <div className="fm-row" style={{ alignItems: 'flex-start' }}>
              {/* Left Column */}
              <div
                style={{
                  flex: '1.6 1 420px',
                  minWidth: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 'var(--fm-gap)',
                }}
              >
                <Card>
                  <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
                    Commitment summary
                  </h2>
                  <div
                    style={{
                      borderRadius: 'var(--fm-r-md)',
                      background: 'var(--fm-bg)',
                      border: '1px solid var(--fm-border)',
                      padding: 16,
                      display: 'flex',
                      flexDirection: 'column',
                      gap: 10,
                    }}
                  >
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 12,
                        flexWrap: 'wrap',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                        <Avatar name={commitment.startup_name || 'Startup'} size={40} />
                        <div>
                          <div className="fm-display" style={{ fontSize: 16, fontWeight: 700 }}>
                            {commitment.startup_name}
                          </div>
                          {commitment.round_target ? (
                            <span className="fm-muted" style={{ fontSize: 12.5 }}>
                              {commitment.round_target} {commitment.round_currency || ''}
                            </span>
                          ) : null}
                        </div>
                      </div>
                      <Badge variant={statusBadgeVariant(commitment.status)}>
                        {commitment.status}
                      </Badge>
                    </div>

                    <div style={{ fontSize: 13.5 }}>
                      <strong>
                        {commitment.amount} {commitment.currency}
                      </strong>
                      {commitment.offer_id ? (
                        <>
                          {' · '}Linked offer:{' '}
                          <Link href={`/investor/offers/${commitment.offer_id}`} className="fm-link">
                            View offer
                          </Link>
                        </>
                      ) : null}
                    </div>
                  </div>
                </Card>

                <Card>
                  <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
                    Definitive closing checklist
                  </h2>
                  <EmptyState
                    icon="documents"
                    title="Closing checklist arrives later"
                    description="Definitive-document signing tasks are tracked with the commitments/data-room step (a later step), not on this commitment record."
                  />
                </Card>

                <Card>
                  <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 700 }}>
                    Capital &amp; funds tracker
                  </h2>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 14 }}>
                    <div
                      style={{
                        borderRadius: 'var(--fm-r-sm)',
                        border: '1px solid var(--fm-border)',
                        padding: 14,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: 12,
                      }}
                    >
                      <div>
                        <strong style={{ fontSize: 13.5 }}>Committed amount</strong>
                        <div className="fm-muted" style={{ fontSize: 13, marginTop: 2 }}>
                          {commitment.amount} {commitment.currency}
                        </div>
                      </div>
                      <Badge variant={statusBadgeVariant(commitment.status)}>
                        {commitment.status}
                      </Badge>
                    </div>

                    <div
                      style={{
                        borderRadius: 'var(--fm-r-sm)',
                        border: '1px solid var(--fm-border)',
                        padding: 14,
                      }}
                    >
                      <strong style={{ fontSize: 13.5 }}>Committed on</strong>
                      <div className="fm-muted" style={{ fontSize: 13, marginTop: 2 }}>
                        {formatShortDate(commitment.committed_on)}
                      </div>
                    </div>

                    <div
                      style={{
                        borderRadius: 'var(--fm-r-sm)',
                        border: '1px solid var(--fm-border)',
                        padding: 14,
                      }}
                    >
                      <strong style={{ fontSize: 13.5 }}>Funds wired</strong>
                      <div className="fm-muted" style={{ fontSize: 13, marginTop: 2 }}>
                        {commitment.funded_on
                          ? `Wired ${formatShortDate(commitment.funded_on)}`
                          : 'Not yet wired'}
                      </div>
                    </div>
                  </div>

                  <Banner>
                    The platform does not hold, move or escrow funds. Always verify bank accounts
                    through an independent verbal telephone call.
                  </Banner>
                </Card>
              </div>

              {/* Right Column: Hero + Key Dates + Reference + Associated Files */}
              <div
                style={{
                  flex: '1 1 280px',
                  minWidth: 0,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 'var(--fm-gap)',
                }}
              >
                <Card variant="hero">
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                    <span className="fm-eyebrow" style={{ color: 'var(--fm-gold)' }}>
                      Key dates
                    </span>
                    <h2
                      className="fm-display"
                      style={{ margin: 0, fontSize: 20, fontWeight: 700, color: 'var(--fm-cream)', textTransform: 'capitalize' }}
                    >
                      {commitment.status}
                    </h2>
                    <dl style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          gap: 8,
                          paddingBottom: 6,
                          borderBottom: '1px solid rgba(246, 241, 231, 0.16)',
                        }}
                      >
                        <dt style={{ opacity: 0.78 }}>Committed on</dt>
                        <dd style={{ margin: 0, fontWeight: 600 }}>
                          {formatShortDate(commitment.committed_on)}
                        </dd>
                      </div>
                      <div
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          gap: 8,
                          paddingBottom: 6,
                          borderBottom: '1px solid rgba(246, 241, 231, 0.16)',
                        }}
                      >
                        <dt style={{ opacity: 0.78 }}>Funded on</dt>
                        <dd style={{ margin: 0, fontWeight: 600 }}>
                          {formatShortDate(commitment.funded_on)}
                        </dd>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <dt style={{ opacity: 0.78 }}>Wired at</dt>
                        <dd style={{ margin: 0, fontWeight: 600 }}>
                          {commitment.wired_at
                            ? new Date(commitment.wired_at).toLocaleString()
                            : '—'}
                        </dd>
                      </div>
                    </dl>
                  </div>
                </Card>

                {commitment.reference && (
                  <Card>
                    <h3 className="fm-display" style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 700 }}>
                      Reference
                    </h3>
                    <p className="fm-muted" style={{ margin: 0, fontSize: 13.5 }}>
                      {commitment.reference}
                    </p>
                  </Card>
                )}

                {commitment.offer_id && (
                  <Card>
                    <h3 className="fm-display" style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 700 }}>
                      Associated files
                    </h3>
                    <Link
                      href={`/investor/offers/${commitment.offer_id}`}
                      className="fm-btn fm-btn--ghost fm-btn--sm"
                    >
                      <Icon name="offers" size={16} />
                      View linked offer
                      <Icon name="next" size={16} />
                    </Link>
                  </Card>
                )}
              </div>
            </div>

            <InvestorDisclaimer
              onLearnMore={() => toast({ title: 'Platform disclaimer opened.', variant: 'info' })}
            />

            <Modal
              open={modalOpen}
              onOpenChange={setModalOpen}
              title="Record funds sent"
              description="Recording funds marks this commitment as funded and stamps the wiring date. The startup will be notified to confirm receipt."
            >
              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
                <Button type="button" variant="ghost" onClick={() => setModalOpen(false)}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  loading={busy}
                  onClick={() => transition('funded')}
                >
                  {busy ? 'Recording…' : 'Confirm funds sent'}
                </Button>
              </div>
            </Modal>
          </>
        )}
      </div>
    </AppShell>
  );
}

export default function InvestorCommitmentDetailPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<InvestorCommitmentDetailLoading />}>
        <CommitmentDetailContent />
      </Suspense>
    </ToastProvider>
  );
}
