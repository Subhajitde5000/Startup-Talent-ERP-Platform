'use client';

import { Suspense, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { useAuth } from '@/lib/auth-context';
import { api, ApiError } from '@/lib/api/client';
import { InvestorDisclaimer } from '../investor-data';
import InvestorShortlistLoading, { ShortlistSkeleton } from './loading';

const STAGE_LABELS = {
  idea: 'Idea',
  prototype: 'Prototype',
  early_revenue: 'Early revenue',
  growth: 'Growth',
  mature: 'Mature',
};

const STATUS_LABELS = {
  new: 'New',
  reviewing: 'Reviewing',
  follow_up: 'Follow up',
  waiting_for_startup: 'Waiting for startup',
};

function statusLabel(status) {
  return STATUS_LABELS[status] || status;
}

function stageLabel(stage) {
  return STAGE_LABELS[stage] || stage;
}

function statusBadgeVariant(status) {
  if (status === 'reviewing') return 'green';
  if (status === 'follow_up' || status === 'waiting_for_startup') return 'warn';
  return 'neutral';
}

function formatShortDate(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function ShortlistContent() {
  const { user } = useAuth();
  const { toast } = useToast();
  const [phase, setPhase] = useState('loading'); // loading | ready | error
  const [entries, setEntries] = useState([]);
  const [notes, setNotes] = useState({});
  const [filter, setFilter] = useState('all');
  const [error, setError] = useState('');
  const [movingId, setMovingId] = useState(null);
  const [savingNoteId, setSavingNoteId] = useState(null);
  const [removingId, setRemovingId] = useState(null);

  const filteredEntries =
    filter === 'all' ? entries : entries.filter((e) => e.status === filter);

  const load = async () => {
    setPhase('loading');
    setError('');
    try {
      const list = await api.investorShortlist.list();
      setEntries(list);
      const initialNotes = {};
      list.forEach((e) => {
        initialNotes[e.id] = e.note || '';
      });
      setNotes(initialNotes);
      setPhase('ready');
    } catch (err) {
      setPhase('error');
      setError(err instanceof ApiError ? err.message : 'Could not load your shortlist.');
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const countByStatus = (status) => entries.filter((e) => e.status === status).length;

  const filterOptions = [
    { value: 'all', label: 'All', count: entries.length },
    { value: 'new', label: 'New', count: countByStatus('new') },
    { value: 'reviewing', label: 'Reviewing', count: countByStatus('reviewing') },
    { value: 'follow_up', label: 'Follow up', count: countByStatus('follow_up') },
    {
      value: 'waiting_for_startup',
      label: 'Waiting for startup',
      count: countByStatus('waiting_for_startup'),
    },
  ];

  const featuredEntry = entries[0] || null;

  const handleSaveNote = async (entry) => {
    setSavingNoteId(entry.id);
    try {
      await api.investorShortlist.update(entry.id, { note: notes[entry.id] || null });
      toast({ title: 'Private note saved.', variant: 'success' });
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not save note.',
        variant: 'error',
      });
    } finally {
      setSavingNoteId(null);
    }
  };

  const handleStatusChange = async (entry, nextStatus) => {
    try {
      const updated = await api.investorShortlist.update(entry.id, { status: nextStatus });
      setEntries((prev) => prev.map((x) => (x.id === entry.id ? updated : x)));
      toast({ title: `Status set to ${statusLabel(nextStatus)}.`, variant: 'success' });
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not update status.',
        variant: 'error',
      });
    }
  };

  const handleMoveToPipeline = async (entry) => {
    if (movingId) return;
    setMovingId(entry.id);
    try {
      await api.investorDeals.create({
        startup_org_id: entry.startup_org_id,
        stage: 'interested',
      });
      setEntries((prev) => prev.filter((x) => x.id !== entry.id));
      toast({
        title: `Moved ${entry.startup_name} into the pipeline (Interested).`,
        variant: 'success',
      });
    } catch (err) {
      if (err instanceof ApiError && err.status === 409) {
        setEntries((prev) => prev.filter((x) => x.id !== entry.id));
        try {
          await api.investorShortlist.remove(entry.id);
        } catch {
          // Deal already exists; a later reload will reconcile the shortlist.
        }
        toast({ title: `${entry.startup_name} is already in the pipeline.`, variant: 'info' });
      } else {
        toast({
          title: err instanceof ApiError ? err.message : 'Could not move to pipeline.',
          variant: 'error',
        });
      }
    } finally {
      setMovingId(null);
    }
  };

  const handleRemove = async (entry) => {
    setRemovingId(entry.id);
    try {
      await api.investorShortlist.remove(entry.id);
      toast({ title: 'Removed from shortlist.', variant: 'success' });
      load();
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not remove.',
        variant: 'error',
      });
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Deal flow', href: '/investor/dashboard' },
            { label: 'Shortlist' },
          ]}
          title="Shortlist"
          subtitle="Keep promising startups organized before moving them into your pipeline."
          actions={
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Link href="/investor/pipeline" className="fm-btn fm-btn--ghost">
                <Icon name="pipeline" size={16} />
                Pipeline
              </Link>
              <Link
                href="/investor/discover"
                className="fm-btn fm-btn--primary"
                style={{ color: '#fff' }}
              >
                <Icon name="search" size={16} />
                Discover startups
              </Link>
            </div>
          }
        />

        {phase === 'loading' && <ShortlistSkeleton />}

        {phase === 'error' && (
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
                    Could not load your shortlist
                  </h2>
                  <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                    {error}
                  </p>
                </div>
              </div>
              <Button variant="primary" onClick={load}>
                Retry
              </Button>
            </div>
          </Card>
        )}

        {phase === 'ready' && (
          <>
            {/* Row 1: 3 Stat Cards */}
            <div className="fm-row">
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <StatCard
                  label="Shortlisted startups"
                  icon="shortlist"
                  value={entries.length > 0 ? entries.length : undefined}
                  hint={entries.length > 0 ? 'Saved for evaluation' : undefined}
                  actionLabel={entries.length === 0 ? 'Discover startups' : undefined}
                  actionHref={entries.length === 0 ? '/investor/discover' : undefined}
                />
              </div>
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <StatCard
                  label="Reviewing"
                  icon="search"
                  value={entries.length > 0 ? countByStatus('reviewing') : undefined}
                  hint={entries.length > 0 ? 'In active review' : 'Mark status as reviewing'}
                />
              </div>
              <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                <StatCard
                  label="Follow up"
                  icon="calendar"
                  value={entries.length > 0 ? countByStatus('follow_up') : undefined}
                  hint={entries.length > 0 ? 'Pending next step' : 'Track founder follow-ups'}
                />
              </div>
            </div>

            {/* Filter Chips */}
            <FilterChips options={filterOptions} value={filter} onChange={setFilter} />

            {/* Row 2: Content Row (1.6fr 1fr) */}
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
                      Saved startups
                    </h2>
                    <span className="fm-muted" style={{ fontSize: 13 }}>
                      {filteredEntries.length} shown
                    </span>
                  </div>

                  {filteredEntries.length === 0 ? (
                    <EmptyState
                      icon="shortlist"
                      title={
                        entries.length === 0
                          ? 'Your shortlist is empty'
                          : 'No startups match this filter'
                      }
                      description={
                        entries.length === 0
                          ? 'Bookmark promising startups from Discover to evaluate and organize them here.'
                          : 'Switch back to All to view every startup in your shortlist.'
                      }
                      actionLabel={entries.length === 0 ? 'Discover startups' : 'Show all'}
                      actionHref={entries.length === 0 ? '/investor/discover' : undefined}
                      onAction={entries.length === 0 ? undefined : () => setFilter('all')}
                    />
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                      {filteredEntries.map((e) => (
                        <div
                          key={e.id}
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
                              <Avatar name={e.startup_name || 'Startup'} size={40} />
                              <div style={{ minWidth: 0 }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                  <span className="fm-display" style={{ fontSize: 16, fontWeight: 700 }}>
                                    {e.startup_name}
                                  </span>
                                  <Badge variant={statusBadgeVariant(e.status)}>
                                    {statusLabel(e.status)}
                                  </Badge>
                                </div>
                                <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                                  {stageLabel(e.startup_stage)} · {e.startup_sector || 'Sector not shared'} · Readiness{' '}
                                  {e.startup_readiness_score != null ? e.startup_readiness_score : '—'}
                                </p>
                                <p className="fm-muted" style={{ margin: '2px 0 0', fontSize: 12 }}>
                                  Saved {formatShortDate(e.created_at)} · Updated {formatShortDate(e.updated_at)}
                                </p>
                              </div>
                            </div>

                            <Link
                              href={`/investor/startups/${e.startup_slug}`}
                              className="fm-btn fm-btn--ghost fm-btn--sm"
                            >
                              View profile
                              <Icon name="openElsewhere" size={14} />
                            </Link>
                          </div>

                          <div>
                            <label
                              htmlFor={`notes-${e.id}`}
                              style={{ display: 'block', fontSize: 12, fontWeight: 600, marginBottom: 6 }}
                            >
                              Private notes
                            </label>
                            <textarea
                              id={`notes-${e.id}`}
                              className="fm-textarea"
                              value={notes[e.id] || ''}
                              onChange={(ev) => setNotes({ ...notes, [e.id]: ev.target.value })}
                              placeholder="Private notes for your internal team..."
                              rows={2}
                            />
                            <div style={{ marginTop: 8 }}>
                              <Button
                                variant="ghost"
                                size="sm"
                                loading={savingNoteId === e.id}
                                onClick={() => handleSaveNote(e)}
                              >
                                {savingNoteId === e.id ? 'Saving…' : 'Save note'}
                              </Button>
                            </div>
                          </div>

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
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <label htmlFor={`status-sel-${e.id}`} className="fm-muted" style={{ fontSize: 12 }}>
                                Status
                              </label>
                              <select
                                id={`status-sel-${e.id}`}
                                className="fm-select"
                                value={e.status}
                                onChange={(ev) => handleStatusChange(e, ev.target.value)}
                                style={{ minHeight: 36, fontSize: 13 }}
                              >
                                {Object.entries(STATUS_LABELS).map(([k, v]) => (
                                  <option key={k} value={k}>
                                    {v}
                                  </option>
                                ))}
                              </select>
                            </div>

                            <Button
                              variant="dark"
                              size="sm"
                              loading={movingId === e.id}
                              onClick={() => handleMoveToPipeline(e)}
                            >
                              <Icon name="next" size={14} />
                              {movingId === e.id ? 'Moving…' : 'Move to pipeline'}
                            </Button>

                            <Button
                              variant="ghost"
                              size="sm"
                              loading={removingId === e.id}
                              onClick={() => handleRemove(e)}
                              style={{ color: 'var(--fm-amber-ink)' }}
                            >
                              <Icon name="delete" size={14} />
                              {removingId === e.id ? 'Removing…' : 'Remove'}
                            </Button>

                            <Link
                              href={`/investor/startups/${e.startup_slug}`}
                              className="fm-btn fm-btn--primary fm-btn--sm"
                              style={{ marginLeft: 'auto', color: '#fff' }}
                            >
                              <Icon name="message" size={14} />
                              Request intro
                            </Link>
                          </div>
                        </div>
                      ))}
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
                      Next up in deal flow
                    </span>
                    {featuredEntry ? (
                      <>
                        <h2 className="fm-display" style={{ margin: 0, fontSize: 22, fontWeight: 700, color: 'var(--fm-cream)' }}>
                          {featuredEntry.startup_name}
                        </h2>
                        <p style={{ margin: 0, fontSize: 13.5, opacity: 0.9, lineHeight: 1.55 }}>
                          {stageLabel(featuredEntry.startup_stage)} ·{' '}
                          {featuredEntry.startup_sector || 'Sector not shared'} · Readiness{' '}
                          {featuredEntry.startup_readiness_score != null
                            ? `${featuredEntry.startup_readiness_score}/100`
                            : '—'}
                        </p>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 4 }}>
                          <Link
                            href={`/investor/startups/${featuredEntry.startup_slug}`}
                            className="fm-btn fm-btn--light fm-btn--sm"
                          >
                            Review profile
                            <Icon name="next" size={14} />
                          </Link>
                        </div>
                      </>
                    ) : (
                      <>
                        <h2 className="fm-display" style={{ margin: 0, fontSize: 22, fontWeight: 700, color: 'var(--fm-cream)' }}>
                          Build your shortlist
                        </h2>
                        <p style={{ margin: 0, fontSize: 13.5, opacity: 0.9, lineHeight: 1.55 }}>
                          Save high-potential startups from Discover to track private notes before promoting them to your pipeline.
                        </p>
                        <div style={{ marginTop: 4 }}>
                          <Link href="/investor/discover" className="fm-btn fm-btn--light fm-btn--sm">
                            Browse Discover
                            <Icon name="next" size={14} />
                          </Link>
                        </div>
                      </>
                    )}
                  </div>
                </Card>

                <Card>
                  <h3 className="fm-display" style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 700 }}>
                    Shortlist workflow
                  </h3>
                  <p className="fm-muted" style={{ margin: '0 0 12px', fontSize: 13, lineHeight: 1.55 }}>
                    Use statuses to triage prospects before committing diligence time. Moving a startup creates an Interested deal in your pipeline.
                  </p>
                  <Link href="/investor/pipeline" className="fm-btn fm-btn--ghost fm-btn--sm">
                    <Icon name="pipeline" size={14} />
                    Open pipeline
                  </Link>
                </Card>
              </div>
            </div>

            <InvestorDisclaimer
              onLearnMore={() => toast({ title: 'Platform disclaimer opened.', variant: 'info' })}
            />
          </>
        )}
      </div>
    </AppShell>
  );
}

export default function InvestorShortlistPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<InvestorShortlistLoading />}>
        <ShortlistContent />
      </Suspense>
    </ToastProvider>
  );
}
