'use client';

import { Suspense, useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AppShell,
  Badge,
  type BadgeVariant,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHeader,
  ProgressBar,
  SkeletonTable,
  StatCard,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { FieldError, fieldErrorsFrom } from '@/components/async-state';
import { useAuth } from '@/lib/auth-context';
import { api, ApiError } from '@/lib/api/client';
import StartupRoundDetailLoading, { RoundDetailSkeleton } from './loading';

type StartupOrg = Awaited<ReturnType<typeof api.organizations.mine>>[number];
type RoundData = Awaited<ReturnType<typeof api.fundingRounds.get>>;
type RoundOffer = Awaited<ReturnType<typeof api.offers.listForStartup>>['items'][number];
type RoundPhase = 'loading' | 'ready' | 'error' | 'none';

interface EditRoundForm {
  name: string;
  round_type: RoundData['round_type'];
  target_amount: string;
  min_raise: string;
  instrument: NonNullable<RoundData['instrument']>;
  min_ticket: string;
  closes_on: string;
}

const ROUND_TABS = [
  'Overview',
  'Offers and commitments',
  'Term sheets',
  'Cap table impact',
  'Documents',
  'Activity',
];

function formatMoney(value: string | number | null | undefined, currency = 'INR') {
  if (value === null || value === undefined || value === '') return '—';
  const num = Number(value);
  if (Number.isNaN(num)) return '—';
  const sym = currency === 'INR' ? '₹' : `${currency} `;
  if (num >= 1e7) return `${sym}${(num / 1e7).toFixed(2).replace(/\.?0+$/, '')} Cr`;
  if (num >= 1e5) return `${sym}${(num / 1e5).toFixed(2).replace(/\.?0+$/, '')} L`;
  return `${sym}${num.toLocaleString('en-IN')}`;
}

function progressNum(value: string | number | null | undefined) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n) : 0;
}

function statusBadgeVariant(status: string): BadgeVariant {
  if (status === 'open') return 'soft';
  if (status === 'paused' || status === 'cancelled') return 'warn';
  return 'neutral';
}

function offerBadgeVariant(status: string): BadgeVariant {
  if (status === 'accepted') return 'soft';
  if (status === 'countered' || status === 'declined' || status === 'expired') return 'warn';
  return 'neutral';
}

function RoundDetailContent() {
  const params = useParams();
  const roundId = String(params?.roundId || '');
  const { user } = useAuth() as { user: { id?: string; roles?: string[] } | null };
  const { toast } = useToast();

  const cancelledRef = useRef(false);
  useEffect(() => {
    cancelledRef.current = false;
    return () => {
      cancelledRef.current = true;
    };
  }, []);

  const [org, setOrg] = useState<StartupOrg | null>(null);
  const [canEditRounds, setCanEditRounds] = useState(false);

  const [round, setRound] = useState<RoundData | null>(null);
  const [roundPhase, setRoundPhase] = useState<RoundPhase>('loading');
  const [roundLoadError, setRoundLoadError] = useState('');

  const [roundOffers, setRoundOffers] = useState<RoundOffer[]>([]);
  const [roundOffersPhase, setRoundOffersPhase] = useState<RoundPhase>('loading');
  const [roundOffersError, setRoundOffersError] = useState('');

  const [roundTab, setRoundTab] = useState('Overview');
  const [modal, setModal] = useState<'' | 'edit-round' | 'round-guide'>('');
  const [guideTab, setGuideTab] = useState('overview');
  const [statusChanging, setStatusChanging] = useState(false);

  const [editRoundForm, setEditRoundForm] = useState<EditRoundForm>({
    name: '',
    round_type: 'pre_seed',
    target_amount: '',
    min_raise: '',
    instrument: 'equity',
    min_ticket: '',
    closes_on: '',
  });
  const [editRoundErrors, setEditRoundErrors] = useState<Record<string, string>>({});
  const [savingEditRound, setSavingEditRound] = useState(false);

  const [selectedOfferModal, setSelectedOfferModal] = useState<{
    offer: RoundOffer;
    action: 'accept' | 'decline';
  } | null>(null);
  const [offerActionSubmitting, setOfferActionSubmitting] = useState(false);

  const loadRound = useCallback(async (orgId: string, targetRoundId: string) => {
    setRoundPhase('loading');
    setRoundLoadError('');
    try {
      const result = await api.fundingRounds.get(orgId, targetRoundId);
      if (cancelledRef.current) return;
      setRound(result);
      setRoundPhase('ready');
    } catch (err) {
      if (cancelledRef.current) return;
      setRoundPhase('error');
      setRoundLoadError(err instanceof ApiError ? err.message : 'Could not load this round.');
    }
  }, []);

  const loadRoundOffers = useCallback(async (orgId: string, targetRoundId: string) => {
    setRoundOffersPhase('loading');
    setRoundOffersError('');
    try {
      const result = await api.offers.listForStartup(orgId);
      if (cancelledRef.current) return;
      const relevant = (result.items || []).filter(
        (o) => !targetRoundId || o.round_id === targetRoundId
      );
      setRoundOffers(relevant);
      setRoundOffersPhase('ready');
    } catch (err) {
      if (cancelledRef.current) return;
      setRoundOffersPhase('error');
      setRoundOffersError(
        err instanceof ApiError ? err.message : 'Could not load offers for this round.'
      );
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const orgs = await api.organizations.mine();
        const startup = orgs.find((o) => o.type === 'startup') || null;
        if (cancelled) return;
        if (!startup) {
          setOrg(null);
          setRoundPhase('none');
          setRoundOffersPhase('none');
          return;
        }
        setOrg(startup);
        setCanEditRounds(['owner', 'admin', 'member'].includes(startup.my_role ?? ''));
        await Promise.all([loadRound(startup.id, roundId), loadRoundOffers(startup.id, roundId)]);
      } catch {
        if (!cancelled) {
          setRoundPhase('error');
          setRoundOffersPhase('error');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [roundId, user?.id, loadRound, loadRoundOffers]);

  const openEditRoundModal = () => {
    if (!round) return;
    setEditRoundForm({
      name: round.name || '',
      round_type: round.round_type || 'pre_seed',
      target_amount: round.target_amount != null ? String(round.target_amount) : '',
      min_raise: round.min_raise != null ? String(round.min_raise) : '',
      instrument: round.instrument || 'equity',
      min_ticket: round.min_ticket != null ? String(round.min_ticket) : '',
      closes_on: round.closes_on || '',
    });
    setEditRoundErrors({});
    setModal('edit-round');
  };

  const handleUpdateRound = async (e?: FormEvent) => {
    e?.preventDefault?.();
    if (!org || !round || savingEditRound) return;
    setSavingEditRound(true);
    setEditRoundErrors({});
    try {
      const updated = await api.fundingRounds.update(org.id, round.id, {
        name: editRoundForm.name.trim(),
        round_type: editRoundForm.round_type,
        target_amount: editRoundForm.target_amount ? editRoundForm.target_amount : null,
        min_raise: editRoundForm.min_raise ? editRoundForm.min_raise : null,
        instrument: editRoundForm.instrument || null,
        min_ticket: editRoundForm.min_ticket ? editRoundForm.min_ticket : null,
        closes_on: editRoundForm.closes_on ? editRoundForm.closes_on : null,
      });
      setRound(updated);
      setModal('');
      toast({ title: 'Round details updated.', variant: 'default' });
    } catch (err) {
      if (err instanceof ApiError && err.status === 422) {
        setEditRoundErrors(fieldErrorsFrom(err) as Record<string, string>);
      } else {
        toast({
          title: err instanceof ApiError ? err.message : 'Could not update the round.',
          variant: 'warn',
        });
      }
    } finally {
      setSavingEditRound(false);
    }
  };

  const handleUpdateRoundStatus = async (nextStatus: RoundData['status']) => {
    if (!org || !round || statusChanging) return;
    setStatusChanging(true);
    try {
      const updated = await api.fundingRounds.changeStatus(org.id, round.id, nextStatus);
      setRound(updated);
      const msgs: Partial<Record<RoundData['status'], string>> = {
        open: round.status === 'draft' ? 'Round opened for commitments.' : 'Round reopened.',
        paused: 'Round paused.',
        closed: 'Round closed.',
        cancelled: 'Round cancelled.',
      };
      toast({ title: msgs[nextStatus] || `Round status changed to ${nextStatus}.`, variant: 'default' });
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not change the round status.',
        variant: 'warn',
      });
    } finally {
      setStatusChanging(false);
    }
  };

  const handleConfirmOfferAction = async () => {
    if (!org || !selectedOfferModal || offerActionSubmitting) return;
    const { offer, action } = selectedOfferModal;
    setOfferActionSubmitting(true);
    try {
      if (action === 'accept') {
        await api.offers.accept(org.id, offer.id);
        toast({ title: 'Offer accepted.', variant: 'default' });
      } else {
        await api.offers.decline(org.id, offer.id);
        toast({ title: 'Offer declined.', variant: 'default' });
      }
      setSelectedOfferModal(null);
      await Promise.all([loadRound(org.id, roundId), loadRoundOffers(org.id, roundId)]);
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : `Failed to ${action} offer.`,
        variant: 'warn',
      });
    } finally {
      if (!cancelledRef.current) setOfferActionSubmitting(false);
    }
  };

  const pct = round ? Math.min(100, Math.max(0, progressNum(round.progress_pct))) : 0;

  return (
    <AppShell role="startup">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Investors', href: '/startup/investors' },
            { label: 'Rounds', href: '/startup/rounds' },
            { label: round ? round.name : 'Round detail' },
          ]}
          title={round ? round.name : 'Pre-seed round'}
          subtitle="Track commitments, documents and closing progress."
          actions={
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
              <Link href="/startup/rounds" className="fm-btn fm-btn--ghost">
                Back to rounds
              </Link>
              <Button variant="ghost" onClick={() => setModal('round-guide')}>
                <Icon name="manual" size={16} />
                Read round guide
              </Button>
              {canEditRounds && round && (
                <>
                  {round.status === 'draft' && (
                    <>
                      <Button variant="ghost" onClick={openEditRoundModal}>
                        <Icon name="edit" size={16} />
                        Edit terms
                      </Button>
                      <Button
                        variant="ghost"
                        loading={statusChanging}
                        onClick={() => handleUpdateRoundStatus('cancelled')}
                        style={{ color: 'var(--fm-amber-ink)' }}
                      >
                        Cancel round
                      </Button>
                      <Button
                        variant="primary"
                        loading={statusChanging}
                        onClick={() => handleUpdateRoundStatus('open')}
                      >
                        <Icon name="done" size={16} />
                        Open round
                      </Button>
                    </>
                  )}
                  {round.status === 'open' && (
                    <>
                      <Button variant="ghost" onClick={openEditRoundModal}>
                        <Icon name="edit" size={16} />
                        Edit terms
                      </Button>
                      <Button
                        variant="ghost"
                        loading={statusChanging}
                        onClick={() => handleUpdateRoundStatus('paused')}
                      >
                        Pause round
                      </Button>
                      <Button
                        variant="primary"
                        loading={statusChanging}
                        onClick={() => handleUpdateRoundStatus('closed')}
                      >
                        Close round
                      </Button>
                    </>
                  )}
                  {round.status === 'paused' && (
                    <>
                      <Button variant="ghost" onClick={openEditRoundModal}>
                        <Icon name="edit" size={16} />
                        Edit terms
                      </Button>
                      <Button
                        variant="ghost"
                        loading={statusChanging}
                        onClick={() => handleUpdateRoundStatus('closed')}
                      >
                        Close round
                      </Button>
                      <Button
                        variant="primary"
                        loading={statusChanging}
                        onClick={() => handleUpdateRoundStatus('open')}
                      >
                        Resume round
                      </Button>
                    </>
                  )}
                  {round.status === 'closed' && (
                    <Button
                      variant="primary"
                      loading={statusChanging}
                      onClick={() => handleUpdateRoundStatus('open')}
                    >
                      Reopen round
                    </Button>
                  )}
                </>
              )}
            </div>
          }
        />

        {roundPhase === 'loading' && <RoundDetailSkeleton />}

        {roundPhase === 'error' && (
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
                    Could not load this round
                  </h2>
                  <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                    {roundLoadError || 'Could not load this round.'}
                  </p>
                </div>
              </div>
              <Button variant="primary" onClick={() => org && loadRound(org.id, roundId)}>
                Retry
              </Button>
            </div>
          </Card>
        )}

        {roundPhase === 'none' && (
          <Card>
            <EmptyState
              icon="investors"
              title={user?.roles?.includes('investor') ? 'Founder Round Management' : 'No startup workspace yet'}
              description={
                user?.roles?.includes('investor')
                  ? 'This is a founder round management page. As an investor, you can evaluate open rounds and view investment terms from the startup’s discovery profile.'
                  : 'Create or join a startup to view this round.'
              }
              actionLabel={user?.roles?.includes('investor') ? 'Go to Investor Discovery' : 'Back to rounds'}
              actionHref={user?.roles?.includes('investor') ? '/investor/discover' : '/startup/rounds'}
            />
          </Card>
        )}

        {roundPhase === 'ready' && round && (
          <>
            {round.status === 'draft' && (
              <Banner
                action={
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <Button variant="ghost" className="fm-btn--sm" onClick={() => setModal('round-guide')}>
                      Read round guide
                    </Button>
                    {canEditRounds && (
                      <Button
                        variant="primary"
                        className="fm-btn--sm"
                        loading={statusChanging}
                        onClick={() => handleUpdateRoundStatus('open')}
                      >
                        Open round now
                      </Button>
                    )}
                  </div>
                }
              >
                <strong>This round is currently in Draft.</strong> It is not yet open to investor
                commitments. Review your terms and data room, and click &ldquo;Open round&rdquo; when
                ready to start accepting offers.
              </Banner>
            )}

            {round.status === 'paused' && (
              <Banner
                action={
                  canEditRounds ? (
                    <Button
                      variant="primary"
                      className="fm-btn--sm"
                      loading={statusChanging}
                      onClick={() => handleUpdateRoundStatus('open')}
                    >
                      Resume round
                    </Button>
                  ) : null
                }
              >
                <strong>This round is paused.</strong> New commitments are temporarily suspended while
                terms or allocations are evaluated.
              </Banner>
            )}

            {round.status === 'closed' && (
              <Card variant="soft">
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 12,
                    flexWrap: 'wrap',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}>
                    <Icon name="done" size={16} />
                    <span>
                      <strong>This round is closed.</strong> Fundraising for this round has ended.
                      Terms and historical metrics are archived.
                    </span>
                  </div>
                  {canEditRounds && (
                    <Button
                      variant="ghost"
                      className="fm-btn--sm"
                      loading={statusChanging}
                      onClick={() => handleUpdateRoundStatus('open')}
                    >
                      Reopen round
                    </Button>
                  )}
                </div>
              </Card>
            )}

            {round.status === 'cancelled' && (
              <Banner>
                <strong>This round was cancelled.</strong> No further commitments or status changes
                are permitted.
              </Banner>
            )}

            {/* Hero + Summary Row */}
            <div className="fm-row" style={{ alignItems: 'stretch' }}>
              <div style={{ flex: '1.6 1 380px', minWidth: 0 }}>
                <Card variant="hero" style={{ height: '100%' }}>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <span className="fm-eyebrow" style={{ color: 'var(--fm-gold)' }}>
                        Fundraising progress
                      </span>
                      <span style={{ fontSize: 13, opacity: 0.9 }}>Closes {round.closes_on || '—'}</span>
                    </div>
                    <h2 className="fm-display" style={{ margin: 0, fontSize: 24, fontWeight: 700, color: 'var(--fm-cream)' }}>
                      Raised {formatMoney(round.committed_amount, round.currency)} of{' '}
                      {formatMoney(round.target_amount, round.currency)}
                    </h2>
                    <ProgressBar value={pct} label="Round fundraising progress" />
                    <p style={{ margin: 0, fontSize: 13, opacity: 0.9 }}>
                      {pct}% committed
                      {round.target_amount ? ` · target ${formatMoney(round.target_amount, round.currency)}` : ''}
                    </p>
                  </div>
                </Card>
              </div>

              <div style={{ flex: '1 1 260px', minWidth: 0 }}>
                <Card style={{ height: '100%' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                    <h3 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                      Round summary
                    </h3>
                    <Badge variant={statusBadgeVariant(round.status)}>{round.status}</Badge>
                  </div>
                  <dl style={{ margin: 0, display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <dt className="fm-muted">Instrument</dt>
                      <dd style={{ margin: 0, fontWeight: 600, textTransform: 'uppercase' }}>
                        {round.instrument ? round.instrument.replace(/_/g, ' ') : '—'}
                      </dd>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <dt className="fm-muted">Min raise</dt>
                      <dd style={{ margin: 0, fontWeight: 600 }}>
                        {formatMoney(round.min_raise, round.currency)}
                      </dd>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <dt className="fm-muted">Min ticket</dt>
                      <dd style={{ margin: 0, fontWeight: 600 }}>
                        {formatMoney(round.min_ticket, round.currency)}
                      </dd>
                    </div>
                  </dl>
                </Card>
              </div>
            </div>

            {/* Tabs */}
            <Tabs
              value={roundTab}
              onValueChange={setRoundTab}
              items={ROUND_TABS.map((t) => ({
                value: t,
                label: t,
                content:
                  t !== roundTab ? null : (
                    <div key={roundTab} style={{ animation: 'fmTabIn 150ms var(--fm-ease-out)' }}>
                      <style>{'@keyframes fmTabIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }'}</style>

                      {roundTab === 'Overview' && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
                          <div className="fm-row">
                            <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                              <StatCard
                                label="Committed"
                                icon="commitments"
                                value={formatMoney(round.committed_amount, round.currency)}
                              />
                            </div>
                            <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                              <StatCard
                                label="Remaining"
                                icon="revenue"
                                value={formatMoney(round.remaining_amount, round.currency)}
                              />
                            </div>
                            <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                              <StatCard
                                label="Target"
                                icon="analytics"
                                value={formatMoney(round.target_amount, round.currency)}
                              />
                            </div>
                            <div style={{ flex: '1 1 180px', minWidth: 0 }}>
                              <StatCard label="Progress" icon="done" value={`${pct}%`} />
                            </div>
                          </div>

                          <Card>
                            <p className="fm-muted" style={{ margin: 0, fontSize: 13 }}>
                              Round opened {round.opens_on || '—'} · closes {round.closes_on || '—'} ·
                              status {round.status}
                            </p>
                          </Card>
                        </div>
                      )}

                      {roundTab === 'Offers and commitments' && (
                        <Card>
                          <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 18, fontWeight: 700 }}>
                            Offers and commitments
                          </h2>
                          {roundOffersPhase === 'loading' && <SkeletonTable rows={4} />}
                          {roundOffersPhase === 'error' && (
                            <Card variant="warn">
                              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                                <span style={{ fontSize: 13 }}>
                                  {roundOffersError || 'Could not load offers.'}
                                </span>
                                <Button
                                  variant="primary"
                                  className="fm-btn--sm"
                                  onClick={() => org && loadRoundOffers(org.id, roundId)}
                                >
                                  Retry
                                </Button>
                              </div>
                            </Card>
                          )}
                          {roundOffersPhase === 'ready' && roundOffers.length === 0 && (
                            <EmptyState
                              icon="offers"
                              title="No offers received yet"
                              description="Offers sent by interested investors for this round will appear here with terms, instrument, and acceptance controls."
                            />
                          )}
                          {roundOffersPhase === 'ready' && roundOffers.length > 0 && (
                            <div style={{ overflowX: 'auto' }}>
                              <table
                                style={{
                                  width: '100%',
                                  minWidth: 720,
                                  borderCollapse: 'collapse',
                                  textAlign: 'left',
                                  fontSize: 13,
                                }}
                              >
                                <thead>
                                  <tr style={{ borderBottom: '1px solid var(--fm-border)', color: 'var(--fm-muted)' }}>
                                    {[
                                      'Investor',
                                      'Offer amount',
                                      'Instrument',
                                      'Cap / Valuation',
                                      'Discount',
                                      'Status',
                                      'Expires',
                                      'Actions',
                                    ].map((h) => (
                                      <th key={h} style={{ padding: '10px 8px', fontWeight: 600, fontSize: 12 }}>
                                        {h}
                                      </th>
                                    ))}
                                  </tr>
                                </thead>
                                <tbody>
                                  {roundOffers.map((offer) => {
                                    const isOpen = ['sent', 'countered'].includes(offer.status);
                                    return (
                                      <tr key={offer.id} style={{ borderBottom: '1px solid var(--fm-border)' }}>
                                        <td style={{ padding: '12px 8px' }}>
                                          <div style={{ fontWeight: 600 }}>{offer.investor_name}</div>
                                          <div className="fm-muted" style={{ fontSize: 11.5 }}>
                                            v{offer.version}
                                          </div>
                                        </td>
                                        <td style={{ padding: '12px 8px', fontWeight: 600 }}>
                                          {formatMoney(offer.amount, offer.currency)}
                                        </td>
                                        <td style={{ padding: '12px 8px', textTransform: 'uppercase' }}>
                                          {offer.instrument.replace(/_/g, ' ')}
                                        </td>
                                        <td style={{ padding: '12px 8px' }}>
                                          {offer.valuation_cap != null
                                            ? formatMoney(offer.valuation_cap, offer.currency)
                                            : '—'}
                                        </td>
                                        <td style={{ padding: '12px 8px' }}>
                                          {offer.discount_pct != null ? `${offer.discount_pct}%` : '—'}
                                        </td>
                                        <td style={{ padding: '12px 8px' }}>
                                          <Badge variant={offerBadgeVariant(offer.status)}>
                                            {offer.status}
                                          </Badge>
                                        </td>
                                        <td style={{ padding: '12px 8px' }}>{offer.expires_on || '—'}</td>
                                        <td style={{ padding: '12px 8px' }}>
                                          {isOpen && canEditRounds ? (
                                            <div style={{ display: 'flex', gap: 6 }}>
                                              <Button
                                                variant="primary"
                                                className="fm-btn--sm"
                                                onClick={() => setSelectedOfferModal({ offer, action: 'accept' })}
                                              >
                                                Accept
                                              </Button>
                                              <Button
                                                variant="ghost"
                                                className="fm-btn--sm"
                                                onClick={() => setSelectedOfferModal({ offer, action: 'decline' })}
                                              >
                                                Decline
                                              </Button>
                                            </div>
                                          ) : (
                                            <span className="fm-muted" style={{ textTransform: 'capitalize' }}>
                                              {offer.status}
                                            </span>
                                          )}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </Card>
                      )}

                      {roundTab === 'Term sheets' && (
                        <Card>
                          <EmptyState
                            icon="offers"
                            title="Term sheets arrive later"
                            description="Term sheets are tracked with the offers step (a later step)."
                          />
                        </Card>
                      )}

                      {roundTab === 'Cap table impact' && (
                        <Card>
                          <EmptyState
                            icon="analytics"
                            title="Cap table impact arrives later"
                            description="Dilution and cap-table impact are computed with the commitments step (a later step)."
                          />
                        </Card>
                      )}

                      {roundTab === 'Documents' && (
                        <Card>
                          <EmptyState
                            icon="documents"
                            title="Documents arrive later"
                            description="Data-room documents are managed with the data-room step (a later step)."
                          />
                        </Card>
                      )}

                      {roundTab === 'Activity' && (
                        <Card>
                          <EmptyState
                            icon="activity"
                            title="Activity arrives later"
                            description="Round activity is recorded as offers and commitments are added (a later step)."
                          />
                        </Card>
                      )}
                    </div>
                  ),
              }))}
            />

            <Card variant="soft">
              <p className="fm-muted" style={{ margin: 0, fontSize: 12.5 }}>
                Fundraising tools are for workflow organization only and do not constitute investment,
                securities, or legal advice.
              </p>
            </Card>
          </>
        )}

        {/* Edit Round Modal */}
        <Modal
          open={modal === 'edit-round'}
          onOpenChange={(open) => {
            if (!open) setModal('');
          }}
          title="Edit round terms"
          description="Update target raise, instrument, minimum ticket, or closing date."
        >
          <form
            onSubmit={handleUpdateRound}
            style={{ display: 'flex', flexDirection: 'column', gap: 12, marginTop: 12 }}
          >
            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
              Round name
              <input
                className="fm-input"
                value={editRoundForm.name}
                onChange={(e) => setEditRoundForm({ ...editRoundForm, name: e.target.value })}
                placeholder="Pre-seed"
              />
              <FieldError>{editRoundErrors.name}</FieldError>
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
              Round type
              <select
                className="fm-select"
                value={editRoundForm.round_type}
                onChange={(e) =>
                  setEditRoundForm({
                    ...editRoundForm,
                    round_type: e.target.value as RoundData['round_type'],
                  })
                }
              >
                <option value="pre_seed">Pre-seed</option>
                <option value="seed">Seed</option>
                <option value="series_a">Series A</option>
                <option value="series_b">Series B</option>
                <option value="bridge">Bridge</option>
                <option value="safe">SAFE</option>
                <option value="other">Other</option>
              </select>
              <FieldError>{editRoundErrors.round_type}</FieldError>
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                Target raise
                <input
                  className="fm-input"
                  value={editRoundForm.target_amount}
                  onChange={(e) => setEditRoundForm({ ...editRoundForm, target_amount: e.target.value })}
                  placeholder="25000000"
                />
                <FieldError>{editRoundErrors.target_amount}</FieldError>
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                Minimum raise
                <input
                  className="fm-input"
                  value={editRoundForm.min_raise}
                  onChange={(e) => setEditRoundForm({ ...editRoundForm, min_raise: e.target.value })}
                  placeholder="15000000"
                />
                <FieldError>{editRoundErrors.min_raise}</FieldError>
              </label>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                Instrument
                <select
                  className="fm-select"
                  value={editRoundForm.instrument}
                  onChange={(e) =>
                    setEditRoundForm({
                      ...editRoundForm,
                      instrument: e.target.value as NonNullable<RoundData['instrument']>,
                    })
                  }
                >
                  <option value="equity">Equity</option>
                  <option value="safe">SAFE</option>
                  <option value="convertible_note">Convertible note</option>
                  <option value="ccd">CCD</option>
                  <option value="ccps">CCPS</option>
                  <option value="debt">Debt</option>
                  <option value="other">Other</option>
                </select>
                <FieldError>{editRoundErrors.instrument}</FieldError>
              </label>

              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                Minimum ticket
                <input
                  className="fm-input"
                  value={editRoundForm.min_ticket}
                  onChange={(e) => setEditRoundForm({ ...editRoundForm, min_ticket: e.target.value })}
                  placeholder="1000000"
                />
                <FieldError>{editRoundErrors.min_ticket}</FieldError>
              </label>
            </div>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
              Closing date
              <input
                type="date"
                className="fm-input"
                value={editRoundForm.closes_on}
                onChange={(e) => setEditRoundForm({ ...editRoundForm, closes_on: e.target.value })}
              />
              <FieldError>{editRoundErrors.closes_on}</FieldError>
            </label>

            <Banner>Round terms and instruments have legal consequences. Review with a lawyer.</Banner>

            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 4 }}>
              <Button type="button" variant="ghost" onClick={() => setModal('')}>
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={savingEditRound}>
                {savingEditRound ? 'Saving…' : 'Save changes'}
              </Button>
            </div>
          </form>
        </Modal>

        {/* Round Guide Modal */}
        <Modal
          open={modal === 'round-guide'}
          onOpenChange={(open) => {
            if (!open) setModal('');
          }}
          title="Fundraising round guide"
          description="Lifecycle phases and common venture instruments."
        >
          <div style={{ marginTop: 12 }}>
            <Tabs
              value={guideTab}
              onValueChange={setGuideTab}
              items={[
                {
                  value: 'overview',
                  label: 'Lifecycle',
                  content: (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
                      <p className="fm-muted" style={{ margin: 0, lineHeight: 1.55 }}>
                        A financing round moves from drafting terms and preparing your data room to
                        opening for outreach, reviewing term sheets, and executing legal close.
                      </p>
                      <div
                        style={{
                          display: 'grid',
                          gridTemplateColumns: '1fr 1fr',
                          gap: 10,
                        }}
                      >
                        {[
                          ['1. Draft Terms', 'Set runway (18–24 mo), target raise, and instrument.'],
                          ['2. Data Room', 'Prepare projections, cap table, and corporate docs.'],
                          ['3. Open Round', 'Move from Draft to Open and run investor outreach.'],
                          ['4. Offers & Close', 'Compare term sheets, verify wires, and allot shares.'],
                        ].map(([title, desc]) => (
                          <div
                            key={title}
                            style={{
                              border: '1px solid var(--fm-border)',
                              borderRadius: 'var(--fm-r-sm)',
                              padding: 12,
                            }}
                          >
                            <strong>{title}</strong>
                            <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 12 }}>
                              {desc}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  ),
                },
                {
                  value: 'terms',
                  label: 'Instruments',
                  content: (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
                      <div style={{ border: '1px solid var(--fm-border)', borderRadius: 'var(--fm-r-sm)', padding: 12 }}>
                        <strong>Equity (Priced Round)</strong>
                        <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 12 }}>
                          Shares issued at an agreed pre-money valuation; common for Seed and Series A+.
                        </p>
                      </div>
                      <div style={{ border: '1px solid var(--fm-border)', borderRadius: 'var(--fm-r-sm)', padding: 12 }}>
                        <strong>SAFE / Convertible Note / CCD</strong>
                        <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 12 }}>
                          Faster pre-seed or bridge structures converting into equity at the next priced round.
                        </p>
                      </div>
                    </div>
                  ),
                },
              ]}
            />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
              <Button type="button" variant="ghost" onClick={() => setModal('')}>
                Close guide
              </Button>
              {round?.status === 'draft' && canEditRounds && (
                <Button
                  type="button"
                  variant="primary"
                  loading={statusChanging}
                  onClick={() => {
                    setModal('');
                    handleUpdateRoundStatus('open');
                  }}
                >
                  Open this round now
                </Button>
              )}
            </div>
          </div>
        </Modal>

        {/* Offer Action Modal (Accept / Decline) */}
        <Modal
          open={Boolean(selectedOfferModal)}
          onOpenChange={(open) => {
            if (!open && !offerActionSubmitting) setSelectedOfferModal(null);
          }}
          title={
            selectedOfferModal?.action === 'accept'
              ? 'Accept Investment Offer'
              : 'Decline Investment Offer'
          }
          description={
            selectedOfferModal?.action === 'accept'
              ? 'Accepting this offer confirms the terms with the investor and advances this deal to the commitment stage. This action cannot be undone.'
              : 'Declining this offer will notify the investor that the startup has decided not to proceed with these terms.'
          }
        >
          {selectedOfferModal && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 12 }}>
              <div
                style={{
                  border: '1px solid var(--fm-border)',
                  borderRadius: 'var(--fm-r-md)',
                  background: 'var(--fm-bg)',
                  padding: 14,
                  fontSize: 13,
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span className="fm-muted">Investor</span>
                  <strong>{selectedOfferModal.offer.investor_name}</strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span className="fm-muted">Offer amount</span>
                  <strong>
                    {formatMoney(selectedOfferModal.offer.amount, selectedOfferModal.offer.currency)}
                  </strong>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span className="fm-muted">Instrument</span>
                  <strong style={{ textTransform: 'uppercase' }}>
                    {selectedOfferModal.offer.instrument.replace(/_/g, ' ')}
                  </strong>
                </div>
                {selectedOfferModal.offer.valuation_cap != null && (
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="fm-muted">Valuation Cap</span>
                    <strong>
                      {formatMoney(
                        selectedOfferModal.offer.valuation_cap,
                        selectedOfferModal.offer.currency
                      )}
                    </strong>
                  </div>
                )}
                {selectedOfferModal.offer.discount_pct != null && (
                  <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span className="fm-muted">Discount</span>
                    <strong>{selectedOfferModal.offer.discount_pct}%</strong>
                  </div>
                )}
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={offerActionSubmitting}
                  onClick={() => setSelectedOfferModal(null)}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  variant="primary"
                  loading={offerActionSubmitting}
                  onClick={handleConfirmOfferAction}
                >
                  {offerActionSubmitting
                    ? 'Submitting…'
                    : selectedOfferModal.action === 'accept'
                      ? 'Confirm & Accept'
                      : 'Confirm & Decline'}
                </Button>
              </div>
            </div>
          )}
        </Modal>
      </div>
    </AppShell>
  );
}

export default function StartupRoundDetailPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<StartupRoundDetailLoading />}>
        <RoundDetailContent />
      </Suspense>
    </ToastProvider>
  );
}
