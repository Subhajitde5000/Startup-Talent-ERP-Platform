'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api } from '@/lib/api/client';
import { InvestorDisclaimer } from '../investor-data';
import InvestorRequestsLoading, { RequestsSkeleton } from './loading';

// Tab -> the request statuses it shows (the API lists by status).
const TAB_STATUSES = {
  Sent: ['pending', 'withdrawn'],
  Accepted: ['accepted'],
  'Declined and expired': ['declined', 'expired'],
};

const TAB_OPTIONS = [
  { value: 'Sent', label: 'Sent' },
  { value: 'Accepted', label: 'Accepted' },
  { value: 'Declined and expired', label: 'Declined and expired' },
  { value: 'Received', label: 'Received' },
];

function statusBadgeVariant(status) {
  if (status === 'accepted') return 'green';
  if (status === 'declined' || status === 'expired') return 'warn';
  return 'neutral';
}

function formatShortDate(value) {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function RequestsContent() {
  const { toast } = useToast();
  const [requestsTab, setRequestsTab] = useState('Sent');
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [withdrawingId, setWithdrawingId] = useState('');

  const load = useCallback(async (tab) => {
    const statuses = TAB_STATUSES[tab];
    if (!statuses) return; // "Received" has no investor-side data.
    setLoading(true);
    setError('');
    try {
      const pages = await Promise.all(
        statuses.map((status) => api.engagement.listRequests({ status, limit: 50 }))
      );
      const merged = pages
        .flatMap((page) => page.items)
        .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
      setItems(merged);
    } catch (err) {
      setError(err?.message || 'Could not load your requests.');
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(requestsTab);
  }, [requestsTab, load]);

  const onWithdraw = async (req) => {
    setWithdrawingId(req.id);
    try {
      await api.engagement.withdrawRequest(req.id);
      toast({ title: 'Intro request withdrawn.', variant: 'success' });
      await load(requestsTab);
    } catch (err) {
      const msg = err?.message || 'Could not withdraw this request.';
      setError(msg);
      toast({ title: msg, variant: 'error' });
    } finally {
      setWithdrawingId('');
    }
  };

  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Deal flow', href: '/investor/dashboard' },
            { label: 'Intro requests' },
          ]}
          title="Intro requests"
          subtitle="First contact stays respectful, verified and founder-controlled."
          actions={
            <Link
              href="/investor/discover"
              className="fm-btn fm-btn--primary"
              style={{ color: '#fff' }}
            >
              <Icon name="search" size={16} />
              Discover startups
            </Link>
          }
        />

        <Tabs
          value={requestsTab}
          onValueChange={setRequestsTab}
          items={TAB_OPTIONS.map((opt) => ({
            value: opt.value,
            label: opt.label,
            content:
              opt.value !== requestsTab ? null : (
                <div key={requestsTab} style={{ animation: 'fmTabIn 150ms var(--fm-ease-out)' }}>
                  <style>{'@keyframes fmTabIn { from { opacity: 0; transform: translateY(4px); } to { opacity: 1; transform: none; } }'}</style>
                  {requestsTab === 'Received' && (
                    <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                      <div style={{ flex: '1.6 1 420px', minWidth: 0 }}>
                        <Card>
                          <EmptyState
                            icon="requests"
                            title="No inbound requests on your investor account"
                            description="Intro requests flow from investors to startups. Requests sent to you are managed on the startup side, so they don't appear in this inbox."
                            actionLabel="Discover startups"
                            actionHref="/investor/discover"
                          />
                        </Card>
                      </div>
                      <div style={{ flex: '1 1 280px', minWidth: 0 }}>
                        <Card variant="hero">
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                            <span className="fm-eyebrow" style={{ color: 'var(--fm-gold)' }}>
                              Respectful first contact
                            </span>
                            <h2
                              className="fm-display"
                              style={{ margin: 0, fontSize: 22, fontWeight: 700, color: 'var(--fm-cream)' }}
                            >
                              Founder-controlled intros
                            </h2>
                            <p style={{ margin: 0, fontSize: 13.5, opacity: 0.9, lineHeight: 1.55 }}>
                              Send a concise thesis note from any startup profile to request an introduction or data room access.
                            </p>
                            <div style={{ marginTop: 4 }}>
                              <Link href="/investor/discover" className="fm-btn fm-btn--light fm-btn--sm">
                                Browse Discover
                                <Icon name="next" size={16} />
                              </Link>
                            </div>
                          </div>
                        </Card>
                      </div>
                    </div>
                  )}

                  {TAB_STATUSES[requestsTab] && (
                    <>
                      {loading && <RequestsSkeleton />}

                      {!loading && error && (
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
                                  Could not load your requests
                                </h2>
                                <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                                  {error}
                                </p>
                              </div>
                            </div>
                            <Button variant="primary" onClick={() => load(requestsTab)}>
                              Retry
                            </Button>
                          </div>
                        </Card>
                      )}

                      {!loading && !error && (
                        <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                          {/* Main List Column */}
                          <div style={{ flex: '1.6 1 420px', minWidth: 0 }}>
                            <Card>
                              <div
                                style={{
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: 12,
                                  marginBottom: 14,
                                  flexWrap: 'wrap',
                                }}
                              >
                                <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                                  {requestsTab}
                                </h2>
                                {items.length > 0 && (
                                  <span className="fm-muted" style={{ fontSize: 13 }}>
                                    {items.length} {items.length === 1 ? 'request' : 'requests'}
                                  </span>
                                )}
                              </div>

                              {items.length === 0 ? (
                                <EmptyState
                                  icon="requests"
                                  title="No requests here yet"
                                  description="Requests you send to startups will appear here. Discover startups to start a conversation."
                                  actionLabel="Discover startups"
                                  actionHref="/investor/discover"
                                />
                              ) : (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                                  {items.map((req) => {
                                    const expiryLabel = formatShortDate(req.expires_on);
                                    return (
                                      <div
                                        key={req.id}
                                        style={{
                                          border: '1px solid var(--fm-border)',
                                          borderRadius: 'var(--fm-r-md)',
                                          padding: 16,
                                          display: 'flex',
                                          flexDirection: 'column',
                                          gap: 12,
                                        }}
                                      >
                                        <div
                                          style={{
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            alignItems: 'flex-start',
                                            gap: 12,
                                            flexWrap: 'wrap',
                                          }}
                                        >
                                          <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 0 }}>
                                            <Avatar name={req.startup_name || 'Startup'} size={40} />
                                            <div style={{ minWidth: 0 }}>
                                              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                                <span className="fm-display" style={{ fontSize: 16, fontWeight: 700 }}>
                                                  {req.startup_name || 'Unknown startup'}
                                                </span>
                                                <Badge variant={statusBadgeVariant(req.status)}>
                                                  {req.status}
                                                </Badge>
                                              </div>
                                              <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                                                Requesting:{' '}
                                                <span style={{ color: 'var(--fm-ink)', fontWeight: 500 }}>
                                                  {req.ask || 'Introduction'}
                                                </span>
                                              </p>
                                            </div>
                                          </div>

                                          <span className="fm-muted" style={{ fontSize: 12.5 }}>
                                            {expiryLabel ? `Expires ${expiryLabel}` : 'No expiry'}
                                          </span>
                                        </div>

                                        {req.message && (
                                          <blockquote
                                            style={{
                                              margin: 0,
                                              padding: '10px 14px',
                                              borderRadius: 'var(--fm-r-sm)',
                                              background: 'var(--fm-bg)',
                                              borderLeft: '3px solid var(--fm-green)',
                                              fontSize: 13.5,
                                              lineHeight: 1.55,
                                            }}
                                          >
                                            “{req.message}”
                                          </blockquote>
                                        )}

                                        {req.decline_reason && (
                                          <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-amber-ink)' }}>
                                            Declined: {req.decline_reason}
                                          </p>
                                        )}

                                        <div
                                          style={{
                                            display: 'flex',
                                            flexWrap: 'wrap',
                                            alignItems: 'center',
                                            gap: 8,
                                            paddingTop: 12,
                                            borderTop: '1px solid var(--fm-border)',
                                          }}
                                        >
                                          {req.status === 'pending' && (
                                            <Button
                                              variant="ghost"
                                              size="sm"
                                              loading={withdrawingId === req.id}
                                              onClick={() => onWithdraw(req)}
                                            >
                                              {withdrawingId === req.id ? 'Withdrawing…' : 'Withdraw'}
                                            </Button>
                                          )}
                                          {req.status === 'accepted' && (
                                            <Link
                                              href="/investor/messages"
                                              className="fm-btn fm-btn--primary fm-btn--sm"
                                              style={{ color: '#fff' }}
                                            >
                                              <Icon name="message" size={16} />
                                              Open conversation
                                            </Link>
                                          )}
                                          <Link
                                            href={`/investor/startups/${req.startup_slug || req.startup_org_id}`}
                                            className="fm-btn fm-btn--ghost fm-btn--sm"
                                            style={{ marginLeft: 'auto' }}
                                          >
                                            View profile
                                            <Icon name="openElsewhere" size={16} />
                                          </Link>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </Card>
                          </div>

                          {/* Right Column: Hero + Summary */}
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
                                  Outreach status
                                </span>
                                <h2
                                  className="fm-display"
                                  style={{ margin: 0, fontSize: 22, fontWeight: 700, color: 'var(--fm-cream)' }}
                                >
                                  {items.length > 0
                                    ? `${items.length} ${requestsTab.toLowerCase()} ${items.length === 1 ? 'request' : 'requests'}`
                                    : 'Ready to connect'}
                                </h2>
                                <p style={{ margin: 0, fontSize: 13.5, opacity: 0.9, lineHeight: 1.55 }}>
                                  Once a founder accepts an intro request, your direct conversation opens automatically in Messages.
                                </p>
                                <div style={{ marginTop: 4 }}>
                                  <Link href="/investor/discover" className="fm-btn fm-btn--light fm-btn--sm">
                                    Discover startups
                                    <Icon name="next" size={16} />
                                  </Link>
                                </div>
                              </div>
                            </Card>

                            <Card>
                              <h3 className="fm-display" style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 700 }}>
                                Accepted conversations
                              </h3>
                              <p className="fm-muted" style={{ margin: '0 0 12px', fontSize: 13, lineHeight: 1.55 }}>
                                Continue active founder threads or move promising conversations into your deal pipeline.
                              </p>
                              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                                <Link href="/investor/messages" className="fm-btn fm-btn--ghost fm-btn--sm">
                                  <Icon name="message" size={16} />
                                  Messages
                                </Link>
                                <Link href="/investor/pipeline" className="fm-btn fm-btn--ghost fm-btn--sm">
                                  <Icon name="pipeline" size={16} />
                                  Pipeline
                                </Link>
                              </div>
                            </Card>
                          </div>
                        </div>
                      )}
                    </>
                  )}
                </div>
              ),
          }))}
        />

        <InvestorDisclaimer
          onLearnMore={() => toast({ title: 'Platform disclaimer opened.', variant: 'info' })}
        />
      </div>
    </AppShell>
  );
}

export default function InvestorRequestsPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<InvestorRequestsLoading />}>
        <RequestsContent />
      </Suspense>
    </ToastProvider>
  );
}
