'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { useCareerSearch } from '@/components/career-data';
import { errorMessage, extractFieldErrors } from '../startup-hiring-shared';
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
  SkeletonCard,
  Switch,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { TalentSearchSkeleton } from './loading';

const SAVED_SHORTLIST_NAME = 'Saved candidates';

const AVAILABILITY_LABELS: Record<string, string> = {
  immediate: 'Available immediately',
  two_weeks: '2 weeks notice',
  one_month: '1 month notice',
  flexible: 'Flexible start',
  not_looking: 'Not actively looking',
};

const EXPERIENCE_OPTIONS: Array<[string, string]> = [
  ['', 'Any experience'],
  ['mid', '2–5 years'],
  ['senior', '5–8 years'],
  ['lead', '8+ years'],
];

function experienceLabel(yrs: number | null | undefined): string | null {
  if (yrs == null) return null;
  const n = Number(yrs);
  return `${n % 1 ? n.toFixed(1) : n} years`;
}

function TalentSearchContent() {
  const { user } = useAuth() as { user: { id?: string; display_name?: string; avatar_url?: string } | null };
  const { toast } = useToast();

  const [org, setOrg] = useState<any>(null);
  const [orgState, setOrgState] = useState<'loading' | 'ready' | 'error' | 'empty'>('loading');
  const [orgError, setOrgError] = useState('');
  const [orgReloadKey, setOrgReloadKey] = useState(0);

  const [query, setQuery] = useState('');
  const [skill, setSkill] = useState('');
  const [experience, setExperience] = useState('');
  const [location, setLocation] = useState('');
  const [availability, setAvailability] = useState('');
  const [remoteOnly, setRemoteOnly] = useState(false);
  const [sort, setSort] = useState<'recent' | 'experience'>('recent');

  const q = useCareerSearch(query.trim());
  const skillQ = useCareerSearch(skill.trim());
  const locationQ = useCareerSearch(location.trim());

  const [search, setSearch] = useState<{ state: 'loading' | 'ready' | 'error' | 'denied'; items: any[]; total: number; error: string }>({
    state: 'loading',
    items: [],
    total: 0,
    error: '',
  });
  const [searchKey, setSearchKey] = useState(0);
  const [shortlist, setShortlist] = useState<any>(null);
  const [shortlistKey, setShortlistKey] = useState(0);
  const [savingId, setSavingId] = useState('');
  const [openJobs, setOpenJobs] = useState<{ state: 'loading' | 'ready' | 'error'; items: any[] }>({
    state: 'loading',
    items: [],
  });

  const [inviteTarget, setInviteTarget] = useState<any>(null);
  const [inviteJob, setInviteJob] = useState('');
  const [inviteNote, setInviteNote] = useState('');
  const [inviteErrors, setInviteErrors] = useState<Record<string, string>>({});
  const [inviteError, setInviteError] = useState('');
  const [inviteBusy, setInviteBusy] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    setOrgState('loading');
    setOrgError('');
    api.organizations
      .mine(controller.signal)
      .then((orgs) => {
        if (controller.signal.aborted) return;
        const found = (orgs || []).find((o) => o.type === 'startup') || null;
        setOrg(found);
        setOrgState(found ? 'ready' : 'empty');
      })
      .catch((e) => {
        if (controller.signal.aborted) return;
        setOrgError(errorMessage(e, 'Could not load your startup organization.'));
        setOrgState('error');
      });
    return () => controller.abort();
  }, [orgReloadKey]);

  const myRole = org?.my_role || 'viewer';
  const canSource = myRole === 'owner' || myRole === 'admin' || myRole === 'member';

  useEffect(() => {
    if (!org?.id || !canSource) return undefined;
    const controller = new AbortController();
    setSearch((s) => ({ ...s, state: 'loading', error: '' }));
    api.talent
      .search(
        org.id,
        {
          q: q || undefined,
          skill: skillQ || undefined,
          experience: (experience || undefined) as any,
          location: locationQ || undefined,
          availability: (availability || undefined) as any,
          preferred_mode: remoteOnly ? 'remote' : undefined,
          sort,
          limit: 50,
        },
        controller.signal
      )
      .then((page) => {
        if (!controller.signal.aborted) {
          setSearch({ state: 'ready', items: page.items || [], total: page.total, error: '' });
        }
      })
      .catch((e: any) => {
        if (controller.signal.aborted) return;
        setSearch({
          state: e instanceof ApiError && e.status === 403 ? 'denied' : 'error',
          items: [],
          total: 0,
          error: errorMessage(e, 'Could not search talent.'),
        });
      });
    return () => controller.abort();
  }, [org?.id, canSource, q, skillQ, experience, locationQ, availability, remoteOnly, sort, searchKey]);

  useEffect(() => {
    if (!org?.id || !canSource) return undefined;
    const controller = new AbortController();
    api.talent
      .shortlists(org.id, { limit: 1 }, controller.signal)
      .then((page) => {
        const latest = page.items?.[0];
        return latest ? api.talent.shortlist(latest.id, controller.signal) : null;
      })
      .then((detail) => {
        if (!controller.signal.aborted) setShortlist(detail);
      })
      .catch(() => {
        if (!controller.signal.aborted) setShortlist(null);
      });
    return () => controller.abort();
  }, [org?.id, canSource, shortlistKey]);

  useEffect(() => {
    if (!org?.id || !canSource) return undefined;
    const controller = new AbortController();
    api.jobs
      .list(org.id, { status: 'open', limit: 100 }, controller.signal)
      .then((page) => {
        if (!controller.signal.aborted) setOpenJobs({ state: 'ready', items: page.items || [] });
      })
      .catch(() => {
        if (!controller.signal.aborted) setOpenJobs({ state: 'error', items: [] });
      });
    return () => controller.abort();
  }, [org?.id, canSource]);

  const savedIds = useMemo(() => new Set((shortlist?.members || []).map((m: any) => m.user_id)), [shortlist]);

  const toggleSave = async (cand: any) => {
    if (!org?.id) return;
    setSavingId(cand.user_id);
    try {
      if (shortlist && savedIds.has(cand.user_id)) {
        await api.talent.removeMember(shortlist.id, cand.user_id);
        toast({ title: `Removed ${cand.display_name} from ${shortlist.name}.` });
      } else {
        let target = shortlist;
        if (!target) target = await api.talent.createShortlist(org.id, { name: SAVED_SHORTLIST_NAME });
        await api.talent.addMember(target.id, cand.user_id);
        toast({ title: `Saved ${cand.display_name} to ${target.name}.` });
      }
      setShortlistKey((k) => k + 1);
    } catch (e) {
      toast({
        title:
          e instanceof ApiError && e.code === 'ALREADY_IN_SHORTLIST'
            ? `${cand.display_name} is already in this shortlist.`
            : errorMessage(e, 'Could not update the shortlist.'),
        variant: 'warn',
      });
    } finally {
      setSavingId('');
    }
  };

  const openInvite = (cand: any) => {
    setInviteTarget(cand);
    setInviteJob(openJobs.items[0]?.id || '');
    setInviteNote('');
    setInviteErrors({});
    setInviteError('');
  };

  const sendInvite = async () => {
    if (!org?.id || !inviteTarget || !inviteJob) return;
    setInviteBusy(true);
    setInviteErrors({});
    setInviteError('');
    try {
      const sent = await api.talent.sendOutreach(org.id, {
        candidate_user_id: inviteTarget.user_id,
        job_id: inviteJob,
        note: inviteNote.trim() || null,
      });
      toast({ title: `Invite to apply sent to ${sent.candidate_name} for ${sent.job_title}.` });
      setInviteTarget(null);
    } catch (err) {
      const fields = extractFieldErrors(err) as Record<string, string>;
      setInviteErrors(fields);
      if (!Object.keys(fields).length) {
        setInviteError(
          err instanceof ApiError && err.status === 429
            ? err.message || 'Daily outreach limit reached. It resets at midnight UTC.'
            : errorMessage(err, 'Could not send the invite.')
        );
      }
    } finally {
      setInviteBusy(false);
    }
  };

  const clearFilters = () => {
    setQuery('');
    setSkill('');
    setExperience('');
    setLocation('');
    setAvailability('');
    setRemoteOnly(false);
  };

  const inputStyle: React.CSSProperties = {
    width: '100%',
    minHeight: 40,
    padding: '0 12px',
    borderRadius: 'var(--fm-r-sm)',
    border: '1px solid var(--fm-border)',
    background: 'var(--fm-surface)',
    color: 'var(--fm-ink)',
    fontSize: 13,
    marginTop: 6,
  };

  return (
    <AppShell
      role="startup"
      userName={user?.display_name || undefined}
      userAvatarUrl={user?.avatar_url || undefined}
    >
      {orgState === 'loading' ? (
        <TalentSearchSkeleton />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Startup', href: '/startup/dashboard' },
              { label: 'Hiring', href: '/startup/hiring' },
              { label: 'Talent search' },
            ]}
            title="Talent search"
            subtitle="Find candidates who chose to be discoverable."
            actions={
              <Link href="/startup/hiring" className="fm-btn fm-btn--ghost">
                Back to hiring
              </Link>
            }
          />

          {orgState === 'error' ? (
            <Card variant="warn">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Icon name="warning" size={18} />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>Could not load your startup organization</div>
                    <div style={{ fontSize: 13, color: 'var(--fm-amber-ink)', marginTop: 2 }}>{orgError}</div>
                  </div>
                </div>
                <Button variant="dark" onClick={() => setOrgReloadKey((k) => k + 1)}>
                  Retry
                </Button>
              </div>
            </Card>
          ) : orgState === 'empty' || !org ? (
            <Card variant="lg">
              <EmptyState
                icon="hiring"
                title="No startup workspace yet"
                description="Create or join a startup organization to search discoverable candidates."
                actionLabel="Set up your startup"
                actionHref="/onboarding"
              />
            </Card>
          ) : !canSource || search.state === 'denied' ? (
            <Card variant="lg">
              <EmptyState
                icon="candidates"
                title="Restricted"
                description="Viewers cannot access talent search. Ask an owner or admin for member access."
                actionLabel="Back to hiring"
                actionHref="/startup/hiring"
              />
            </Card>
          ) : (
            <>
              <Banner>
                Invite discoverable candidates to apply directly to your open jobs. Direct messaging connects when Messages is enabled.
              </Banner>

              <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                {/* Filters sidebar */}
                <Card style={{ flex: '1 1 250px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 14 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, fontSize: 15 }}>
                      <Icon name="filter" size={16} />
                      <span>Filters</span>
                    </div>
                    {(query || skill || experience || location || availability || remoteOnly) && (
                      <button
                        type="button"
                        onClick={clearFilters}
                        style={{
                          background: 'none',
                          border: 0,
                          padding: 0,
                          fontSize: 12,
                          fontWeight: 600,
                          color: 'var(--fm-green)',
                          cursor: 'pointer',
                        }}
                      >
                        Reset
                      </button>
                    )}
                  </div>

                  <div>
                    <label htmlFor="fm-talent-q" style={{ fontSize: 12, fontWeight: 600 }}>
                      Role or keywords
                    </label>
                    <input
                      id="fm-talent-q"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="e.g. backend engineer"
                      style={inputStyle}
                    />
                  </div>

                  <div>
                    <label htmlFor="fm-talent-skill" style={{ fontSize: 12, fontWeight: 600 }}>
                      Skills
                    </label>
                    <input
                      id="fm-talent-skill"
                      value={skill}
                      onChange={(e) => setSkill(e.target.value)}
                      placeholder="e.g. Node.js"
                      style={inputStyle}
                    />
                  </div>

                  <div>
                    <label htmlFor="fm-talent-exp" style={{ fontSize: 12, fontWeight: 600 }}>
                      Experience
                    </label>
                    <select
                      id="fm-talent-exp"
                      value={experience}
                      onChange={(e) => setExperience(e.target.value)}
                      style={inputStyle}
                    >
                      {EXPERIENCE_OPTIONS.map(([v, l]) => (
                        <option key={v} value={v}>
                          {l}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label htmlFor="fm-talent-loc" style={{ fontSize: 12, fontWeight: 600 }}>
                      Location
                    </label>
                    <input
                      id="fm-talent-loc"
                      value={location}
                      onChange={(e) => setLocation(e.target.value)}
                      placeholder="Any location"
                      style={inputStyle}
                    />
                  </div>

                  <div>
                    <label htmlFor="fm-talent-avail" style={{ fontSize: 12, fontWeight: 600 }}>
                      Availability
                    </label>
                    <select
                      id="fm-talent-avail"
                      value={availability}
                      onChange={(e) => setAvailability(e.target.value)}
                      style={inputStyle}
                    >
                      <option value="">Anytime</option>
                      {['immediate', 'two_weeks', 'one_month', 'flexible'].map((v) => (
                        <option key={v} value={v}>
                          {AVAILABILITY_LABELS[v]}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div style={{ paddingTop: 4 }}>
                    <Switch
                      label="Remote preference"
                      checked={remoteOnly}
                      onCheckedChange={setRemoteOnly}
                    />
                  </div>

                  <p className="fm-muted" style={{ fontSize: 11, margin: 0, lineHeight: 1.45 }}>
                    We don&apos;t offer filters for age, gender, religion, caste, nationality or marital status.
                  </p>
                </Card>

                {/* Results column */}
                <div style={{ flex: '3 1 560px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <span className="fm-muted" style={{ fontSize: 13 }}>
                      {search.state === 'ready'
                        ? `${search.total} candidate${search.total === 1 ? '' : 's'} opted in to discovery`
                        : 'Searching candidates…'}
                    </span>
                    <select
                      value={sort}
                      onChange={(e) => setSort(e.target.value as 'recent' | 'experience')}
                      aria-label="Sort candidates"
                      style={{
                        minHeight: 38,
                        padding: '0 12px',
                        borderRadius: 'var(--fm-r-sm)',
                        border: '1px solid var(--fm-border)',
                        background: 'var(--fm-surface)',
                        fontSize: 13,
                      }}
                    >
                      <option value="recent">Recently active</option>
                      <option value="experience">Experience</option>
                    </select>
                  </div>

                  {search.state === 'loading' ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
                      <SkeletonCard lines={4} />
                      <SkeletonCard lines={4} />
                      <SkeletonCard lines={4} />
                    </div>
                  ) : search.state === 'error' ? (
                    <Card variant="warn">
                      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <Icon name="warning" size={18} />
                          <div>
                            <div style={{ fontWeight: 700, fontSize: 15 }}>Could not search talent</div>
                            <div style={{ fontSize: 13, color: 'var(--fm-amber-ink)', marginTop: 2 }}>{search.error}</div>
                          </div>
                        </div>
                        <Button variant="dark" onClick={() => setSearchKey((k) => k + 1)}>
                          Retry
                        </Button>
                      </div>
                    </Card>
                  ) : search.items.length === 0 ? (
                    <Card variant="lg">
                      <EmptyState
                        icon="search"
                        title="No candidates match these filters"
                        description="Only candidates who opted in to discovery appear here. Try fewer filters."
                        actionLabel="Clear filters"
                        onAction={clearFilters}
                      />
                    </Card>
                  ) : (
                    search.items.map((p) => {
                      const meta = [p.headline, experienceLabel(p.total_experience_yrs), p.current_location].filter(Boolean);
                      const saved = savedIds.has(p.user_id);
                      return (
                        <Card key={p.user_id} variant="lg">
                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', gap: 14 }}>
                            <Avatar name={p.display_name} size={46} />
                            <div style={{ minWidth: 0, flex: '1 1 220px' }}>
                              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                                <div style={{ fontWeight: 700, fontSize: 16 }}>{p.display_name}</div>
                                {AVAILABILITY_LABELS[p.availability] && (
                                  <Badge variant="soft">{AVAILABILITY_LABELS[p.availability]}</Badge>
                                )}
                              </div>
                              <div className="fm-muted" style={{ fontSize: 13, marginTop: 3 }}>
                                {meta.join(' · ') || 'Profile details not shared'}
                              </div>
                              {(p.skills || []).length > 0 && (
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginTop: 10 }}>
                                  {p.skills.map((s: string) => (
                                    <Badge key={s} variant="neutral">
                                      {s}
                                    </Badge>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>

                          <div
                            style={{
                              display: 'flex',
                              flexWrap: 'wrap',
                              justifyContent: 'flex-end',
                              gap: 8,
                              marginTop: 16,
                              paddingTop: 14,
                              borderTop: '1px solid var(--fm-border)',
                            }}
                          >
                            <Button
                              variant="ghost"
                              disabled
                              title="Messaging arrives with Messages."
                              style={{ minHeight: 38, padding: '0 14px', fontSize: 13 }}
                            >
                              <Icon name="message" size={14} />
                              <span>Message</span>
                            </Button>
                            <Button
                              variant="ghost"
                              loading={savingId === p.user_id}
                              onClick={() => toggleSave(p)}
                              style={{ minHeight: 38, padding: '0 14px', fontSize: 13 }}
                            >
                              <Icon name="shortlist" size={14} />
                              <span>{saved ? 'Saved' : 'Save to shortlist'}</span>
                            </Button>
                            <Button
                              variant="dark"
                              disabled={openJobs.state !== 'ready' || openJobs.items.length === 0}
                              title={
                                openJobs.state === 'ready' && openJobs.items.length === 0
                                  ? 'Publish a job first to invite candidates.'
                                  : undefined
                              }
                              onClick={() => openInvite(p)}
                              style={{ minHeight: 38, padding: '0 14px', fontSize: 13 }}
                            >
                              Invite to apply
                            </Button>
                          </div>
                        </Card>
                      );
                    })
                  )}

                  {shortlist && (
                    <p className="fm-muted" style={{ fontSize: 12, margin: 0 }}>
                      Saving adds candidates to your latest shortlist, &ldquo;{shortlist.name}&rdquo; ({shortlist.member_count}).
                    </p>
                  )}
                </div>
              </div>
            </>
          )}

          {/* Invite to apply Modal */}
          <Modal
            open={Boolean(inviteTarget)}
            onOpenChange={(open) => {
              if (!open) setInviteTarget(null);
            }}
            title={inviteTarget ? `Invite to apply · ${inviteTarget.display_name}` : 'Invite to apply'}
            description="Choose an open role and optionally include a short note."
            footer={
              <>
                <Button variant="ghost" onClick={() => setInviteTarget(null)}>
                  Cancel
                </Button>
                <Button
                  variant="dark"
                  loading={inviteBusy}
                  disabled={!inviteJob}
                  onClick={sendInvite}
                >
                  {inviteBusy ? 'Sending…' : 'Send invite'}
                </Button>
              </>
            }
          >
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <label htmlFor="fm-invite-job" style={{ display: 'block', fontSize: 13, fontWeight: 600 }}>
                  Open job
                </label>
                <select
                  id="fm-invite-job"
                  value={inviteJob}
                  onChange={(e) => setInviteJob(e.target.value)}
                  aria-invalid={Boolean(inviteErrors.job_id)}
                  style={inputStyle}
                >
                  {openJobs.items.map((j) => (
                    <option key={j.id} value={j.id}>
                      {j.title}
                    </option>
                  ))}
                </select>
                {inviteErrors.job_id && (
                  <p style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: '4px 0 0' }}>
                    {inviteErrors.job_id}
                  </p>
                )}
              </div>

              <div>
                <label htmlFor="fm-invite-note" style={{ display: 'block', fontSize: 13, fontWeight: 600 }}>
                  Note (optional)
                </label>
                <textarea
                  id="fm-invite-note"
                  rows={3}
                  value={inviteNote}
                  onChange={(e) => setInviteNote(e.target.value)}
                  placeholder="Why this role could be a fit"
                  aria-invalid={Boolean(inviteErrors.note)}
                  style={{
                    width: '100%',
                    padding: '10px 12px',
                    borderRadius: 'var(--fm-r-sm)',
                    border: '1px solid var(--fm-border)',
                    background: 'var(--fm-surface)',
                    color: 'var(--fm-ink)',
                    fontSize: 13,
                    marginTop: 6,
                  }}
                />
                {inviteErrors.note && (
                  <p style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: '4px 0 0' }}>
                    {inviteErrors.note}
                  </p>
                )}
              </div>

              {inviteError && (
                <div
                  role="alert"
                  style={{
                    padding: '10px 12px',
                    borderRadius: 'var(--fm-r-sm)',
                    background: 'var(--fm-amber-bg)',
                    border: '1px solid var(--fm-amber-border)',
                    color: 'var(--fm-amber-ink)',
                    fontSize: 12,
                  }}
                >
                  {inviteError}
                </div>
              )}
            </div>
          </Modal>
        </div>
      )}
    </AppShell>
  );
}

export default function StartupTalentSearchPage() {
  return (
    <ToastProvider>
      <TalentSearchContent />
    </ToastProvider>
  );
}
