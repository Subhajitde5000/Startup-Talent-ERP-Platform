'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Avatar,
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
import { api, ApiError } from '@/lib/api/client';
import { FieldError, fieldErrorsFrom } from '@/components/async-state';
import {
  MENTORSHIP_STATUS_LABEL,
  STAGE_LABEL,
  formatDate,
  formatInstant,
  formatMoney,
} from '@/lib/mentorship-labels';
import { MentorRequestsSkeleton } from './loading';

/**
 * Tabs map onto the API's status values.
 */
const TABS = [
  { key: 'Incoming', statuses: ['requested'] },
  { key: 'Active', statuses: ['active', 'paused'] },
  { key: 'Past', statuses: ['completed', 'declined', 'cancelled'] },
];

const CAN_RESPOND = ['requested'];

function statusBadgeVariant(status) {
  if (status === 'active' || status === 'completed') return 'green';
  if (status === 'requested' || status === 'paused') return 'warn';
  return 'neutral';
}

function MentorRequestsContent() {
  const { toast } = useToast();

  const [tab, setTab] = useState('Incoming');
  const [search, setSearch] = useState('');
  const [stageFilter, setStageFilter] = useState('All stages');
  const [sort, setSort] = useState('Newest');

  const [items, setItems] = useState([]);
  const [phase, setPhase] = useState('loading'); // loading|ready|error
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);

  const [selected, setSelected] = useState(null);
  const [modal, setModal] = useState(''); // '' | accept | decline | details | cancel
  const [note, setNote] = useState('');
  const [declineReason, setDeclineReason] = useState('');
  const [formErrs, setFormErrs] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      setPhase('loading');
      setLoadError('');
      try {
        const page = await api.mentorships.list({ side: 'mentor', limit: 50 });
        if (!alive) return;
        setItems(page.items);
        setPhase('ready');
      } catch (err) {
        if (!alive) return;
        setLoadError(
          err instanceof ApiError ? err.message : 'Could not load your requests.',
        );
        setPhase('error');
      }
    })();
    return () => {
      alive = false;
    };
  }, [reload]);

  const counts = useMemo(() => {
    const incoming = items.filter((m) => TABS[0].statuses.includes(m.status)).length;
    const active = items.filter((m) => TABS[1].statuses.includes(m.status)).length;
    const past = items.filter((m) => TABS[2].statuses.includes(m.status)).length;
    return { incoming, active, past };
  }, [items]);

  const activeTab = TABS.find((t) => t.key === tab) || TABS[0];

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    let list = items.filter((m) => activeTab.statuses.includes(m.status));
    if (term) {
      list = list.filter((m) =>
        `${m.startup.display_name} ${m.startup.sector || ''} ${m.goal || ''} ${(m.needs || []).join(' ')}`
          .toLowerCase()
          .includes(term),
      );
    }
    if (stageFilter !== 'All stages') {
      const wanted = Object.entries(STAGE_LABEL).find(([, label]) => label === stageFilter);
      if (wanted) list = list.filter((m) => m.startup.stage === wanted[0]);
    }
    const sorted = list.slice();
    if (sort === 'Newest') {
      sorted.sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    } else if (sort === 'Waiting longest') {
      sorted.sort((a, b) => new Date(a.created_at) - new Date(b.created_at));
    } else {
      sorted.sort((a, b) => a.startup.display_name.localeCompare(b.startup.display_name));
    }
    return sorted;
  }, [items, activeTab, search, stageFilter, sort]);

  const openModal = useCallback((kind, row) => {
    setSelected(row);
    setModal(kind);
    setNote('');
    setDeclineReason('');
    setFormErrs({});
    setFormError('');
  }, []);

  /** All three actions share one write path and one error mapping. */
  const runAction = async (fn, successMessage) => {
    setSaving(true);
    setFormErrs({});
    setFormError('');
    try {
      const updated = await fn();
      setItems((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
      setModal('');
      setSelected(null);
      toast({ title: successMessage, variant: 'success' });
    } catch (err) {
      const errs = fieldErrorsFrom(err);
      if (Object.keys(errs).length) setFormErrs(errs);
      else
        setFormError(
          err instanceof ApiError ? err.message : 'That action could not be completed.',
        );
    } finally {
      setSaving(false);
    }
  };

  const doAccept = () =>
    runAction(
      () => api.mentorships.accept(selected.id, { note: note.trim() || null }),
      'Request accepted. The mentorship is now active.',
    );

  const doDecline = () =>
    runAction(
      () =>
        api.mentorships.decline(selected.id, {
          note: note.trim() || null,
        }),
      'Request declined.',
    );

  const doCancel = () =>
    runAction(
      () => api.mentorships.cancel(selected.id, { note: note.trim() || null }),
      'Mentorship cancelled.',
    );

  const renderCard = (m) => {
    const s = m.startup;
    const fee = formatMoney(m.fee_amount, m.currency);
    const needs = m.needs || [];
    return (
      <Card key={m.id} style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12 }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, minWidth: 0 }}>
              <Avatar name={s.display_name || 'Startup'} size={44} />
              <div style={{ minWidth: 0 }}>
                <h2 style={{ margin: 0, fontWeight: 700, fontSize: 16, color: 'var(--fm-ink)' }}>
                  {s.display_name}
                </h2>
                <p className="fm-muted" style={{ margin: '3px 0 0', fontSize: 12 }}>
                  {s.stage ? STAGE_LABEL[s.stage] || s.stage : 'Stage not set'}
                  {s.sector ? ` · ${s.sector}` : ''}
                  {s.city ? ` · ${s.city}` : ''}
                </p>
              </div>
            </div>
            <Badge variant="warn">{formatDate(m.created_at) || '—'}</Badge>
          </div>

          <div
            style={{
              marginTop: 12,
              padding: 12,
              borderRadius: 'var(--fm-r-sm)',
              background: 'var(--fm-bg)',
            }}
          >
            <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: 'var(--fm-ink)' }}>
              “{m.goal || 'No goal was provided.'}”
            </p>
            {needs.length > 0 && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 8 }}>
                {needs.map((n) => (
                  <Badge key={n} variant="neutral">{n}</Badge>
                ))}
              </div>
            )}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 12, fontSize: 12 }}>
            <span className="fm-muted">
              {[m.cadence, fee ? `${fee} per session` : null].filter(Boolean).join(' · ') ||
                'Terms not specified'}
            </span>
            <Badge variant={statusBadgeVariant(m.status)}>
              {MENTORSHIP_STATUS_LABEL[m.status] || m.status}
            </Badge>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8, borderTop: '1px solid var(--fm-border)', paddingTop: 12 }}>
          <Button variant="sm" onClick={() => openModal('details', m)}>
            View details
          </Button>
          {CAN_RESPOND.includes(m.status) ? (
            <>
              <Button
                variant="sm"
                onClick={() => openModal('decline', m)}
                style={{ color: 'var(--fm-amber-ink)', borderColor: 'var(--fm-amber-border)' }}
              >
                Decline
              </Button>
              <Button
                variant="primary"
                onClick={() => openModal('accept', m)}
                style={{ minHeight: 36, padding: '0 14px', fontSize: 12 }}
              >
                Accept
              </Button>
            </>
          ) : (
            <Link
              href={`/mentor/startups/${m.id}`}
              className="fm-btn fm-btn--primary"
              style={{ minHeight: 36, padding: '0 14px', fontSize: 12 }}
            >
              <span>Open mentorship</span>
              <Icon name="next" size={14} />
            </Link>
          )}
        </div>
      </Card>
    );
  };

  const hasFilters = Boolean(search.trim() || stageFilter !== 'All stages');

  return (
    <AppShell role="mentor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Mentor workspace', href: '/mentor/dashboard' },
            { label: 'Requests' },
          ]}
          title="Startup requests"
          subtitle="Review incoming mentorship requests and invitations."
          actions={
            <Link href="/mentor/discover" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
              <Icon name="search" size={16} />
              <span>Discover startups</span>
            </Link>
          }
        />

        {phase === 'loading' && <MentorRequestsSkeleton />}

        {phase === 'error' && (
          <Card variant="warn">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Icon name="warning" size={18} />
                <span>{loadError}</span>
              </div>
              <Button variant="sm" onClick={() => setReload((n) => n + 1)}>
                Retry
              </Button>
            </div>
          </Card>
        )}

        {phase === 'ready' && (
          <>
            {/* KPI Stat Row */}
            <div className="fm-row">
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <StatCard
                  label="Incoming requests"
                  icon="requests"
                  value={counts.incoming}
                  hint={counts.incoming ? 'Awaiting your decision' : 'No pending requests'}
                />
              </div>
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <StatCard
                  label="Active mentorships"
                  icon="team"
                  value={counts.active}
                  actionLabel="View startups"
                  actionHref="/mentor/startups"
                />
              </div>
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <StatCard
                  label="Past decisions"
                  icon="deliverables"
                  value={counts.past}
                  hint="Completed, declined, or cancelled"
                />
              </div>
            </div>

            {/* Filter & Search Bar */}
            <Card>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <FilterChips
                  value={tab}
                  onChange={setTab}
                  options={TABS.map((t) => ({ value: t.key, label: t.key }))}
                />

                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, flex: '1 1 320px', justifyContent: 'flex-end' }}>
                  <div style={{ minWidth: 200, flex: '1 1 200px', maxWidth: 320 }}>
                    <SearchPill
                      value={search}
                      onChange={setSearch}
                      placeholder="Search startups, stage or need"
                    />
                  </div>
                  <select
                    aria-label="Filter by stage"
                    value={stageFilter}
                    onChange={(e) => setStageFilter(e.target.value)}
                    style={{
                      minHeight: 40,
                      padding: '0 12px',
                      borderRadius: 'var(--fm-r-sm)',
                      border: '1px solid var(--fm-border)',
                      background: 'var(--fm-surface)',
                      fontSize: 13,
                    }}
                  >
                    <option>All stages</option>
                    {Object.values(STAGE_LABEL).map((x) => (
                      <option key={x}>{x}</option>
                    ))}
                  </select>
                  <select
                    aria-label="Sort requests"
                    value={sort}
                    onChange={(e) => setSort(e.target.value)}
                    style={{
                      minHeight: 40,
                      padding: '0 12px',
                      borderRadius: 'var(--fm-r-sm)',
                      border: '1px solid var(--fm-border)',
                      background: 'var(--fm-surface)',
                      fontSize: 13,
                    }}
                  >
                    <option>Newest</option>
                    <option>Waiting longest</option>
                    <option>Startup name</option>
                  </select>
                </div>
              </div>
            </Card>

            {/* Main Content Row (1.5 : 1) */}
            <div className="fm-row">
              <div style={{ flex: '1.5 1 420px', minWidth: 0 }}>
                {filtered.length === 0 ? (
                  <Card variant="lg">
                    <EmptyState
                      icon={hasFilters ? 'search' : 'requests'}
                      title={
                        hasFilters
                          ? 'No requests match these filters'
                          : tab === 'Incoming'
                            ? 'No incoming requests'
                            : tab === 'Active'
                              ? 'No active mentorships'
                              : 'Nothing in your past requests'
                      }
                      description={
                        hasFilters
                          ? 'Clear the search or stage filter to see everything.'
                          : tab === 'Incoming'
                            ? 'Startups that request you will appear here for a decision.'
                            : tab === 'Active'
                              ? 'Accepted mentorships appear here until they end.'
                              : 'Declined, cancelled and completed mentorships are kept here.'
                      }
                      action={
                        hasFilters ? (
                          <Button
                            variant="ghost"
                            onClick={() => {
                              setSearch('');
                              setStageFilter('All stages');
                            }}
                          >
                            Clear filters
                          </Button>
                        ) : (
                          <Link href="/mentor/discover" className="fm-btn fm-btn--primary" style={{ color: '#fff' }}>
                            <Icon name="search" size={16} />
                            <span>Discover startups</span>
                          </Link>
                        )
                      }
                    />
                  </Card>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16 }}>
                    {filtered.map(renderCard)}
                  </div>
                )}
              </div>

              {/* Right Sidebar */}
              <aside style={{ flex: '1 1 260px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                <Card variant="hero">
                  <span className="fm-eyebrow" style={{ color: 'var(--fm-gold)' }}>
                    Decision queue
                  </span>
                  <div className="fm-display" style={{ fontSize: 40, fontWeight: 800, color: 'var(--fm-cream)', marginTop: 8, letterSpacing: '-0.03em' }}>
                    {counts.incoming}
                  </div>
                  <p style={{ margin: '6px 0 0', fontSize: 13, color: 'rgba(246, 241, 231, 0.82)', lineHeight: 1.5 }}>
                    {counts.incoming > 0
                      ? 'Incoming startup request(s) waiting for your acceptance or decline.'
                      : 'You are caught up on incoming mentorship requests.'}
                  </p>
                  <div style={{ marginTop: 14 }}>
                    <Link href="/mentor/discover" className="fm-btn fm-btn--light" style={{ color: 'var(--fm-green-deep)' }}>
                      <Icon name="search" size={16} />
                      <span>Browse startups</span>
                    </Link>
                  </div>
                </Card>

                <Card>
                  <h2 className="fm-section-title" style={{ fontSize: 16 }}>Review notes</h2>
                  <p className="fm-muted" style={{ fontSize: 13, margin: '8px 0 0', lineHeight: 1.5 }}>
                    Inspect each startup&apos;s goal, cadence, and fee terms before accepting. Declining lets you leave a respectful note explaining capacity or stage fit.
                  </p>
                </Card>
              </aside>
            </div>
          </>
        )}

        {/* Request Details / Accept / Decline / Cancel Modal */}
        <Modal
          open={Boolean(modal && selected)}
          onOpenChange={(open) => {
            if (!open) setModal('');
          }}
          title={
            !selected
              ? ''
              : modal === 'accept'
                ? 'Accept mentorship request'
                : modal === 'decline'
                  ? 'Decline request'
                  : modal === 'cancel'
                    ? 'Cancel mentorship'
                    : selected.startup.display_name
          }
          footer={
            modal !== 'details' && selected ? (
              <>
                <Button variant="ghost" onClick={() => setModal('')}>
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  loading={saving}
                  disabled={saving || (modal === 'decline' && !declineReason)}
                  onClick={() => {
                    if (modal === 'accept') doAccept();
                    else if (modal === 'decline') doDecline();
                    else doCancel();
                  }}
                >
                  {saving
                    ? 'Saving…'
                    : modal === 'accept'
                      ? 'Accept request'
                      : modal === 'decline'
                        ? 'Decline request'
                        : 'Cancel mentorship'}
                </Button>
              </>
            ) : undefined
          }
        >
          {selected && modal === 'details' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13 }}>
              <div><strong>Goal:</strong> {selected.goal || 'Not provided'}</div>
              <div><strong>Needs:</strong> {(selected.needs || []).join(', ') || 'None listed'}</div>
              <div><strong>Cadence:</strong> {selected.cadence || 'Not set'}</div>
              <div><strong>Fee:</strong> {formatMoney(selected.fee_amount, selected.currency) || 'No fee set'}</div>
              <div>
                <strong>Equity:</strong>{' '}
                {selected.equity_pct !== null && selected.equity_pct !== undefined
                  ? `${selected.equity_pct}%`
                  : 'None'}
              </div>
              <div>
                <strong>Stage:</strong>{' '}
                {selected.startup.stage
                  ? STAGE_LABEL[selected.startup.stage] || selected.startup.stage
                  : 'Not set'}
              </div>
              <div><strong>Requested:</strong> {formatInstant(selected.created_at)}</div>
              {selected.terms && (
                <div style={{ padding: 12, borderRadius: 'var(--fm-r-sm)', background: 'var(--fm-bg)', fontSize: 12 }}>
                  {selected.terms}
                </div>
              )}
            </div>
          )}

          {selected && modal === 'decline' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                <span>Reason (required)</span>
                <select
                  value={declineReason}
                  onChange={(e) => setDeclineReason(e.target.value)}
                  style={{
                    minHeight: 44,
                    padding: '0 12px',
                    borderRadius: 'var(--fm-r-sm)',
                    border: '1px solid var(--fm-border)',
                    background: 'var(--fm-surface)',
                    fontSize: 13,
                  }}
                >
                  <option value="">Choose a reason</option>
                  {[
                    'Not my expertise',
                    'At capacity',
                    'Stage mismatch',
                    'Terms',
                    'Other',
                  ].map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
              </label>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                <span>Note</span>
                <textarea
                  rows={3}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Add a helpful, respectful note"
                  style={{
                    padding: 12,
                    borderRadius: 'var(--fm-r-sm)',
                    border: '1px solid var(--fm-border)',
                    background: 'var(--fm-surface)',
                    fontSize: 13,
                  }}
                />
              </label>
            </div>
          )}

          {selected && modal === 'accept' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <p className="fm-muted" style={{ margin: 0, fontSize: 13 }}>
                Accept {selected.startup.display_name}’s request to create a mentorship workspace?
              </p>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                <span>Welcome message (optional)</span>
                <textarea
                  rows={3}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Share a short welcome and next step"
                  style={{
                    padding: 12,
                    borderRadius: 'var(--fm-r-sm)',
                    border: '1px solid var(--fm-border)',
                    background: 'var(--fm-surface)',
                    fontSize: 13,
                  }}
                />
              </label>
              <Banner>
                Review any equity or advisory terms with a lawyer. The platform does not provide legal advice.
              </Banner>
            </div>
          )}

          {selected && modal === 'cancel' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <p className="fm-muted" style={{ margin: 0, fontSize: 13 }}>
                Cancel this mentorship with {selected.startup.display_name}? Sessions already booked are not cancelled automatically.
              </p>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                <span>Note (optional)</span>
                <textarea
                  rows={3}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  style={{
                    padding: 12,
                    borderRadius: 'var(--fm-r-sm)',
                    border: '1px solid var(--fm-border)',
                    background: 'var(--fm-surface)',
                    fontSize: 13,
                  }}
                />
              </label>
            </div>
          )}

          {modal !== 'details' && formError && (
            <div style={{ marginTop: 10 }}>
              <FieldError>{formError}</FieldError>
            </div>
          )}
        </Modal>
      </div>
    </AppShell>
  );
}

export default function MentorRequestsPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<MentorRequestsSkeleton />}>
        <MentorRequestsContent />
      </Suspense>
    </ToastProvider>
  );
}
