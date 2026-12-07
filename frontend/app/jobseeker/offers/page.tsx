'use client';

import React, { Suspense, useMemo, useState } from 'react';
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
  SkeletonCard,
  Tabs,
  ToastProvider,
} from '@/components/ui/index';
import { useCareerResource } from '@/components/career-data';
import { api, ApiError, type UserMeRead } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { formatMoney, formatDate } from '@/lib/mentorship-labels';
import { OffersSkeletonContent } from './loading';

interface OfferItem {
  id: string;
  job_title: string;
  company_name: string;
  status: string;
  base_salary?: number | string | null;
  currency?: string | null;
  equity_pct?: number | string | null;
  start_date?: string | null;
  expires_on?: string | null;
}

const ACTIVE = ['sent', 'countered'];
const PAST = ['declined', 'expired', 'withdrawn'];

function offerStatusVariant(status: string): 'soft' | 'warn' | 'neutral' {
  if (status === 'accepted' || status === 'sent') return 'soft';
  if (status === 'countered') return 'warn';
  return 'neutral';
}

function OffersContent() {
  const { user } = useAuth() as { user: UserMeRead | null };
  const [tab, setTab] = useState('Active');

  const offersRes = useCareerResource('my-job-offers', (signal) =>
    api.jobOffers.mine({ limit: 100 }, signal)
  );

  const offers = useMemo(() => (offersRes.data?.items || []) as OfferItem[], [offersRes.data]);
  const activeOffers = useMemo(() => offers.filter((o) => ACTIVE.includes(o.status)), [offers]);
  const acceptedOffers = useMemo(() => offers.filter((o) => o.status === 'accepted'), [offers]);
  const pastOffers = useMemo(() => offers.filter((o) => PAST.includes(o.status)), [offers]);

  const renderOfferList = (list: OfferItem[], label: string) => {
    if (list.length === 0) {
      return (
        <Card>
          <EmptyState
            icon="hires"
            title={`No ${label.toLowerCase()} offers`}
            description="Continue your interview pipelines — offers appear here as soon as a founder sends one."
            actionLabel="View Applications"
            actionHref="/jobseeker/applications"
          />
        </Card>
      );
    }

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        {list.map((offer) => (
          <Card key={offer.id}>
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, minWidth: 0, flex: 1 }}>
                <span
                  aria-hidden="true"
                  style={{
                    width: 44,
                    height: 44,
                    borderRadius: 'var(--fm-r-sm)',
                    background: 'var(--fm-track)',
                    border: '1px solid var(--fm-border)',
                    display: 'grid',
                    placeItems: 'center',
                    fontWeight: 700,
                    fontSize: 16,
                    color: 'var(--fm-ink)',
                    flexShrink: 0,
                  }}
                >
                  {offer.company_name?.[0] || 'O'}
                </span>
                <div style={{ minWidth: 0, flex: 1 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                    <Link
                      href={`/jobseeker/offers/${offer.id}`}
                      style={{ fontSize: 16, fontWeight: 700, color: 'var(--fm-ink)', textDecoration: 'none', overflowWrap: 'anywhere' }}
                    >
                      {offer.job_title}
                    </Link>
                    <Badge variant={offerStatusVariant(offer.status)}>
                      {offer.status.charAt(0).toUpperCase() + offer.status.slice(1)}
                    </Badge>
                  </div>
                  <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)', overflowWrap: 'anywhere' }}>
                    {offer.company_name}
                  </p>
                </div>
              </div>

              <Link
                href={`/jobseeker/offers/${offer.id}`}
                className="fm-btn fm-btn--primary fm-btn--sm"
                style={{ backgroundColor: 'var(--fm-green)', color: '#fff' }}
              >
                <Icon name="documents" size={14} />
                Review Offer
              </Link>
            </div>

            <div className="fm-row" style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--fm-border)' }}>
              {[
                { label: 'Base CTC', value: formatMoney(offer.base_salary as never, offer.currency as never) || '—' },
                { label: 'Equity / ESOPs', value: offer.equity_pct != null ? `${offer.equity_pct}%` : '—' },
                { label: 'Start Date', value: formatDate(offer.start_date as never) || '—' },
                { label: 'Offer Deadline', value: offer.expires_on ? formatDate(offer.expires_on as never) : 'No expiry' },
              ].map((item) => (
                <div key={item.label} style={{ flex: '1 1 150px', minWidth: 0 }}>
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>{item.label}</div>
                  <strong style={{ display: 'block', marginTop: 2, fontSize: 14, color: 'var(--fm-ink)', overflowWrap: 'anywhere' }}>
                    {item.value}
                  </strong>
                </div>
              ))}
            </div>
          </Card>
        ))}
      </div>
    );
  };

  return (
    <AppShell role="jobseeker" userName={user?.display_name || undefined}>
      {offersRes.loading ? (
        <OffersSkeletonContent />
      ) : offersRes.error ? (
        <div className="space-y-6" style={{ maxWidth: 1040 }}>
          <PageHeader
            title="Job Offers & Compensation"
            subtitle="Review full compensation breakdowns, equity terms, and compare offers side-by-side."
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
        <div className="space-y-6" style={{ maxWidth: 1040 }}>
          <PageHeader
            title="Job Offers & Compensation"
            subtitle="Review full compensation breakdowns, equity terms, and compare offers side-by-side."
            actions={
              activeOffers.length >= 2 ? (
                <Link href="/jobseeker/offers/compare" className="fm-btn fm-btn--ghost">
                  <Icon name="analytics" size={16} />
                  Compare Offers
                </Link>
              ) : undefined
            }
          />

          <Banner>
            <span>
              Platform offer summaries are indicative representations of terms agreed with founders. Formal employment
              agreements signed via document exchange remain legally authoritative.
            </span>
          </Banner>

          <Tabs
            value={tab}
            onValueChange={setTab}
            items={[
              {
                value: 'Active',
                label: `Active (${activeOffers.length})`,
                content: renderOfferList(activeOffers, 'Active'),
              },
              {
                value: 'Accepted',
                label: `Accepted (${acceptedOffers.length})`,
                content: renderOfferList(acceptedOffers, 'Accepted'),
              },
              {
                value: 'Declined & Expired',
                label: `Declined & Expired (${pastOffers.length})`,
                content: renderOfferList(pastOffers, 'Declined & Expired'),
              },
            ]}
          />
        </div>
      )}
    </AppShell>
  );
}

export default function OffersPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<AppShell role="jobseeker"><OffersSkeletonContent /></AppShell>}>
        <OffersContent />
      </Suspense>
    </ToastProvider>
  );
}
