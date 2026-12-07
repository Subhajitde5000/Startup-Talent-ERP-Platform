'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { NoStartupOrg } from '../../../components';
import { useAuth } from '@/lib/auth-context';
import { api, ApiError } from '@/lib/api/client';
import {
  AppShell,
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  Icon,
  PageHeader,
  Popover,
  ProgressBar,
  ProgressRing,
  SearchPill,
  SkeletonTable,
  StageStepper,
  StatCard,
  Tabs,
  ToastProvider,
} from '@/components/ui/index';
import { StartupDashboardSkeleton } from './loading';

// Step 5g: the dashboard reads one aggregate payload. The stage labels and
// order mirror the backend enum (idea -> mature).
const STAGE_ORDER = ['idea', 'prototype', 'early_revenue', 'growth', 'mature'];
const STAGE_LABEL = {
  idea: 'Idea',
  prototype: 'Prototype',
  early_revenue: 'Early revenue',
  growth: 'Growth',
  mature: 'Mature',
};
const STAGE_STEPS = STAGE_ORDER.map((id) => ({ id, label: STAGE_LABEL[id] }));

const fmtMoney = (value, currency) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  try {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: currency || 'INR',
      maximumFractionDigits: n >= 100000 ? 1 : 0,
      notation: n >= 10000000 ? 'compact' : 'standard',
    }).format(n);
  } catch {
    return String(n);
  }
};

const fmtRunway = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return `${n % 1 === 0 ? n : n.toFixed(1)} months`;
};

const metricOf = (metrics, key) => (metrics || []).find((m) => m.metric_key === key) || null;
const fmtCount = (n) => (typeof n === 'number' ? n : 0);

const relativeTime = (iso) => {
  if (!iso) return '';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const mins = Math.round((Date.now() - then) / 60000);
  if (mins < 1) return 'Just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
};

const fmtDay = (iso) => {
  if (!iso) return '';
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
};

const isSignedOff = (s) => s === 'signed_off';

const STATUS_LABEL = {
  todo: 'To do',
  in_progress: 'In progress',
  in_review: 'In review',
  blocked: 'Blocked',
  done: 'Done',
};

const CRITERIA_STATUS_META = {
  signed_off: { label: 'Signed off', variant: 'soft' },
  submitted: { label: 'Awaiting sign-off', variant: 'warn' },
  rejected: { label: 'Needs work', variant: 'warn' },
  in_progress: { label: 'In progress', variant: 'neutral' },
  not_started: { label: 'Not started', variant: 'neutral' },
};

function greetingForHour(hour) {
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export default function StartupDashboard() {
  const { user } = useAuth();
  const [search, setSearch] = useState('');
  const [orgChecked, setOrgChecked] = useState(false);
  const [hasOrg, setHasOrg] = useState(true);
  const [orgName, setOrgName] = useState('');

  const [summary, setSummary] = useState(null);
  const [summaryStatus, setSummaryStatus] = useState('loading');
  const [summaryError, setSummaryError] = useState('');

  const [criteria, setCriteria] = useState([]);
  const [criteriaStatus, setCriteriaStatus] = useState('idle');
  const [criteriaError, setCriteriaError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    setSummaryStatus('loading');
    setCriteriaStatus('idle');
    setCriteria([]);
    (async () => {
      let startup = null;
      try {
        const orgs = await api.organizations.mine();
        startup = orgs.find((o) => o.type === 'startup') || null;
      } catch (err) {
        if (!alive) return;
        setHasOrg(true);
        setSummaryError(err instanceof ApiError ? err.message : 'Could not load your organization.');
        setSummaryStatus('error');
        setOrgChecked(true);
        return;
      }
      if (!alive) return;
      if (!startup) {
        setHasOrg(false);
        setOrgChecked(true);
        return;
      }
      setHasOrg(true);
      setOrgName(startup.name || '');
      setOrgChecked(true);

      try {
        const data = await api.dashboard.summary(startup.id);
        if (!alive) return;
        setSummary(data);
        setSummaryStatus('ready');
        setCriteriaStatus('loading');
        try {
          const board = await api.stage.criteria(startup.id, data.stage.stage);
          if (!alive) return;
          setCriteria(board.items.filter((i) => i.is_exit_criterion));
          setCriteriaStatus('ready');
        } catch (err) {
          if (!alive) return;
          setCriteriaError(err instanceof ApiError ? err.message : 'Could not load the stage checklist.');
          setCriteriaStatus('error');
        }
      } catch (err) {
        if (!alive) return;
        setSummaryError(err instanceof ApiError ? err.message : 'Could not load your dashboard.');
        setSummaryStatus('error');
      }
    })();
    return () => {
      alive = false;
    };
  }, [reloadKey]);

  const stageKey = summary?.stage?.stage || null;
  const stageLabel = stageKey ? STAGE_LABEL[stageKey] || stageKey : '';
  const stageIndex = stageKey ? STAGE_ORDER.indexOf(stageKey) : -1;
  const nextStage =
    stageIndex >= 0 && stageIndex < STAGE_ORDER.length - 1
      ? STAGE_LABEL[STAGE_ORDER[stageIndex + 1]]
      : null;

  const criteriaTotal = summary?.stage?.exit_criteria_total ?? 0;
  const criteriaDone = summary?.stage?.exit_criteria_signed_off ?? 0;
  const criteriaPct = criteriaTotal ? Math.round((criteriaDone / criteriaTotal) * 100) : 0;

  const mrr = metricOf(summary?.metrics, 'mrr');
  const burn = metricOf(summary?.metrics, 'burn');
  const runway = metricOf(summary?.metrics, 'runway_months');
  const moneyRestricted = (summary?.restricted || []).length > 0;
  const readinessPct = summary?.readiness?.readiness_pct;
  const signedOffRemaining = summary?.readiness?.signed_off_remaining;
  const nextMilestone = summary?.milestones?.next || null;
  const teamMembers = summary?.team?.members || [];

  const q = search.trim().toLowerCase();
  const taskItems = (summary?.tasks?.items || []).filter((t) =>
    q ? (t.title || '').toLowerCase().includes(q) : true
  );
  const activity = (summary?.recent_activity || []).filter((a) =>
    q ? `${a.summary || ''} ${a.actor_name || ''}`.toLowerCase().includes(q) : true
  );

  const unavailableReason = (key) => (summary?.unavailable || []).find((u) => u.key === key) || null;
  const stageCriteriaDone = criteria.filter((c) => isSignedOff(c.status)).length;
  const checklistPct = criteria.length ? Math.round((stageCriteriaDone / criteria.length) * 100) : 0;

  const firstName = user?.display_name ? user.display_name.split(' ')[0] : '';
  const greeting = `${greetingForHour(new Date().getHours())}${firstName ? `, ${firstName}` : ''}`;

  return (
    <ToastProvider>
      <AppShell role="startup" userName={user?.display_name} userAvatarUrl={user?.avatar_url}>
        {orgChecked && !hasOrg ? (
          <NoStartupOrg title="No active startup organization" />
        ) : summaryStatus === 'loading' ? (
          <StartupDashboardSkeleton />
        ) : summaryStatus === 'error' ? (
          <>
            <PageHeader
              breadcrumbs={[{ label: orgName ? `${orgName} · Workspace` : 'Startup Workspace' }]}
              title={greeting}
              subtitle="Here’s your startup’s progress and what’s next."
              actions={
                <Link href="/startup/team" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
                  <Icon name="add" size={16} />
                  Invite a teammate
                </Link>
              }
            />
            <Card variant="warn" role="alert">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
                <div>
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                    Could not load your dashboard
                  </h2>
                  <p style={{ margin: '4px 0 0', fontSize: 14 }}>{summaryError}</p>
                </div>
                <Button variant="dark" onClick={() => setReloadKey((k) => k + 1)}>
                  Retry
                </Button>
              </div>
            </Card>
          </>
        ) : (
          <>
            <PageHeader
              breadcrumbs={[{ label: orgName ? `${orgName} · Workspace` : 'Startup Workspace' }]}
              title={greeting}
              subtitle="Here’s your startup’s progress and what’s next."
              actions={
                <>
                  <SearchPill
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder="Filter tasks & activity…"
                    label="Filter tasks and activity"
                  />
                  <Link href="/startup/team" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
                    <Icon name="add" size={16} />
                    Invite a teammate
                  </Link>
                </>
              }
            />

            {/* Row 1: Hero Stage Card + Investment Readiness (2:1) */}
            <div className="fm-row">
              <Card variant="hero" style={{ flex: '2 1 520px', display: 'flex', flexDirection: 'column', gap: 20 }}>
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}>
                  <div>
                    <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#BFD8CB' }}>
                      Current stage
                    </div>
                    <div className="fm-display" style={{ fontSize: 48, lineHeight: 1.05, letterSpacing: '-0.035em', marginTop: 6 }}>
                      {stageLabel || '—'}
                    </div>
                    <p style={{ margin: '8px 0 0', color: '#DCEBE3', fontSize: 14 }}>
                      {nextStage ? (
                        criteriaTotal > 0 ? (
                          <>
                            Next stage: <strong style={{ color: 'var(--fm-cream)' }}>{nextStage}</strong> · {criteriaDone} of {criteriaTotal} exit criteria met
                          </>
                        ) : (
                          <>
                            Next stage: <strong style={{ color: 'var(--fm-cream)' }}>{nextStage}</strong> · Set exit criteria in the stage toolkit
                          </>
                        )
                      ) : (
                        <>You’ve reached the <strong style={{ color: 'var(--fm-cream)' }}>{stageLabel}</strong> stage.</>
                      )}
                    </p>
                  </div>
                  <Link href="/startup/stage" className="fm-btn fm-btn--light" style={{ color: 'var(--fm-green-deep)' }}>
                    View exit criteria
                    <Icon name="openElsewhere" size={16} />
                  </Link>
                </div>

                <ProgressBar value={criteriaPct} label="Stage exit criteria progress" />

                <StageStepper steps={STAGE_STEPS} currentIndex={stageIndex >= 0 ? stageIndex : 0} />
              </Card>

              <Card variant="lg" style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                    Investment readiness
                  </h2>
                  <Popover
                    trigger={
                      <button
                        type="button"
                        aria-label="More readiness details"
                        className="fm-btn fm-btn--ghost fm-btn--icon"
                        style={{ minHeight: 36, width: 36 }}
                      >
                        <Icon name="more" size={16} />
                      </button>
                    }
                    align="end"
                  >
                    <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)', maxWidth: 240 }}>
                      {unavailableReason('readiness_breakdown')?.reason ||
                        'The readiness score is stored as one figure.'}
                    </p>
                  </Popover>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap' }}>
                  <ProgressRing
                    value={readinessPct ?? 0}
                    label={readinessPct === null || readinessPct === undefined ? '—' : `${readinessPct}`}
                    sublabel="out of 100"
                  />
                  <div style={{ flex: '1 1 140px', display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {summary?.readiness?.criteria_total > 0 ? (
                      <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                        <strong style={{ color: 'var(--fm-ink)' }}>
                          {summary.readiness.criteria_signed_off} of {summary.readiness.criteria_total}
                        </strong>{' '}
                        readiness criteria signed off.
                      </p>
                    ) : (
                      <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                        Start signing off readiness items to build your score.
                      </p>
                    )}
                    <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
                      <Icon name="runway" size={15} />
                      {summary?.readiness?.is_ready
                        ? 'Readiness is complete.'
                        : `${signedOffRemaining ?? 0} item${signedOffRemaining === 1 ? '' : 's'} left for sign-off`}
                    </p>
                  </div>
                </div>

                <div>
                  <Link href="/startup/readiness" className="fm-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    Improve your score
                    <Icon name="next" size={15} />
                  </Link>
                </div>
              </Card>
            </div>

            {/* Row 2: 3 Stat Cards */}
            <div className="fm-row">
              <div style={{ flex: '1 1 240px' }}>
                <StatCard
                  label="Monthly recurring revenue"
                  icon="revenue"
                  value={moneyRestricted ? undefined : mrr ? fmtMoney(mrr.value, mrr.currency) : undefined}
                  hint={
                    moneyRestricted
                      ? 'Hidden for your role'
                      : mrr
                      ? 'Startup-reported, latest period'
                      : undefined
                  }
                  actionLabel={!moneyRestricted && !mrr ? 'Report monthly revenue' : undefined}
                  actionHref={!moneyRestricted && !mrr ? '/startup/analytics' : undefined}
                />
              </div>
              <div style={{ flex: '1 1 240px' }}>
                <StatCard
                  label="Runway"
                  icon="runway"
                  value={moneyRestricted ? undefined : runway ? fmtRunway(runway.value) : undefined}
                  hint={
                    moneyRestricted
                      ? 'Hidden for your role'
                      : burn
                      ? `Burn ${fmtMoney(burn.value, burn.currency)} / mo`
                      : undefined
                  }
                  actionLabel={!moneyRestricted && !burn ? 'Report monthly burn' : undefined}
                  actionHref={!moneyRestricted && !burn ? '/startup/analytics' : undefined}
                />
              </div>
              <div style={{ flex: '1 1 240px' }}>
                <StatCard
                  label="My open tasks"
                  icon="tasks"
                  value={fmtCount(summary?.tasks?.total_open)}
                  hint={
                    summary?.tasks
                      ? `${summary.tasks.due_this_week} due this week${
                          summary.tasks.overdue ? ` · ${summary.tasks.overdue} overdue` : ''
                        }`
                      : 'View your task list'
                  }
                />
              </div>
            </div>

            {/* Row 3: Content Row (1.5:1) */}
            <div className="fm-row" style={{ alignItems: 'flex-start' }}>
              <div style={{ flex: '1.5 1 480px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
                {/* Stage Checklist */}
                <Card>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
                    <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                      Stage checklist: {stageLabel || '—'}
                    </h2>
                    <Link href="/startup/stage" className="fm-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13 }}>
                      Open stage toolkit
                      <Icon name="next" size={14} />
                    </Link>
                  </div>

                  {criteriaStatus === 'loading' && <SkeletonTable rows={4} />}

                  {criteriaStatus === 'error' && (
                    <div role="alert" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                      <p style={{ margin: 0, color: 'var(--fm-muted)' }}>{criteriaError}</p>
                      <div>
                        <Button variant="dark" onClick={() => setReloadKey((k) => k + 1)}>
                          Retry
                        </Button>
                      </div>
                    </div>
                  )}

                  {criteriaStatus === 'ready' && criteria.length === 0 && (
                    <EmptyState
                      icon="stageToolkit"
                      title="No exit criteria yet"
                      description="Define exit criteria for this stage so your team and mentors can track sign-off."
                      actionLabel="Set exit criteria"
                      actionHref="/startup/stage"
                    />
                  )}

                  {criteriaStatus === 'ready' && criteria.length > 0 && (
                    <>
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--fm-muted)', marginBottom: 8 }}>
                        <span>{stageCriteriaDone} of {criteria.length} exit criteria signed off</span>
                        <span style={{ fontWeight: 600, color: 'var(--fm-ink)' }}>{checklistPct}%</span>
                      </div>
                      <ProgressBar value={checklistPct} label="Stage checklist progress" className="mb-4" />
                      <div style={{ marginTop: 14 }}>
                        {criteria.map((c) => {
                          const done = isSignedOff(c.status);
                          const meta = CRITERIA_STATUS_META[c.status] || CRITERIA_STATUS_META.not_started;
                          return (
                            <div key={c.id} className={`fm-check ${done ? 'fm-check--done' : ''}`.trim()}>
                              <span className="fm-check__box" aria-hidden="true">
                                {done && <Icon name="done" size={13} />}
                              </span>
                              <span className="fm-check__label">{c.title}</span>
                              <Badge variant={meta.variant}>{meta.label}</Badge>
                            </div>
                          );
                        })}
                      </div>
                    </>
                  )}
                </Card>

                {/* Tasks & Milestones */}
                <Card>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
                    <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                      Tasks &amp; milestones
                    </h2>
                    <Link href="/startup/tasks" className="fm-btn fm-btn--sm" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <Icon name="add" size={14} />
                      New task
                    </Link>
                  </div>

                  <Tabs
                    items={[
                      {
                        value: 'tasks',
                        label: 'My tasks',
                        content:
                          taskItems.length === 0 ? (
                            <EmptyState
                              icon="tasks"
                              title={q ? 'No matching tasks' : 'Nothing open right now'}
                              description={
                                q
                                  ? 'Try clearing your filter or create a new task.'
                                  : 'Tasks assigned to you will appear here with due dates and status.'
                              }
                              actionLabel="Open tasks"
                              actionHref="/startup/tasks"
                            />
                          ) : (
                            <div>
                              {taskItems.map((t) => (
                                <Link
                                  key={t.id}
                                  href="/startup/tasks"
                                  className="fm-check"
                                  style={{ textDecoration: 'none' }}
                                >
                                  <span className="fm-check__label">{t.title}</span>
                                  <Badge variant="neutral">{STATUS_LABEL[t.status] || t.status}</Badge>
                                  <Badge variant={t.is_overdue || t.is_due_today ? 'warn' : 'neutral'}>
                                    {t.is_overdue ? 'Overdue' : t.is_due_today ? 'Due today' : fmtDay(t.due_on) || 'No date'}
                                  </Badge>
                                </Link>
                              ))}
                            </div>
                          ),
                      },
                      {
                        value: 'milestones',
                        label: 'Milestones',
                        content: nextMilestone ? (
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, padding: '12px 0' }}>
                            <div>
                              <div style={{ fontWeight: 600 }}>{nextMilestone.name}</div>
                              <div style={{ fontSize: 13, color: 'var(--fm-muted)', marginTop: 2 }}>
                                {fmtDay(nextMilestone.target_date) || 'No date'}
                                {nextMilestone.status ? ` · ${nextMilestone.status.replace(/_/g, ' ')}` : ''}
                              </div>
                            </div>
                            <Link href="/startup/tasks" className="fm-btn fm-btn--sm">
                              View milestones
                            </Link>
                          </div>
                        ) : (
                          <EmptyState
                            icon="calendar"
                            title="No upcoming milestone"
                            description={
                              summary?.milestones?.total > 0
                                ? `${summary.milestones.total} milestone${summary.milestones.total === 1 ? '' : 's'} tracked, none still ahead.`
                                : 'Add your next milestone so the team stays aligned on key dates.'
                            }
                            actionLabel="Add milestone"
                            actionHref="/startup/tasks"
                          />
                        ),
                      },
                    ]}
                  />
                </Card>
              </div>

              {/* Right Column */}
              <div style={{ flex: '1 1 320px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
                {/* Recent Activity */}
                <Card>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
                    <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                      Recent activity
                    </h2>
                    <Link href="/startup/analytics" className="fm-link" style={{ fontSize: 13 }}>
                      View all
                    </Link>
                  </div>

                  {activity.length === 0 ? (
                    <EmptyState
                      icon="activity"
                      title={q ? 'No matching activity' : 'No recorded activity yet'}
                      description="Task, milestone, and readiness changes will appear here as your team works."
                      actionLabel="View analytics"
                      actionHref="/startup/analytics"
                    />
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      {activity.map((a, i) => {
                        const isPositive =
                          a.event_type.includes('sign_off') || a.event_type.includes('completed');
                        const iconName = isPositive
                          ? 'done'
                          : a.event_type.includes('task')
                          ? 'tasks'
                          : a.event_type.includes('milestone')
                          ? 'calendar'
                          : 'message';
                        return (
                          <div
                            key={`${a.event_type}-${a.created_at}-${i}`}
                            className="fm-check"
                            style={{ alignItems: 'flex-start' }}
                          >
                            <span className="fm-stat__icon" aria-hidden="true">
                              <Icon name={iconName} size={16} />
                            </span>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontSize: 13 }}>
                                {a.link_url ? (
                                  <Link href={a.link_url} className="fm-link" style={{ color: 'var(--fm-ink)', fontWeight: 500 }}>
                                    {a.summary}
                                  </Link>
                                ) : (
                                  a.summary
                                )}
                              </div>
                              <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                                {a.actor_name ? `${a.actor_name} · ` : ''}
                                {relativeTime(a.created_at)}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </Card>

                {/* Team */}
                <Card>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
                    <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                      Team
                    </h2>
                    <Link href="/startup/team" className="fm-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13 }}>
                      Manage team
                      <Icon name="next" size={14} />
                    </Link>
                  </div>

                  {teamMembers.length === 0 ? (
                    <EmptyState
                      icon="team"
                      title="No teammates yet"
                      description="Invite co-founders or team members to collaborate on tasks and readiness."
                      actionLabel="Invite a teammate"
                      actionHref="/startup/team"
                    />
                  ) : (
                    <>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                          {teamMembers.slice(0, 5).map((m) => (
                            <Avatar key={m.user_id} name={m.display_name || 'Member'} size={34} />
                          ))}
                          {teamMembers.length > 5 && (
                            <Badge variant="neutral">+{teamMembers.length - 5}</Badge>
                          )}
                        </div>
                        <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                          {summary.team.active_members} active
                          {summary.team.pending_invites > 0 ? ` · ${summary.team.pending_invites} invited` : ''}
                        </span>
                      </div>

                      <div>
                        {teamMembers.slice(0, 4).map((m) => (
                          <div key={m.user_id} className="fm-check" style={{ justifyContent: 'space-between' }}>
                            <span style={{ fontWeight: 500, fontSize: 13 }}>{m.display_name || 'Member'}</span>
                            <Badge variant="neutral" style={{ textTransform: 'capitalize' }}>
                              {m.role}
                            </Badge>
                          </div>
                        ))}
                      </div>
                    </>
                  )}
                </Card>
              </div>
            </div>
          </>
        )}
      </AppShell>
    </ToastProvider>
  );
}
