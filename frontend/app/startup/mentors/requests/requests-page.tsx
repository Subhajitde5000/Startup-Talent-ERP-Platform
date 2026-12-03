'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import {
  AppShell,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  Modal,
  PageHeader,
  SkeletonTable,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';

const STATUS_LABEL: Record<string, string> = {
  requested: 'Requested',
  active: 'Active',
  paused: 'Paused',
  completed: 'Completed',
  declined: 'Declined',
  cancelled: 'Withdrawn',
};

function statusBadgeVariant(status: string) {
  if (status === 'active') return 'soft';
  if (status === 'requested' || status === 'paused') return 'warn';
  return 'neutral';
}

function formatDate(iso?: string | null) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  } catch {
    return '—';
  }
}

function MentorshipRequestsInner() {
  const { user } = useAuth() as { user: { display_name?: string; avatar_url?: string } | null };
  const { toast } = useToast();

  const [requests, setRequests] = useState<any[]>([]);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [tab, setTab] = useState<'Sent' | 'Received' | 'Past'>('Sent');

  const [withdrawTarget, setWithdrawTarget] = useState<any>(null);
  const [withdrawing, setWithdrawing] = useState(false);

  useEffect(() => {
    let alive = true;
    setPhase('loading');
    setError('');
    (async () => {
      try {
        const pageData = await api.mentorships.list({ side: 'startup', limit: 50 });
        if (!alive) return;
        setRequests(pageData.items);
        setPhase('ready');
      } catch (err) {
        if (!alive) return;
        setError(err instanceof ApiError ? err.message : 'Could not load mentorship requests.');
        setPhase('error');
      }
    })();
    return () => {
      alive = false;
    };
  }, [reloadKey]);

  const confirmWithdraw = async () => {
    if (!withdrawTarget || withdrawing) return;
    setWithdrawing(true);
    try {
      await api.mentorships.cancel(withdrawTarget.id, { note: 'Withdrawn by startup' });
      toast({ title: 'Mentorship request withdrawn.' });
      setWithdrawTarget(null);
      setReloadKey((n) => n + 1);
    } catch (err) {
      toast({
        title: err instanceof ApiError ? err.message : 'Could not withdraw request.',
        variant: 'warn',
      });
    } finally {
      setWithdrawing(false);
    }
  };

  const sentRequests = requests.filter(
    (r) => r.status === 'requested' || r.status === 'active' || r.status === 'paused'
  );
  const pastRequests = requests.filter(
    (r) => r.status === 'completed' || r.status === 'declined' || r.status === 'cancelled'
  );
  const pendingCount = requests.filter((r) => r.status === 'requested').length;
  const activeCount = requests.filter((r) => r.status === 'active' || r.status === 'paused').length;

  const chipOptions = [
    { value: 'Sent', label: 'Sent', count: phase === 'ready' ? sentRequests.length : undefined },
    { value: 'Received', label: 'Received' },
    { value: 'Past', label: 'Past', count: phase === 'ready' ? pastRequests.length : undefined },
  ];

  const activeList = tab === 'Sent' ? sentRequests : tab === 'Past' ? pastRequests : [];

  return (
    <AppShell role="startup" userName={user?.display_name} userAvatarUrl={user?.avatar_url}>
      <PageHeader
        breadcrumbs={[
          { label: 'Mentors', href: '/startup/mentors' },
          { label: 'Mentorship requests' },
        ]}
        title="Mentorship requests"
        subtitle="Track requests and invitations in one place."
        actions={
          <Link href="/startup/mentors/find" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
            <Icon name="search" size={16} />
            Find a mentor
          </Link>
        }
      />

      {/* 3 Stat Cards */}
      <div className="fm-row">
        <div style={{ flex: '1 1 200px' }}>
          <StatCard
            label="Pending"
            icon="requests"
            value={phase === 'ready' ? pendingCount : undefined}
            hint={phase === 'ready' ? 'Awaiting mentor response' : undefined}
          />
        </div>
        <div style={{ flex: '1 1 200px' }}>
          <StatCard
            label="Active"
            icon="mentor"
            value={phase === 'ready' ? activeCount : undefined}
            hint={phase === 'ready' ? 'Ongoing mentorships' : undefined}
          />
        </div>
        <div style={{ flex: '1 1 200px' }}>
          <StatCard
            label="Past"
            icon="calendar"
            value={phase === 'ready' ? pastRequests.length : undefined}
            hint={phase === 'ready' ? 'Completed or closed' : undefined}
          />
        </div>
      </div>

      <FilterChips
        options={chipOptions}
        value={tab}
        onChange={(v) => setTab(v as 'Sent' | 'Received' | 'Past')}
        ariaLabel="Request tabs"
      />

      <Card>
        <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 16, fontWeight: 700 }}>
          {tab} requests
        </h2>

        {phase === 'loading' ? (
          <SkeletonTable rows={4} />
        ) : phase === 'error' ? (
          <Card variant="warn" role="alert">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
              <span>{error || 'Could not load mentorship requests.'}</span>
              <Button variant="dark" onClick={() => setReloadKey((n) => n + 1)}>Retry</Button>
            </div>
          </Card>
        ) : activeList.length === 0 ? (
          <EmptyState
            icon="requests"
            title={
              tab === 'Sent'
                ? 'No mentorship requests sent yet'
                : tab === 'Received'
                ? 'No invitations received'
                : 'No past mentorship requests'
            }
            description={
              tab === 'Sent'
                ? "Browse verified advisors and send requests tailored to your startup's needs."
                : tab === 'Received'
                ? 'Mentor invitations sent to your startup will appear here.'
                : 'Completed, declined, or withdrawn requests appear here.'
            }
            actionLabel="Find a mentor"
            actionHref="/startup/mentors/find"
          />
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {activeList.map((m) => {
              const mentorName = m.mentor?.display_name || 'Mentor';
              const statusLabel = STATUS_LABEL[m.status] || m.status;
              const isPending = m.status === 'requested';
              const profileHref = m.mentor?.handle ? `/startup/mentors/find/${m.mentor.handle}` : null;
              const viewHref =
                m.status === 'active' || m.status === 'paused'
                  ? `/startup/mentors/${m.id}`
                  : profileHref || `/startup/mentors/${m.id}`;

              return (
                <Card key={m.id} style={{ padding: 16 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 14 }}>
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, flex: '1 1 260px', minWidth: 0 }}>
                      <Avatar name={mentorName} size={44} />
                      <div style={{ minWidth: 0, flex: 1 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                          {profileHref ? (
                            <Link href={profileHref} style={{ fontWeight: 700, fontSize: 14 }}>
                              {mentorName}
                            </Link>
                          ) : (
                            <strong style={{ fontSize: 14 }}>{mentorName}</strong>
                          )}
                          <Badge variant={statusBadgeVariant(m.status)}>{statusLabel}</Badge>
                        </div>
                        {m.goal && (
                          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>{m.goal}</p>
                        )}
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 12px', marginTop: 6, fontSize: 12, color: 'var(--fm-muted)' }}>
                          {m.cadence && <span>Cadence: {m.cadence}</span>}
                          <span>Requested on {formatDate(m.created_at)}</span>
                          {m.needs && m.needs.length > 0 && (
                            <span>Needs: {m.needs.slice(0, 3).join(', ')}</span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <Link href={viewHref} className="fm-btn fm-btn--sm">
                        View
                      </Link>
                      {isPending && (
                        <Button
                          variant="ghost"
                          onClick={() => setWithdrawTarget(m)}
                          style={{ minHeight: 34, padding: '0 14px', fontSize: 13, color: 'var(--fm-amber-ink)' }}
                        >
                          Withdraw
                        </Button>
                      )}
                    </div>
                  </div>
                </Card>
              );
            })}
          </div>
        )}
      </Card>

      <Modal
        open={Boolean(withdrawTarget)}
        onOpenChange={(open) => {
          if (!open) setWithdrawTarget(null);
        }}
        title="Withdraw mentorship request?"
        description={
          withdrawTarget
            ? `Your request to ${withdrawTarget.mentor?.display_name || 'this mentor'} will be cancelled.`
            : undefined
        }
        footer={
          <>
            <Button variant="ghost" onClick={() => setWithdrawTarget(null)}>Cancel</Button>
            <Button variant="dark" loading={withdrawing} onClick={confirmWithdraw}>
              Withdraw request
            </Button>
          </>
        }
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, color: 'var(--fm-amber-ink)' }}>
          <Icon name="warning" size={20} />
          <span style={{ fontSize: 13 }}>You can send a new request anytime from Find mentors.</span>
        </div>
      </Modal>
    </AppShell>
  );
}

export default function MentorshipRequestsPage() {
  return (
    <ToastProvider>
      <MentorshipRequestsInner />
    </ToastProvider>
  );
}
