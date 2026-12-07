'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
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
  SkeletonRow,
  StatCard,
  Tabs,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, ApiError, type OrganizationRead, type UserMeRead } from '@/lib/api/client';
import type { components } from '@/lib/api/schema';
import { useAuth } from '@/lib/auth-context';
import { jobError } from '@/components/employer-jobs-workspace';
import { FieldError, fieldErrorsFrom } from '@/components/async-state';
import { useCareerResource, useCareerSearch } from '@/components/career-data';
import { formatDate } from '@/lib/mentorship-labels';
import { EmployerTalentSkeletonContent } from './loading';

type JobRead = components['schemas']['JobRead'];
type TalentSearchItem = Awaited<ReturnType<typeof api.talent.search>>['items'][number];
type ShortlistRead = Awaited<ReturnType<typeof api.talent.shortlists>>['items'][number];
type AuthUser = UserMeRead & {
  organizations?: Array<{ type?: string; membership_type?: string }>;
};

const EXPERIENCE: Record<string, string | undefined> = {
  All: undefined,
  Mid: 'mid',
  Senior: 'senior',
  Lead: 'lead',
};

const AVAILABILITY: Record<string, string> = {
  immediate: 'Available immediately',
  two_weeks: '2 weeks notice',
  one_month: '1 month notice',
  flexible: 'Flexible start',
  not_looking: 'Not actively looking',
};

const MODE: Record<string, string> = {
  onsite: 'On-site',
  hybrid: 'Hybrid',
  remote: 'Remote',
};

const MAX_SKILL_CHIPS = 12;

function talentError(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 404) return 'This candidate or shortlist is no longer available.';
    if (error.status === 429) return error.message || 'Daily outreach limit reached. It resets at midnight UTC.';
    return error.message;
  }
  return 'Could not connect. Please try again.';
}

function experienceLabel(yrs?: number | null): string {
  if (yrs == null) return 'Experience not shared';
  const num = Number(yrs);
  return `${num % 1 ? num.toFixed(1) : num} yrs experience`;
}

function TalentSourcingInner({
  org,
  orgs,
  onSwitchOrg,
}: {
  org: OrganizationRead;
  orgs: OrganizationRead[];
  onSwitchOrg: (orgId: string) => void;
}) {
  const { toast } = useToast();
  const isViewer = org.my_role === 'viewer';

  const [activeTab, setActiveTab] = useState('Search');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedExperience, setSelectedExperience] = useState('All');
  const [selectedSkill, setSelectedSkill] = useState('All');
  const [hiddenIds, setHiddenIds] = useState<Set<string>>(new Set());
  const [knownSkills, setKnownSkills] = useState<string[]>([]);

  // Invite modal: single candidate or { bulk: ShortlistRead }
  const [inviteModalCandidate, setInviteModalCandidate] = useState<
    (TalentSearchItem & { bulk?: undefined }) | { bulk: ShortlistRead; display_name?: undefined; user_id?: undefined } | null
  >(null);
  const [selectedJobForInvite, setSelectedJobForInvite] = useState('');
  const [inviteMessage, setInviteMessage] = useState('');
  const [inviteErrors, setInviteErrors] = useState<Record<string, string>>({});
  const [inviteError, setInviteError] = useState('');
  const [inviteBusy, setInviteBusy] = useState(false);

  // Create shortlist modal
  const [showNewShortlistModal, setShowNewShortlistModal] = useState(false);
  const [newShortlistTitle, setNewShortlistTitle] = useState('');
  const [shortlistErrors, setShortlistErrors] = useState<Record<string, string>>({});
  const [shortlistBusy, setShortlistBusy] = useState(false);

  // Save-to-shortlist modal
  const [saveCandidate, setSaveCandidate] = useState<TalentSearchItem | null>(null);
  const [saveTarget, setSaveTarget] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saveBusy, setSaveBusy] = useState(false);

  const query = useCareerSearch(searchQuery.trim());

  const searchRes = useCareerResource(
    `talent-search:${org.id}:${query}:${selectedExperience}:${selectedSkill}`,
    (signal: AbortSignal) =>
      isViewer
        ? Promise.resolve(null)
        : api.talent.search(
            org.id,
            {
              q: query || undefined,
              experience: EXPERIENCE[selectedExperience] as NonNullable<Parameters<typeof api.talent.search>[1]>['experience'],
              skill: selectedSkill === 'All' ? undefined : selectedSkill,
              limit: 50,
            },
            signal,
          ),
  );

  const shortlistsRes = useCareerResource(`talent-shortlists:${org.id}`, (signal: AbortSignal) =>
    isViewer ? Promise.resolve(null) : api.talent.shortlists(org.id, { limit: 100 }, signal),
  );

  const outreachRes = useCareerResource(`talent-outreach:${org.id}`, (signal: AbortSignal) =>
    isViewer ? Promise.resolve(null) : api.talent.outreach(org.id, { limit: 20 }, signal),
  );

  const jobsRes = useCareerResource(`talent-open-jobs:${org.id}`, (signal: AbortSignal) =>
    isViewer ? Promise.resolve(null) : api.jobs.list(org.id, { status: 'open', limit: 100 }, signal),
  );

  const openJobs: JobRead[] = jobsRes.data?.items || [];
  const shortlists: ShortlistRead[] = shortlistsRes.data?.items || [];

  useEffect(() => {
    const items = searchRes.data?.items as TalentSearchItem[] | undefined;
    if (!items?.length) return;
    setKnownSkills((prev) => {
      const seen = new Map(prev.map((s) => [s.toLowerCase(), s]));
      for (const c of items) {
        for (const s of c.skills || []) {
          if (!seen.has(s.toLowerCase())) seen.set(s.toLowerCase(), s);
        }
      }
      const next = [...seen.values()].sort((a, b) => a.localeCompare(b));
      return next.length === prev.length ? prev : next;
    });
  }, [searchRes.data]);

  const allSkills = useMemo(() => {
    const chips = knownSkills.slice(0, MAX_SKILL_CHIPS);
    if (selectedSkill !== 'All' && !chips.includes(selectedSkill)) chips.push(selectedSkill);
    return ['All', ...chips];
  }, [knownSkills, selectedSkill]);

  const handleHideCandidate = (id: string) => {
    setHiddenIds((prev) => new Set([...prev, id]));
    toast({ title: 'Candidate hidden from results' });
  };

  const openInvite = (
    target:
      | TalentSearchItem
      | { bulk: ShortlistRead },
  ) => {
    setInviteModalCandidate(target as typeof inviteModalCandidate);
    setSelectedJobForInvite((current) =>
      openJobs.some((j) => j.id === current) ? current : openJobs[0]?.id || '',
    );
    setInviteErrors({});
    setInviteError('');
  };

  const closeInvite = () => {
    setInviteModalCandidate(null);
    setInviteMessage('');
    setInviteErrors({});
    setInviteError('');
  };

  const handleSendInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteModalCandidate || !selectedJobForInvite) return;
    setInviteBusy(true);
    setInviteErrors({});
    setInviteError('');
    const note = inviteMessage.trim() || null;
    try {
      if ('bulk' in inviteModalCandidate && inviteModalCandidate.bulk) {
        const sl = inviteModalCandidate.bulk;
        const result = await api.talent.bulkOutreach(org.id, {
          shortlist_id: sl.id,
          job_id: selectedJobForInvite,
          note,
        });
        toast({
          title:
            `Invited ${result.invited} candidate${result.invited === 1 ? '' : 's'} from ${sl.name}` +
            (result.skipped
              ? ` · ${result.skipped} skipped (already invited, applied, private or over today's limit)`
              : ''),
        });
      } else if ('user_id' in inviteModalCandidate && inviteModalCandidate.user_id) {
        const sent = await api.talent.sendOutreach(org.id, {
          candidate_user_id: inviteModalCandidate.user_id,
          job_id: selectedJobForInvite,
          note,
        });
        toast({ title: `Application invitation sent to ${sent.candidate_name} for ${sent.job_title}` });
      }
      closeInvite();
      outreachRes.reload();
    } catch (error) {
      const fields = fieldErrorsFrom(error) as Record<string, string>;
      setInviteErrors(fields);
      if (!Object.keys(fields).length) setInviteError(talentError(error));
    } finally {
      setInviteBusy(false);
    }
  };

  const handleCreateShortlist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newShortlistTitle.trim()) return;
    setShortlistBusy(true);
    setShortlistErrors({});
    try {
      const created = await api.talent.createShortlist(org.id, { name: newShortlistTitle.trim() });
      setNewShortlistTitle('');
      setShowNewShortlistModal(false);
      toast({ title: `Created shortlist "${created.name}"` });
      shortlistsRes.reload();
    } catch (error) {
      const fields = fieldErrorsFrom(error) as Record<string, string>;
      setShortlistErrors(Object.keys(fields).length ? fields : { name: talentError(error) });
    } finally {
      setShortlistBusy(false);
    }
  };

  const openSave = (cand: TalentSearchItem) => {
    setSaveCandidate(cand);
    setSaveTarget(shortlists[0]?.id || '');
    setSaveError('');
  };

  const handleSaveToShortlist = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!saveCandidate || !saveTarget) return;
    setSaveBusy(true);
    setSaveError('');
    try {
      await api.talent.addMember(saveTarget, saveCandidate.user_id);
      const name = shortlists.find((s) => s.id === saveTarget)?.name || 'shortlist';
      toast({ title: `Saved ${saveCandidate.display_name} to ${name}` });
      setSaveCandidate(null);
      shortlistsRes.reload();
    } catch (error) {
      setSaveError(
        error instanceof ApiError && error.code === 'ALREADY_IN_SHORTLIST'
          ? `${saveCandidate.display_name} is already in this shortlist.`
          : talentError(error),
      );
    } finally {
      setSaveBusy(false);
    }
  };

  const candidates: TalentSearchItem[] = searchRes.data?.items || [];
  const filteredCandidates = candidates.filter((c) => !hiddenIds.has(c.user_id));
  const outreach = outreachRes.data;
  const remaining = outreach ? Math.max(0, outreach.daily_limit - outreach.daily_used) : null;
  const inviteTitle =
    inviteModalCandidate && 'bulk' in inviteModalCandidate && inviteModalCandidate.bulk
      ? 'Invite Shortlist to Apply'
      : 'Invite Candidate to Apply';
  const inviteSubtitle =
    inviteModalCandidate && 'bulk' in inviteModalCandidate && inviteModalCandidate.bulk
      ? `Bulk outreach to ${inviteModalCandidate.bulk.member_count} candidate${inviteModalCandidate.bulk.member_count === 1 ? '' : 's'} in ${inviteModalCandidate.bulk.name}`
      : `Direct outreach to ${inviteModalCandidate?.display_name || ''}`;

  if (isViewer) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[{ label: 'Employer', href: '/employer/dashboard' }, { label: 'Talent Sourcing' }]}
          title="Talent Sourcing & Direct Outreach"
          subtitle={`${org.name} · Talent directory`}
        />
        <Banner>Viewers cannot access talent sourcing.</Banner>
      </div>
    );
  }

  return (
    <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Employer', href: '/employer/dashboard' },
          { label: 'Talent Sourcing' },
        ]}
        title="Talent Sourcing & Direct Outreach"
        subtitle={`${org.name} · Discover opted-in, pre-vetted professionals open to startup opportunities.`}
        actions={
          <>
            {orgs.length > 1 && (
              <select
                aria-label="Switch organization"
                value={org.id}
                onChange={(e) => onSwitchOrg(e.target.value)}
                className="fm-input"
                style={{ width: 'auto', minHeight: 44 }}
              >
                {orgs.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.name}
                  </option>
                ))}
              </select>
            )}
            <Button
              variant="primary"
              onClick={() => {
                setShortlistErrors({});
                setShowNewShortlistModal(true);
              }}
            >
              <Icon name="add" size={16} />
              New Shortlist
            </Button>
          </>
        }
      />

      <Tabs
        value={activeTab}
        onValueChange={setActiveTab}
        items={[
          {
            value: 'Search',
            label: 'Search Candidates',
            content: (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16, marginTop: 12 }}>
                {/* Filter Sidebar */}
                <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
                  <Card>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
                      <h2 className="fm-card-title" style={{ margin: 0 }}>
                        Search Filters
                      </h2>

                      <div>
                        <label htmlFor="talent-search" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                          Role, Title or Keyword
                        </label>
                        <SearchPill
                          id="talent-search"
                          label="Search role, title or keyword"
                          placeholder="e.g. Designer, Kolkata, Engineer..."
                          maxLength={200}
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                        />
                      </div>

                      <div>
                        <label htmlFor="experience-filter" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                          Experience Level
                        </label>
                        <select
                          id="experience-filter"
                          value={selectedExperience}
                          onChange={(e) => setSelectedExperience(e.target.value)}
                          className="fm-input"
                        >
                          <option value="All">All Experience Tiers</option>
                          <option value="Mid">Mid-Level (2–4 yrs)</option>
                          <option value="Senior">Senior (5–7 yrs)</option>
                          <option value="Lead">Lead / Architect (8+ yrs)</option>
                        </select>
                      </div>

                      <div>
                        <span style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 8 }}>
                          Core Skill Competency
                        </span>
                        <FilterChips
                          options={allSkills.map((sk) => ({ value: sk, label: sk }))}
                          value={selectedSkill}
                          onChange={setSelectedSkill}
                          ariaLabel="Filter by skill competency"
                        />
                      </div>
                    </div>
                  </Card>

                  <Card variant="soft">
                    <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                      <Icon name="trust" size={18} style={{ flexShrink: 0, marginTop: 2 }} />
                      <div>
                        <p style={{ margin: 0, fontSize: 13, fontWeight: 600, color: 'var(--fm-ink)' }}>
                          Ethical Sourcing Guarantee
                        </p>
                        <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-muted)', lineHeight: 1.5 }}>
                          Candidate profiles exclude age, gender, religion, marital status, or photos. Only job seekers who opted in to search appear here.
                        </p>
                      </div>
                    </div>
                  </Card>
                </div>

                {/* Results Column */}
                <div style={{ flex: '2 1 460px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, fontSize: 13, color: 'var(--fm-muted)' }}>
                    <span>
                      {searchRes.data
                        ? `Showing ${filteredCandidates.length} of ${searchRes.data.total} opted-in candidates`
                        : 'Searching opted-in candidates…'}
                    </span>
                    {hiddenIds.size > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setHiddenIds(new Set());
                          toast({ title: 'Hidden candidate filters cleared' });
                        }}
                        className="fm-link"
                        style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', fontSize: 13 }}
                      >
                        Reset {hiddenIds.size} hidden profiles
                      </button>
                    )}
                  </div>

                  {searchRes.loading ? (
                    <Card>
                      <div aria-busy="true" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <span className="fm-sr-only" role="status">
                          Loading…
                        </span>
                        <SkeletonRow />
                        <SkeletonRow />
                        <SkeletonRow />
                      </div>
                    </Card>
                  ) : searchRes.error ? (
                    <Banner
                      action={
                        <Button variant="sm" onClick={searchRes.reload}>
                          Retry
                        </Button>
                      }
                    >
                      <strong>Could not search candidates.</strong> {talentError(searchRes.error)}
                    </Banner>
                  ) : filteredCandidates.length === 0 ? (
                    <Card>
                      <EmptyState
                        icon="team"
                        title="No matching candidates"
                        description={
                          query || selectedExperience !== 'All' || selectedSkill !== 'All' || hiddenIds.size
                            ? 'Try loosening your search filters or clear selected competencies to see broader candidate profiles.'
                            : 'No job seekers have opted in to talent search yet.'
                        }
                        actionLabel="Clear Filters"
                        onAction={() => {
                          setSearchQuery('');
                          setSelectedExperience('All');
                          setSelectedSkill('All');
                        }}
                      />
                    </Card>
                  ) : (
                    filteredCandidates.map((cand) => (
                      <Card key={cand.user_id}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                            <Avatar name={cand.avatar_initials || cand.display_name} size={44} />
                            <div style={{ minWidth: 0, flex: 1 }}>
                              <h3 className="fm-card-title" style={{ margin: 0 }}>
                                {cand.display_name}
                              </h3>
                              <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--fm-muted)' }}>
                                {cand.headline || 'No headline yet'}
                              </p>
                              <div style={{ marginTop: 6, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, fontSize: 12, color: 'var(--fm-muted)' }}>
                                <span>{experienceLabel(cand.total_experience_yrs)}</span>
                                <span>· {cand.current_location || 'Location not shared'}</span>
                                {cand.preferred_mode &&
                                  (MODE[cand.preferred_mode] || '').toLowerCase() !==
                                    (cand.current_location || '').toLowerCase() && (
                                    <span>· {MODE[cand.preferred_mode] || cand.preferred_mode}</span>
                                  )}
                                <Badge variant="soft">
                                  {AVAILABILITY[cand.availability] || cand.availability}
                                </Badge>
                              </div>
                            </div>
                          </div>

                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, borderTop: '1px solid var(--fm-border)', paddingTop: 12 }}>
                            {cand.skills?.length ? (
                              cand.skills.map((sk) => (
                                <Badge key={sk} variant="neutral">
                                  {sk}
                                </Badge>
                              ))
                            ) : (
                              <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>No skills listed</span>
                            )}
                          </div>

                          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderTop: '1px solid var(--fm-border)', paddingTop: 12 }}>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                              <Button variant="primary" onClick={() => openInvite(cand)}>
                                <Icon name="message" size={16} />
                                Invite to apply
                              </Button>
                              <Button variant="ghost" onClick={() => openSave(cand)}>
                                <Icon name="shortlist" size={16} />
                                Save to shortlist
                              </Button>
                            </div>
                            <Button variant="sm" onClick={() => handleHideCandidate(cand.user_id)}>
                              Hide profile
                            </Button>
                          </div>
                        </div>
                      </Card>
                    ))
                  )}
                </div>
              </div>
            ),
          },
          {
            value: 'Shortlists',
            label: `Saved Shortlists${shortlistsRes.data ? ` (${shortlistsRes.data.total})` : ''}`,
            content: (
              <div style={{ marginTop: 12 }}>
                {shortlistsRes.loading ? (
                  <Card>
                    <SkeletonRow />
                    <SkeletonRow />
                  </Card>
                ) : shortlistsRes.error ? (
                  <Banner
                    action={
                      <Button variant="sm" onClick={shortlistsRes.reload}>
                        Retry
                      </Button>
                    }
                  >
                    <strong>Could not load shortlists.</strong> {talentError(shortlistsRes.error)}
                  </Banner>
                ) : !shortlists.length ? (
                  <Card>
                    <EmptyState
                      icon="shortlist"
                      title="No shortlists yet"
                      description="Create a shortlist, then save candidates to it from search."
                      actionLabel="New Shortlist"
                      onAction={() => setShowNewShortlistModal(true)}
                    />
                  </Card>
                ) : (
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
                    {shortlists.map((sl) => (
                      <Card key={sl.id} style={{ flex: '1 1 280px', minWidth: 0 }}>
                        <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14, height: '100%' }}>
                          <div>
                            <h3 className="fm-card-title" style={{ margin: 0 }}>
                              {sl.name}
                            </h3>
                            <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                              {sl.member_count} candidate{sl.member_count === 1 ? '' : 's'} saved · Updated {formatDate(sl.updated_at)}
                            </p>
                          </div>
                          <Button
                            variant="primary"
                            disabled={!sl.member_count}
                            onClick={() => openInvite({ bulk: sl })}
                          >
                            <Icon name="message" size={16} />
                            Invite all to apply
                          </Button>
                        </div>
                      </Card>
                    ))}
                  </div>
                )}
              </div>
            ),
          },
          {
            value: 'Invitations',
            label: 'Outreach & Invitations',
            content: (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 16, marginTop: 12 }}>
                {outreachRes.loading ? (
                  <Card>
                    <SkeletonRow />
                    <SkeletonRow />
                  </Card>
                ) : outreachRes.error ? (
                  <Banner
                    action={
                      <Button variant="sm" onClick={outreachRes.reload}>
                        Retry
                      </Button>
                    }
                  >
                    <strong>Could not load outreach.</strong> {talentError(outreachRes.error)}
                  </Banner>
                ) : outreach ? (
                  <>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
                      <StatCard
                        className="fm-stat-flex"
                        label="Invitations Sent"
                        value={outreach.total}
                        icon="message"
                        hint="All time, whole team"
                      />
                      <StatCard
                        className="fm-stat-flex"
                        label="Applications Triggered"
                        value={outreach.applied_total ?? 0}
                        icon="candidates"
                        hint={
                          outreach.total
                            ? `${Math.round(((outreach.applied_total ?? 0) / outreach.total) * 100)}% of invited candidates applied`
                            : 'Invited candidates who applied'
                        }
                      />
                      <StatCard
                        className="fm-stat-flex"
                        label="Daily Outreach Remaining"
                        value={remaining}
                        icon="runway"
                        hint={`Of ${outreach.daily_limit} per day · resets at midnight UTC`}
                      />
                    </div>

                    <Card>
                      <h2 className="fm-card-title" style={{ margin: '0 0 12px' }}>
                        Recent Sourcing Outreach
                      </h2>
                      {!outreach.items.length ? (
                        <EmptyState
                          icon="message"
                          title="No invitations sent yet"
                          description="Invite a candidate from search to start your outreach history."
                          actionLabel="Browse Candidates"
                          onAction={() => setActiveTab('Search')}
                        />
                      ) : (
                        <div style={{ display: 'flex', flexDirection: 'column' }}>
                          {outreach.items.map((item, idx) => (
                            <div
                              key={item.id}
                              style={{
                                display: 'flex',
                                flexWrap: 'wrap',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: 10,
                                padding: '12px 0',
                                borderTop: idx === 0 ? '1px solid var(--fm-border)' : 'none',
                                borderBottom: '1px solid var(--fm-border)',
                              }}
                            >
                              <div style={{ minWidth: 0, flex: '1 1 240px' }}>
                                <p style={{ margin: 0, fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)' }}>
                                  {item.candidate_name}
                                </p>
                                <p style={{ margin: '2px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                                  {item.candidate_headline ? `${item.candidate_headline} · ` : ''}
                                  Invited for {item.job_title}
                                  {item.sent_by_name ? ` by ${item.sent_by_name}` : ''}
                                </p>
                              </div>
                              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                                <Badge variant={item.status === 'applied' ? 'soft' : 'neutral'}>
                                  {item.status === 'applied' ? 'Applied' : 'Pending'}
                                </Badge>
                                <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                                  {formatDate(item.created_at)}
                                </span>
                              </div>
                            </div>
                          ))}
                          {outreach.has_more && (
                            <p style={{ margin: '10px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                              Showing the {outreach.items.length} most recent of {outreach.total} invitations.
                            </p>
                          )}
                        </div>
                      )}
                    </Card>
                  </>
                ) : null}
              </div>
            ),
          },
        ]}
      />

      {/* Invite Candidate Modal */}
      <Modal
        open={Boolean(inviteModalCandidate)}
        onOpenChange={(open) => {
          if (!open) closeInvite();
        }}
        title={inviteTitle}
        description={inviteSubtitle}
      >
        <form onSubmit={handleSendInvite} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {inviteError && <Banner>{inviteError}</Banner>}

          <div>
            <label htmlFor="invite-job" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
              Select Open Position
            </label>
            {jobsRes.loading ? (
              <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)' }} role="status">
                Loading open jobs…
              </p>
            ) : jobsRes.error ? (
              <Banner
                action={
                  <Button variant="sm" onClick={jobsRes.reload}>
                    Retry
                  </Button>
                }
              >
                {talentError(jobsRes.error)}
              </Banner>
            ) : !openJobs.length ? (
              <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                No open jobs yet. Publish a job before inviting candidates to apply.
              </p>
            ) : (
              <select
                id="invite-job"
                value={selectedJobForInvite}
                onChange={(e) => setSelectedJobForInvite(e.target.value)}
                aria-invalid={Boolean(inviteErrors.job_id)}
                className="fm-input"
              >
                {openJobs.map((j) => (
                  <option key={j.id} value={j.id}>
                    {j.title} · {j.location || (j.work_mode ? MODE[j.work_mode] : '') || 'Location not set'}
                  </option>
                ))}
              </select>
            )}
            <FieldError>{inviteErrors.job_id}</FieldError>
          </div>

          <div>
            <label htmlFor="invite-msg" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
              Personal Invitation Note
            </label>
            <textarea
              id="invite-msg"
              rows={4}
              maxLength={2000}
              value={inviteMessage}
              onChange={(e) => setInviteMessage(e.target.value)}
              placeholder={`Hi! We noticed your track record and think you'd be a great fit for ${org.name}...`}
              aria-invalid={Boolean(inviteErrors.note)}
              className="fm-input"
              style={{ minHeight: 96, paddingTop: 10, paddingBottom: 10 }}
            />
            <FieldError>{inviteErrors.note}</FieldError>
            {remaining !== null && outreach && (
              <p style={{ margin: '6px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                {remaining} of {outreach.daily_limit} invitations left today (resets at midnight UTC).
              </p>
            )}
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button variant="ghost" onClick={closeInvite}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={inviteBusy} disabled={!selectedJobForInvite}>
              <Icon name="message" size={16} />
              {inviteBusy ? 'Sending…' : 'Send Invitation'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* New Shortlist Modal */}
      <Modal
        open={showNewShortlistModal}
        onOpenChange={setShowNewShortlistModal}
        title="Create New Shortlist"
      >
        <form onSubmit={handleCreateShortlist} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div>
            <label htmlFor="shortlist-title" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
              Shortlist Name
            </label>
            <input
              id="shortlist-title"
              type="text"
              required
              maxLength={120}
              value={newShortlistTitle}
              onChange={(e) => setNewShortlistTitle(e.target.value)}
              placeholder="e.g. Q4 Senior Design Leads"
              aria-invalid={Boolean(shortlistErrors.name)}
              className="fm-input"
            />
            <FieldError>{shortlistErrors.name}</FieldError>
          </div>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button variant="ghost" onClick={() => setShowNewShortlistModal(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={shortlistBusy}>
              Create Shortlist
            </Button>
          </div>
        </form>
      </Modal>

      {/* Save to Shortlist Modal */}
      <Modal
        open={Boolean(saveCandidate)}
        onOpenChange={(open) => {
          if (!open) setSaveCandidate(null);
        }}
        title={saveCandidate ? `Save ${saveCandidate.display_name} to a Shortlist` : 'Save to Shortlist'}
      >
        <form onSubmit={handleSaveToShortlist} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {shortlistsRes.loading ? (
            <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)' }} role="status">
              Loading shortlists…
            </p>
          ) : shortlistsRes.error ? (
            <Banner
              action={
                <Button variant="sm" onClick={shortlistsRes.reload}>
                  Retry
                </Button>
              }
            >
              {talentError(shortlistsRes.error)}
            </Banner>
          ) : !shortlists.length ? (
            <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
              You have no shortlists yet. Create one first, then save candidates to it.
            </p>
          ) : (
            <div>
              <label htmlFor="save-shortlist" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
                Shortlist
              </label>
              <select
                id="save-shortlist"
                value={saveTarget}
                onChange={(e) => setSaveTarget(e.target.value)}
                className="fm-input"
              >
                {shortlists.map((sl) => (
                  <option key={sl.id} value={sl.id}>
                    {sl.name} ({sl.member_count})
                  </option>
                ))}
              </select>
            </div>
          )}
          <FieldError>{saveError}</FieldError>
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            {!shortlists.length && !shortlistsRes.loading ? (
              <Button
                variant="ghost"
                onClick={() => {
                  setSaveCandidate(null);
                  setShowNewShortlistModal(true);
                }}
              >
                <Icon name="add" size={16} />
                New Shortlist
              </Button>
            ) : (
              <Button variant="ghost" onClick={() => setSaveCandidate(null)}>
                Cancel
              </Button>
            )}
            <Button type="submit" variant="primary" loading={saveBusy} disabled={!saveTarget}>
              <Icon name="shortlist" size={16} />
              Save
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

function EmployerTalentContent() {
  const { user, loading: authLoading, hasRole } = useAuth() as {
    user: AuthUser | null;
    loading: boolean;
    hasRole: (role: string) => boolean;
  };
  const params = useSearchParams();
  const pathname = usePathname();
  const router = useRouter();
  const selectedOrgId = params.get('org_id');

  const allowed =
    hasRole('employer') ||
    Boolean(
      user?.organizations?.some((o) =>
        ['employer'].includes(String(o.type || o.membership_type || '')),
      ),
    );

  const [orgState, setOrgState] = useState<{
    loading: boolean;
    orgs: OrganizationRead[];
    error: string;
  }>({ loading: true, orgs: [], error: '' });
  const [orgRetry, setOrgRetry] = useState(0);

  useEffect(() => {
    if (authLoading) return;
    if (!user || !allowed) {
      setOrgState({ loading: false, orgs: [], error: '' });
      return;
    }
    const controller = new AbortController();
    setOrgState({ loading: true, orgs: [], error: '' });
    api.organizations
      .mine(controller.signal)
      .then((orgs) => {
        if (!controller.signal.aborted) {
          setOrgState({
            loading: false,
            orgs: orgs.filter((o) => o.type === 'employer' && o.status === 'active'),
            error: '',
          });
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setOrgState({ loading: false, orgs: [], error: jobError(err) });
        }
      });
    return () => controller.abort();
  }, [authLoading, user, allowed, orgRetry]);

  const org = useMemo(() => {
    if (selectedOrgId) {
      return orgState.orgs.find((o) => o.id === selectedOrgId) ?? null;
    }
    return orgState.orgs.length === 1 ? orgState.orgs[0] : null;
  }, [orgState.orgs, selectedOrgId]);

  if (authLoading || orgState.loading) {
    return <EmployerTalentSkeletonContent />;
  }

  if (orgState.error) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[{ label: 'Employer', href: '/employer/dashboard' }, { label: 'Talent Sourcing' }]}
          title="Talent Sourcing & Direct Outreach"
          subtitle="Discover opted-in, pre-vetted professionals open to startup opportunities."
        />
        <Banner
          action={
            <Button variant="sm" onClick={() => setOrgRetry((n) => n + 1)}>
              Retry
            </Button>
          }
        >
          <strong>Could not load your organizations.</strong> {orgState.error}
        </Banner>
      </div>
    );
  }

  if (!orgState.orgs.length) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[{ label: 'Employer', href: '/employer/dashboard' }, { label: 'Talent Sourcing' }]}
          title="Talent Sourcing & Direct Outreach"
          subtitle="Discover opted-in, pre-vetted professionals open to startup opportunities."
        />
        <Card variant="lg">
          <EmptyState
            icon="team"
            title="No active employer organization"
            description="Create or activate an employer organization before sourcing talent."
            actionLabel="View Organization Profile"
            actionHref="/employer/profile"
          />
        </Card>
      </div>
    );
  }

  if (!org) {
    return (
      <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[{ label: 'Employer', href: '/employer/dashboard' }, { label: 'Talent Sourcing' }]}
          title="Talent Sourcing & Direct Outreach"
          subtitle="Select an organization to source talent."
        />
        <Card variant="lg">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 420 }}>
            <label htmlFor="talent-org-select" style={{ fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)' }}>
              Organization
            </label>
            <select
              id="talent-org-select"
              value=""
              onChange={(e) => router.push(`${pathname}?org_id=${encodeURIComponent(e.target.value)}`)}
              className="fm-input"
            >
              <option value="" disabled>
                Select an organization
              </option>
              {orgState.orgs.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.name}
                </option>
              ))}
            </select>
          </div>
        </Card>
      </div>
    );
  }

  return (
    <TalentSourcingInner
      key={org.id}
      org={org}
      orgs={orgState.orgs}
      onSwitchOrg={(id) => router.push(`${pathname}?org_id=${encodeURIComponent(id)}`)}
    />
  );
}

export default function EmployerTalentPage() {
  return (
    <ToastProvider>
      <AppShell role="employer">
        <Suspense fallback={<EmployerTalentSkeletonContent />}>
          <EmployerTalentContent />
        </Suspense>
      </AppShell>
    </ToastProvider>
  );
}
