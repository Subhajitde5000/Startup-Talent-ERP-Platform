'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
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
  SkeletonCard,
  Switch,
  ToastProvider,
  useToast,
} from '@/components/ui/index';

const EXPERTISE_OPTIONS = ['Fundraising', 'Product', 'Go-to-market', 'Finance', 'Hiring', 'Technology'];

const EXPERTISE_CHIPS = [
  { value: 'All expertise', label: 'All expertise' },
  ...EXPERTISE_OPTIONS.map((x) => ({ value: x, label: x })),
];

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

function FindMentorsInner() {
  const { user } = useAuth() as { user: { display_name?: string; avatar_url?: string } | null };
  const { toast } = useToast();

  const [directory, setDirectory] = useState<any[]>([]);
  const [findPhase, setFindPhase] = useState<'loading' | 'ready' | 'error'>('loading');
  const [findError, setFindError] = useState('');
  const [mentorReload, setMentorReload] = useState(0);

  const [suggestions, setSuggestions] = useState<any[]>([]);
  const [suggestPhase, setSuggestPhase] = useState<'loading' | 'ready' | 'idle' | 'error'>('loading');
  const [suggestError, setSuggestError] = useState('');
  const [mentorOrgId, setMentorOrgId] = useState('');

  const [searchQuery, setSearchQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [expertise, setExpertise] = useState('All expertise');
  const [industry, setIndustry] = useState('');
  const [industryTerm, setIndustryTerm] = useState('');
  const [price, setPrice] = useState('any');
  const [verifiedOnly, setVerifiedOnly] = useState(false);
  const [sort, setSort] = useState<'relevance' | 'rating' | 'price' | 'experience'>('relevance');

  const [matchOpen, setMatchOpen] = useState(false);
  const [matchPhase, setMatchPhase] = useState<'idle' | 'loading' | 'ready' | 'no-org' | 'error'>('idle');
  const [matchError, setMatchError] = useState('');

  const [targetMentor, setTargetMentor] = useState<any>(null);
  const [requestGoal, setRequestGoal] = useState('');
  const [requestNeeds, setRequestNeeds] = useState('');
  const [requestCadence, setRequestCadence] = useState('Fortnightly');
  const [requestTerms, setRequestTerms] = useState('');
  const [requestSubmitting, setRequestSubmitting] = useState(false);
  const [requestFormError, setRequestFormError] = useState('');

  useEffect(() => {
    const t = setTimeout(() => setDebouncedQuery(searchQuery.trim()), 250);
    return () => clearTimeout(t);
  }, [searchQuery]);

  useEffect(() => {
    const t = setTimeout(() => setIndustryTerm(industry.trim()), 250);
    return () => clearTimeout(t);
  }, [industry]);

  useEffect(() => {
    let alive = true;
    setFindPhase('loading');
    setFindError('');
    (async () => {
      try {
        const pageData = await api.mentors.list({
          limit: 50,
          sort,
          ...(expertise !== 'All expertise' ? { expertise } : {}),
          ...(industryTerm ? { sector: industryTerm } : {}),
          ...(debouncedQuery ? { q: debouncedQuery } : {}),
          ...(verifiedOnly ? { verified_only: true } : {}),
          ...(price === 'free'
            ? { free_only: true }
            : price !== 'any'
            ? { max_fee: Number(price) }
            : {}),
        });
        if (!alive) return;
        setDirectory(pageData.items);
        setFindPhase('ready');
      } catch (err) {
        if (!alive) return;
        setFindError(err instanceof ApiError ? err.message : 'Could not load mentors.');
        setFindPhase('error');
      }
    })();
    return () => {
      alive = false;
    };
  }, [mentorReload, sort, expertise, industryTerm, debouncedQuery, verifiedOnly, price]);

  useEffect(() => {
    let alive = true;
    setSuggestPhase('loading');
    setSuggestError('');
    (async () => {
      let org = null;
      try {
        const orgs = await api.organizations.mine();
        org = orgs.find((o) => o.type === 'startup') || null;
      } catch (err) {
        if (!alive) return;
        setSuggestError(err instanceof ApiError ? err.message : 'Could not load your startup.');
        setSuggestPhase('error');
        return;
      }
      if (!alive) return;
      if (!org) {
        setMentorOrgId('');
        setSuggestions([]);
        setSuggestPhase('idle');
        return;
      }
      setMentorOrgId(org.id);
      try {
        const data = await api.mentors.suggestions(org.id, { limit: 6 });
        if (!alive) return;
        setSuggestions(data.items);
        setSuggestPhase('ready');
      } catch (err) {
        if (!alive) return;
        if (err instanceof ApiError && err.status === 403) {
          setSuggestions([]);
          setSuggestPhase('idle');
          return;
        }
        setSuggestError(err instanceof ApiError ? err.message : 'Could not load suggestions.');
        setSuggestPhase('error');
      }
    })();
    return () => {
      alive = false;
    };
  }, [mentorReload]);

  const runMatch = async () => {
    if (!mentorOrgId) {
      setMatchPhase('no-org');
      return;
    }
    setMatchPhase('loading');
    setMatchError('');
    try {
      const data = await api.mentors.suggestions(mentorOrgId, { limit: 6 });
      setSuggestions(data.items);
      setSuggestPhase('ready');
      setMatchPhase('ready');
    } catch (err) {
      setMatchError(err instanceof ApiError ? err.message : 'Could not load suggestions.');
      setMatchPhase('error');
    }
  };

  const openRequestModal = (m: any) => {
    setTargetMentor(m);
    setRequestGoal('');
    setRequestNeeds('');
    setRequestCadence('Fortnightly');
    setRequestTerms('');
    setRequestFormError('');
  };

  const handleSendRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!targetMentor || requestSubmitting) return;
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
        mentor_handle: targetMentor.handle,
        goal: cleanGoal,
        ...(needsList.length ? { needs: needsList } : {}),
        ...(requestCadence ? { cadence: requestCadence } : {}),
        ...(requestTerms.trim() ? { terms: requestTerms.trim() } : {}),
      });
      toast({ title: `Mentorship request sent to ${targetMentor.display_name}.` });
      setTargetMentor(null);
    } catch (err) {
      setRequestFormError(err instanceof ApiError ? err.message : 'Could not send mentorship request.');
    } finally {
      setRequestSubmitting(false);
    }
  };

  const clearFilters = () => {
    setSearchQuery('');
    setDebouncedQuery('');
    setIndustry('');
    setIndustryTerm('');
    setExpertise('All expertise');
    setPrice('any');
    setVerifiedOnly(false);
  };

  const hasFilters = Boolean(
    debouncedQuery || industry || expertise !== 'All expertise' || price !== 'any' || verifiedOnly
  );

  return (
    <AppShell role="startup" userName={user?.display_name} userAvatarUrl={user?.avatar_url}>
      <PageHeader
        breadcrumbs={[
          { label: 'Mentors', href: '/startup/mentors' },
          { label: 'Find mentors' },
        ]}
        title="Find mentors"
        subtitle="Browse verified advisors matched to your startup stage and goals."
        actions={
          <>
            <Button
              variant="ghost"
              onClick={() => {
                setMatchPhase('idle');
                setMatchOpen(true);
              }}
            >
              <Icon name="readiness" size={16} />
              Auto-match me
            </Button>
            <Link href="/startup/mentors/requests" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
              My requests
            </Link>
          </>
        }
      />

      {suggestPhase === 'ready' && suggestions.length > 0 && (
        <Card variant="soft">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div>
              <strong style={{ fontSize: 14 }}>Recommended for your startup</strong>
              <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                Ranked by what you told us you need. You choose whether to contact anyone.
              </p>
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {suggestions.slice(0, 3).map((s) => (
                <Link
                  key={s.handle}
                  href={`/startup/mentors/find/${s.handle}`}
                  className="fm-btn fm-btn--ghost"
                  style={{ minHeight: 36, padding: '0 14px', fontSize: 13 }}
                >
                  {s.display_name}
                  {s.match_reasons?.length ? ` · ${s.match_reasons[0]}` : ''}
                </Link>
              ))}
            </div>
          </div>
        </Card>
      )}

      {suggestPhase === 'error' && <Banner>{suggestError}</Banner>}

      {/* Search & Filters */}
      <Card style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
          <SearchPill
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setSearchQuery('');
                setDebouncedQuery('');
              } else if (e.key === 'Enter') {
                e.preventDefault();
                setDebouncedQuery(searchQuery.trim());
              }
            }}
            placeholder="Search mentors by name, headline, bio, or skills…"
            label="Search mentors"
            style={{ flex: '1 1 260px' }}
          />
          <input
            value={industry}
            onChange={(e) => setIndustry(e.target.value)}
            placeholder="Industry (Fintech, SaaS…)"
            aria-label="Filter by industry"
            className="fm-chip"
            style={{ minHeight: 44, minWidth: 180 }}
          />
          <select
            aria-label="Filter by price"
            value={price}
            onChange={(e) => setPrice(e.target.value)}
            className="fm-chip"
            style={{ minHeight: 44 }}
          >
            <option value="any">Any price</option>
            <option value="free">Free / pro bono</option>
            <option value="3000">Under ₹3,000 / hour</option>
            <option value="6000">Under ₹6,000 / hour</option>
          </select>
          <Switch
            checked={verifiedOnly}
            onCheckedChange={setVerifiedOnly}
            label="Verified only"
          />
        </div>

        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <FilterChips
            options={EXPERTISE_CHIPS}
            value={expertise}
            onChange={setExpertise}
            ariaLabel="Filter by expertise"
          />
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, fontSize: 12, color: 'var(--fm-muted)' }}>
            <Badge variant="neutral">
              {findPhase === 'ready' ? `${directory.length} mentors` : findPhase === 'error' ? 'Unavailable' : 'Loading…'}
            </Badge>
            <label style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span>Sort</span>
              <select
                value={sort}
                onChange={(e) => setSort(e.target.value as 'relevance' | 'rating' | 'price' | 'experience')}
                aria-label="Sort mentors"
                style={{ border: 0, background: 'transparent', fontWeight: 600, color: 'var(--fm-ink)', cursor: 'pointer' }}
              >
                <option value="relevance">Best match</option>
                <option value="rating">Rating</option>
                <option value="price">Price</option>
                <option value="experience">Experience</option>
              </select>
            </label>
          </div>
        </div>
      </Card>

      {/* Directory Grid */}
      {findPhase === 'loading' ? (
        <div className="fm-row">
          <div style={{ flex: '1 1 300px' }}><SkeletonCard lines={4} /></div>
          <div style={{ flex: '1 1 300px' }}><SkeletonCard lines={4} /></div>
          <div style={{ flex: '1 1 300px' }}><SkeletonCard lines={4} /></div>
        </div>
      ) : findPhase === 'error' ? (
        <Card variant="warn" role="alert">
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
            <span>{findError}</span>
            <Button variant="dark" onClick={() => setMentorReload((n) => n + 1)}>Retry</Button>
          </div>
        </Card>
      ) : directory.length === 0 ? (
        <EmptyState
          icon="mentor"
          title={hasFilters ? 'No mentors match your search and filters' : 'No mentors are listed yet'}
          description={
            hasFilters
              ? 'Clear your search or widen the filters to see more verified advisors.'
              : 'Verified advisors appear here once their profiles are public.'
          }
          actionLabel={hasFilters ? 'Clear search and filters' : undefined}
          onAction={hasFilters ? clearFilters : undefined}
        />
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(310px, 1fr))', gap: 'var(--fm-gap)' }}>
          {directory.map((m) => (
            <Card key={m.handle} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                <Avatar name={m.display_name} size={52} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 15 }}>{m.display_name}</strong>
                    {m.is_verified && <Badge variant="soft">Verified</Badge>}
                  </div>
                  <div style={{ fontSize: 13, color: 'var(--fm-muted)', marginTop: 2 }}>{m.headline}</div>
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 4 }}>
                    {m.rating != null
                      ? `Rating ${m.rating}${m.sessions_completed > 0 ? ` · ${m.sessions_completed} sessions` : ''}`
                      : 'Not yet rated'}
                    {m.location ? ` · ${m.location}` : ''}
                  </div>
                </div>
              </div>

              {(m.match_reasons || []).length > 0 && (
                <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-green)' }}>
                  {m.match_reasons.join(' · ')}
                </p>
              )}

              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {(m.expertise || []).slice(0, 3).map((t: string) => (
                  <Badge key={t} variant="neutral">{t}</Badge>
                ))}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: 'auto', paddingTop: 12, borderTop: '1px solid var(--fm-track)' }}>
                <strong style={{ fontSize: 13 }}>{feeLabel(m)}</strong>
                <div style={{ display: 'flex', gap: 8 }}>
                  <Link href={`/startup/mentors/find/${m.handle}`} className="fm-btn fm-btn--sm">
                    View profile
                  </Link>
                  <Button
                    variant="dark"
                    disabled={!m.accepting_requests}
                    onClick={() => openRequestModal(m)}
                    style={{ minHeight: 34, padding: '0 14px', fontSize: 13 }}
                  >
                    {m.accepting_requests ? 'Request' : 'Full'}
                  </Button>
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      {/* Auto-Match Modal */}
      <Modal
        open={matchOpen}
        onOpenChange={(open) => {
          setMatchOpen(open);
          if (!open) setMatchPhase('idle');
        }}
        title="Find your mentor match"
        description="We rank mentors using your startup’s own profile — its stage, sector and what it needs help with."
        footer={
          <>
            <Button variant="ghost" onClick={() => setMatchOpen(false)}>Close</Button>
            <Button
              variant="dark"
              loading={matchPhase === 'loading'}
              onClick={() => {
                if (matchPhase === 'ready') {
                  setMatchOpen(false);
                  setMatchPhase('idle');
                } else {
                  runMatch();
                }
              }}
            >
              {matchPhase === 'ready' ? 'Done' : 'Find matches'}
            </Button>
          </>
        }
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {matchPhase === 'idle' && (
            <Banner>To change the inputs, update your startup’s stage and sector in your profile.</Banner>
          )}
          {matchPhase === 'no-org' && (
            <Banner>Matching needs a startup you belong to. Create or join one first.</Banner>
          )}
          {matchPhase === 'error' && <Banner>{matchError}</Banner>}
          {matchPhase === 'ready' && suggestions.length === 0 && (
            <EmptyState
              icon="mentor"
              title="No matches yet"
              description="As your startup profile fills in, suggestions appear here."
            />
          )}
          {matchPhase === 'ready' && suggestions.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {suggestions.map((m) => (
                <Card key={m.handle} style={{ padding: 14 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <strong>{m.display_name}</strong>
                    <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>{feeLabel(m)}</span>
                  </div>
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>{m.headline}</div>
                  {m.match_reasons?.length > 0 && (
                    <div style={{ fontSize: 12, color: 'var(--fm-green)', marginTop: 4 }}>
                      {m.match_reasons.join(' · ')}
                    </div>
                  )}
                  <Link
                    href={`/startup/mentors/find/${m.handle}`}
                    onClick={() => setMatchOpen(false)}
                    className="fm-link"
                    style={{ display: 'inline-block', marginTop: 6, fontSize: 12 }}
                  >
                    View profile
                  </Link>
                </Card>
              ))}
            </div>
          )}
        </div>
      </Modal>

      {/* Request Mentorship Modal */}
      <Modal
        open={Boolean(targetMentor)}
        onOpenChange={(open) => {
          if (!open) setTargetMentor(null);
        }}
        title={targetMentor ? `Request mentorship · ${targetMentor.display_name}` : 'Request mentorship'}
        description={targetMentor?.headline}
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
            <Button variant="ghost" disabled={requestSubmitting} onClick={() => setTargetMentor(null)}>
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
    </AppShell>
  );
}

export default function FindMentorsPage() {
  return (
    <ToastProvider>
      <FindMentorsInner />
    </ToastProvider>
  );
}
