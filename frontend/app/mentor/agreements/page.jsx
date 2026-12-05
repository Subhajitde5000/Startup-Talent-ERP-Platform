'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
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
  SkeletonTable,
  SkeletonText,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, ApiError } from '@/lib/api/client';
import { formatDate } from '@/lib/mentorship-labels';
import {
  AGREEMENT_TYPE_LABEL,
  AgreementTermsDialog,
  SignAgreementDialog,
  agreementEquityText,
  agreementStatusLabel,
  agreementTermsText,
} from '@/components/agreement-ui';
import { MentorAgreementsSkeleton } from './loading';

const PAGE_SIZE = 20;

// Each tab is one server-side filter of GET /mentor/agreements.
const TABS = {
  Active: { status: 'signed' },
  'Awaiting you': { awaiting_me: true },
  'Proposed by you': { proposed_by_me: true },
  Ended: { status: 'terminated' },
  All: {},
};

function agreementBadgeVariant(a) {
  if (a.status === 'signed') return 'green';
  if (a.can_sign || a.status === 'pending_signature' || a.status === 'draft') return 'warn';
  return 'neutral';
}

function MentorAgreementsContent() {
  const router = useRouter();
  const { toast } = useToast();
  const [agreementTab, setAgreementTab] = useState('Active');
  const [offset, setOffset] = useState(0);
  const [page, setPage] = useState(null);
  const [error, setError] = useState('');
  const [revision, setRevision] = useState(0);
  const [modal, setModal] = useState('');
  const [selected, setSelected] = useState(null);
  const [engagements, setEngagements] = useState(null);
  const [engagementError, setEngagementError] = useState('');

  const notify = (x) => {
    toast({ title: x, variant: 'success' });
  };

  useEffect(() => {
    const controller = new AbortController();
    setPage(null);
    setError('');
    api.agreements
      .mine({ ...TABS[agreementTab], limit: PAGE_SIZE, offset }, controller.signal)
      .then((r) => {
        if (!controller.signal.aborted) setPage(r);
      })
      .catch((e) => {
        if (!controller.signal.aborted) {
          setError(e instanceof ApiError ? e.message : 'Could not load agreements.');
        }
      });
    return () => controller.abort();
  }, [agreementTab, offset, revision]);

  // Agreements can be drafted only for an active or paused engagement.
  const openNew = async () => {
    setModal('new');
    setEngagements(null);
    setEngagementError('');
    try {
      const [active, paused] = await Promise.all([
        api.mentorships.list({ side: 'mentor', status: 'active', limit: 50 }),
        api.mentorships.list({ side: 'mentor', status: 'paused', limit: 50 }),
      ]);
      setEngagements([...active.items, ...paused.items]);
    } catch (e) {
      setEngagementError(e instanceof ApiError ? e.message : 'Could not load your mentorships.');
    }
  };

  const items = page?.items || [];

  return (
    <AppShell role="mentor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Mentor workspace', href: '/mentor/dashboard' },
            { label: 'Agreements' },
          ]}
          title="Agreements"
          subtitle="Review the written terms for each mentorship."
          actions={
            <Button variant="dark" onClick={openNew}>
              <Icon name="add" size={16} />
              <span>New agreement</span>
            </Button>
          }
        />

        {/* Tabs */}
        <Card>
          <FilterChips
            value={agreementTab}
            onChange={(next) => {
              setAgreementTab(next);
              setOffset(0);
            }}
            options={Object.keys(TABS).map((x) => ({ value: x, label: x }))}
          />
        </Card>

        {/* Agreements List / Table */}
        <Card variant="lg">
          <h2 className="fm-section-title" style={{ marginBottom: 14 }}>
            {agreementTab} agreements
          </h2>

          {error ? (
            <Card variant="warn">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Icon name="warning" size={18} />
                  <span>{error}</span>
                </div>
                <Button variant="sm" onClick={() => setRevision((n) => n + 1)}>
                  Retry
                </Button>
              </div>
            </Card>
          ) : !page ? (
            <SkeletonTable rows={4} />
          ) : items.length === 0 ? (
            <EmptyState
              icon="policies"
              title="No agreements here"
              description={
                agreementTab === 'Awaiting you'
                  ? 'Nothing is waiting for your signature.'
                  : 'Agreements you draft, send or sign with your startups appear here.'
              }
              action={
                <Button variant="primary" onClick={openNew}>
                  <Icon name="add" size={16} />
                  <span>New agreement</span>
                </Button>
              }
            />
          ) : (
            <>
              <div style={{ overflowX: 'auto' }}>
                <table style={{ width: '100%', minWidth: 780, borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                  <thead>
                    <tr style={{ borderBottom: '1px solid var(--fm-border)', color: 'var(--fm-muted)', fontSize: 12 }}>
                      <th style={{ padding: '10px 8px', fontWeight: 600 }}>Startup</th>
                      <th style={{ padding: '10px 8px', fontWeight: 600 }}>Agreement type</th>
                      <th style={{ padding: '10px 8px', fontWeight: 600 }}>Key terms</th>
                      <th style={{ padding: '10px 8px', fontWeight: 600 }}>Equity / advisory</th>
                      <th style={{ padding: '10px 8px', fontWeight: 600 }}>Start date</th>
                      <th style={{ padding: '10px 8px', fontWeight: 600 }}>Status</th>
                      <th style={{ padding: '10px 8px', fontWeight: 600 }}>Last updated</th>
                      <th style={{ padding: '10px 8px', fontWeight: 600, textAlign: 'right' }}>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((a) => (
                      <tr key={a.id} style={{ borderBottom: '1px solid var(--fm-border)' }}>
                        <td style={{ padding: '14px 8px', fontWeight: 700 }}>{a.party?.startup_name || 'Startup'}</td>
                        <td style={{ padding: '14px 8px' }} className="fm-muted">
                          {AGREEMENT_TYPE_LABEL[a.agreement_type] || a.agreement_type}
                        </td>
                        <td style={{ padding: '14px 8px' }}>{agreementTermsText(a)}</td>
                        <td style={{ padding: '14px 8px' }} className="fm-muted">{agreementEquityText(a)}</td>
                        <td style={{ padding: '14px 8px' }} className="fm-muted">
                          {a.starts_on ? formatDate(a.starts_on) : '—'}
                        </td>
                        <td style={{ padding: '14px 8px' }}>
                          <Badge variant={agreementBadgeVariant(a)}>
                            {agreementStatusLabel(a)}
                          </Badge>
                        </td>
                        <td style={{ padding: '14px 8px' }} className="fm-muted">
                          {formatDate(a.updated_at)}
                        </td>
                        <td style={{ padding: '14px 8px', textAlign: 'right' }}>
                          <div style={{ display: 'inline-flex', alignItems: 'center', gap: 10 }}>
                            <Link href={`/mentor/agreements/${a.id}`} className="fm-link">
                              Open
                            </Link>
                            {a.can_sign && (
                              <Button
                                variant="sm"
                                onClick={() => {
                                  setSelected(a);
                                  setModal('sign');
                                }}
                              >
                                Review &amp; sign
                              </Button>
                            )}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {page.total > PAGE_SIZE && (
                <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginTop: 14, fontSize: 12 }} className="fm-muted">
                  <Button
                    variant="sm"
                    disabled={offset === 0}
                    onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                  >
                    Previous
                  </Button>
                  <span>
                    {offset + 1}–{offset + items.length} of {page.total}
                  </span>
                  <Button
                    variant="sm"
                    disabled={offset + items.length >= page.total}
                    onClick={() => setOffset(offset + PAGE_SIZE)}
                  >
                    Next
                  </Button>
                </div>
              )}
            </>
          )}
        </Card>

        <Banner>
          The platform records agreement terms and payment activity; it does not provide tax, legal or accounting advice. Confirm obligations with a qualified professional.
        </Banner>

        {modal === 'new' &&
          (engagements && engagements.length > 0 ? (
            <AgreementTermsDialog
              title="New agreement"
              mentorships={engagements}
              onClose={() => setModal('')}
              onDone={(a, msg) => {
                setModal('');
                notify(msg);
                router.push(`/mentor/agreements/${a.id}`);
              }}
            />
          ) : (
            <Modal
              open
              onOpenChange={(open) => {
                if (!open) setModal('');
              }}
              title="New agreement"
              footer={
                <Button variant="ghost" onClick={() => setModal('')}>
                  Close
                </Button>
              }
            >
              {engagementError ? (
                <Card variant="warn">
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, fontSize: 13 }}>
                    <span>{engagementError}</span>
                    <Button variant="sm" onClick={openNew}>Retry</Button>
                  </div>
                </Card>
              ) : !engagements ? (
                <SkeletonText lines={3} />
              ) : (
                <EmptyState
                  icon="team"
                  title="No active mentorships"
                  description="Agreements can be drafted once a mentorship is active or paused."
                />
              )}
            </Modal>
          ))}

        {modal === 'sign' && selected && (
          <SignAgreementDialog
            agreement={selected}
            onClose={() => setModal('')}
            onDone={(_, msg) => {
              setModal('');
              notify(msg);
              setRevision((n) => n + 1);
            }}
          />
        )}
      </div>
    </AppShell>
  );
}

export default function MentorAgreementsPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<MentorAgreementsSkeleton />}>
        <MentorAgreementsContent />
      </Suspense>
    </ToastProvider>
  );
}
