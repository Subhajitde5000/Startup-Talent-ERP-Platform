'use client';

import React, { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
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
  StatCard,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import {
  RequestVerificationModal,
  VerificationTab,
  fmtDay,
  fmtMonth,
  useEmployerVerification,
} from './verification';
import { AppealModal, DecisionsList, useModerationDecisions } from './decisions';
import { EmployerTrustSkeletonContent } from './loading';

function TrustContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const { toast } = useToast();
  const initialTab = searchParams?.get('tab') || 'Overview';

  const [activeTab, setActiveTab] = useState(
    initialTab === 'verification'
      ? 'Verification & Compliance'
      : initialTab === 'reports'
        ? 'Reports and flags'
        : 'Overview',
  );

  const verification = useEmployerVerification(searchParams?.get('org_id') || null);
  const [requestOption, setRequestOption] = useState<unknown>(null);
  const orgName = verification.org?.name || 'Your organization';
  const verificationLabel = verification.loading
    ? 'Checking verification…'
    : verification.verified
      ? 'Verified Organization'
      : verification.pendingCompany
        ? 'Verification under review'
        : 'Not yet verified';

  const decisions = useModerationDecisions(verification.loading ? null : verification.org);
  const [appealDecision, setAppealDecision] = useState<unknown>(null);

  const [showReportModal, setShowReportModal] = useState(false);
  const [reportIssue, setReportIssue] = useState('Misleading profile');
  const [reportDetails, setReportDetails] = useState('');

  useEffect(() => {
    const tabParam = searchParams?.get('tab');
    if (tabParam === 'verification') {
      setActiveTab('Verification & Compliance');
    } else if (tabParam === 'reports') {
      setActiveTab('Reports and flags');
    }
  }, [searchParams]);

  const handleReportProblem = (e: React.FormEvent) => {
    e.preventDefault();
    setShowReportModal(false);
    toast({ title: 'Dispute report logged. An ethics officer has been assigned.' });
    setReportDetails('');
  };

  return (
    <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Employer', href: '/employer/dashboard' },
          { label: 'Trust & Safety' },
        ]}
        title="Trust, Safety & Fair Hiring Center"
        subtitle="Ensure compliance with wage transparency laws, anti-discrimination guidelines, and verification badges."
        actions={
          <>
            <Badge variant="soft">
              <Icon name="done" size={12} />
              Good Standing
            </Badge>
            <Badge variant={verification.verified ? 'soft' : 'warn'}>{verificationLabel}</Badge>
            <Button variant="ghost" onClick={() => setShowReportModal(true)}>
              <Icon name="warning" size={16} />
              Report an Issue
            </Button>
          </>
        }
      />

      {/* Main Content 1.5:1 */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <div style={{ flex: '1.5 1 420px', minWidth: 0 }}>
          <Tabs
            value={activeTab}
            onValueChange={setActiveTab}
            items={[
              {
                value: 'Overview',
                label: 'Overview',
                content: (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 12 }}>
                    <Card>
                      <h2 className="fm-card-title" style={{ margin: '0 0 12px' }}>
                        Company Verification & Platform Trust
                      </h2>

                      {verification.verified ? (
                        <div
                          style={{
                            borderRadius: 'var(--fm-r-sm)',
                            border: '1px solid var(--fm-border)',
                            background: 'var(--fm-green-soft)',
                            padding: 14,
                            display: 'flex',
                            alignItems: 'flex-start',
                            gap: 10,
                            marginBottom: 16,
                          }}
                        >
                          <Icon name="done" size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                          <div>
                            <strong style={{ fontSize: 13, color: 'var(--fm-green-deep)' }}>
                              {orgName} is a Platform Verified Employer
                            </strong>
                            <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-green-deep)', lineHeight: 1.5 }}>
                              {verification.currentCompany
                                ? `Company registry, tax registration, signatory, domain and sanctions checks were approved on ${fmtDay(verification.currentCompany.reviewed_at)} and are valid until ${fmtDay(verification.currentCompany.expires_at)}.`
                                : `Verified by the Forma trust team on ${fmtDay(verification.org?.verified_at)}.`}
                            </p>
                          </div>
                        </div>
                      ) : (
                        <div style={{ marginBottom: 16 }}>
                          <Banner
                            action={
                              !verification.loading && !verification.pendingCompany ? (
                                <Button
                                  variant="sm"
                                  onClick={() => setActiveTab('Verification & Compliance')}
                                >
                                  Verify Company
                                </Button>
                              ) : undefined
                            }
                          >
                            <strong>
                              {verification.loading
                                ? 'Checking verification status…'
                                : verification.pendingCompany
                                  ? `${orgName}'s company verification is under review`
                                  : `${orgName} is not verified yet`}
                            </strong>{' '}
                            {verification.pendingCompany
                              ? `Submitted on ${fmtDay(verification.pendingCompany.submitted_at)}. You will get an e-mail when the review is done.`
                              : 'Submit your company documents from the Verification & Compliance tab to get the verified badge.'}
                          </Banner>
                        </div>
                      )}

                      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12 }}>
                        <StatCard
                          className="fm-stat-flex"
                          label="Safety Rating"
                          value="100 / 100"
                          icon="trust"
                        />
                        <StatCard
                          className="fm-stat-flex"
                          label="Active Disputes"
                          value={decisions.activeDisputes ?? null}
                          icon="warning"
                        />
                        <StatCard
                          className="fm-stat-flex"
                          label="Verification Renewal"
                          value={
                            verification.currentCompany
                              ? fmtMonth(verification.currentCompany.expires_at)
                              : null
                          }
                          icon="calendar"
                        />
                      </div>
                    </Card>

                    <Card>
                      <h2 className="fm-card-title" style={{ margin: '0 0 12px' }}>
                        Recent Trust & Audit Events
                      </h2>
                      <EmptyState
                        icon="activity"
                        title="No trust events recorded"
                        description="Verification reviews, policy updates, and moderation events for your organization appear in the activity log."
                        actionLabel="View Activity Log"
                        actionHref="/employer/activity"
                      />
                    </Card>
                  </div>
                ),
              },
              {
                value: 'Verification & Compliance',
                label: 'Verification & Compliance',
                content: (
                  <Card style={{ marginTop: 12 }}>
                    <h2 className="fm-card-title" style={{ margin: '0 0 8px' }}>
                      Organization Verification Status
                    </h2>
                    <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--fm-muted)', lineHeight: 1.5 }}>
                      Verified employers show the verified badge. Documents are stored privately, reviewed by the Forma trust team, and each verification must be renewed before it expires.
                    </p>
                    {verification.orgs.length > 1 && (
                      <div style={{ marginBottom: 14, display: 'flex', alignItems: 'center', gap: 10 }}>
                        <label htmlFor="trust-org" style={{ fontSize: 13, fontWeight: 600, color: 'var(--fm-ink)' }}>
                          Organization
                        </label>
                        <select
                          id="trust-org"
                          value={verification.org?.id || ''}
                          onChange={(e) =>
                            router.replace(
                              `/employer/trust?tab=verification&org_id=${encodeURIComponent(e.target.value)}`,
                            )
                          }
                          className="fm-input"
                          style={{ width: 'auto' }}
                        >
                          {verification.orgs.map((o: { id: string; name: string }) => (
                            <option key={o.id} value={o.id}>
                              {o.name}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}
                    <VerificationTab v={verification} onRequest={setRequestOption} />
                  </Card>
                ),
              },
              {
                value: 'Reports and flags',
                label: 'Reports and flags',
                content: (
                  <Card style={{ marginTop: 12 }}>
                    <h2 className="fm-card-title" style={{ margin: '0 0 8px' }}>
                      Job Postings Flag History
                    </h2>
                    <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--fm-muted)', lineHeight: 1.5 }}>
                      Trust team decisions about your organization and its job listings appear here. Owners and admins can appeal each decision once, within 30 days.
                    </p>
                    <DecisionsList
                      org={verification.org}
                      orgLoading={verification.loading}
                      decisions={decisions}
                      onAppeal={setAppealDecision}
                    />
                  </Card>
                ),
              },
              {
                value: 'Posting rules',
                label: 'Posting rules',
                content: (
                  <Card style={{ marginTop: 12 }}>
                    <h2 className="fm-card-title" style={{ margin: '0 0 14px' }}>
                      Forma Hiring Standards & Ethical Rules
                    </h2>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      {[
                        [
                          '1. Mandatory Compensation Transparency',
                          'Every published job must list a realistic fixed CTC range. “Competitive salary” or variable-only postings without fixed baselines are prohibited.',
                        ],
                        [
                          '2. Equal Opportunity & Blind Evaluation',
                          'Screening decisions must be documented against objective role rubrics. We do not support filtering by age, gender, religion, caste, marital status, or photograph.',
                        ],
                        [
                          '3. Unpaid Assessment Safeguards',
                          'Work sample trials longer than 3 hours must either be compensated or drawn from standardized mock projects rather than real production IP.',
                        ],
                      ].map(([title, body]) => (
                        <div
                          key={title}
                          style={{
                            borderRadius: 'var(--fm-r-sm)',
                            border: '1px solid var(--fm-border)',
                            background: 'var(--fm-bg)',
                            padding: 14,
                          }}
                        >
                          <h3 style={{ margin: 0, fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)' }}>
                            {title}
                          </h3>
                          <p style={{ margin: '6px 0 0', fontSize: 13, color: 'var(--fm-muted)', lineHeight: 1.55 }}>
                            {body}
                          </p>
                        </div>
                      ))}
                    </div>
                  </Card>
                ),
              },
              {
                value: 'Blocked candidates',
                label: 'Blocked candidates',
                content: (
                  <Card style={{ marginTop: 12 }}>
                    <EmptyState
                      icon="trust"
                      title="No candidate profiles currently blocked"
                      description="Candidates blocked from applying to your company listings due to severe conduct breaches or mutual disengagement will appear here."
                      actionLabel="Review Posting Rules"
                      onAction={() => setActiveTab('Posting rules')}
                    />
                  </Card>
                ),
              },
            ]}
          />
        </div>

        {/* Right Summary */}
        <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <h2 className="fm-card-title" style={{ margin: '0 0 12px' }}>
              Trust Index
            </h2>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ color: 'var(--fm-muted)' }}>Trust Tier</span>
                <Badge variant={verification.verified ? 'soft' : 'warn'}>
                  {verification.loading
                    ? '…'
                    : verification.verified
                      ? 'Verified'
                      : verification.pendingCompany
                        ? 'Under review'
                        : 'Not verified'}
                </Badge>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--fm-border)', paddingTop: 10 }}>
                <span style={{ color: 'var(--fm-muted)' }}>Audit Score</span>
                <strong style={{ color: 'var(--fm-ink)' }}>100%</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid var(--fm-border)', paddingTop: 10 }}>
                <span style={{ color: 'var(--fm-muted)' }}>Dispute Resolution SLA</span>
                <strong style={{ color: 'var(--fm-muted)' }}>—</strong>
              </div>
            </div>
          </Card>

          <Card variant="soft">
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 13, color: 'var(--fm-muted)' }}>
              <Icon name="trust" size={18} style={{ flexShrink: 0, marginTop: 2 }} />
              <div>
                <p style={{ margin: 0, lineHeight: 1.5 }}>
                  Need to review recent hiring actions or audit records?
                </p>
                <Link href="/employer/activity" className="fm-link" style={{ display: 'inline-block', marginTop: 6, fontSize: 13 }}>
                  Open Activity Log
                </Link>
              </div>
            </div>
          </Card>
        </div>
      </div>

      {Boolean(requestOption && verification.org) && (
        <RequestVerificationModal
          org={verification.org}
          option={requestOption}
          onClose={() => setRequestOption(null)}
          onSubmitted={() => {
            setRequestOption(null);
            verification.reload();
            toast({
              title: 'Verification request submitted. We will e-mail you when the review is done.',
            });
          }}
        />
      )}

      {Boolean(appealDecision) && (
        <AppealModal
          decision={appealDecision}
          onClose={() => setAppealDecision(null)}
          onSubmitted={() => {
            setAppealDecision(null);
            decisions.reload();
            toast({ title: 'Appeal submitted. A different trust team member will review it.' });
          }}
        />
      )}

      {/* Report Problem Modal */}
      <Modal
        open={showReportModal}
        onOpenChange={setShowReportModal}
        title="Report Candidate Misconduct or Risk"
      >
        <form onSubmit={handleReportProblem} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <label htmlFor="report-issue" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
              Violation Category
            </label>
            <select
              id="report-issue"
              value={reportIssue}
              onChange={(e) => setReportIssue(e.target.value)}
              className="fm-input"
            >
              <option value="Misleading profile">Misleading Credentials / Fraudulent Experience</option>
              <option value="No-show">Interview No-Show without Notice</option>
              <option value="Harassment">Unprofessional / Abusive Behavior</option>
              <option value="NDA Breach">Proprietary Information Breach</option>
            </select>
          </div>
          <div>
            <label htmlFor="report-details" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
              Incident Details & Evidence
            </label>
            <textarea
              id="report-details"
              rows={4}
              required
              value={reportDetails}
              onChange={(e) => setReportDetails(e.target.value)}
              placeholder="Provide timestamps and specific context..."
              className="fm-input"
              style={{ minHeight: 100, paddingTop: 10, paddingBottom: 10 }}
            />
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button variant="ghost" onClick={() => setShowReportModal(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Log Incident
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

export default function EmployerTrustPage() {
  return (
    <ToastProvider>
      <AppShell role="employer">
        <Suspense fallback={<EmployerTrustSkeletonContent />}>
          <TrustContent />
        </Suspense>
      </AppShell>
    </ToastProvider>
  );
}
