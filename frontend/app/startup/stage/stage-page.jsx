'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '@/lib/auth-context';
import { api, ApiError } from '@/lib/api/client';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  EmptyState,
  Icon,
  Modal,
  PageHeader,
  ProgressBar,
  ProgressRing,
  SkeletonCard,
  SkeletonTable,
  StageStepper,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { StagePageSkeleton } from './loading';

const stages = [
  {
    id: 'idea',
    title: 'Idea',
    focus: 'Validate the problem and market',
    goal: 'Validated problem and a defined target customer.',
    tools: [
      ['Idea canvas'],
      ['Interview tracker'],
      ['Market sizing'],
      ['Co-founder search'],
      ['Customer persona'],
    ],
    resources: ['Problem interview guide', 'Idea validation canvas', 'Market sizing primer', 'Founder matching sessions'],
  },
  {
    id: 'prototype',
    title: 'Prototype',
    focus: 'Build and test an MVP',
    goal: 'A working MVP with first test users.',
    tools: [
      ['Roadmap & sprint board'],
      ['Prototype & feedback log'],
      ['User-testing tracker'],
      ['Grants & incubators'],
    ],
    resources: ['MVP scope worksheet', 'Usability testing guide', 'Prototype test checklist', 'Incubator application calendar'],
  },
  {
    id: 'early-revenue',
    title: 'Early revenue',
    focus: 'Prove traction',
    goal: 'Recurring revenue and a repeatable sales motion.',
    tools: [
      ['Customer & sales pipeline'],
      ['Revenue & burn'],
      ['KPI tracker'],
      ['Hiring requests'],
    ],
    resources: ['Sales playbook template', 'Unit economics calculator', 'Investor update template', 'Founder sales workshop'],
  },
  {
    id: 'growth',
    title: 'Growth',
    focus: 'Scale a repeatable engine',
    goal: 'Repeatable growth with healthy unit economics.',
    tools: [
      ['Growth dashboard'],
      ['Channel experiments'],
      ['Hiring plan'],
      ['Investor updates'],
    ],
    resources: ['Growth playbook template', 'Channel experiment canvas', 'Hiring plan worksheet', 'Investor update examples'],
  },
  {
    id: 'mature',
    title: 'Mature',
    focus: 'Scale and raise growth capital',
    goal: 'Ongoing growth, stronger governance and growth capital readiness.',
    tools: [
      ['Finance & cap table'],
      ['HR & payroll basics'],
      ['Board & investor reporting'],
      ['Data room'],
    ],
    resources: ['Board pack template', 'Cap table guide', 'Data room checklist', 'Growth fundraising briefing'],
  },
];

const paths = [
  '/startup/stage/idea',
  '/startup/stage/prototype',
  '/startup/stage/early-revenue',
  '/startup/stage/growth',
  '/startup/stage/mature',
];

const STAGE_STEPS = stages.map((s) => ({ id: s.id, label: s.title }));

const API_TO_URL = {
  idea: 'idea',
  prototype: 'prototype',
  early_revenue: 'early-revenue',
  growth: 'growth',
  mature: 'mature',
};

const EDIT_ROLES = ['owner', 'admin', 'member'];

const TOOL_ICON_NAME = {
  idea_canvas: 'stageToolkit',
  interview_tracker: 'team',
  market_sizing: 'analytics',
  customer_persona: 'tasks',
  roadmap_sprint_board: 'tasks',
  prototype_feedback_log: 'readiness',
  user_testing_tracker: 'team',
  grants_incubators: 'startupProfile',
  sales_pipeline: 'hiring',
  revenue_burn: 'commitments',
  kpi_tracker: 'analytics',
  hiring_requests: 'team',
  growth_dashboard: 'analytics',
  channel_experiments: 'stageToolkit',
  hiring_plan: 'team',
  investor_updates: 'notifications',
  finance_cap_table: 'commitments',
  hr_payroll: 'team',
  board_investor_reporting: 'documents',
  data_room: 'documents',
};

const STAGE_LABEL = {
  idea: 'Idea',
  prototype: 'Prototype',
  early_revenue: 'Early revenue',
  growth: 'Growth',
  mature: 'Mature',
};

const TOOL_STATUS_LABEL = {
  not_started: 'Not started',
  in_progress: 'In progress',
  done: 'Complete',
};

const CRITERION_LABEL = {
  not_started: 'Not started',
  in_progress: 'In progress',
  submitted: 'Submitted for review',
  signed_off: 'Approved',
  rejected: 'Changes requested',
};

function criterionBadgeVariant(status) {
  if (status === 'signed_off') return 'soft';
  if (status === 'submitted' || status === 'rejected') return 'warn';
  return 'neutral';
}

function StagePageInner({ stage }) {
  const isOverview = stage === 'overview';
  const { user } = useAuth();
  const { toast } = useToast();

  const [org, setOrg] = useState(null);
  const [profile, setProfile] = useState(null);
  const [loadStatus, setLoadStatus] = useState('loading');
  const [tool, setTool] = useState(null);
  const [request, setRequest] = useState(false);
  const [savingStage, setSavingStage] = useState(false);
  const [note, setNote] = useState('');

  const [summary, setSummary] = useState(null);
  const [criteria, setCriteria] = useState([]);
  const [criteriaPhase, setCriteriaPhase] = useState('loading');
  const [history, setHistory] = useState([]);
  const [historyPhase, setHistoryPhase] = useState('loading');
  const [tools, setTools] = useState([]);
  const [toolsPhase, setToolsPhase] = useState('loading');

  const [toolStatus, setToolStatus] = useState('not_started');
  const [toolProgress, setToolProgress] = useState(0);
  const [toolNotes, setToolNotes] = useState('');
  const [savingTool, setSavingTool] = useState(false);
  const [toolError, setToolError] = useState('');

  const notify = (title, variant = 'default') => toast({ title, variant });

  const loadSummary = async (orgId) => {
    try {
      setSummary(await api.stage.summary(orgId));
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not load the stage summary.', 'warn');
    }
  };

  const loadHistory = async (orgId) => {
    setHistoryPhase('loading');
    try {
      const page = await api.stage.history(orgId, { limit: 20 });
      setHistory(page.items);
      setHistoryPhase('ready');
    } catch {
      setHistoryPhase('error');
    }
  };

  const loadCriteria = async (orgId, apiStage) => {
    setCriteriaPhase('loading');
    try {
      const board = await api.stage.criteria(orgId, apiStage);
      setCriteria(board.items);
      setCriteriaPhase('ready');
    } catch {
      setCriteriaPhase('error');
    }
  };

  const loadTools = async (orgId, apiStage) => {
    setToolsPhase('loading');
    try {
      const board = await api.stage.tools(orgId, apiStage);
      setTools(board.items);
      setToolsPhase('ready');
    } catch {
      setToolsPhase('error');
    }
  };

  const load = async () => {
    setLoadStatus('loading');
    try {
      const orgs = await api.organizations.mine();
      const startup = orgs.find((o) => o.type === 'startup') || null;
      if (!startup) {
        setLoadStatus('none');
        return;
      }
      const prof = await api.startupProfile.get(startup.id);
      setOrg(startup);
      setProfile(prof);
      setLoadStatus('ready');
      loadSummary(startup.id);
      loadHistory(startup.id);
    } catch (err) {
      setLoadStatus('error');
      notify(err instanceof ApiError ? err.message : 'Could not load your stage.', 'warn');
    }
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const storedUrlId = profile ? API_TO_URL[profile.stage] || 'idea' : null;
  const storedIdx = storedUrlId ? Math.max(stages.findIndex((s) => s.id === storedUrlId), 0) : -1;
  const idx = isOverview ? Math.max(storedIdx, 0) : Math.max(stages.findIndex((s) => s.id === stage), 0);
  const current = stages[idx];
  const canEdit = !!org && EDIT_ROLES.includes(org.my_role);
  const nextStage = storedIdx >= 0 && storedIdx < stages.length - 1 ? stages[storedIdx + 1] : null;

  const pageStage = isOverview ? storedUrlId : stage;
  const pageApiStage = pageStage === 'early-revenue' ? 'early_revenue' : pageStage;

  useEffect(() => {
    if (!org || !pageApiStage) return;
    loadCriteria(org.id, pageApiStage);
    loadTools(org.id, pageApiStage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [org?.id, pageApiStage]);

  const doneCount = criteria.filter((c) => c.status === 'signed_off').length;
  const totalCriteria = criteria.length;
  const progressPct = totalCriteria ? Math.round((100 * doneCount) / totalCriteria) : 0;
  const locked = (i) => storedIdx >= 0 && i > storedIdx;
  const completed = (i) => storedIdx >= 0 && i < storedIdx;

  const confirmStageChange = async () => {
    if (!nextStage || !org || savingStage) return;
    setSavingStage(true);
    try {
      const apiStage = nextStage.id === 'early-revenue' ? 'early_revenue' : nextStage.id;
      const next = await api.stage.change(org.id, { stage: apiStage, note: note || null });
      setSummary(next);
      setProfile(await api.startupProfile.get(org.id));
      setRequest(false);
      setNote('');
      loadHistory(org.id);
      notify(`Stage updated to ${nextStage.title}.`);
    } catch (err) {
      notify(err instanceof ApiError ? err.message : 'Could not update the stage.', 'warn');
    } finally {
      setSavingStage(false);
    }
  };

  const openTool = (t) => {
    setTool(t);
    setToolStatus(t.status);
    setToolProgress(t.progress);
    setToolNotes(t.notes || '');
    setToolError('');
    setNote(t.notes || '');
  };

  const saveTool = async () => {
    if (!org || !tool || savingTool) return;
    setSavingTool(true);
    setToolError('');
    try {
      const saved = await api.stage.updateTool(org.id, tool.tool_key, {
        status: toolStatus,
        progress: toolProgress,
        notes: toolNotes.trim() === '' ? null : toolNotes,
      });
      setTools((prev) => prev.map((x) => (x.tool_key === saved.tool_key ? saved : x)));
      setTool(saved);
      notify(`${saved.name} saved.`);
    } catch (err) {
      setToolError(err instanceof ApiError ? err.message : 'Could not save this tool.');
    } finally {
      setSavingTool(false);
    }
  };

  const updatedLabel = profile
    ? new Date(profile.updated_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
    : '—';

  return (
    <AppShell role="startup" userName={user?.display_name} userAvatarUrl={user?.avatar_url}>
      {loadStatus === 'loading' ? (
        <StagePageSkeleton />
      ) : loadStatus === 'error' ? (
        <>
          <PageHeader
            breadcrumbs={[{ label: 'Startup · Stage toolkit' }]}
            title={isOverview ? 'Your stage' : `${current.title} toolkit`}
            subtitle={isOverview ? 'Where you are and what it takes to move up.' : `${current.focus}.`}
          />
          <Card variant="warn" role="alert">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
              <div>
                <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                  Could not load your stage
                </h2>
                <p style={{ margin: '4px 0 0', fontSize: 14 }}>Please check your connection and try again.</p>
              </div>
              <Button variant="dark" onClick={load}>Retry</Button>
            </div>
          </Card>
        </>
      ) : loadStatus === 'none' ? (
        <EmptyState
          icon="startupProfile"
          title="No startup organization yet"
          description="Create your startup organization to track your stage and toolkit."
          actionLabel="Go to profile"
          actionHref="/startup/profile"
        />
      ) : (
        <>
          <PageHeader
            breadcrumbs={[
              { label: org?.name || 'Startup', href: '/startup/dashboard' },
              { label: 'Stage toolkit' },
            ]}
            title={isOverview ? 'Your stage' : `${current.title} toolkit`}
            subtitle={isOverview ? 'Where you are and what it takes to move up.' : `${current.focus}.`}
            actions={
              isOverview ? (
                nextStage ? (
                  <Button
                    variant="dark"
                    disabled={!canEdit}
                    loading={savingStage}
                    title={!canEdit ? 'Viewers can’t change the stage.' : undefined}
                    onClick={() => setRequest(true)}
                  >
                    Move to {nextStage.title}
                  </Button>
                ) : (
                  <Badge variant="soft">Final stage · Keep reports current</Badge>
                )
              ) : (
                <Link href="/startup/stage" className="fm-btn fm-btn--ghost">
                  Stage overview
                </Link>
              )
            }
          />

          {/* Hero Row (2:1) */}
          <div className="fm-row">
            <Card variant="hero" style={{ flex: '2 1 520px', display: 'flex', flexDirection: 'column', gap: 18 }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}>
                <div>
                  <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.08em', textTransform: 'uppercase', color: '#BFD8CB' }}>
                    {isOverview ? 'Current stage' : 'Stage toolkit'}
                  </div>
                  <h2 className="fm-display" style={{ margin: '6px 0 0', fontSize: 34, lineHeight: 1.1 }}>
                    {current.title}: {current.focus}
                  </h2>
                  <p style={{ margin: '8px 0 0', color: '#DCEBE3', fontSize: 14 }}>{current.goal}</p>
                </div>
                {isOverview && (
                  <Link href={paths[idx]} className="fm-btn fm-btn--light" style={{ color: 'var(--fm-green-deep)' }}>
                    Open {current.title} toolkit
                    <Icon name="next" size={16} />
                  </Link>
                )}
              </div>

              <ProgressBar value={progressPct} label="Exit criteria progress" />

              <StageStepper
                steps={STAGE_STEPS}
                currentIndex={storedIdx >= 0 ? storedIdx : 0}
              />
            </Card>

            <Card variant="lg" style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14 }}>
              <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                Readiness score
              </h2>
              <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
                <ProgressRing
                  value={summary?.readiness_pct ?? 0}
                  label={summary?.readiness_pct == null ? '—' : `${summary.readiness_pct}`}
                  sublabel="out of 100"
                  size={128}
                  strokeWidth={12}
                />
                <div style={{ fontSize: 13, color: 'var(--fm-muted)' }}>
                  <div style={{ fontWeight: 600, color: 'var(--fm-ink)' }}>
                    {summary?.readiness_pct == null ? 'Not assessed yet' : 'Readiness items signed off'}
                  </div>
                  <Link href="/startup/readiness" className="fm-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, marginTop: 8 }}>
                    View breakdown
                    <Icon name="next" size={14} />
                  </Link>
                </div>
              </div>
            </Card>
          </div>

          {/* 3 Stat Cards on Overview */}
          {isOverview && (
            <div className="fm-row">
              <div style={{ flex: '1 1 220px' }}>
                <StatCard
                  label="Criteria approved"
                  icon="done"
                  value={totalCriteria > 0 ? `${doneCount} / ${totalCriteria}` : undefined}
                  hint={totalCriteria > 0 ? `${progressPct}% complete` : undefined}
                  actionLabel={totalCriteria === 0 ? 'Open toolkit' : undefined}
                  actionHref={totalCriteria === 0 ? paths[idx] : undefined}
                />
              </div>
              <div style={{ flex: '1 1 220px' }}>
                <StatCard
                  label="Tools available"
                  icon="stageToolkit"
                  value={toolsPhase === 'ready' ? tools.length : undefined}
                  hint="Available in this stage"
                />
              </div>
              <div style={{ flex: '1 1 220px' }}>
                <StatCard
                  label="Profile last updated"
                  icon="calendar"
                  value={updatedLabel}
                  actionLabel="Update profile"
                  actionHref="/startup/profile"
                />
              </div>
            </div>
          )}

          {/* Content Row (1.5:1) */}
          <div className="fm-row" style={{ alignItems: 'flex-start' }}>
            <div style={{ flex: '1.5 1 520px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
              {/* Exit Criteria */}
              <Card>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 12 }}>
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                    {current.id === 'mature' && !isOverview ? 'Growth readiness' : `Exit criteria for ${current.title}`}
                  </h2>
                  {criteriaPhase === 'ready' && totalCriteria > 0 && (
                    <Badge variant="soft">
                      {doneCount} of {totalCriteria} approved
                    </Badge>
                  )}
                </div>

                {criteriaPhase === 'loading' ? (
                  <SkeletonTable rows={4} />
                ) : criteriaPhase === 'error' ? (
                  <Card variant="warn" role="alert">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                      <span>Could not load the exit criteria.</span>
                      <Button variant="dark" onClick={() => org && loadCriteria(org.id, pageApiStage)}>Retry</Button>
                    </div>
                  </Card>
                ) : totalCriteria === 0 ? (
                  <EmptyState
                    icon="tasks"
                    title="No exit criteria published yet"
                    description="Exit criteria for this stage will appear here once published."
                    actionLabel="Open readiness"
                    actionHref="/startup/readiness"
                  />
                ) : (
                  <>
                    <ProgressBar value={progressPct} label="Stage exit criteria progress" />
                    <div style={{ marginTop: 14 }}>
                      {criteria.map((c) => (
                        <div key={c.id} className={`fm-check ${c.status === 'signed_off' ? 'fm-check--done' : ''}`.trim()}>
                          <span className="fm-check__box" aria-hidden="true">
                            {c.status === 'signed_off' && <Icon name="done" size={13} />}
                          </span>
                          <div style={{ flex: '1 1 200px', minWidth: 0 }}>
                            <div style={{ fontWeight: 500 }}>{c.title}</div>
                            {c.description && (
                              <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>{c.description}</div>
                            )}
                          </div>
                          <Badge variant={criterionBadgeVariant(c.status)}>
                            {CRITERION_LABEL[c.status] || c.status}
                          </Badge>
                        </div>
                      ))}
                    </div>
                  </>
                )}

                <p style={{ margin: '14px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                  Mentor sign-off on exit criteria is tracked in the readiness workspace.
                </p>
              </Card>

              {/* Tools */}
              <Card>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
                  <h2 className="fm-display" style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>
                    {isOverview ? 'Tools for this stage' : `Tools for ${current.title}`}
                  </h2>
                  {isOverview ? (
                    <Link href={paths[idx]} className="fm-link" style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 13 }}>
                      Open full toolkit
                      <Icon name="next" size={14} />
                    </Link>
                  ) : (
                    toolsPhase === 'ready' && <Badge variant="neutral">{tools.length} tools</Badge>
                  )}
                </div>

                {toolsPhase === 'loading' ? (
                  <SkeletonCard lines={4} />
                ) : toolsPhase === 'error' ? (
                  <Card variant="warn" role="alert">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                      <span>Could not load the tools.</span>
                      <Button variant="dark" onClick={() => org && loadTools(org.id, pageApiStage)}>Retry</Button>
                    </div>
                  </Card>
                ) : tools.length === 0 ? (
                  <EmptyState
                    icon="stageToolkit"
                    title="No tools published yet"
                    description="Workspace tools for this stage will appear here once configured."
                  />
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 12 }}>
                    {(isOverview ? tools.slice(0, 4) : tools).map((t) => {
                      const iconName = TOOL_ICON_NAME[t.tool_key] || 'tasks';
                      return (
                        <Card key={t.tool_key} style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
                          <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12 }}>
                            <span className="fm-stat__icon">
                              <Icon name={iconName} size={18} />
                            </span>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ fontWeight: 600, fontSize: 14 }}>{t.name}</div>
                              {!isOverview && (
                                <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--fm-muted)' }}>
                                  {t.description}
                                </p>
                              )}
                            </div>
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginTop: 'auto' }}>
                            <Badge variant={t.status === 'done' ? 'soft' : 'neutral'}>
                              {TOOL_STATUS_LABEL[t.status] || t.status}
                              {t.progress > 0 ? ` · ${t.progress}%` : ''}
                            </Badge>
                            <Button variant="sm" onClick={() => openTool(t)}>
                              Open tool
                            </Button>
                          </div>
                        </Card>
                      );
                    })}
                  </div>
                )}
              </Card>

              {/* Stage Journey */}
              <Card>
                <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 16, fontWeight: 700 }}>
                  Stage journey
                </h2>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 12 }}>
                  {stages.map((s, i) => (
                    <Link
                      key={s.id}
                      href={paths[i]}
                      style={{
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                        padding: 16,
                        borderRadius: 16,
                        border: i === storedIdx ? '1px solid var(--fm-green)' : '1px solid var(--fm-border)',
                        background: i === storedIdx ? 'var(--fm-green-soft)' : 'var(--fm-surface)',
                        opacity: locked(i) ? 0.72 : 1,
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <span style={{ fontWeight: 700, fontSize: 13 }}>
                          {i + 1}. {s.title}
                        </span>
                        <Badge variant={completed(i) ? 'soft' : i === storedIdx ? 'warn' : 'neutral'}>
                          {completed(i) ? 'Completed' : i === storedIdx ? 'Current' : 'Preview'}
                        </Badge>
                      </div>
                      <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>{s.focus}</div>
                      <div style={{ fontSize: 12, fontWeight: 500, marginTop: 'auto' }}>{s.goal}</div>
                    </Link>
                  ))}
                </div>
              </Card>

              {/* Stage History */}
              <Card>
                <h2 className="fm-display" style={{ margin: '0 0 14px', fontSize: 16, fontWeight: 700 }}>
                  Stage history
                </h2>
                {historyPhase === 'loading' ? (
                  <SkeletonCard lines={3} />
                ) : historyPhase === 'error' ? (
                  <Card variant="warn" role="alert">
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                      <span>Could not load the stage history.</span>
                      <Button variant="dark" onClick={() => org && loadHistory(org.id)}>Retry</Button>
                    </div>
                  </Card>
                ) : history.length === 0 ? (
                  <EmptyState
                    icon="calendar"
                    title="No stage changes yet"
                    description="Your history will appear here as your startup progresses through stages."
                  />
                ) : (
                  <div>
                    {history.map((h) => (
                      <div key={h.id} className="fm-check" style={{ alignItems: 'flex-start' }}>
                        <span className="fm-stat__icon">
                          <Icon name="done" size={16} />
                        </span>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: 13 }}>
                            {h.from_stage
                              ? `${STAGE_LABEL[h.from_stage] || h.from_stage} → ${STAGE_LABEL[h.to_stage] || h.to_stage}`
                              : `Started at ${STAGE_LABEL[h.to_stage] || h.to_stage}`}
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                            {new Date(h.changed_at).toLocaleDateString('en-GB', {
                              day: 'numeric',
                              month: 'short',
                              year: 'numeric',
                            })}
                            {h.note ? ` · ${h.note}` : ''}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            </div>

            {/* Right Column */}
            <div style={{ flex: '1 1 300px', display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
              <Card variant="soft">
                <h2 className="fm-display" style={{ margin: '0 0 8px', fontSize: 16, fontWeight: 700 }}>
                  Your mentor
                </h2>
                <p style={{ margin: '0 0 14px', fontSize: 13, color: 'var(--fm-muted)' }}>
                  Find a mentor from the mentors workspace to review your exit criteria.
                </p>
                <Link href="/startup/mentors" className="fm-btn fm-btn--primary" style={{ width: '100%', color: '#fff' }}>
                  <Icon name="mentor" size={16} />
                  Find a mentor
                </Link>
              </Card>

              <Card>
                <h2 className="fm-display" style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 700 }}>
                  Resources
                </h2>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {current.resources.slice(0, 5).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => notify(`${r} opened.`)}
                      className="fm-btn fm-btn--ghost"
                      style={{ justifyContent: 'space-between', width: '100%', padding: '0 14px', fontSize: 13 }}
                    >
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                        <Icon name="documents" size={15} />
                        {r}
                      </span>
                      <Icon name="openElsewhere" size={14} />
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => notify('Stage resources opened.')}
                  className="fm-link"
                  style={{ background: 'none', border: 0, padding: 0, marginTop: 12, cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 13 }}
                >
                  Explore programmes
                  <Icon name="next" size={14} />
                </button>
              </Card>
            </div>
          </div>

          {/* Tool Modal */}
          <Modal
            open={Boolean(tool)}
            onOpenChange={(open) => {
              if (!open) setTool(null);
            }}
            title={tool?.name || 'Tool'}
            description={tool ? `${current.title} toolkit · ${TOOL_STATUS_LABEL[tool.status] || tool.status}` : undefined}
            footer={
              <>
                <Button variant="ghost" onClick={() => setTool(null)}>Close</Button>
                {canEdit && (
                  <Button variant="dark" onClick={saveTool} loading={savingTool}>
                    {savingTool ? 'Saving…' : 'Save tool'}
                  </Button>
                )}
              </>
            }
          >
            {tool && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
                <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                  {tool.description} Use this workspace to make progress and attach evidence to your stage criteria.
                </p>

                {toolError && <Banner>{toolError}</Banner>}

                {!canEdit && (
                  <Banner>Read-only: your workspace role cannot edit tool progress.</Banner>
                )}

                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                  Status
                  <select
                    value={toolStatus}
                    onChange={(e) => setToolStatus(e.target.value)}
                    disabled={!canEdit || savingTool}
                    style={{ height: 44, borderRadius: 12, border: '1px solid var(--fm-border)', padding: '0 12px', fontWeight: 400 }}
                  >
                    <option value="not_started">Not started</option>
                    <option value="in_progress">In progress</option>
                    <option value="done">Complete</option>
                  </select>
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                  Progress · {toolProgress}%
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="5"
                    value={toolProgress}
                    onChange={(e) => setToolProgress(Number(e.target.value))}
                    disabled={!canEdit || savingTool || toolStatus !== 'in_progress'}
                  />
                  <small style={{ color: 'var(--fm-muted)', fontWeight: 400 }}>
                    {toolStatus === 'done'
                      ? 'Completed tools are stored at 100%.'
                      : toolStatus === 'not_started'
                      ? 'Not-started tools are stored at 0%.'
                      : 'Drag to record how far along this tool is.'}
                  </small>
                </label>

                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                  Workspace notes
                  <textarea
                    value={toolNotes}
                    onChange={(e) => setToolNotes(e.target.value)}
                    rows={5}
                    disabled={!canEdit || savingTool}
                    maxLength={2000}
                    placeholder="Capture your team's progress, decisions or next steps…"
                    style={{ borderRadius: 12, border: '1px solid var(--fm-border)', padding: 12, fontWeight: 400 }}
                  />
                  <small style={{ color: 'var(--fm-muted)', fontWeight: 400 }}>
                    Saved with the tool · {toolNotes.length} of 2000 characters
                  </small>
                </label>
              </div>
            )}
          </Modal>

          {/* Move to Next Stage Modal */}
          <Modal
            open={Boolean(request && nextStage)}
            onOpenChange={setRequest}
            title={nextStage ? `Move to ${nextStage.title}` : 'Move stage'}
            description="Your startup’s stage updates immediately. Mentor review of exit criteria is tracked separately in the readiness workspace."
            footer={
              <>
                <Button variant="ghost" onClick={() => setRequest(false)}>Cancel</Button>
                <Button variant="dark" onClick={confirmStageChange} loading={savingStage}>
                  {savingStage ? 'Updating…' : `Move to ${nextStage?.title ?? ''}`}
                </Button>
              </>
            }
          >
            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
              Reason (optional)
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                rows={3}
                maxLength={500}
                placeholder="What changed that makes this stage the right one?"
                style={{ borderRadius: 12, border: '1px solid var(--fm-border)', padding: 12, fontWeight: 400 }}
              />
              <small style={{ color: 'var(--fm-muted)', fontWeight: 400 }}>
                Saved with the stage history · {note.length} of 500 characters
              </small>
            </label>
          </Modal>
        </>
      )}
    </AppShell>
  );
}

export default function StagePage(props) {
  return (
    <ToastProvider>
      <StagePageInner {...props} />
    </ToastProvider>
  );
}
