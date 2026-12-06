'use client';

import React, { Suspense, useMemo } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  SkeletonTable,
  ToastProvider,
} from '@/components/ui/index';
import { useCareerResource } from '@/components/career-data';
import { api, ApiError, type MarketplaceJob, type UserMeRead } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { formatMoney } from '@/lib/mentorship-labels';
import { OfferCompareSkeletonContent } from './loading';

interface CompareOfferItem {
  id: string;
  job_id: string;
  job_title: string;
  company_name: string;
  status: string;
  base_salary?: number | string | null;
  bonus_amount?: number | string | null;
  currency?: string | null;
  equity_pct?: number | string | null;
}

const ACTIVE = ['sent', 'countered'];
const WORK_MODE_LABEL: Record<string, string> = {
  onsite: 'On-site',
  hybrid: 'Hybrid',
  remote: 'Remote',
};

const matchBenefit = (benefits: Array<{ label: string }>, pattern: RegExp) => {
  const hit = benefits.find((b) => pattern.test(b.label));
  return hit ? hit.label : 'Not specified';
};

function CompareOffersContent() {
  const { user } = useAuth() as { user: UserMeRead | null };

  const offersRes = useCareerResource('my-job-offers-compare', (signal) =>
    api.jobOffers.mine({ limit: 100 }, signal)
  );

  const compareList = useMemo(
    () => ((offersRes.data?.items || []) as CompareOfferItem[]).filter((o) => ACTIVE.includes(o.status)),
    [offersRes.data]
  );
  const jobIds = useMemo(
    () => [...new Set(compareList.map((o) => o.job_id))],
    [compareList]
  );

  const jobsRes = useCareerResource(
    `compare-jobs:${jobIds.join(',') || 'none'}`,
    (signal) =>
      jobIds.length === 0
        ? Promise.resolve({} as Record<string, MarketplaceJob>)
        : Promise.all(
            jobIds.map((id) => api.careers.job(String(id), true, signal))
          ).then((jobs) => Object.fromEntries(jobs.map((j) => [j.id, j])) as Record<string, MarketplaceJob>)
  );
  const jobsById = jobsRes.data || {};

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      {offersRes.loading ? (
        <OfferCompareSkeletonContent />
      ) : offersRes.error ? (
        <div className="space-y-6">
          <PageHeader
            title="Offer Comparison Matrix"
            breadcrumbs={[
              { label: 'Offers', href: '/jobseeker/offers' },
              { label: 'Compare Offers' },
            ]}
          />
          <Banner
            action={
              <Button variant="ghost" className="fm-btn--sm" onClick={offersRes.reload}>
                Retry
              </Button>
            }
          >
            <strong>Could not load offers:</strong>{' '}
            {offersRes.error instanceof ApiError ? offersRes.error.message : 'Could not load your offers.'}
          </Banner>
        </div>
      ) : (
        <div className="space-y-6">
          <PageHeader
            title="Offer Comparison Matrix"
            subtitle="Compare base salaries, bonus pools, equity grants, and working conditions side-by-side."
            breadcrumbs={[
              { label: 'Offers', href: '/jobseeker/offers' },
              { label: 'Compare Offers' },
            ]}
            actions={
              <Link href="/jobseeker/offers" className="fm-btn fm-btn--ghost">
                Back to Offers
              </Link>
            }
          />

          {compareList.length < 2 ? (
            <Card>
              <EmptyState
                icon="analytics"
                title="Not enough live offers to compare"
                description="You need at least two active (sent) offers. They will appear here automatically."
                actionLabel="Back to Offers"
                actionHref="/jobseeker/offers"
              />
            </Card>
          ) : jobsRes.loading ? (
            <Card>
              <SkeletonTable rows={6} />
            </Card>
          ) : jobsRes.error ? (
            <Banner
              action={
                <Button variant="ghost" className="fm-btn--sm" onClick={jobsRes.reload}>
                  Retry
                </Button>
              }
            >
              <strong>Could not load job details:</strong> Could not load the job details for these offers.
            </Banner>
          ) : (
            <Card>
              <div style={{ overflowX: 'auto', minWidth: 0 }}>
                <table style={{ width: '100%', minWidth: 640, borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--fm-border)' }}>
                      <th style={{ padding: '12px 16px', fontSize: 11, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--fm-muted)', width: '25%' }}>
                        Comparison Criteria
                      </th>
                      {compareList.map((offer) => (
                        <th key={offer.id} style={{ padding: '12px 16px', color: 'var(--fm-ink)', width: '25%' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 4 }}>
                            <span
                              aria-hidden="true"
                              style={{
                                width: 28,
                                height: 28,
                                borderRadius: 8,
                                background: 'var(--fm-track)',
                                border: '1px solid var(--fm-border)',
                                display: 'grid',
                                placeItems: 'center',
                                fontWeight: 700,
                                fontSize: 12,
                                flexShrink: 0,
                              }}
                            >
                              {offer.company_name?.[0] || 'O'}
                            </span>
                            <span style={{ fontWeight: 700 }}>{offer.company_name}</span>
                          </div>
                          <div style={{ fontWeight: 400, fontSize: 12, color: 'var(--fm-muted)' }}>
                            {offer.job_title}
                          </div>
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    <tr style={{ borderBottom: '1px solid var(--fm-border)' }}>
                      <td style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--fm-muted)' }}>Annual Base CTC</td>
                      {compareList.map((offer) => (
                        <td key={offer.id} style={{ padding: '12px 16px', fontWeight: 700, color: 'var(--fm-ink)' }}>
                          {formatMoney(offer.base_salary as never, offer.currency as never) || '—'}
                        </td>
                      ))}
                    </tr>
                    <tr style={{ borderBottom: '1px solid var(--fm-border)' }}>
                      <td style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--fm-muted)' }}>Variable Bonus</td>
                      {compareList.map((offer) => (
                        <td key={offer.id} style={{ padding: '12px 16px', color: 'var(--fm-ink)' }}>
                          {formatMoney(offer.bonus_amount as never, offer.currency as never) || '—'}
                        </td>
                      ))}
                    </tr>
                    <tr style={{ borderBottom: '1px solid var(--fm-border)' }}>
                      <td style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--fm-muted)' }}>Equity (ESOP)</td>
                      {compareList.map((offer) => (
                        <td key={offer.id} style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--fm-green)' }}>
                          {offer.equity_pct != null ? `${offer.equity_pct}%` : '—'}
                        </td>
                      ))}
                    </tr>
                    <tr style={{ borderBottom: '1px solid var(--fm-border)' }}>
                      <td style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--fm-muted)' }}>Work Model</td>
                      {compareList.map((offer) => {
                        const job = jobsById[offer.job_id];
                        return (
                          <td key={offer.id} style={{ padding: '12px 16px', color: 'var(--fm-ink)' }}>
                            {job ? WORK_MODE_LABEL[job.work_mode] || job.work_mode : '—'}
                          </td>
                        );
                      })}
                    </tr>
                    <tr style={{ borderBottom: '1px solid var(--fm-border)' }}>
                      <td style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--fm-muted)' }}>Annual PTO</td>
                      {compareList.map((offer) => {
                        const job = jobsById[offer.job_id];
                        return (
                          <td key={offer.id} style={{ padding: '12px 16px', color: 'var(--fm-ink)' }}>
                            {job ? matchBenefit(job.benefits || [], /pto|leave|holiday|vacation/i) : '—'}
                          </td>
                        );
                      })}
                    </tr>
                    <tr style={{ borderBottom: '1px solid var(--fm-border)' }}>
                      <td style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--fm-muted)' }}>Health Insurance</td>
                      {compareList.map((offer) => {
                        const job = jobsById[offer.job_id];
                        return (
                          <td key={offer.id} style={{ padding: '12px 16px', color: 'var(--fm-ink)' }}>
                            {job ? matchBenefit(job.benefits || [], /insurance|medical|health/i) : '—'}
                          </td>
                        );
                      })}
                    </tr>
                    <tr>
                      <td style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--fm-muted)' }}>Actions</td>
                      {compareList.map((offer) => (
                        <td key={offer.id} style={{ padding: '12px 16px' }}>
                          <Link
                            href={`/jobseeker/offers/${offer.id}`}
                            className="fm-btn fm-btn--primary fm-btn--sm"
                            style={{ backgroundColor: 'var(--fm-green)', color: '#fff', width: '100%' }}
                          >
                            View Details
                            <Icon name="openElsewhere" size={14} />
                          </Link>
                        </td>
                      ))}
                    </tr>
                  </tbody>
                </table>
              </div>
            </Card>
          )}
        </div>
      )}
    </AppShell>
  );
}

export default function CompareOffersPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><OfferCompareSkeletonContent /></AppShell>}>
        <CompareOffersContent />
      </Suspense>
    </ToastProvider>
  );
}
