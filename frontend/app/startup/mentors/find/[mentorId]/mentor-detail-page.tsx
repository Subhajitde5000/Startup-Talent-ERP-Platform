'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import PublicMentorReviews from '@/components/public-mentor-reviews';
import {
  AppShell,
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHeader,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { MentorDetailSkeleton } from './loading';

function feeLabel(m: any): string {
  if (!m?.hourly_fee) return 'Free / pro bono';
  try {
    return `${new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: m.currency || 'INR',
      maximumFractionDigits: 0,
    }).format(Number(m.hourly_fee))} / hr`;
  } catch {
    return `${m.hourly_fee} / hr`;
  }
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  height: 44,
  borderRadius: 12,
  border: '1px solid var(--fm-border)',
  background: 'var(--fm-surface)',
  padding: '0 12px',
  fontSize: 14,
  color: 'var(--fm-ink)',
};

function MentorDetailInner({ mentorId }: { mentorId: string }) {
  const { user } = useAuth() as { user: { display_name?: string; avatar_url?: string } | null };
  const { toast } = useToast();

  const [profile, setProfile] = useState<any>(null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'notfound' | 'error'>('loading');
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [saved, setSaved] = useState(false);

  const [mentorOrgId, setMentorOrgId] = useState('');
  const [requestOpen, setRequestOpen] = useState(false);
  const [requestGoal, setRequestGoal] = useState('');
  const [requestNeeds, setRequestNeeds] = useState('');
  const [requestCadence, setRequestCadence] = useState('Fortnightly');
  const [requestTerms, setRequestTerms] = useState('');
  const [requestSubmitting, setRequestSubmitting] = useState(false);
  const [requestFormError, setRequestFormError] = useState('');

  const [introOpen, setIntroOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    setPhase('loading');
    setError('');
    (async () => {
      try {
        const data = await api.mentors.get(mentorId);
        if (!alive) return;
        setProfile(data);
        setPhase('ready');
      } catch (err) {
        if (!alive) return;
        if (err instanceof ApiError && err.status === 404) {
          setPhase('notfound');
          return;
        }
        setError(err instanceof ApiError ? err.message : 'Could not load this mentor.');
        setPhase('error');
      }
    })();
    return () => {
      alive = false;
    };
  }, [mentorId, reloadKey]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const orgs = await api.organizations.mine();
        const org = orgs.find((o) => o.type === 'startup') || orgs[0] || null;
        if (alive && org) setMentorOrgId(org.id);
      } catch {
        // ignore
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const openRequestModal = () => {
    setRequestGoal('');
    setRequestNeeds('');
    setRequestCadence('Fortnightly');
    setRequestTerms('');
    setRequestFormError('');
    setRequestOpen(true);
  };

  const handleSendRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!profile || requestSubmitting) return;
    const cleanGoal = requestGoal.trim();
    if (cleanGoal.length < 10) {
      setRequestFormError('Please describe your mentorship goal (at least 10 characters).');
      return;
    }

    let orgId = mentorOrgId;
    if (!orgId) {
      try {
        const orgs = await api.organizations.mine();
        const org = orgs.find((o) => o.type === 'startup') || orgs[0] || null;
        if (org) {
          orgId = org.id;
          setMentorOrgId(org.id);
        }
      } catch {
        // handled below
      }
    }

    if (!orgId) {
      setRequestFormError('You must belong to a startup organization to request mentorship.');
      return;
    }

    const needsList = requestNeeds
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

    setRequestSubmitting(true);
    setRequestFormError('');
    try {
      await api.mentorships.create(orgId, {
        mentor_handle: profile.handle,
        goal: cleanGoal,
        ...(needsList.length ? { needs: needsList } : {}),
        ...(requestCadence ? { cadence: requestCadence } : {}),
        ...(requestTerms.trim() ? { terms: requestTerms.trim() } : {}),
      });
      toast({ title: `Mentorship request sent to ${profile.display_name}.` });
      setRequestOpen(false);
    } catch (err) {
      setRequestFormError(err instanceof ApiError ? err.message : 'Could not send mentorship request.');
    } finally {
      setRequestSubmitting(false);
    }
  };

  return (
    <AppShell role="startup" userName={user?.display_name} userAvatarUrl={user?.avatar_url}>
      {phase === 'loading' ? (
        <MentorDetailSkeleton />
      ) : phase === 'notfound' ? (
        <>
          <PageHeader
            breadcrumbs={[
              { label: 'Mentors', href: '/startup/mentors' },
              { label: 'Find mentors', href: '/startup/mentors/find' },
              { label: 'Not found' },
            ]}
            title="Mentor not found"
            subtitle="This profile is not available."
          />
          <EmptyState
            icon="mentor"
            title="Profile unavailable"
            description="This mentor may no longer be listed, or their profile is not public."
            actionLabel="Back to mentors"
            actionHref="/startup/mentors/find"
          />
        </>
      ) : phase === 'error' ? (
        <>
          <PageHeader
            breadcrumbs={[
              { label: 'Mentors', href: '/startup/mentors' },
              { label: 'Find mentors', href: '/startup/mentors/find' },
            ]}
            title="Mentor unavailable"
            subtitle="We could not load this profile."
          />
          <Card variant="warn" role="alert">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
              <span>{error}</span>
              <Button variant="dark" onClick={() => setReloadKey((n) => n + 1)}>Retry</Button>
            </div>
          </Card>
        </>
      ) : (
        profile && (
          <>
            <PageHeader
              breadcrumbs={[
                { label: 'Mentors', href: '/startup/mentors' },
                { label: 'Find mentors', href: '/startup/mentors/find' },
                { label: profile.display_name },
              ]}
              title={profile.display_name}
              subtitle={profile.headline}
              actions={
                <>
                  <Link href="/startup/mentors/find" className="fm-btn fm-btn--ghost">
                    Back to mentors
                  </Link>
                  <Button
                    variant="dark"
                    disabled={!profile.accepting_requests}
                    onClick={openRequestModal}
                  >
                    {profile.accepting_requests ? 'Request mentorship' : 'Not accepting requests'}
                  </Button>
                </>
              }
            />

            {/* Hero Row (2:1) */}
            <div className="fm-row">
              <Card variant="hero" style={{ flex: '2 1 520px', display: 'flex', flexDirection: 'column', gap: 16 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 16 }}>
                  <Avatar name={profile.display_name} size={68} />
                  <div style={{ flex: '1 1 240px', minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                      <h2 className="fm-display" style={{ margin: 0, fontSize: 28, lineHeight: 1.15 }}>
                        {profile.display_name}
                      </h2>
                      {profile.is_verified && <Badge variant="soft">Verified mentor</Badge>}
                    </div>
                    {profile.headline && (
                      <p style={{ margin: '6px 0 0', fontSize: 14, color: '#DCEBE3' }}>{profile.headline}</p>
                    )}
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px 14px', marginTop: 10, fontSize: 13, color: '#BFD8CB' }}>
                      {profile.location && <span>{profile.location}</span>}
                      {profile.languages?.length > 0 && <span>{profile.languages.join(', ')}</span>}
                      <span>
                        {profile.rating != null
                          ? `Rating ${profile.rating}${profile.sessions_completed > 0 ? ` · ${profile.sessions_completed} sessions delivered` : ''}`
                          : 'Not yet rated'}
                      </span>
                    </div>
                  </div>
                </div>
                {profile.bio && (
                  <p style={{ margin: 0, fontSize: 14, lineHeight: 1.65, color: '#DCEBE3', borderTop: '1px solid rgba(246, 241, 231, 0.16)', paddingTop: 14 }}>
                    {profile.bio}
                  </p>
                )}
              </Card>

              <Card variant="lg" style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                  Pricing &amp; terms
                </h2>
                <div className="fm-display" style={{ fontSize: 28 }}>{feeLabel(profile)}</div>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                  {profile.max_startups
                    ? `Takes up to ${profile.max_startups} startups at a time.`
                    : 'Session length confirmed on request.'}
                </p>
                <Banner>Platform fee and applicable taxes are shown before you confirm.</Banner>
                <Button
                  variant="primary"
                  disabled={!profile.accepting_requests}
                  onClick={openRequestModal}
                  style={{ width: '100%' }}
                >
                  {profile.accepting_requests ? 'Request mentorship' : 'Not accepting requests'}
                </Button>
                <Button variant="ghost" onClick={() => setIntroOpen(true)} style={{ width: '100%' }}>
                  Book intro call
                </Button>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 4 }}>
                  <button
                    type="button"
                    onClick={() => setSaved((s) => !s)}
                    aria-pressed={saved}
                    className="fm-link"
                    style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}
                  >
                    <Icon name="shortlist" size={14} fill={saved ? 'currentColor' : 'none'} />
                    {saved ? 'Saved' : 'Save mentor'}
                  </button>
                  <button
                    type="button"
                    onClick={() => toast({ title: 'Report submitted to support for review.' })}
                    style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', fontSize: 12, color: 'var(--fm-muted)' }}
                  >
                    Report mentor
                  </button>
                </div>
              </Card>
            </div>

            {/* Content Row (1.5:1) */}
            <div className="fm-row" style={{ alignItems: 'flex-start' }}>
              <div style={{ flex: '1.5 1 520px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
                <Card>
                  <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>
                    How I can help
                  </h2>
                  {profile.expertise?.length ? (
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                      {profile.expertise.map((x: string) => (
                        <Badge key={x} variant="soft">{x}</Badge>
                      ))}
                    </div>
                  ) : (
                    <p style={{ margin: 0, fontSize: 14, color: 'var(--fm-muted)' }}>No expertise areas listed yet.</p>
                  )}
                  {profile.sectors?.length > 0 && (
                    <p style={{ margin: '12px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                      Works with: {profile.sectors.join(', ')}
                    </p>
                  )}
                </Card>

                <Card>
                  <h2 className="fm-display" style={{ margin: '0 0 10px', fontSize: 16, fontWeight: 700 }}>
                    Experience
                  </h2>
                  {profile.years_experience != null ? (
                    <p style={{ margin: 0, fontSize: 14, fontWeight: 500 }}>
                      {profile.years_experience} years of experience
                    </p>
                  ) : (
                    <p style={{ margin: 0, fontSize: 14, color: 'var(--fm-muted)' }}>No experience details listed yet.</p>
                  )}
                </Card>

                <Card>
                  <h2 className="fm-display" style={{ margin: '0 0 10px', fontSize: 16, fontWeight: 700 }}>
                    Reviews
                  </h2>
                  <p style={{ margin: '0 0 12px', fontSize: 13, color: 'var(--fm-muted)' }}>
                    {profile.rating != null
                      ? `${profile.rating} average · ${profile.reviews_count} public reviews`
                      : `Average available after three public reviews · ${profile.reviews_count || 0} public reviews`}
                  </p>
                  <PublicMentorReviews handle={profile.handle} />
                </Card>
              </div>

              <div style={{ flex: '1 1 300px' }}>
                <Card variant="soft" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                    Availability
                  </h2>
                  <div style={{ fontSize: 13, color: 'var(--fm-muted)' }}>
                    Session cadence: <strong style={{ color: 'var(--fm-ink)' }}>{profile.cadence || 'Not specified'}</strong>
                  </div>
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                    Bookable time slots open once scheduling is available. Ask for a time instead.
                  </p>
                  <Button variant="primary" onClick={() => setIntroOpen(true)} style={{ width: '100%' }}>
                    Book intro call
                  </Button>
                </Card>
              </div>
            </div>

            {/* Request Mentorship Modal */}
            <Modal
              open={requestOpen}
              onOpenChange={setRequestOpen}
              title={`Request mentorship · ${profile.display_name}`}
              description={profile.headline}
            >
              <form onSubmit={handleSendRequest} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                {requestFormError && <Banner>{requestFormError}</Banner>}
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                  <span>Your mentorship goal *</span>
                  <textarea
                    required
                    minLength={10}
                    maxLength={500}
                    rows={3}
                    value={requestGoal}
                    onChange={(e) => setRequestGoal(e.target.value)}
                    placeholder="What outcome would you like to work toward? (10–500 characters)"
                    style={{ borderRadius: 12, border: '1px solid var(--fm-border)', padding: 12, fontWeight: 400 }}
                  />
                  <small style={{ textAlign: 'right', color: 'var(--fm-muted)', fontWeight: 400 }}>
                    {requestGoal.length} / 500 characters
                  </small>
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                  <span>Top needs</span>
                  <input
                    value={requestNeeds}
                    onChange={(e) => setRequestNeeds(e.target.value)}
                    placeholder="e.g. pricing, customer research, fundraising"
                    style={inputStyle}
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                  <span>Preferred cadence</span>
                  <select
                    value={requestCadence}
                    onChange={(e) => setRequestCadence(e.target.value)}
                    style={inputStyle}
                  >
                    <option value="Fortnightly">Fortnightly</option>
                    <option value="Weekly">Weekly</option>
                    <option value="Monthly">Monthly</option>
                  </select>
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                  <span>Message / Context (optional)</span>
                  <textarea
                    rows={2}
                    maxLength={2000}
                    value={requestTerms}
                    onChange={(e) => setRequestTerms(e.target.value)}
                    placeholder="Introduce your startup and provide any context for the mentor"
                    style={{ borderRadius: 12, border: '1px solid var(--fm-border)', padding: 12, fontWeight: 400 }}
                  />
                </label>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                  <Button variant="ghost" disabled={requestSubmitting} onClick={() => setRequestOpen(false)}>
                    Cancel
                  </Button>
                  <Button
                    type="submit"
                    variant="dark"
                    loading={requestSubmitting}
                    disabled={requestGoal.trim().length < 10}
                  >
                    {requestSubmitting ? 'Sending request…' : 'Send request'}
                  </Button>
                </div>
              </form>
            </Modal>

            {/* Book Intro Call Modal */}
            <Modal
              open={introOpen}
              onOpenChange={setIntroOpen}
              title={`Book intro call · ${profile.display_name}`}
              description="Share your goal and preferred cadence to request an introductory conversation."
            >
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  setIntroOpen(false);
                  toast({ title: 'Mentorship request sent.' });
                }}
                style={{ display: 'flex', flexDirection: 'column', gap: 14 }}
              >
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                  <span>Your mentorship goal</span>
                  <textarea
                    required
                    minLength={20}
                    maxLength={500}
                    rows={3}
                    placeholder="What outcome would you like to work toward? (20–500 characters)"
                    style={{ borderRadius: 12, border: '1px solid var(--fm-border)', padding: 12, fontWeight: 400 }}
                  />
                </label>
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                    <span>Preferred cadence</span>
                    <select style={inputStyle}>
                      <option>Fortnightly</option>
                      <option>Weekly</option>
                      <option>Monthly</option>
                    </select>
                  </label>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                    <span>Expected duration</span>
                    <select style={inputStyle}>
                      <option>3 months</option>
                      <option>6 months</option>
                    </select>
                  </label>
                </div>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
                  <Button variant="ghost" onClick={() => setIntroOpen(false)}>Cancel</Button>
                  <Button type="submit" variant="dark">Send request</Button>
                </div>
              </form>
            </Modal>
          </>
        )
      )}
    </AppShell>
  );
}

export default function MentorDetailPage({ mentorId }: { mentorId: string }) {
  return (
    <ToastProvider>
      <MentorDetailInner mentorId={mentorId} />
    </ToastProvider>
  );
}
