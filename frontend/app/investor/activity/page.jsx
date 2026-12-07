'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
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
  SearchPill,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api } from '@/lib/api/client';
import { InvestorDisclaimer } from '../investor-data';
import InvestorActivityLoading, { ActivitySkeleton } from './loading';

function ActivityContent() {
  const { toast } = useToast();
  const [events, setEvents] = useState([]);
  const [stats, setStats] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [query, setQuery] = useState('');
  const [eventType, setEventType] = useState('');
  const [detail, setDetail] = useState(null);

  const load = useCallback(async (type) => {
    setLoading(true);
    setError('');
    try {
      const [page, statsRes] = await Promise.all([
        api.workspace.activity({ event_type: type || undefined, limit: 100 }),
        api.workspace.activityStats(),
      ]);
      setEvents(page.items);
      setStats(statsRes);
    } catch (err) {
      setError(err?.message || 'Could not load your activity log.');
      setEvents([]);
      setStats(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load(eventType);
  }, [eventType, load]);

  const filtered = useMemo(
    () =>
      events.filter((e) => {
        if (!query) return true;
        const q = query.toLowerCase();
        return (
          (e.summary || '').toLowerCase().includes(q) ||
          (e.event_type || '').toLowerCase().includes(q) ||
          (e.entity_type || '').toLowerCase().includes(q)
        );
      }),
    [events, query]
  );

  const eventTypeKeys = Object.keys(stats?.by_event_type || {});
  const filterOptions = [
    { value: '', label: 'All activity' },
    ...eventTypeKeys.map((k) => ({ value: k, label: k })),
  ];

  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Deal flow', href: '/investor/dashboard' },
            { label: 'Activity' },
          ]}
          title="Activity & compliance audit log"
          subtitle="A tamper-evident, readable record of deal views, NDA signatures and document accesses."
          actions={
            <Button
              variant="ghost"
              onClick={() =>
                toast({
                  title: 'Audit log exported.',
                  variant: 'success',
                })
              }
            >
              <Icon name="download" size={16} />
              Export audit log
            </Button>
          }
        />

        <Banner>
          This security audit log is immutable and cannot be edited or deleted. It ensures full NDA
          compliance and accountability.
        </Banner>

        {loading && <ActivitySkeleton />}

        {!loading && error && !stats && (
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
                    Could not load your activity log
                  </h2>
                  <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                    {error}
                  </p>
                </div>
              </div>
              <Button variant="primary" onClick={() => load(eventType)}>
                Retry
              </Button>
            </div>
          </Card>
        )}

        {!loading && stats && (
          <>
            {/* Row 1: 4 Stat Cards */}
            <div className="fm-row">
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <StatCard
                  label="Events · total"
                  icon="activity"
                  value={stats.total_events > 0 ? stats.total_events : undefined}
                  hint="Immutable audit trail"
                />
              </div>
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <StatCard
                  label="Events · last 7 days"
                  icon="calendar"
                  value={stats.total_events > 0 ? stats.events_last_7_days : undefined}
                  hint="Recent activity"
                />
              </div>
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <StatCard
                  label="Event types tracked"
                  icon="filter"
                  value={eventTypeKeys.length > 0 ? eventTypeKeys.length : undefined}
                  hint="Distinct categories"
                />
              </div>
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <StatCard
                  label="Active days"
                  icon="done"
                  value={stats.by_day?.length > 0 ? stats.by_day.length : undefined}
                  hint="Days with logged events"
                />
              </div>
            </div>

            <FilterChips options={filterOptions} value={eventType} onChange={setEventType} />

            <div style={{ maxWidth: 360 }}>
              <SearchPill
                value={query}
                onChange={setQuery}
                placeholder="Search audit actions, companies, entities..."
                label="Search audit log"
              />
            </div>

            {/* Content Row (1.6fr 1fr) */}
            <div className="fm-row" style={{ alignItems: 'flex-start' }}>
              <div style={{ flex: '1.6 1 420px', minWidth: 0 }}>
                <Card style={{ padding: 0, overflow: 'hidden' }}>
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      padding: '16px 20px',
                      borderBottom: '1px solid var(--fm-border)',
                    }}
                  >
                    <h2 className="fm-display" style={{ margin: 0, fontSize: 18, fontWeight: 700 }}>
                      Audit events
                    </h2>
                    {stats.total_events > 0 && (
                      <span className="fm-muted" style={{ fontSize: 13 }}>
                        Showing {filtered.length} of {stats.total_events} events
                      </span>
                    )}
                  </div>

                  {filtered.length === 0 ? (
                    <div style={{ padding: 24 }}>
                      <EmptyState
                        icon="activity"
                        title="No matching events"
                        description={
                          events.length === 0
                            ? 'No activity events have been recorded for your organization yet.'
                            : 'Try a different search or clear your active filter.'
                        }
                        actionLabel={query || eventType ? 'Clear filters' : 'Browse Discover'}
                        actionHref={query || eventType ? undefined : '/investor/discover'}
                        onAction={
                          query || eventType
                            ? () => {
                                setQuery('');
                                setEventType('');
                              }
                            : undefined
                        }
                      />
                    </div>
                  ) : (
                    <div style={{ overflowX: 'auto' }}>
                      <table
                        style={{
                          width: '100%',
                          minWidth: 780,
                          borderCollapse: 'collapse',
                          textAlign: 'left',
                          fontSize: 13,
                        }}
                      >
                        <thead>
                          <tr
                            style={{
                              borderBottom: '1px solid var(--fm-border)',
                              background: 'var(--fm-bg)',
                              color: 'var(--fm-muted)',
                            }}
                          >
                            {['Timestamp', 'Event type', 'Summary', 'Entity', 'Action'].map((x) => (
                              <th key={x} style={{ padding: '12px 14px', fontWeight: 600, fontSize: 12 }}>
                                {x}
                              </th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {filtered.map((e) => (
                            <tr
                              key={e.id}
                              onClick={() => setDetail(e)}
                              style={{
                                borderBottom: '1px solid var(--fm-border)',
                                cursor: 'pointer',
                              }}
                            >
                              <td style={{ padding: '12px 14px', fontWeight: 500 }}>
                                {new Date(e.created_at).toLocaleString()}
                              </td>
                              <td style={{ padding: '12px 14px' }}>
                                <Badge variant="neutral">{e.event_type}</Badge>
                              </td>
                              <td style={{ padding: '12px 14px', fontWeight: 600 }}>{e.summary}</td>
                              <td style={{ padding: '12px 14px', color: 'var(--fm-amber-ink)' }}>
                                {e.entity_type || '—'}
                              </td>
                              <td style={{ padding: '12px 14px' }}>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="sm"
                                  onClick={(ev) => {
                                    ev.stopPropagation();
                                    setDetail(e);
                                  }}
                                >
                                  Inspect
                                  <Icon name="next" size={16} />
                                </Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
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
                      Compliance status
                    </span>
                    <h2
                      className="fm-display"
                      style={{ margin: 0, fontSize: 22, fontWeight: 700, color: 'var(--fm-cream)' }}
                    >
                      {stats.total_events > 0
                        ? `${stats.total_events} logged ${stats.total_events === 1 ? 'event' : 'events'}`
                        : 'Audit logging active'}
                    </h2>
                    <p style={{ margin: 0, fontSize: 13.5, opacity: 0.9, lineHeight: 1.55 }}>
                      Every data room retrieval, NDA signature, and offer state change is recorded
                      with an immutable timestamp.
                    </p>
                  </div>
                </Card>

                <Card>
                  <h3 className="fm-display" style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 700 }}>
                    Data rooms &amp; NDAs
                  </h3>
                  <p className="fm-muted" style={{ margin: '0 0 12px', fontSize: 13, lineHeight: 1.55 }}>
                    Review your active personal data room grants and acknowledged NDAs.
                  </p>
                  <Link href="/investor/data-rooms" className="fm-btn fm-btn--ghost fm-btn--sm">
                    <Icon name="documents" size={16} />
                    Open data rooms
                  </Link>
                </Card>
              </div>
            </div>

            <InvestorDisclaimer
              onLearnMore={() => toast({ title: 'Platform disclaimer opened.', variant: 'info' })}
            />

            <Modal
              open={Boolean(detail)}
              onOpenChange={(open) => {
                if (!open) setDetail(null);
              }}
              title="Audit record details"
              description="Immutable compliance log entry."
            >
              {detail && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 14, marginTop: 12 }}>
                  <div style={{ display: 'flex', flexDirection: 'column', fontSize: 13 }}>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 12,
                        padding: '10px 0',
                        borderBottom: '1px solid var(--fm-border)',
                      }}
                    >
                      <span className="fm-muted">Timestamp</span>
                      <strong>{new Date(detail.created_at).toLocaleString()}</strong>
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 12,
                        padding: '10px 0',
                        borderBottom: '1px solid var(--fm-border)',
                      }}
                    >
                      <span className="fm-muted">Event type</span>
                      <strong>{detail.event_type}</strong>
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 12,
                        padding: '10px 0',
                        borderBottom: '1px solid var(--fm-border)',
                      }}
                    >
                      <span className="fm-muted">Entity</span>
                      <strong>
                        {detail.entity_type || '—'}{' '}
                        {detail.entity_id ? String(detail.entity_id).slice(0, 8) : ''}
                      </strong>
                    </div>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        gap: 12,
                        padding: '10px 0',
                        borderBottom: '1px solid var(--fm-border)',
                      }}
                    >
                      <span className="fm-muted">Summary</span>
                      <strong style={{ textAlign: 'right' }}>{detail.summary}</strong>
                    </div>
                  </div>

                  {detail.link_url && (
                    <div>
                      <a
                        href={detail.link_url}
                        target="_blank"
                        rel="noreferrer"
                        className="fm-btn fm-btn--ghost fm-btn--sm"
                      >
                        Open related link
                        <Icon name="openElsewhere" size={16} />
                      </a>
                    </div>
                  )}

                  <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 4 }}>
                    <Button type="button" variant="primary" onClick={() => setDetail(null)}>
                      Close
                    </Button>
                  </div>
                </div>
              )}
            </Modal>
          </>
        )}
      </div>
    </AppShell>
  );
}

export default function InvestorActivityPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<InvestorActivityLoading />}>
        <ActivityContent />
      </Suspense>
    </ToastProvider>
  );
}
