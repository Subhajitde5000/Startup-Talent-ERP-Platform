'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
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
  SearchPill,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, ApiError } from '@/lib/api/client';
import {
  MENTORSHIP_STATUS_LABEL,
  STAGE_LABEL,
  formatDate,
  formatInstant,
} from '@/lib/mentorship-labels';
import { MentorStartupsSkeleton } from './loading';

/** Statuses that mean "this engagement has not ended". */
const OPEN_STATUSES = ['active', 'paused'];

function statusBadgeVariant(status) {
  if (status === 'active' || status === 'completed') return 'green';
  if (status === 'requested' || status === 'paused') return 'warn';
  return 'neutral';
}

function MentorStartupsContent() {
  const { toast } = useToast();
  const [statusFilter, setStatusFilter] = useState('Active');
  const [view, setView] = useState('Cards');
  const [search, setSearch] = useState('');

  const [mentorships, setMentorships] = useState([]);
  const [phase, setPhase] = useState('loading'); // loading|ready|error
  const [loadError, setLoadError] = useState('');
  const [reload, setReload] = useState(0);

  useEffect(() => {
    let alive = true;
    (async () => {
      setPhase('loading');
      setLoadError('');
      try {
        const page = await api.mentorships.mentorStartups({ limit: 50 });
        if (!alive) return;
        setMentorships(page.items);
        setPhase('ready');
      } catch (err) {
        if (!alive) return;
        setLoadError(
          err instanceof ApiError ? err.message : 'Could not load your startups.',
        );
        setPhase('error');
      }
    })();
    return () => {
      alive = false;
    };
  }, [reload]);

  const buckets = useMemo(() => {
    const open = mentorships.filter((m) => OPEN_STATUSES.includes(m.status));
    const active = open.filter((m) => m.status === 'active');
    const paused = open.filter((m) => m.status === 'paused');
    const past = mentorships.filter((m) => !OPEN_STATUSES.includes(m.status));
    return { open, active, paused, past };
  }, [mentorships]);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    const base =
      statusFilter === 'Active'
        ? buckets.active
        : statusFilter === 'Paused'
          ? buckets.paused
          : buckets.past;
    if (!term) return base;
    return base.filter((m) =>
      `${m.startup.display_name} ${m.startup.sector || ''}`.toLowerCase().includes(term),
    );
  }, [buckets, statusFilter, search]);

  const startupCard = (m) => {
    const s = m.startup;
    return (
      <Card
        key={m.id}
        style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 12 }}
      >
        <div>
          <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12 }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, minWidth: 0 }}>
              <Avatar name={s.display_name || 'Startup'} size={46} />
              <div style={{ minWidth: 0 }}>
                <h2 style={{ margin: 0, fontWeight: 700, fontSize: 16, color: 'var(--fm-ink)' }}>
                  {s.display_name}
                </h2>
                <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 12 }}>
                  {s.tagline || 'No tagline added yet.'}
                </p>
              </div>
            </div>
            <Badge variant={statusBadgeVariant(m.status)}>
              {MENTORSHIP_STATUS_LABEL[m.status] || m.status}
            </Badge>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 12 }}>
            <Badge variant="warn">
              Stage: {s.stage ? STAGE_LABEL[s.stage] || s.stage : 'Not set'}
            </Badge>
            {s.sector && <Badge variant="neutral">{s.sector}</Badge>}
            {s.city && <Badge variant="neutral">{s.city}</Badge>}
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 12, fontSize: 12 }}>
            <Badge variant="neutral">
              {m.fee_amount
                ? 'Fee terms agreed'
                : m.cadence
                  ? `Cadence: ${m.cadence}`
                  : 'No cadence set'}
            </Badge>
            <span className="fm-muted">
              Next session: {formatInstant(m.next_session_at) || 'not scheduled'}
            </span>
          </div>
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10, borderTop: '1px solid var(--fm-border)', paddingTop: 12 }}>
          <span className="fm-muted" style={{ fontSize: 12 }}>
            Started {formatDate(m.started_on) || '—'} · Needs:{' '}
            {m.needs.length ? m.needs.join(', ') : 'not specified'}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Button
              variant="sm"
              onClick={() =>
                toast({
                  title: 'Messaging arrives in a later step — nothing was sent.',
                  variant: 'info',
                })
              }
            >
              <Icon name="message" size={14} />
              Message
            </Button>
            <Link
              href={`/mentor/startups/${m.id}`}
              className="fm-btn fm-btn--dark"
              style={{ minHeight: 36, padding: '0 14px', fontSize: 12, color: 'var(--fm-cream)' }}
            >
              <span>Open workspace</span>
              <Icon name="dashboard" size={14} />
            </Link>
          </div>
        </div>
      </Card>
    );
  };

  const renderList = () => {
    if (phase === 'loading') return <MentorStartupsSkeleton />;
    if (phase === 'error') {
      return (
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
      );
    }
    if (visible.length === 0) {
      return (
        <Card variant="lg">
          <EmptyState
            icon={search ? 'search' : 'team'}
            title={
              search
                ? 'No startups match that search'
                : statusFilter === 'Active'
                  ? 'No active mentorships'
                  : statusFilter === 'Paused'
                    ? 'No paused mentorships'
                    : 'No past mentorships'
            }
            description={
              search
                ? 'Clear the search to see every startup in this tab.'
                : statusFilter === 'Active'
                  ? 'Accept a request from the Requests page to start a mentorship.'
                  : statusFilter === 'Paused'
                    ? 'Mentorships you pause will be listed here.'
                    : 'Completed, declined and cancelled mentorships are kept here.'
            }
            action={
              search ? (
                <Button variant="ghost" onClick={() => setSearch('')}>
                  Clear search
                </Button>
              ) : statusFilter === 'Active' ? (
                <Link href="/mentor/requests" className="fm-btn fm-btn--primary">
                  Review requests
                </Link>
              ) : undefined
            }
          />
        </Card>
      );
    }

    if (statusFilter === 'Active' && view === 'Table') {
      return (
        <Card variant="lg">
          <h2 className="fm-section-title" style={{ marginBottom: 12 }}>Active mentorships</h2>
          <div style={{ overflowX: 'auto' }}>
            <table style={{ width: '100%', minWidth: 720, borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--fm-border)', color: 'var(--fm-muted)', fontSize: 12 }}>
                  <th style={{ padding: '10px 8px', fontWeight: 600 }}>Startup</th>
                  <th style={{ padding: '10px 8px', fontWeight: 600 }}>Stage</th>
                  <th style={{ padding: '10px 8px', fontWeight: 600 }}>Status</th>
                  <th style={{ padding: '10px 8px', fontWeight: 600 }}>Started</th>
                  <th style={{ padding: '10px 8px', fontWeight: 600 }}>Next session</th>
                  <th style={{ padding: '10px 8px', fontWeight: 600, textAlign: 'right' }}>Action</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((m) => (
                  <tr key={m.id} style={{ borderBottom: '1px solid var(--fm-border)' }}>
                    <td style={{ padding: '12px 8px', fontWeight: 700, color: 'var(--fm-ink)' }}>
                      {m.startup.display_name}
                    </td>
                    <td style={{ padding: '12px 8px' }} className="fm-muted">
                      {m.startup.stage ? STAGE_LABEL[m.startup.stage] || m.startup.stage : '—'}
                    </td>
                    <td style={{ padding: '12px 8px' }}>
                      <Badge variant={statusBadgeVariant(m.status)}>
                        {MENTORSHIP_STATUS_LABEL[m.status] || m.status}
                      </Badge>
                    </td>
                    <td style={{ padding: '12px 8px' }} className="fm-muted">
                      {formatDate(m.started_on) || '—'}
                    </td>
                    <td style={{ padding: '12px 8px' }} className="fm-muted">
                      {formatInstant(m.next_session_at) || 'Not scheduled'}
                    </td>
                    <td style={{ padding: '12px 8px', textAlign: 'right' }}>
                      <Link href={`/mentor/startups/${m.id}`} className="fm-link">
                        Open
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      );
    }

    return (
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
        {visible.map(startupCard)}
      </div>
    );
  };

  return (
    <AppShell role="mentor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Mentor workspace', href: '/mentor/dashboard' },
            { label: 'My startups' },
          ]}
          title="My startups"
          subtitle="Manage active mentorships and keep each startup moving."
          actions={
            <Link href="/mentor/discover" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
              <Icon name="search" size={16} />
              <span>Discover startups</span>
            </Link>
          }
        />

        {/* KPI Stat Row */}
        <div className="fm-row">
          <div style={{ flex: '1 1 180px', minWidth: 0 }}>
            <StatCard
              label="Active"
              icon="team"
              value={phase === 'ready' ? buckets.active.length : undefined}
              hint="Current engagements"
            />
          </div>
          <div style={{ flex: '1 1 180px', minWidth: 0 }}>
            <StatCard
              label="Paused"
              icon="runway"
              value={phase === 'ready' ? buckets.paused.length : undefined}
              hint="Temporarily on hold"
            />
          </div>
          <div style={{ flex: '1 1 180px', minWidth: 0 }}>
            <StatCard
              label="Past"
              icon="deliverables"
              value={phase === 'ready' ? buckets.past.length : undefined}
              hint="Completed or closed"
            />
          </div>
          <div style={{ flex: '1 1 180px', minWidth: 0 }}>
            <StatCard
              label="Total"
              icon="startupProfile"
              value={phase === 'ready' ? mentorships.length : undefined}
              actionLabel="Review requests"
              actionHref="/mentor/requests"
            />
          </div>
        </div>

        {/* Filter & Search Bar */}
        <Card>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <FilterChips
              value={statusFilter}
              onChange={setStatusFilter}
              options={[
                { value: 'Active', label: 'Active' },
                { value: 'Paused', label: 'Paused' },
                { value: 'Past', label: 'Past' },
              ]}
            />

            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: '1 1 240px', justifyContent: 'flex-end' }}>
              <div style={{ minWidth: 200, flex: '1 1 200px', maxWidth: 320 }}>
                <SearchPill
                  value={search}
                  onChange={setSearch}
                  placeholder="Search startups"
                />
              </div>
              <Button
                variant="ghost"
                aria-label={view === 'Cards' ? 'Switch to table view' : 'Switch to cards view'}
                onClick={() => setView(view === 'Cards' ? 'Table' : 'Cards')}
              >
                <Icon name={view === 'Cards' ? 'tasks' : 'dashboard'} size={16} />
                <span>{view === 'Cards' ? 'Table' : 'Cards'}</span>
              </Button>
            </div>
          </div>
        </Card>

        {renderList()}
      </div>
    </AppShell>
  );
}

export default function MentorStartupsPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<MentorStartupsSkeleton />}>
        <MentorStartupsContent />
      </Suspense>
    </ToastProvider>
  );
}
