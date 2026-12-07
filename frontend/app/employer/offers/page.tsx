'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  AppShell,
  Badge,
  Banner,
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
import { api, ApiError, type OrganizationRead, type UserMeRead } from '@/lib/api/client';
import type { components } from '@/lib/api/schema';
import { useAuth } from '@/lib/auth-context';
import { jobError } from '@/components/employer-jobs-workspace';
import { FieldError, fieldErrorsFrom } from '@/components/async-state';
import { useCareerResource } from '@/components/career-data';
import { formatDate, formatMoney } from '@/lib/mentorship-labels';
import { EmployerOffersSkeletonContent } from './loading';

type JobRead = components['schemas']['JobRead'];
type OfferItem = Awaited<ReturnType<typeof api.jobOffers.list>>['items'][number];
type ApplicantItem = Awaited<ReturnType<typeof api.applicants.list>>['items'][number];
type AuthUser = UserMeRead & {
  organizations?: Array<{ type?: string; membership_type?: string }>;
};

const OFFER_LABEL: Record<string, string> = {
  draft: 'Draft',
  sent: 'Sent',
  countered: 'Countered',
  accepted: 'Accepted',
  declined: 'Declined',
  expired: 'Expired',
  withdrawn: 'Withdrawn',
};

const TABS = ['All', 'Draft', 'Sent', 'Accepted', 'Declined', 'Expired', 'Withdrawn'];

function statusLabel(status: string): string {
  return OFFER_LABEL[status] || status;
}

function statusBadgeVariant(status: string): 'soft' | 'warn' | 'neutral' {
  if (status === 'accepted' || status === 'sent') return 'soft';
  if (status === 'countered' || status === 'expired' || status === 'declined') return 'warn';
  return 'neutral';
}

function EmployerOffersInner({
  org,
  orgs,
  onSwitchOrg,
}: {
  org: OrganizationRead;
  orgs: OrganizationRead[];
  onSwitchOrg: (orgId: string) => void;
}) {
  const { toast } = useToast();
  const isViewer = org.my_role === 'viewer';
  const canWrite = ['owner', 'admin'].includes(org.my_role ?? '');

  const searchParams = useSearchParams();
  const qJobId = searchParams?.get('jobId') || '';
  const qAppId = searchParams?.get('applicationId') || '';

  const [activeTab, setActiveTab] = useState('All');

  const offersRes = useCareerResource(`job-offers:${org.id}`, (signal: AbortSignal) =>
    isViewer ? Promise.resolve(null) : api.jobOffers.list(org.id, { limit: 100 }, signal),
  );
  const jobsRes = useCareerResource(`job-offer-jobs:${org.id}`, (signal: AbortSignal) =>
    isViewer || !canWrite ? Promise.resolve(null) : api.jobs.list(org.id, { limit: 100 }, signal),
  );

  // New Offer Modal
  const [showNewOfferModal, setShowNewOfferModal] = useState(false);
  const [offerJob, setOfferJob] = useState('');
  const [offerApplication, setOfferApplication] = useState('');
  const [basePay, setBasePay] = useState('');
  const [equityPct, setEquityPct] = useState('');
  const [startDate, setStartDate] = useState('');
  const [expiryDays, setExpiryDays] = useState('7');
  const [offerErrors, setOfferErrors] = useState<Record<string, string>>({});
  const [offerError, setOfferError] = useState('');
  const [offerBusy, setOfferBusy] = useState(false);
  const [applicants, setApplicants] = useState<{
    items: ApplicantItem[];
    loading: boolean;
    error: string;
  }>({ items: [], loading: false, error: '' });

  const offers: OfferItem[] = useMemo(() => offersRes.data?.items || [], [offersRes.data]);

  const filteredOffers = useMemo(() => {
    if (activeTab === 'All') return offers;
    return offers.filter((o) => statusLabel(o.status) === activeTab);
  }, [activeTab, offers]);

  const activeCount = offers.filter((o) => ['draft', 'sent', 'countered'].includes(o.status)).length;
  const sentCount = offers.filter((o) => o.status === 'sent').length;
  const responded = offers.filter((o) => o.responded_at);
  const accepted = offers.filter((o) => o.status === 'accepted');
  const acceptanceRate =
    responded.length > 0 ? `${Math.round((accepted.length / responded.length) * 100)}%` : null;
  const avgAcceptDays = (() => {
    const deltas = accepted
      .filter((o) => o.responded_at)
      .map((o) => (new Date(o.responded_at!).getTime() - new Date(o.created_at).getTime()) / 86400000);
    if (deltas.length === 0) return null;
    const avg = deltas.reduce((sum, d) => sum + d, 0) / deltas.length;
    return `${avg.toFixed(1)} days`;
  })();

  const openNewOffer = () => {
    setOfferErrors({});
    setOfferError('');
    setOfferJob(((jobsRes.data?.items || []) as JobRead[])[0]?.id || '');
    setBasePay('');
    setEquityPct('');
    setStartDate('');
    setExpiryDays('7');
    setShowNewOfferModal(true);
  };

  useEffect(() => {
    if (qJobId && canWrite) {
      setOfferJob(qJobId);
      if (qAppId) setOfferApplication(qAppId);
      setShowNewOfferModal(true);
    }
  }, [qJobId, qAppId, canWrite]);

  useEffect(() => {
    if (!showNewOfferModal || !offerJob) {
      setApplicants({ items: [], loading: false, error: '' });
      setOfferApplication('');
      return undefined;
    }
    const controller = new AbortController();
    setApplicants({ items: [], loading: true, error: '' });
    api.applicants
      .list(org.id, offerJob, { limit: 100 }, controller.signal)
      .then((page) => {
        if (!controller.signal.aborted) {
          const eligible = (page.items || []).filter(
            (a) => !['rejected', 'withdrawn', 'hired'].includes(a.stage),
          );
          setApplicants({ items: eligible, loading: false, error: '' });
          setOfferApplication((prev) =>
            prev && eligible.some((a) => a.id === prev)
              ? prev
              : qAppId && eligible.some((a) => a.id === qAppId)
                ? qAppId
                : eligible[0]?.id || '',
          );
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setApplicants({
            items: [],
            loading: false,
            error: error instanceof ApiError ? error.message : 'Could not load applicants.',
          });
        }
      });
    return () => controller.abort();
  }, [showNewOfferModal, offerJob, org.id, qAppId]);

  const selectedJob = ((jobsRes.data?.items || []) as JobRead[]).find((j) => j.id === offerJob);

  const handleCreateOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    setOfferErrors({});
    setOfferError('');
    if (!offerApplication) {
      setOfferError('Pick a job with at least one active applicant to offer.');
      return;
    }
    setOfferBusy(true);
    try {
      const expires = new Date();
      expires.setDate(expires.getDate() + Number(expiryDays));
      await api.jobOffers.create(org.id, offerJob, offerApplication, {
        title: selectedJob?.title || 'Offer',
        base_salary: Number(basePay),
        equity_pct: equityPct === '' ? null : Number(equityPct),
        start_date: startDate,
        expires_on: expires.toISOString().slice(0, 10),
      });
      setShowNewOfferModal(false);
      toast({ title: 'Draft offer created.' });
      offersRes.reload();
    } catch (error) {
      if (error instanceof ApiError && error.status === 422) {
        setOfferErrors(fieldErrorsFrom(error) as Record<string, string>);
      }
      setOfferError(
        error instanceof ApiError ? error.message : 'Could not create the offer. Please try again.',
      );
    } finally {
      setOfferBusy(false);
    }
  };

  if (isViewer) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[{ label: 'Employer', href: '/employer/dashboard' }, { label: 'Offers' }]}
          title="Offers & Compensation Pipeline"
          subtitle={`${org.name} · Offer management`}
        />
        <Banner>Viewers cannot access offers.</Banner>
      </div>
    );
  }

  return (
    <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Employer', href: '/employer/dashboard' },
          { label: 'Offers' },
        ]}
        title="Offers & Compensation Pipeline"
        subtitle={`${org.name} · Manage candidate packages, offer validity, and responses.`}
        actions={
          <>
            {orgs.length > 1 && (
              <select
                aria-label="Switch organization"
                value={org.id}
                onChange={(e) => onSwitchOrg(e.target.value)}
                className="fm-input"
                style={{ width: 'auto', minHeight: 44 }}
              >
                {orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            )}
            {canWrite && (
              <Button variant="primary" onClick={openNewOffer}>
                <Icon name="add" size={16} />
                New offer
              </Button>
            )}
          </>
        }
      />

      {/* 4 Stat Cards */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <StatCard
          className="fm-stat-flex"
          label="Active Offers"
          value={activeCount}
          icon="offers"
          hint="Draft, sent and countered"
        />
        <StatCard
          className="fm-stat-flex"
          label="Awaiting Response"
          value={sentCount}
          icon="runway"
          hint="Sent to candidates"
        />
        <StatCard
          className="fm-stat-flex"
          label="Acceptance Rate"
          value={acceptanceRate}
          icon="done"
          hint={responded.length > 0 ? `Of ${responded.length} responded` : 'No responses yet'}
        />
        <StatCard
          className="fm-stat-flex"
          label="Avg Time to Accept"
          value={avgAcceptDays}
          icon="calendar"
          hint={accepted.length > 0 ? `Across ${accepted.length} accepted` : 'No acceptances yet'}
        />
      </div>

      {/* Filter Chips */}
      <FilterChips
        options={TABS.map((tab) => ({ value: tab, label: tab }))}
        value={activeTab}
        onChange={setActiveTab}
        ariaLabel="Filter offers by status"
      />

      {/* Offers List */}
      {offersRes.loading ? (
        <Card>
          <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <span className="fm-sr-only" role="status">
              Loading…
            </span>
            <SkeletonRow />
            <SkeletonRow />
            <SkeletonRow />
          </div>
        </Card>
      ) : offersRes.error ? (
        <Banner
          action={
            <Button variant="sm" onClick={offersRes.reload}>
              Retry
            </Button>
          }
        >
          <strong>Could not load offers.</strong>{' '}
          {offersRes.error instanceof ApiError ? offersRes.error.message : 'Could not load offers.'}
        </Banner>
      ) : filteredOffers.length === 0 ? (
        <Card>
          <EmptyState
            icon="offers"
            title={`No offers found in “${activeTab}”`}
            description="Create an offer from an active applicant to populate this pipeline."
            actionLabel={canWrite ? 'New offer' : activeTab !== 'All' ? 'Show All Offers' : undefined}
            onAction={canWrite ? openNewOffer : activeTab !== 'All' ? () => setActiveTab('All') : undefined}
          />
        </Card>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {filteredOffers.map((off) => (
            <Card key={off.id}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                      <h2 className="fm-card-title" style={{ margin: 0 }}>
                        {off.candidate_name || 'Candidate (blind review)'}
                      </h2>
                      <Badge variant={statusBadgeVariant(off.status)}>{statusLabel(off.status)}</Badge>
                    </div>
                    <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                      Role: <strong style={{ color: 'var(--fm-ink)' }}>{off.job_title}</strong>
                      {off.owner_name ? ` · Managed by ${off.owner_name}` : ''}
                    </p>
                  </div>

                  <Link href={`/employer/offers/${off.id}`} className="fm-btn fm-btn--primary" style={{ color: '#fff' }}>
                    View Details
                    <Icon name="next" size={16} />
                  </Link>
                </div>

                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, borderTop: '1px solid var(--fm-border)', paddingTop: 12, fontSize: 13 }}>
                  <div style={{ flex: '1 1 160px', minWidth: 0 }}>
                    <span style={{ display: 'block', fontSize: 12, color: 'var(--fm-muted)' }}>Total Compensation</span>
                    <strong style={{ color: 'var(--fm-ink)' }}>
                      {formatMoney(off.base_salary, off.currency) || '—'}
                    </strong>
                  </div>
                  <div style={{ flex: '1 1 160px', minWidth: 0 }}>
                    <span style={{ display: 'block', fontSize: 12, color: 'var(--fm-muted)' }}>Target Start Date</span>
                    <strong style={{ color: 'var(--fm-ink)' }}>
                      {formatDate(off.start_date) || '—'}
                    </strong>
                  </div>
                  <div style={{ flex: '1 1 160px', minWidth: 0 }}>
                    <span style={{ display: 'block', fontSize: 12, color: 'var(--fm-muted)' }}>Validity Window</span>
                    <strong style={{ color: 'var(--fm-amber-ink)' }}>
                      {off.expires_on ? `Expires ${formatDate(off.expires_on)}` : 'No expiry'}
                    </strong>
                  </div>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* New Offer Modal */}
      <Modal
        open={showNewOfferModal}
        onOpenChange={setShowNewOfferModal}
        title="Prepare Employment Offer"
      >
        <form onSubmit={handleCreateOffer} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {offerError && <Banner>{offerError}</Banner>}

          <div>
            <label htmlFor="offer-job" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
              Designated Position
            </label>
            <select
              id="offer-job"
              value={offerJob}
              onChange={(e) => setOfferJob(e.target.value)}
              className="fm-input"
            >
              {((jobsRes.data?.items || []) as JobRead[])
                .filter((j) => (j.status as string) !== 'archived')
                .map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.title}
                    {j.location ? ` · ${j.location}` : ''}
                  </option>
                ))}
            </select>
          </div>

          <div>
            <label htmlFor="offer-cand" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
              Candidate
            </label>
            <select
              id="offer-cand"
              required
              value={offerApplication}
              onChange={(e) => setOfferApplication(e.target.value)}
              disabled={applicants.loading}
              className="fm-input"
            >
              {applicants.loading && <option value="">Loading applicants…</option>}
              {!applicants.loading && applicants.items.length === 0 && (
                <option value="">No active applicants for this job</option>
              )}
              {applicants.items.map((a) => {
                const contactName = (a.profile?.contact as { name?: string } | undefined)?.name;
                return (
                  <option key={a.id} value={a.id}>
                    {contactName || a.label} · {a.stage}
                  </option>
                );
              })}
            </select>
            <FieldError>{applicants.error}</FieldError>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            <div style={{ flex: '1 1 180px', minWidth: 0 }}>
              <label htmlFor="offer-base" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Annual Fixed CTC (INR)
              </label>
              <input
                id="offer-base"
                type="number"
                min="0"
                step="1000"
                required
                value={basePay}
                onChange={(e) => setBasePay(e.target.value)}
                className="fm-input"
              />
              <FieldError>{offerErrors.base_salary}</FieldError>
            </div>
            <div style={{ flex: '1 1 180px', minWidth: 0 }}>
              <label htmlFor="offer-equity" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Equity Grants / ESOPs (%)
              </label>
              <input
                id="offer-equity"
                type="number"
                min="0"
                max="100"
                step="0.01"
                value={equityPct}
                onChange={(e) => setEquityPct(e.target.value)}
                className="fm-input"
              />
              <FieldError>{offerErrors.equity_pct}</FieldError>
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            <div style={{ flex: '1 1 180px', minWidth: 0 }}>
              <label htmlFor="offer-date" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Target Joining Date
              </label>
              <input
                id="offer-date"
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="fm-input"
              />
              <FieldError>{offerErrors.start_date}</FieldError>
            </div>
            <div style={{ flex: '1 1 180px', minWidth: 0 }}>
              <label htmlFor="offer-expiry" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Validity Window (Days)
              </label>
              <select
                id="offer-expiry"
                value={expiryDays}
                onChange={(e) => setExpiryDays(e.target.value)}
                className="fm-input"
              >
                <option value="3">3 Days (Fast-track)</option>
                <option value="7">7 Days (Standard)</option>
                <option value="14">14 Days (Extended)</option>
              </select>
              <FieldError>{offerErrors.expires_on}</FieldError>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button variant="ghost" onClick={() => setShowNewOfferModal(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={offerBusy}>
              {offerBusy ? 'Creating…' : 'Create Draft Offer'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function EmployerOffersContent() {
  const { user, loading: authLoading, hasRole } = useAuth() as {
    user: AuthUser | null;
    loading: boolean;
    hasRole: (role: string) => boolean;
  };
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const selectedOrgId = params.get('org_id');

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

  if (authLoading || orgState.loading) {
    return <EmployerOffersSkeletonContent />;
  }

  if (orgState.error) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[{ label: 'Employer', href: '/employer/dashboard' }, { label: 'Offers' }]}
          title="Offers & Compensation Pipeline"
          subtitle="Manage candidate packages, offer validity, and responses."
        />
        <Banner
          action={
            <Button variant="sm" onClick={() => setOrgRetry((n) => n + 1)}>
              Retry
            </Button>
          }
        >
          <strong>Could not load your organizations.</strong> {orgState.error}
        </Banner>
      </div>
    );
  }

  if (!orgState.orgs.length) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[{ label: 'Employer', href: '/employer/dashboard' }, { label: 'Offers' }]}
          title="Offers & Compensation Pipeline"
          subtitle="Manage candidate packages, offer validity, and responses."
        />
        <Card variant="lg">
          <EmptyState
            icon="offers"
            title="No active employer organization"
            description="Create or activate an employer organization before managing offers."
            actionLabel="View Organization Profile"
            actionHref="/employer/profile"
          />
        </Card>
      </div>
    );
  }

  if (!org) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[{ label: 'Employer', href: '/employer/dashboard' }, { label: 'Offers' }]}
          title="Offers & Compensation Pipeline"
          subtitle="Select an organization to manage offers."
        />
        <Card variant="lg">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 420 }}>
            <label htmlFor="offers-org-select" style={{ fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)' }}>
              Organization
            </label>
            <select
              id="offers-org-select"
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
      </div>
    );
  }

  return (
    <EmployerOffersInner
      key={org.id}
      org={org}
      orgs={orgState.orgs}
      onSwitchOrg={(id) => router.push(`${pathname}?org_id=${encodeURIComponent(id)}`)}
    />
  );
}

export default function EmployerOffersPage() {
  return (
    <ToastProvider>
      <AppShell role="employer">
        <Suspense fallback={<EmployerOffersSkeletonContent />}>
          <EmployerOffersContent />
        </Suspense>
      </AppShell>
    </ToastProvider>
  );
}
