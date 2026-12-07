'use client';

import React, { Suspense, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
  AppShell,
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
import { useCareerResource } from '@/components/career-data';
import { fieldErrorsFrom } from '@/components/async-state';
import { api, ApiError, type UserMeRead } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { formatMoney, formatDate } from '@/lib/mentorship-labels';
import { OfferDetailSkeletonContent } from './loading';

const WORK_MODE_LABEL: Record<string, string> = {
  onsite: 'On-site',
  hybrid: 'Hybrid',
  remote: 'Remote',
};

function statusVariant(status?: string): 'soft' | 'warn' | 'neutral' {
  if (status === 'accepted' || status === 'sent') return 'soft';
  if (status === 'countered') return 'warn';
  return 'neutral';
}

function OfferDetailContent() {
  const params = useParams();
  const { user } = useAuth() as { user: UserMeRead | null };
  const { toast } = useToast();
  const rawId = String(params?.offerId || '');

  const [tab, setTab] = useState('Terms');
  const [showDeclineModal, setShowDeclineModal] = useState(false);
  const [declineReason, setDeclineReason] = useState('');
  const [declineErrors, setDeclineErrors] = useState<Record<string, string>>({});
  const [declineError, setDeclineError] = useState('');
  const [declineBusy, setDeclineBusy] = useState(false);

  const offerRes = useCareerResource(`my-job-offer:${rawId}`, (signal) =>
    api.jobOffers.get(rawId, signal)
  );
  const offer = offerRes.data as
    | (NonNullable<typeof offerRes.data> & {
        document_file_id?: string | null;
        joining_bonus?: number | string | null;
      })
    | undefined;

  const jobRes = useCareerResource(
    `my-offer-job:${offer?.job_id || 'none'}`,
    (signal) => (offer?.job_id ? api.careers.job(String(offer.job_id), true, signal) : Promise.resolve(null))
  );
  const job = jobRes.data;

  const reasonsRes = useCareerResource('offer-decline-reasons', (signal) =>
    api.jobOffers.declineReasons(signal)
  );

  const status = offer?.status;
  const isLive = status === 'sent' || status === 'countered';

  const handleAccept = async () => {
    try {
      await api.jobOffers.accept(rawId);
      toast({ title: 'Offer accepted! The hiring team has been notified.' });
      offerRes.reload();
    } catch (error) {
      toast({
        title: error instanceof ApiError ? error.message : 'Could not accept the offer.',
        variant: 'warn',
      });
    }
  };

  const handleDecline = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setDeclineErrors({});
    setDeclineError('');
    if (!declineReason) {
      setDeclineErrors({ decline_reason_id: 'Select a reason to continue.' });
      return;
    }
    setDeclineBusy(true);
    try {
      await api.jobOffers.decline(rawId, { decline_reason_id: declineReason });
      setShowDeclineModal(false);
      toast({ title: 'Offer declined respectfully.' });
      offerRes.reload();
    } catch (error) {
      if (error instanceof ApiError && error.status === 422) {
        setDeclineErrors(fieldErrorsFrom(error) as Record<string, string>);
      }
      setDeclineError(
        error instanceof ApiError ? error.message : 'Could not decline the offer. Please try again.'
      );
    } finally {
      setDeclineBusy(false);
    }
  };

  const statusLabel = status ? status.charAt(0).toUpperCase() + status.slice(1) : 'Unknown';
  const benefits = job?.benefits || [];

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      {offerRes.loading ? (
        <OfferDetailSkeletonContent />
      ) : offerRes.error || !offer ? (
        <div className="space-y-6" style={{ maxWidth: 1040 }}>
          <PageHeader
            title="Offer Details"
            breadcrumbs={[
              { label: 'Offers', href: '/jobseeker/offers' },
              { label: 'Details' },
            ]}
          />
          <Banner
            action={
              <Button variant="ghost" className="fm-btn--sm" onClick={offerRes.reload}>
                Retry
              </Button>
            }
          >
            <strong>Could not load offer:</strong>{' '}
            {offerRes.error instanceof ApiError ? offerRes.error.message : 'Could not load this offer.'}
          </Banner>
        </div>
      ) : (
        <div className="space-y-6" style={{ maxWidth: 1040 }}>
          <PageHeader
            title={offer.job_title}
            subtitle={`From ${offer.company_name} · Received ${formatDate(offer.created_at as never)}`}
            breadcrumbs={[
              { label: 'Offers', href: '/jobseeker/offers' },
              { label: offer.job_title },
            ]}
            actions={
              <>
                {isLive && (
                  <>
                    <Button variant="primary" onClick={handleAccept}>
                      Accept Offer
                    </Button>
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setDeclineErrors({});
                        setDeclineError('');
                        setDeclineReason('');
                        setShowDeclineModal(true);
                      }}
                    >
                      Decline
                    </Button>
                  </>
                )}
                <Link href="/jobseeker/messages" className="fm-btn fm-btn--ghost">
                  <Icon name="message" size={16} />
                  Message Founder
                </Link>
              </>
            }
          />

          {/* Summary & Quick Metrics Card */}
          <Card>
            <div
              style={{
                display: 'flex',
                flexWrap: 'wrap',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 12,
                paddingBottom: 14,
                borderBottom: '1px solid var(--fm-border)',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                <span
                  aria-hidden="true"
                  style={{
                    width: 48,
                    height: 48,
                    borderRadius: 'var(--fm-r-sm)',
                    background: 'var(--fm-track)',
                    border: '1px solid var(--fm-border)',
                    display: 'grid',
                    placeItems: 'center',
                    fontWeight: 700,
                    fontSize: 18,
                    color: 'var(--fm-ink)',
                    flexShrink: 0,
                  }}
                >
                  {offer.company_name?.[0] || 'O'}
                </span>
                <div>
                  <div style={{ fontSize: 15, fontWeight: 700, color: 'var(--fm-ink)' }}>{offer.company_name}</div>
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                    Received {formatDate(offer.created_at as never)}
                  </div>
                </div>
              </div>
              <Badge variant={statusVariant(status)}>{statusLabel}</Badge>
            </div>

            <div className="fm-row" style={{ marginTop: 14 }}>
              {[
                { label: 'Fixed Base CTC', value: formatMoney(offer.base_salary as never, offer.currency as never) || '—' },
                { label: 'Performance Bonus', value: formatMoney(offer.bonus_amount as never, offer.currency as never) || '—' },
                { label: 'ESOP Grant', value: offer.equity_pct != null ? `${offer.equity_pct}%` : '—' },
                { label: 'Decision Deadline', value: offer.expires_on ? formatDate(offer.expires_on as never) : 'No expiry' },
              ].map((item) => (
                <div
                  key={item.label}
                  style={{
                    flex: '1 1 160px',
                    minWidth: 0,
                    padding: 12,
                    borderRadius: 'var(--fm-r-sm)',
                    background: 'var(--fm-bg)',
                    border: '1px solid var(--fm-border)',
                  }}
                >
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>{item.label}</div>
                  <strong style={{ display: 'block', marginTop: 4, fontSize: 14, color: 'var(--fm-ink)', overflowWrap: 'anywhere' }}>
                    {item.value}
                  </strong>
                </div>
              ))}
            </div>
          </Card>

          <Tabs
            value={tab}
            onValueChange={setTab}
            items={[
              {
                value: 'Terms',
                label: 'Terms',
                content: (
                  <div className="space-y-4">
                    <Card>
                      <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
                        Compensation & Structure
                      </h2>
                      <div className="fm-row">
                        <div
                          style={{
                            flex: '1 1 240px',
                            borderRadius: 'var(--fm-r-sm)',
                            border: '1px solid var(--fm-border)',
                            background: 'var(--fm-bg)',
                            padding: 14,
                          }}
                        >
                          <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Fixed Annual Base</div>
                          <div style={{ marginTop: 4, fontSize: 16, fontWeight: 700, color: 'var(--fm-ink)' }}>
                            {formatMoney(offer.base_salary as never, offer.currency as never) || '—'}
                          </div>
                          <div style={{ marginTop: 4, fontSize: 12, color: 'var(--fm-muted)' }}>
                            Paid monthly on the last working day
                          </div>
                        </div>
                        <div
                          style={{
                            flex: '1 1 240px',
                            borderRadius: 'var(--fm-r-sm)',
                            border: '1px solid var(--fm-border)',
                            background: 'var(--fm-bg)',
                            padding: 14,
                          }}
                        >
                          <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Target Variable Incentive</div>
                          <div style={{ marginTop: 4, fontSize: 16, fontWeight: 700, color: 'var(--fm-ink)' }}>
                            {formatMoney(offer.bonus_amount as never, offer.currency as never) || '—'}
                          </div>
                          <div style={{ marginTop: 4, fontSize: 12, color: 'var(--fm-muted)' }}>
                            Evaluated against key results
                          </div>
                        </div>
                      </div>
                    </Card>

                    <Card>
                      <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
                        Joining & Terms of Service
                      </h2>
                      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
                        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, paddingBottom: 8, borderBottom: '1px solid var(--fm-border)' }}>
                          <span style={{ color: 'var(--fm-muted)' }}>Expected Joining Date</span>
                          <strong style={{ color: 'var(--fm-ink)' }}>{formatDate(offer.start_date as never) || '—'}</strong>
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12, paddingBottom: 8, borderBottom: '1px solid var(--fm-border)' }}>
                          <span style={{ color: 'var(--fm-muted)' }}>Work Model</span>
                          <span style={{ color: 'var(--fm-ink)' }}>
                            {jobRes.loading ? 'Loading…' : job ? WORK_MODE_LABEL[job.work_mode] || job.work_mode : '—'}
                          </span>
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 }}>
                          <span style={{ color: 'var(--fm-muted)' }}>Location</span>
                          <span style={{ color: 'var(--fm-ink)', overflowWrap: 'anywhere' }}>
                            {jobRes.loading ? 'Loading…' : job?.location || '—'}
                          </span>
                        </div>
                      </div>
                    </Card>
                  </div>
                ),
              },
              {
                value: 'Offer Letter & Docs',
                label: 'Offer Letter & Docs',
                content: (
                  <Card>
                    <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
                      Official Offer Document
                    </h2>
                    {!offer.document_file_id ? (
                      <EmptyState
                        icon="documents"
                        title="No offer letter attached yet"
                        description="When the hiring team attaches the formal letter to this offer, it will show up here."
                      />
                    ) : (
                      <div
                        style={{
                          borderRadius: 'var(--fm-r-sm)',
                          border: '1px solid var(--fm-border)',
                          background: 'var(--fm-bg)',
                          padding: 16,
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 12,
                        }}
                      >
                        <div style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
                          <Icon name="documents" size={22} />
                          <div>
                            <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--fm-ink)' }}>
                              Offer letter attached
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                              Provided by {offer.company_name} · formal letter for this role
                            </div>
                          </div>
                        </div>
                        <Badge variant="neutral">Download unavailable</Badge>
                      </div>
                    )}
                  </Card>
                ),
              },
              {
                value: 'ESOP & Equity',
                label: 'ESOP & Equity',
                content: (
                  <Card>
                    <h2 className="fm-display" style={{ margin: '0 0 10px', fontSize: 18, fontWeight: 700 }}>
                      Equity Pool & Vesting
                    </h2>
                    <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--fm-muted)', lineHeight: 1.55 }}>
                      Standard 4-year vesting schedule with a 1-year cliff. 25% vests after 12 months, followed by equal
                      monthly vesting thereafter.
                    </p>
                    <div
                      style={{
                        borderRadius: 'var(--fm-r-sm)',
                        border: '1px solid var(--fm-border)',
                        background: 'var(--fm-bg)',
                        padding: 14,
                        fontSize: 13,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 8,
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, paddingBottom: 8, borderBottom: '1px solid var(--fm-border)' }}>
                        <span style={{ color: 'var(--fm-muted)' }}>Grant in this offer</span>
                        <strong style={{ color: 'var(--fm-ink)' }}>
                          {offer.equity_pct != null ? `${offer.equity_pct}%` : 'Not part of this offer'}
                        </strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                        <span style={{ color: 'var(--fm-muted)' }}>Joining bonus</span>
                        <strong style={{ color: 'var(--fm-green)' }}>
                          {formatMoney(offer.joining_bonus as never, offer.currency as never) || 'None'}
                        </strong>
                      </div>
                    </div>
                  </Card>
                ),
              },
              {
                value: 'Benefits & Perks',
                label: 'Benefits & Perks',
                content: (
                  <Card>
                    <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
                      Included Benefits
                    </h2>
                    {jobRes.loading ? (
                      <SkeletonRow />
                    ) : benefits.length === 0 ? (
                      <EmptyState
                        icon="hires"
                        title="No benefits listed for this role"
                        description="Benefits published on the job posting will appear here."
                      />
                    ) : (
                      <div className="fm-row" style={{ gap: 10 }}>
                        {benefits.map((b) => (
                          <div
                            key={b.id || b.label}
                            style={{
                              flex: '1 1 220px',
                              padding: 12,
                              borderRadius: 'var(--fm-r-sm)',
                              border: '1px solid var(--fm-border)',
                              background: 'var(--fm-bg)',
                              fontSize: 13,
                              fontWeight: 600,
                              color: 'var(--fm-ink)',
                            }}
                          >
                            {b.label}
                          </div>
                        ))}
                      </div>
                    )}
                  </Card>
                ),
              },
              {
                value: 'Discussion History',
                label: 'Discussion History',
                content: (
                  <Card>
                    <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 18, fontWeight: 700 }}>
                      Negotiation & Notes
                    </h2>
                    <EmptyState
                      icon="message"
                      title="No discussion yet"
                      description="Counter-proposals and negotiation notes arrive with messaging in a later step."
                    />
                  </Card>
                ),
              },
            ]}
          />

          {/* Decline Offer Modal */}
          <Modal
            open={showDeclineModal}
            onOpenChange={setShowDeclineModal}
            title="Decline Offer"
            description="Let the founders know why — pick the reason that fits best. This cannot be undone."
            footer={
              <>
                <Button variant="ghost" onClick={() => setShowDeclineModal(false)}>
                  Cancel
                </Button>
                <Button type="submit" form="decline-offer-form" variant="primary" disabled={declineBusy}>
                  {declineBusy ? 'Declining…' : 'Decline Offer'}
                </Button>
              </>
            }
          >
            <form id="decline-offer-form" onSubmit={handleDecline} className="space-y-4">
              {declineError && (
                <Banner>
                  <strong>Error:</strong> {declineError}
                </Banner>
              )}

              {reasonsRes.loading ? (
                <SkeletonRow />
              ) : reasonsRes.error ? (
                <Banner
                  action={
                    <Button variant="ghost" className="fm-btn--sm" onClick={reasonsRes.reload}>
                      Retry
                    </Button>
                  }
                >
                  Could not load decline reasons.
                </Banner>
              ) : (
                <fieldset style={{ border: 'none', margin: 0, padding: 0 }} className="space-y-2">
                  <legend style={{ fontSize: 12, fontWeight: 700, color: 'var(--fm-ink)', marginBottom: 8 }}>
                    Reason
                  </legend>
                  {(reasonsRes.data || []).map((reason) => {
                    const active = declineReason === reason.id;
                    return (
                      <label
                        key={reason.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          gap: 10,
                          borderRadius: 'var(--fm-r-sm)',
                          border: `1px solid ${active ? 'var(--fm-green)' : 'var(--fm-border)'}`,
                          background: active ? 'var(--fm-bg)' : 'var(--fm-surface)',
                          padding: '10px 12px',
                          fontSize: 13,
                          cursor: 'pointer',
                        }}
                      >
                        <input
                          type="radio"
                          name="decline-reason"
                          value={reason.id}
                          checked={active}
                          onChange={() => setDeclineReason(reason.id)}
                        />
                        <span>{reason.label}</span>
                      </label>
                    );
                  })}
                </fieldset>
              )}

              {declineErrors.decline_reason_id && (
                <p role="alert" style={{ margin: 0, fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                  {declineErrors.decline_reason_id}
                </p>
              )}
            </form>
          </Modal>
        </div>
      )}
    </AppShell>
  );
}

export default function OfferDetailPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><OfferDetailSkeletonContent /></AppShell>}>
        <OfferDetailContent />
      </Suspense>
    </ToastProvider>
  );
}
