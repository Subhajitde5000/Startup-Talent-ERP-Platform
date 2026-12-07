'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import {
  errorMessage,
  extractFieldErrors,
  formatDate,
  formatMoney,
} from '../startup-hiring-shared';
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
  SkeletonRow,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { OffersSkeleton } from './loading';

type OfferTab = 'Draft' | 'Sent' | 'Accepted' | 'Declined / Expired';

function offerBadgeVariant(status: string): 'soft' | 'warn' | 'neutral' {
  if (status === 'accepted' || status === 'sent') return 'soft';
  if (status === 'declined' || status === 'expired' || status === 'withdrawn' || status === 'countered') return 'warn';
  return 'neutral';
}

function OffersContent() {
  const { user } = useAuth() as { user: { id?: string; display_name?: string; avatar_url?: string } | null };
  const { toast } = useToast();

  const [org, setOrg] = useState<any>(null);
  const [orgState, setOrgState] = useState<'loading' | 'ready' | 'error' | 'empty'>('loading');
  const [orgError, setOrgError] = useState('');
  const [orgReloadKey, setOrgReloadKey] = useState(0);

  const [offerTab, setOfferTab] = useState<OfferTab>('Sent');
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const [err, setErr] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [offers, setOffers] = useState<any[]>([]);
  const [actionBusyId, setActionBusyId] = useState('');

  const [showCreate, setShowCreate] = useState(false);
  const [jobs, setJobs] = useState<any[]>([]);
  const [jobId, setJobId] = useState('');
  const [applicants, setApplicants] = useState<any[]>([]);
  const [applicationId, setApplicationId] = useState('');
  const [offerTitle, setOfferTitle] = useState('');
  const [baseSalary, setBaseSalary] = useState('');
  const [equityPct, setEquityPct] = useState('');
  const [startDate, setStartDate] = useState('');
  const [expiresOn, setExpiresOn] = useState('');
  const [saving, setSaving] = useState(false);
  const [createErr, setCreateErr] = useState('');
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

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
  const isAdmin = myRole === 'owner' || myRole === 'admin';
  const isReviewer = isAdmin || myRole === 'member';

  useEffect(() => {
    if (!org?.id || !isReviewer) {
      setState('ready');
      return undefined;
    }
    const controller = new AbortController();
    setState('loading');
    setErr('');
    api.jobOffers
      .list(org.id, { limit: 100 }, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        setOffers(res.items || []);
        setState('ready');
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setErr(errorMessage(e, 'Could not load offers.'));
        setState('error');
      });
    return () => controller.abort();
  }, [org?.id, isReviewer, reloadKey]);

  useEffect(() => {
    if (!showCreate || !isAdmin || !org?.id) return undefined;
    const controller = new AbortController();
    api.jobs
      .list(org.id, { limit: 100 }, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        const items = res.items || [];
        setJobs(items);
        if (items.length > 0 && !jobId) {
          setJobId(items[0].id);
          setOfferTitle(items[0].title);
        }
      })
      .catch(() => {});
    return () => controller.abort();
  }, [showCreate, isAdmin, org?.id, jobId]);

  useEffect(() => {
    if (!showCreate || !jobId || !org?.id) return undefined;
    const controller = new AbortController();
    api.applicants
      .list(org.id, jobId, { limit: 100 }, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        const items = res.items || [];
        setApplicants(items);
        if (items.length > 0) setApplicationId(items[0].id);
        else setApplicationId('');
      })
      .catch(() => {});
    return () => controller.abort();
  }, [showCreate, org?.id, jobId]);

  const counts = useMemo(
    () => ({
      Draft: offers.filter((o) => o.status === 'draft').length,
      Sent: offers.filter((o) => o.status === 'sent' || o.status === 'countered').length,
      Accepted: offers.filter((o) => o.status === 'accepted').length,
      'Declined / Expired': offers.filter(
        (o) => o.status === 'declined' || o.status === 'expired' || o.status === 'withdrawn'
      ).length,
    }),
    [offers]
  );

  const filteredOffers = useMemo(() => {
    return offers.filter((o) => {
      if (offerTab === 'Draft') return o.status === 'draft';
      if (offerTab === 'Sent') return o.status === 'sent' || o.status === 'countered';
      if (offerTab === 'Accepted') return o.status === 'accepted';
      return o.status === 'declined' || o.status === 'expired' || o.status === 'withdrawn';
    });
  }, [offers, offerTab]);

  const handleCreateOffer = async () => {
    if (!org?.id || !jobId || !applicationId) return;
    setSaving(true);
    setCreateErr('');
    setFieldErrors({});
    try {
      await api.jobOffers.create(org.id, jobId, applicationId, {
        title: offerTitle.trim(),
        base_salary: baseSalary.trim(),
        equity_pct: equityPct.trim() ? equityPct.trim() : null,
        currency: 'INR',
        start_date: startDate,
        expires_on: expiresOn || null,
      });
      setShowCreate(false);
      toast({ title: 'Offer draft created.' });
      setOfferTab('Draft');
      setReloadKey((k) => k + 1);
    } catch (e2) {
      setFieldErrors(extractFieldErrors(e2) as Record<string, string>);
      setCreateErr(errorMessage(e2, 'Could not create offer.'));
    } finally {
      setSaving(false);
    }
  };

  const handleOfferAction = async (offerId: string, actionName: 'send' | 'withdraw', msg: string) => {
    setActionBusyId(offerId);
    try {
      await api.jobOffers[actionName](offerId);
      toast({ title: msg });
      setReloadKey((k) => k + 1);
    } catch (e) {
      toast({ title: errorMessage(e, 'Could not update offer.'), variant: 'warn' });
    } finally {
      setActionBusyId('');
    }
  };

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
      {orgState === 'loading' ? (
        <OffersSkeleton />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Startup', href: '/startup/dashboard' },
              { label: 'Hiring', href: '/startup/hiring' },
              { label: 'Offers' },
            ]}
            title="Offers"
            subtitle="Prepare thoughtful offers and keep every candidate informed."
            actions={
              <>
                <Link href="/startup/hiring" className="fm-btn fm-btn--ghost">
                  Back to hiring
                </Link>
                {orgState === 'ready' && isAdmin && (
                  <Button variant="dark" onClick={() => setShowCreate(true)}>
                    <Icon name="add" size={16} />
                    <span>Create offer</span>
                  </Button>
                )}
              </>
            }
          />

          {orgState === 'error' ? (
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
          ) : orgState === 'empty' || !org ? (
            <Card variant="lg">
              <EmptyState
                icon="hiring"
                title="No startup workspace yet"
                description="Create or join a startup organization to manage job offers."
                actionLabel="Set up your startup"
                actionHref="/onboarding"
              />
            </Card>
          ) : !isReviewer ? (
            <Card variant="lg">
              <EmptyState
                icon="offers"
                title="Restricted"
                description="Viewers cannot access job offers."
                actionLabel="Back to hiring"
                actionHref="/startup/hiring"
              />
            </Card>
          ) : (
            <>
              <div className="fm-row">
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <StatCard icon="offers" label="Sent / countered" value={counts.Sent > 0 ? counts.Sent : undefined} />
                </div>
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <StatCard icon="documents" label="Drafts" value={counts.Draft > 0 ? counts.Draft : undefined} />
                </div>
                <div style={{ flex: '1 1 220px', minWidth: 0 }}>
                  <StatCard icon="hires" label="Accepted" value={counts.Accepted > 0 ? counts.Accepted : undefined} />
                </div>
              </div>

              <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                <Card variant="lg" style={{ flex: '1.5 1 520px', minWidth: 0 }}>
                  <div style={{ marginBottom: 16 }}>
                    <FilterChips
                      ariaLabel="Offer status"
                      value={offerTab}
                      onChange={(v) => setOfferTab(v as OfferTab)}
                      options={[
                        { value: 'Draft', label: 'Draft', count: counts.Draft },
                        { value: 'Sent', label: 'Sent', count: counts.Sent },
                        { value: 'Accepted', label: 'Accepted', count: counts.Accepted },
                        { value: 'Declined / Expired', label: 'Declined / Expired', count: counts['Declined / Expired'] },
                      ]}
                    />
                  </div>

                  {state === 'loading' ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <SkeletonRow />
                      <SkeletonRow />
                      <SkeletonRow />
                    </div>
                  ) : state === 'error' ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                      <span className="fm-muted" style={{ fontSize: 13 }}>{err}</span>
                      <Button variant="dark" onClick={() => setReloadKey((k) => k + 1)}>
                        Retry
                      </Button>
                    </div>
                  ) : filteredOffers.length === 0 ? (
                    <EmptyState
                      icon="offers"
                      title={`No ${offerTab.toLowerCase()} offers`}
                      description="Offers created for candidates will appear here."
                      actionLabel={isAdmin ? 'Create offer' : undefined}
                      onAction={isAdmin ? () => setShowCreate(true) : undefined}
                    />
                  ) : (
                    <div className="fm-list">
                      {filteredOffers.map((o) => (
                        <div key={o.id} className="fm-list-row" style={{ padding: '16px 0' }}>
                          <div className="fm-list-row__left" style={{ alignItems: 'flex-start' }}>
                            <Avatar name={o.candidate_name || 'Candidate'} size={42} />
                            <div style={{ minWidth: 0 }}>
                              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                                <span style={{ fontWeight: 700, fontSize: 15 }}>
                                  {o.candidate_name || 'Blinded candidate'}
                                </span>
                                <Badge variant={offerBadgeVariant(o.status)}>{o.status}</Badge>
                              </div>
                              <div className="fm-muted" style={{ fontSize: 13, marginTop: 3 }}>
                                {o.job_title}
                              </div>
                              <div style={{ fontSize: 13, fontWeight: 600, marginTop: 4 }}>
                                {formatMoney(o.base_salary, o.currency)}
                                {o.equity_pct ? ` + ${o.equity_pct}% equity` : ''}
                              </div>
                              <div className="fm-muted" style={{ fontSize: 12, marginTop: 3 }}>
                                Start {formatDate(o.start_date)} · Expires {formatDate(o.expires_on)} · Owner {o.owner_name || '—'}
                              </div>
                            </div>
                          </div>

                          <div className="fm-list-row__right">
                            {isAdmin && o.status === 'draft' && (
                              <Button
                                variant="primary"
                                loading={actionBusyId === o.id}
                                onClick={() => handleOfferAction(o.id, 'send', 'Offer sent.')}
                                style={{ minHeight: 34, padding: '0 14px', fontSize: 12 }}
                              >
                                Send
                              </Button>
                            )}
                            {isAdmin && (o.status === 'draft' || o.status === 'sent') && (
                              <Button
                                variant="sm"
                                loading={actionBusyId === o.id}
                                onClick={() => handleOfferAction(o.id, 'withdraw', 'Offer withdrawn.')}
                              >
                                Withdraw
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </Card>

                <aside style={{ flex: '1 1 300px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
                  <Card variant="warn">
                    <div className="fm-eyebrow" style={{ color: 'var(--fm-amber-ink)' }}>
                      Legal guidance
                    </div>
                    <p style={{ fontSize: 13, margin: '8px 0 0', lineHeight: 1.5, color: 'var(--fm-amber-ink)' }}>
                      Review offer letters and contract terms with legal counsel before sending to candidates.
                    </p>
                  </Card>

                  <Card>
                    <div className="fm-eyebrow">Quick links</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                      <Link href="/startup/hiring" className="fm-btn fm-btn--sm-outline">
                        Hiring overview
                      </Link>
                      <Link href="/startup/hiring/interviews" className="fm-btn fm-btn--sm-outline">
                        Interviews
                      </Link>
                    </div>
                  </Card>
                </aside>
              </div>
            </>
          )}

          {/* Create Offer Modal */}
          <Modal
            open={showCreate}
            onOpenChange={(open) => {
              setShowCreate(open);
              if (!open) {
                setCreateErr('');
                setFieldErrors({});
              }
            }}
            title="Create offer"
            description="Draft compensation, equity, and start date for a candidate."
            footer={
              <>
                <Button variant="ghost" onClick={() => setShowCreate(false)}>
                  Cancel
                </Button>
                <Button
                  variant="dark"
                  loading={saving}
                  disabled={!applicationId}
                  onClick={handleCreateOffer}
                >
                  {saving ? 'Saving…' : 'Save offer draft'}
                </Button>
              </>
            }
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              {createErr && (
                <div role="alert" style={{ padding: '10px 12px', borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-amber-bg)', color: 'var(--fm-amber-ink)', fontSize: 12 }}>
                  {createErr}
                </div>
              )}

              <div>
                <label htmlFor="fm-offer-job" style={{ fontSize: 13, fontWeight: 600 }}>Job</label>
                <select
                  id="fm-offer-job"
                  value={jobId}
                  onChange={(e) => {
                    const nextId = e.target.value;
                    setJobId(nextId);
                    const found = jobs.find((j) => j.id === nextId);
                    if (found) setOfferTitle(found.title);
                  }}
                  style={inputStyle}
                >
                  {jobs.map((j) => (
                    <option key={j.id} value={j.id}>{j.title}</option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="fm-offer-cand" style={{ fontSize: 13, fontWeight: 600 }}>Candidate</label>
                <select
                  id="fm-offer-cand"
                  value={applicationId}
                  onChange={(e) => setApplicationId(e.target.value)}
                  style={inputStyle}
                >
                  {applicants.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.is_blind ? a.label : a.profile?.full_name || a.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label htmlFor="fm-offer-title" style={{ fontSize: 13, fontWeight: 600 }}>Offer title</label>
                <input
                  id="fm-offer-title"
                  value={offerTitle}
                  onChange={(e) => setOfferTitle(e.target.value)}
                  style={inputStyle}
                />
                {fieldErrors.title && (
                  <p style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: '4px 0 0' }}>{fieldErrors.title}</p>
                )}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label htmlFor="fm-offer-salary" style={{ fontSize: 13, fontWeight: 600 }}>Base salary (INR)</label>
                  <input
                    id="fm-offer-salary"
                    type="number"
                    min="1"
                    value={baseSalary}
                    onChange={(e) => setBaseSalary(e.target.value)}
                    placeholder="1800000"
                    style={inputStyle}
                  />
                  {fieldErrors.base_salary && (
                    <p style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: '4px 0 0' }}>{fieldErrors.base_salary}</p>
                  )}
                </div>
                <div>
                  <label htmlFor="fm-offer-equity" style={{ fontSize: 13, fontWeight: 600 }}>Equity % (optional)</label>
                  <input
                    id="fm-offer-equity"
                    type="number"
                    step="0.01"
                    min="0"
                    max="100"
                    value={equityPct}
                    onChange={(e) => setEquityPct(e.target.value)}
                    placeholder="0.50"
                    style={inputStyle}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div>
                  <label htmlFor="fm-offer-start" style={{ fontSize: 13, fontWeight: 600 }}>Start date</label>
                  <input
                    id="fm-offer-start"
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label htmlFor="fm-offer-exp" style={{ fontSize: 13, fontWeight: 600 }}>Offer expires</label>
                  <input
                    id="fm-offer-exp"
                    type="date"
                    value={expiresOn}
                    onChange={(e) => setExpiresOn(e.target.value)}
                    style={inputStyle}
                  />
                </div>
              </div>
            </div>
          </Modal>
        </div>
      )}
    </AppShell>
  );
}

export default function StartupOffersPage() {
  return (
    <ToastProvider>
      <OffersContent />
    </ToastProvider>
  );
}
