'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, usePathname, useRouter, useSearchParams } from 'next/navigation';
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
import { api, ApiError, type OrganizationRead, type UserMeRead } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { jobError } from '@/components/employer-jobs-workspace';
import { FieldError, fieldErrorsFrom } from '@/components/async-state';
import { useCareerResource } from '@/components/career-data';
import { formatDate, formatMoney } from '@/lib/mentorship-labels';
import { EmployerOfferDetailSkeletonContent } from './loading';

type OfferDetail = Awaited<ReturnType<typeof api.jobOffers.get>>;
type TemplateItem = Awaited<ReturnType<typeof api.onboardingTemplates.list>>['items'][number];
type MemberItem = Awaited<ReturnType<typeof api.organizations.members>>['items'][number];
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

function statusLabel(status: string): string {
  return OFFER_LABEL[status] || status;
}

function statusBadgeVariant(status: string): 'soft' | 'warn' | 'neutral' {
  if (status === 'accepted' || status === 'sent') return 'soft';
  if (status === 'countered' || status === 'expired' || status === 'declined') return 'warn';
  return 'neutral';
}

function EmployerOfferDetailInner({ org }: { org: OrganizationRead }) {
  const params = useParams();
  const offerId = String(params?.offerId || '');
  const { toast } = useToast();

  const [activeTab, setActiveTab] = useState('Terms');

  const offerRes = useCareerResource(`job-offer:${offerId}`, (signal: AbortSignal) =>
    api.jobOffers.get(offerId, signal),
  );
  const offer: OfferDetail | undefined = offerRes.data;

  // Modals
  const [showExtendModal, setShowExtendModal] = useState(false);
  const [extendDays, setExtendDays] = useState('7');
  const [extendMode, setExtendMode] = useState<'preset' | 'custom'>('preset');
  const [extendCustomDate, setExtendCustomDate] = useState('');
  const [extendError, setExtendError] = useState('');
  const [extendBusy, setExtendBusy] = useState(false);

  const [showReviseModal, setShowReviseModal] = useState(false);
  const [revisedSalary, setRevisedSalary] = useState('');
  const [reviseErrors, setReviseErrors] = useState<Record<string, string>>({});
  const [reviseError, setReviseError] = useState('');
  const [reviseBusy, setReviseBusy] = useState(false);

  const [showHireModal, setShowHireModal] = useState(false);
  const [hireTemplate, setHireTemplate] = useState('');
  const [hireStartDate, setHireStartDate] = useState('');
  const [hireDepartment, setHireDepartment] = useState('');
  const [hireManager, setHireManager] = useState('');
  const [hireOwner, setHireOwner] = useState('');
  const [hireErrors, setHireErrors] = useState<Record<string, string>>({});
  const [hireError, setHireError] = useState('');
  const [hireBusy, setHireBusy] = useState(false);

  const templatesRes = useCareerResource(
    org?.id ? `hire-templates:${org.id}` : '',
    (signal: AbortSignal) =>
      api.onboardingTemplates.list(org.id, { limit: 100 }, signal).catch(() => ({ items: [] })),
  );
  const membersRes = useCareerResource(
    org?.id ? `hire-members:${org.id}` : '',
    (signal: AbortSignal) =>
      api.organizations.members(org.id, { limit: 100, status: 'active' }, signal).catch(() => ({ items: [] })),
  );

  const canWrite = ['owner', 'admin'].includes(org.my_role ?? '');
  const status = offer?.status || '';
  const isDraft = status === 'draft';
  const isLive = ['draft', 'sent', 'countered'].includes(status);
  const canExtend = ['sent', 'countered', 'expired'].includes(status);

  const handleExtendExpiry = async (e: React.FormEvent) => {
    e.preventDefault();
    setExtendError('');
    setExtendBusy(true);
    try {
      let targetDateStr = '';
      if (extendMode === 'custom') {
        if (!extendCustomDate) {
          setExtendError('Please choose a valid expiration date.');
          setExtendBusy(false);
          return;
        }
        targetDateStr = extendCustomDate;
      } else {
        const next = new Date();
        next.setDate(next.getDate() + Number(extendDays || 7));
        targetDateStr = next.toISOString().slice(0, 10);
      }
      await api.jobOffers.patch(offerId, { expires_on: targetDateStr });
      setShowExtendModal(false);
      toast({
        title:
          status === 'expired'
            ? 'Offer validity extended and offer reactivated.'
            : 'Offer validity extended.',
      });
      offerRes.reload();
    } catch (error) {
      setExtendError(
        error instanceof ApiError ? error.message : 'Could not extend the expiry. Please try again.',
      );
    } finally {
      setExtendBusy(false);
    }
  };

  const handleReviseOffer = async (e: React.FormEvent) => {
    e.preventDefault();
    setReviseErrors({});
    setReviseError('');
    setReviseBusy(true);
    try {
      await api.jobOffers.patch(offerId, { base_salary: Number(revisedSalary) });
      setShowReviseModal(false);
      toast({ title: 'Offer terms updated.' });
      offerRes.reload();
    } catch (error) {
      if (error instanceof ApiError && error.status === 422) {
        setReviseErrors(fieldErrorsFrom(error) as Record<string, string>);
      }
      setReviseError(
        error instanceof ApiError ? error.message : 'Could not update the offer. Please try again.',
      );
    } finally {
      setReviseBusy(false);
    }
  };

  const runOfferAction = async (action: 'send' | 'withdraw', successMsg: string) => {
    try {
      if (action === 'send') await api.jobOffers.send(offerId);
      else await api.jobOffers.withdraw(offerId);
      toast({ title: successMsg });
      offerRes.reload();
    } catch (error) {
      toast({
        title: error instanceof ApiError ? error.message : 'The action failed. Please try again.',
        variant: 'warn',
      });
    }
  };

  const openRevise = () => {
    setReviseErrors({});
    setReviseError('');
    setRevisedSalary(offer?.base_salary != null ? String(offer.base_salary) : '');
    setShowReviseModal(true);
  };

  const openHire = () => {
    setHireErrors({});
    setHireError('');
    setHireTemplate('');
    setHireStartDate(offer?.start_date || '');
    setHireDepartment('');
    setHireManager('');
    setHireOwner('');
    setShowHireModal(true);
    templatesRes.reload();
    membersRes.reload();
  };

  const handleCreateHire = async (e: React.FormEvent) => {
    e.preventDefault();
    setHireErrors({});
    setHireError('');
    setHireBusy(true);
    try {
      await api.hires.createFromOffer(offerId, {
        template_id: hireTemplate || null,
        start_date: hireStartDate || null,
        department: (hireDepartment || null) as Parameters<typeof api.hires.createFromOffer>[1]['department'],
        manager_id: hireManager || null,
        owner_id: hireOwner || null,
      });
      setShowHireModal(false);
      toast({ title: 'Hire created from this offer.' });
      offerRes.reload();
    } catch (error) {
      if (error instanceof ApiError && error.status === 422) {
        setHireErrors(fieldErrorsFrom(error) as Record<string, string>);
      }
      setHireError(
        error instanceof ApiError ? error.message : 'Could not create the hire. Please try again.',
      );
    } finally {
      setHireBusy(false);
    }
  };

  const fileId = offer?.document_file_id;
  const fileRes = useCareerResource(`offer-file:${fileId}`, (signal: AbortSignal) =>
    fileId ? api.files.get(String(fileId), signal) : Promise.resolve(null),
  );

  const downloadOfferLetter = async () => {
    try {
      const result = await api.files.download(String(fileId));
      window.open(result.url, '_blank', 'noopener,noreferrer');
    } catch (error) {
      toast({
        title: error instanceof ApiError ? error.message : 'Could not open the document.',
        variant: 'warn',
      });
    }
  };

  if (offerRes.loading) {
    return <EmployerOfferDetailSkeletonContent />;
  }

  if (offerRes.error || !offer) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Employer', href: '/employer/dashboard' },
            { label: 'Offers', href: '/employer/offers' },
            { label: 'Offer Details' },
          ]}
          title="Offer Details"
          subtitle="Review compensation terms and offer lifecycle."
          actions={
            <Link href="/employer/offers" className="fm-btn fm-btn--ghost">
              Back to Offers
            </Link>
          }
        />
        <Banner
          action={
            <Button variant="sm" onClick={offerRes.reload}>
              Retry
            </Button>
          }
        >
          <strong>Could not load this offer.</strong>{' '}
          {offerRes.error instanceof ApiError ? offerRes.error.message : 'Could not load this offer.'}
        </Banner>
      </div>
    );
  }

  const candidateLabel = offer.candidate_name || 'Candidate (blind review)';

  return (
    <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Employer', href: '/employer/dashboard' },
          { label: 'Offers', href: '/employer/offers' },
          { label: candidateLabel },
        ]}
        title={`Offer — ${candidateLabel}`}
        subtitle={`${offer.job_title} · ${offer.company_name} · ${offer.expires_on ? `Expires ${formatDate(offer.expires_on)}` : 'No expiry set'}`}
        actions={
          canWrite ? (
            <>
              {isDraft && (
                <Button variant="primary" onClick={() => runOfferAction('send', 'Offer sent to the candidate.')}>
                  <Icon name="message" size={16} />
                  Send Offer
                </Button>
              )}
              {isDraft && (
                <Button variant="ghost" onClick={openRevise}>
                  <Icon name="edit" size={16} />
                  Revise Offer
                </Button>
              )}
              {canExtend && (
                <Button
                  variant={status === 'expired' ? 'primary' : 'ghost'}
                  onClick={() => {
                    setExtendError('');
                    setShowExtendModal(true);
                  }}
                >
                  {status === 'expired' ? 'Extend & Reactivate' : 'Extend Expiry'}
                </Button>
              )}
              {status === 'accepted' && (
                <Button variant="primary" onClick={openHire}>
                  <Icon name="hires" size={16} />
                  Create Hire
                </Button>
              )}
              {isLive && (
                <Button
                  variant="ghost"
                  onClick={() => {
                    if (window.confirm('Are you certain you want to withdraw this active offer?')) {
                      runOfferAction('withdraw', 'Offer withdrawn and marked inactive.');
                    }
                  }}
                >
                  Withdraw
                </Button>
              )}
            </>
          ) : undefined
        }
      />

      {status === 'expired' && (
        <Banner
          action={
            canWrite ? (
              <Button
                variant="sm"
                onClick={() => {
                  setExtendError('');
                  setShowExtendModal(true);
                }}
              >
                Extend & Reactivate Offer
              </Button>
            ) : undefined
          }
        >
          <strong>Offer Validity Has Expired.</strong> The candidate has not accepted this offer and the expiration deadline passed. Extend the validity window to reactivate it.
        </Banner>
      )}

      {/* Main Content 1.5:1 */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <div style={{ flex: '1.5 1 420px', minWidth: 0 }}>
          <Tabs
            value={activeTab}
            onValueChange={setActiveTab}
            items={[
              {
                value: 'Terms',
                label: 'Terms',
                content: (
                  <Card style={{ marginTop: 12 }}>
                    <h2 className="fm-card-title" style={{ margin: '0 0 12px' }}>
                      Offer Financial & Contract Terms
                    </h2>
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      {[
                        ['Annual Fixed CTC', formatMoney(offer.base_salary, offer.currency) || '—'],
                        ['Annual Performance Variable', formatMoney(offer.bonus_amount, offer.currency) || '—'],
                        ['Joining Bonus', formatMoney(offer.joining_bonus, offer.currency) || '—'],
                        ['Equity Grant (ESOP)', offer.equity_pct != null ? `${offer.equity_pct}%` : '—'],
                        ['Target Start Date', formatDate(offer.start_date) || '—'],
                        ['Offer Expiry', offer.expires_on ? formatDate(offer.expires_on) : 'None'],
                      ].map(([label, val], idx) => (
                        <div
                          key={label}
                          style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            gap: 12,
                            padding: '12px 0',
                            borderTop: idx === 0 ? '1px solid var(--fm-border)' : 'none',
                            borderBottom: '1px solid var(--fm-border)',
                            fontSize: 13,
                          }}
                        >
                          <span style={{ color: 'var(--fm-muted)' }}>{label}</span>
                          <strong style={{ color: 'var(--fm-ink)' }}>{val}</strong>
                        </div>
                      ))}
                    </div>
                    <p style={{ margin: '12px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                      Formal legal employment agreement will be generated automatically upon digital acceptance.
                    </p>
                  </Card>
                ),
              },
              {
                value: 'Negotiation',
                label: 'Negotiation',
                content: (
                  <Card style={{ marginTop: 12 }}>
                    <EmptyState
                      icon="message"
                      title="No negotiation messages yet"
                      description="Candidate counters and offer discussions arrive with messaging in a later step. Until then, revisions happen through “Revise Offer” on a draft."
                      actionLabel={isDraft && canWrite ? 'Revise Offer' : 'Back to Terms'}
                      onAction={isDraft && canWrite ? openRevise : () => setActiveTab('Terms')}
                    />
                  </Card>
                ),
              },
              {
                value: 'Documents',
                label: 'Documents',
                content: (
                  <Card style={{ marginTop: 12 }}>
                    <h2 className="fm-card-title" style={{ margin: '0 0 12px' }}>
                      Offer Documents & Legal Attachments
                    </h2>
                    {!fileId ? (
                      <EmptyState
                        icon="documents"
                        title="No offer letter attached"
                        description="Attach an organization document to this offer when preparing it, and it will appear here for download."
                        actionLabel="Back to Terms"
                        onAction={() => setActiveTab('Terms')}
                      />
                    ) : fileRes.loading ? (
                      <SkeletonRow />
                    ) : fileRes.error ? (
                      <Banner
                        action={
                          <Button variant="sm" onClick={fileRes.reload}>
                            Retry
                          </Button>
                        }
                      >
                        <strong>Could not load the document.</strong>{' '}
                        {fileRes.error instanceof ApiError ? fileRes.error.message : 'Could not load the document.'}
                      </Banner>
                    ) : (
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingTop: 8, borderTop: '1px solid var(--fm-border)' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <Icon name="documents" size={18} />
                          <div>
                            <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)' }}>
                              {fileRes.data?.file_name || 'Offer letter'}
                            </div>
                            <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                              {fileRes.data?.byte_size
                                ? `${Math.max(1, Math.round(fileRes.data.byte_size / 1024))} KB · `
                                : ''}
                              Organization document
                            </div>
                          </div>
                        </div>
                        <Button variant="ghost" onClick={downloadOfferLetter}>
                          <Icon name="download" size={16} />
                          Download
                        </Button>
                      </div>
                    )}
                  </Card>
                ),
              },
              {
                value: 'History',
                label: 'History',
                content: (
                  <Card style={{ marginTop: 12 }}>
                    <EmptyState
                      icon="activity"
                      title="History is not available yet"
                      description="Offer activity is recorded on the server; browsing it is available in the organization activity log."
                      actionLabel="Open Activity Log"
                      actionHref="/employer/activity"
                    />
                  </Card>
                ),
              },
            ]}
          />
        </div>

        <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <h2 className="fm-card-title" style={{ margin: '0 0 12px' }}>
              Offer Overview
            </h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ color: 'var(--fm-muted)' }}>Pipeline Status</span>
                <Badge variant={statusBadgeVariant(status)}>{statusLabel(status)}</Badge>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--fm-border)', paddingTop: 10 }}>
                <span style={{ color: 'var(--fm-muted)' }}>Countdown</span>
                <strong style={{ color: 'var(--fm-amber-ink)' }}>
                  {offer.expires_on ? formatDate(offer.expires_on) : 'None'}
                </strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--fm-border)', paddingTop: 10 }}>
                <span style={{ color: 'var(--fm-muted)' }}>Managing Recruiter</span>
                <strong style={{ color: 'var(--fm-ink)' }}>{offer.owner_name || '—'}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--fm-border)', paddingTop: 10 }}>
                <span style={{ color: 'var(--fm-muted)' }}>Responded</span>
                <strong style={{ color: 'var(--fm-ink)' }}>
                  {offer.responded_at ? formatDate(offer.responded_at) : 'Pending'}
                </strong>
              </div>
            </div>
          </Card>

          <Card variant="soft">
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 13, color: 'var(--fm-muted)' }}>
              <Icon name="trust" size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <p style={{ margin: 0, lineHeight: 1.5 }}>
                  Offer terms and candidate responses follow Forma fair-hiring and DPDP audit standards.
                </p>
                <Link href="/employer/trust" className="fm-link" style={{ display: 'inline-block', marginTop: 6, fontSize: 13 }}>
                  Trust & Safety Guidelines
                </Link>
              </div>
            </div>
          </Card>
        </div>
      </div>

      {/* Extend Expiry Modal */}
      <Modal
        open={showExtendModal}
        onOpenChange={setShowExtendModal}
        title={status === 'expired' ? 'Reactivate & Extend Offer' : 'Extend Offer Validity'}
      >
        <form onSubmit={handleExtendExpiry} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {extendError && <Banner>{extendError}</Banner>}
          <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
            {status === 'expired'
              ? `Extending validity will reactivate this offer for ${offer.candidate_name || 'the candidate'} so they can review and accept it.`
              : `Grant ${offer.candidate_name || 'the candidate'} additional time to review the offer package before it expires.`}
          </p>

          <div style={{ display: 'flex', gap: 8 }}>
            <Button
              variant={extendMode === 'preset' ? 'dark' : 'ghost'}
              onClick={() => setExtendMode('preset')}
              style={{ flex: 1 }}
            >
              Quick Duration
            </Button>
            <Button
              variant={extendMode === 'custom' ? 'dark' : 'ghost'}
              onClick={() => setExtendMode('custom')}
              style={{ flex: 1 }}
            >
              Pick Specific Date
            </Button>
          </div>

          {extendMode === 'preset' ? (
            <div>
              <label htmlFor="extend-days" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Extension Duration
              </label>
              <select
                id="extend-days"
                value={extendDays}
                onChange={(e) => setExtendDays(e.target.value)}
                className="fm-input"
              >
                <option value="3">+3 Days</option>
                <option value="5">+5 Days</option>
                <option value="7">+7 Days (Recommended)</option>
                <option value="14">+14 Days</option>
                <option value="30">+30 Days</option>
              </select>
            </div>
          ) : (
            <div>
              <label htmlFor="extend-custom-date" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                New Expiration Date
              </label>
              <input
                id="extend-custom-date"
                type="date"
                required={extendMode === 'custom'}
                min={new Date(Date.now() + 86400000).toISOString().slice(0, 10)}
                value={extendCustomDate}
                onChange={(e) => setExtendCustomDate(e.target.value)}
                className="fm-input"
              />
            </div>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button variant="ghost" onClick={() => setShowExtendModal(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={extendBusy}>
              {extendBusy ? 'Applying…' : status === 'expired' ? 'Reactivate & Extend' : 'Apply Extension'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Revise Offer Modal */}
      <Modal
        open={showReviseModal}
        onOpenChange={setShowReviseModal}
        title="Revise Offer Terms"
      >
        <form onSubmit={handleReviseOffer} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {reviseError && <Banner>{reviseError}</Banner>}
          <div>
            <label htmlFor="revised-salary" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
              Adjusted Base Compensation (INR)
            </label>
            <input
              id="revised-salary"
              type="number"
              min="0"
              step="1000"
              required
              value={revisedSalary}
              onChange={(e) => setRevisedSalary(e.target.value)}
              className="fm-input"
            />
            <FieldError>{reviseErrors.base_salary}</FieldError>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button variant="ghost" onClick={() => setShowReviseModal(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={reviseBusy}>
              {reviseBusy ? 'Saving…' : 'Save Terms'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Create Hire Modal */}
      <Modal
        open={showHireModal}
        onOpenChange={setShowHireModal}
        title="Create Hire from Offer"
      >
        <form onSubmit={handleCreateHire} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {hireError && <Banner>{hireError}</Banner>}
          <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
            Turn the accepted offer for <strong>{offer.candidate_name || 'this candidate'}</strong> into a hire. Empty fields fall back to server defaults.
          </p>

          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <label htmlFor="hire-template" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
                Onboarding Template
              </label>
              <Link href="/employer/templates" target="_blank" className="fm-link" style={{ fontSize: 12 }}>
                Manage templates
              </Link>
            </div>
            <select
              id="hire-template"
              value={hireTemplate}
              onChange={(e) => setHireTemplate(e.target.value)}
              disabled={templatesRes.loading}
              className="fm-input"
            >
              {templatesRes.loading ? (
                <option value="">Loading templates…</option>
              ) : ((templatesRes.data?.items || []) as TemplateItem[]).length === 0 ? (
                <option value="">No templates created yet (start empty)</option>
              ) : (
                <>
                  <option value="">No template (start empty)</option>
                  {((templatesRes.data?.items || []) as TemplateItem[]).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} · {t.items?.length || 0} items
                    </option>
                  ))}
                </>
              )}
            </select>
            <FieldError>{hireErrors.template_id}</FieldError>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            <div style={{ flex: '1 1 180px', minWidth: 0 }}>
              <label htmlFor="hire-start" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Start Date
              </label>
              <input
                id="hire-start"
                type="date"
                value={hireStartDate}
                onChange={(e) => setHireStartDate(e.target.value)}
                className="fm-input"
              />
              <FieldError>{hireErrors.start_date}</FieldError>
            </div>
            <div style={{ flex: '1 1 180px', minWidth: 0 }}>
              <label htmlFor="hire-dept" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Department
              </label>
              <select
                id="hire-dept"
                value={hireDepartment}
                onChange={(e) => setHireDepartment(e.target.value)}
                className="fm-input"
              >
                <option value="">From the job</option>
                {['engineering', 'product', 'design', 'sales', 'marketing', 'operations', 'finance', 'people', 'legal', 'support', 'other'].map((d) => (
                  <option key={d} value={d}>
                    {d.charAt(0).toUpperCase() + d.slice(1)}
                  </option>
                ))}
              </select>
              <FieldError>{hireErrors.department}</FieldError>
            </div>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
            <div style={{ flex: '1 1 180px', minWidth: 0 }}>
              <label htmlFor="hire-manager" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Hiring Manager
              </label>
              <select
                id="hire-manager"
                value={hireManager}
                onChange={(e) => setHireManager(e.target.value)}
                className="fm-input"
              >
                <option value="">Default (job owner)</option>
                {((membersRes.data?.items || []) as MemberItem[]).map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.display_name}
                  </option>
                ))}
              </select>
              <FieldError>{hireErrors.manager_id}</FieldError>
            </div>
            <div style={{ flex: '1 1 180px', minWidth: 0 }}>
              <label htmlFor="hire-owner" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Hire Owner
              </label>
              <select
                id="hire-owner"
                value={hireOwner}
                onChange={(e) => setHireOwner(e.target.value)}
                className="fm-input"
              >
                <option value="">Default (job owner)</option>
                {((membersRes.data?.items || []) as MemberItem[]).map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.display_name}
                  </option>
                ))}
              </select>
              <FieldError>{hireErrors.owner_id}</FieldError>
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button variant="ghost" onClick={() => setShowHireModal(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={hireBusy}>
              {hireBusy ? 'Creating…' : 'Create Hire'}
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function EmployerOfferDetailContent() {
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
    return <EmployerOfferDetailSkeletonContent />;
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

  if (!org) {
    return (
      <Card variant="lg">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 420 }}>
          <label htmlFor="offer-detail-org-select" style={{ fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)' }}>
            Organization
          </label>
          <select
            id="offer-detail-org-select"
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

  return <EmployerOfferDetailInner key={org.id} org={org} />;
}

export default function EmployerOfferDetailPage() {
  return (
    <ToastProvider>
      <AppShell role="employer">
        <Suspense fallback={<EmployerOfferDetailSkeletonContent />}>
          <EmployerOfferDetailContent />
        </Suspense>
      </AppShell>
    </ToastProvider>
  );
}
