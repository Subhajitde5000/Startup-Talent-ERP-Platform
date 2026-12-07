'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { api, ApiError } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import {
  AppShell,
  Badge,
  Button,
  Card,
  EmptyState,
  FilterChips,
  Icon,
  PageHeader,
  ProgressBar,
  ProgressRing,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { ReadinessPageSkeleton } from './loading';

const READINESS_EDIT_ROLES = ['owner', 'admin', 'member'];

const READINESS_LABEL: Record<string, string> = {
  not_started: 'Not started',
  in_progress: 'In progress',
  submitted: 'Submitted for sign-off',
  signed_off: 'Signed off',
  rejected: 'Changes requested',
};

type ReadinessItem = {
  criterion_id: string;
  title: string;
  description?: string | null;
  status: string;
  evidence?: string | null;
  notes?: string | null;
  signed_off_at?: string | null;
};

type ReadinessBoard = {
  summary: {
    readiness_pct: number;
    criteria_signed_off: number;
    criteria_total: number;
    is_ready: boolean;
  };
  items: ReadinessItem[];
};

type StartupOrg = {
  id: string;
  type: string;
  my_role: string;
  display_name?: string;
};

function badgeVariantForStatus(status: string): 'soft' | 'warn' | 'neutral' {
  if (status === 'signed_off') return 'soft';
  if (status === 'submitted' || status === 'rejected') return 'warn';
  return 'neutral';
}

function formatSignedOff(value?: string | null): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
}

function readinessFieldErrors(err: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (err instanceof ApiError && Array.isArray(err.details)) {
    for (const d of err.details as Array<{ loc?: unknown[]; msg?: string }>) {
      const loc = Array.isArray(d.loc) ? d.loc : [];
      const key = loc[loc.length - 1];
      if (typeof key === 'string' && !out[key]) out[key] = d.msg || 'Invalid value.';
    }
  }
  return out;
}

function ReadinessContent() {
  const { user } = useAuth() as { user: { display_name?: string; avatar_url?: string } | null };
  const { toast } = useToast();

  const [board, setBoard] = useState<ReadinessBoard | null>(null);
  const [phase, setPhase] = useState<'loading' | 'ready' | 'error' | 'none'>('loading');
  const [loadError, setLoadError] = useState('');
  const [org, setOrg] = useState<StartupOrg | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  const [filter, setFilter] = useState<'all' | 'action' | 'submitted' | 'signed_off'>('all');
  const [evidenceFor, setEvidenceFor] = useState<string | null>(null);
  const [evidenceDraft, setEvidenceDraft] = useState('');
  const [fieldErrs, setFieldErrs] = useState<Record<string, string>>({});
  const [formErr, setFormErr] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
    };
  }, []);

  useEffect(() => {
    (async () => {
      setPhase('loading');
      setLoadError('');
      let startup: StartupOrg | null = null;
      try {
        const orgs = (await api.organizations.mine()) as StartupOrg[];
        startup = orgs.find((o) => o.type === 'startup') || null;
      } catch (err) {
        if (!aliveRef.current) return;
        setLoadError(err instanceof ApiError ? err.message : 'Could not load your organization.');
        setPhase('error');
        return;
      }
      if (!aliveRef.current) return;
      if (!startup) {
        setPhase('none');
        return;
      }
      setOrg(startup);
      try {
        const data = (await api.readiness.board(startup.id)) as ReadinessBoard;
        if (!aliveRef.current) return;
        setBoard(data);
        setPhase('ready');
      } catch (err) {
        if (!aliveRef.current) return;
        setLoadError(err instanceof ApiError ? err.message : 'Could not load readiness.');
        setPhase('error');
      }
    })();
  }, [reloadKey]);

  const canEdit = Boolean(org && READINESS_EDIT_ROLES.includes(org.my_role));
  const reload = () => setReloadKey((n) => n + 1);

  const runWrite = async (
    criterionId: string,
    fn: () => Promise<ReadinessItem>,
    opts: { toastMsg?: string; closeEditorFor?: string | null; fieldFor?: string | null } = {}
  ) => {
    setBusyId(criterionId);
    setFieldErrs({});
    setFormErr('');
    try {
      const item = await fn();
      if (!aliveRef.current) return null;
      setBoard((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          items: prev.items.map((x) => (x.criterion_id === item.criterion_id ? item : x)),
        };
      });
      reload();
      if (opts.toastMsg) toast({ title: opts.toastMsg });
      if (opts.closeEditorFor) {
        setEvidenceFor(null);
        setEvidenceDraft('');
      }
      return item;
    } catch (err) {
      if (!aliveRef.current) return null;
      const errs = readinessFieldErrors(err);
      if (Object.keys(errs).length) {
        setFieldErrs(errs);
        if (errs.evidence && opts.fieldFor) setEvidenceFor(opts.fieldFor);
      } else {
        const msg = err instanceof ApiError ? err.message : 'Something went wrong. Please try again.';
        setFormErr(msg);
        toast({ title: msg, variant: 'warn' });
      }
      return null;
    } finally {
      if (aliveRef.current) setBusyId(null);
    }
  };

  const openEvidence = (item: ReadinessItem) => {
    setEvidenceFor(item.criterion_id);
    setEvidenceDraft(item.evidence || '');
    setFieldErrs({});
    setFormErr('');
  };

  const saveEvidence = (item: ReadinessItem) => {
    if (!org) return Promise.resolve(null);
    if (!evidenceDraft.trim()) {
      setFieldErrs({ evidence: 'Add evidence before saving, or cancel.' });
      return Promise.resolve(null);
    }
    return runWrite(
      item.criterion_id,
      () => api.readiness.update(org.id, item.criterion_id, { evidence: evidenceDraft }) as Promise<ReadinessItem>,
      { toastMsg: 'Evidence saved.', closeEditorFor: item.criterion_id, fieldFor: item.criterion_id }
    );
  };

  const submitItem = (item: ReadinessItem) => {
    if (!org) return Promise.resolve(null);
    return runWrite(
      item.criterion_id,
      () => api.readiness.submit(org.id, item.criterion_id) as Promise<ReadinessItem>,
      { toastMsg: 'Submitted for sign-off.', fieldFor: item.criterion_id }
    );
  };

  const withdrawItem = (item: ReadinessItem) => {
    if (!org) return Promise.resolve(null);
    return runWrite(
      item.criterion_id,
      () => api.readiness.withdraw(org.id, item.criterion_id) as Promise<ReadinessItem>,
      { toastMsg: 'Submission withdrawn.', fieldFor: item.criterion_id }
    );
  };

  const items = board?.items ?? [];
  const counts = useMemo(
    () => ({
      all: items.length,
      action: items.filter((i) => i.status === 'not_started' || i.status === 'in_progress' || i.status === 'rejected').length,
      submitted: items.filter((i) => i.status === 'submitted').length,
      signed_off: items.filter((i) => i.status === 'signed_off').length,
    }),
    [items]
  );

  const visibleItems = useMemo(() => {
    if (filter === 'action') {
      return items.filter((i) => i.status === 'not_started' || i.status === 'in_progress' || i.status === 'rejected');
    }
    if (filter === 'submitted') return items.filter((i) => i.status === 'submitted');
    if (filter === 'signed_off') return items.filter((i) => i.status === 'signed_off');
    return items;
  }, [items, filter]);

  return (
    <AppShell
      role="startup"
      userName={user?.display_name || undefined}
      userAvatarUrl={user?.avatar_url || undefined}
    >
      {phase === 'loading' ? (
        <ReadinessPageSkeleton />
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Startup', href: '/startup/dashboard' },
              { label: 'Investment readiness' },
            ]}
            title="Investment readiness"
            subtitle="Mentor-reviewed evidence for your startup's readiness journey."
            actions={
              <>
                <Link href="/startup/mentors" className="fm-btn fm-btn--ghost">
                  <Icon name="mentor" size={16} />
                  <span>My mentors</span>
                </Link>
                <Link href="/startup/mentors/find" className="fm-btn fm-btn--dark" style={{ color: 'var(--fm-cream)' }}>
                  <Icon name="add" size={16} />
                  <span>Find a mentor</span>
                </Link>
              </>
            }
          />

          {phase === 'error' ? (
            <Card variant="warn">
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <Icon name="warning" size={18} />
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 15 }}>Could not load readiness</div>
                    <div style={{ fontSize: 13, color: 'var(--fm-amber-ink)', marginTop: 2 }}>{loadError}</div>
                  </div>
                </div>
                <Button variant="dark" onClick={reload}>
                  Retry
                </Button>
              </div>
            </Card>
          ) : phase === 'none' ? (
            <Card variant="lg">
              <EmptyState
                icon="readiness"
                title="No startup workspace yet"
                description="Readiness is tracked per startup organization. Create your startup profile to start the checklist."
                actionLabel="Set up your startup"
                actionHref="/onboarding"
              />
            </Card>
          ) : board ? (
            <>
              {/* Hero row (2:1) */}
              <div className="fm-row">
                <Card variant="hero" style={{ flex: '2 1 520px', minWidth: 0 }}>
                  <div className="fm-eyebrow" style={{ color: 'rgba(246,241,231,0.72)' }}>
                    Readiness badge
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginTop: 8 }}>
                    <Icon name="trust" size={22} />
                    <span className="fm-display" style={{ fontSize: 28, fontWeight: 800, letterSpacing: '-0.02em' }}>
                      {board.summary.is_ready ? 'Investment Ready' : 'Not yet earned'}
                    </span>
                  </div>
                  <p style={{ fontSize: 14, opacity: 0.9, margin: '8px 0 16px', lineHeight: 1.5 }}>
                    {board.summary.is_ready
                      ? 'Earned with sign-off on every readiness item. Your badge is visible on your startup profile.'
                      : 'Complete and submit evidence for each reviewed item to earn the Investment Ready badge.'}
                  </p>

                  {board.summary.criteria_total > 0 && (
                    <div style={{ marginBottom: 18 }}>
                      <ProgressBar
                        value={
                          (board.summary.criteria_signed_off / board.summary.criteria_total) * 100
                        }
                        label="Readiness progress"
                      />
                      <div style={{ fontSize: 12, opacity: 0.85, marginTop: 6 }}>
                        {board.summary.criteria_signed_off} of {board.summary.criteria_total} criteria signed off
                      </div>
                    </div>
                  )}

                  <Link href="/startup/profile" className="fm-btn fm-btn--light" style={{ color: 'var(--fm-green-deep)' }}>
                    <span>Manage profile visibility</span>
                    <Icon name="next" size={16} />
                  </Link>
                </Card>

                <Card
                  variant="lg"
                  style={{
                    flex: '1 1 300px',
                    minWidth: 0,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 18,
                    flexWrap: 'wrap',
                  }}
                >
                  <ProgressRing
                    value={board.summary.readiness_pct}
                    label={`${board.summary.readiness_pct}`}
                    sublabel="out of 100"
                    size={136}
                    strokeWidth={12}
                  />
                  <div style={{ flex: '1 1 140px', minWidth: 0 }}>
                    <div className="fm-eyebrow">Readiness score</div>
                    <div style={{ fontWeight: 700, fontSize: 15, marginTop: 6 }}>
                      {board.summary.criteria_total > 0
                        ? `${board.summary.criteria_signed_off} of ${board.summary.criteria_total} signed off`
                        : '—'}
                    </div>
                    <p className="fm-muted" style={{ fontSize: 13, margin: '6px 0 0', lineHeight: 1.45 }}>
                      The score is a guide. Sign-offs decide the badge.
                    </p>
                  </div>
                </Card>
              </div>

              {(formErr || (fieldErrs.evidence && evidenceFor === null)) && (
                <Card variant="warn" role="alert">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <Icon name="warning" size={18} />
                    <span style={{ fontSize: 13, fontWeight: 600 }}>
                      {formErr || fieldErrs.evidence}
                    </span>
                  </div>
                </Card>
              )}

              {/* Content row (1.5:1) */}
              <div className="fm-row" style={{ alignItems: 'flex-start' }}>
                <Card variant="lg" style={{ flex: '1.5 1 520px', minWidth: 0 }}>
                  {items.length === 0 ? (
                    <EmptyState
                      icon="readiness"
                      title="No readiness criteria published yet"
                      description="Your checklist will appear here once readiness criteria are published for your stage."
                      actionLabel="Explore stage toolkit"
                      actionHref="/startup/stage"
                    />
                  ) : (
                    <>
                      <div
                        style={{
                          display: 'flex',
                          flexWrap: 'wrap',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 12,
                          marginBottom: 16,
                        }}
                      >
                        <FilterChips
                          ariaLabel="Checklist status"
                          value={filter}
                          onChange={(v) => setFilter(v as typeof filter)}
                          options={[
                            { value: 'all', label: 'All', count: counts.all },
                            { value: 'action', label: 'Needs action', count: counts.action },
                            { value: 'submitted', label: 'Submitted', count: counts.submitted },
                            { value: 'signed_off', label: 'Signed off', count: counts.signed_off },
                          ]}
                        />
                      </div>

                      {visibleItems.length === 0 ? (
                        <EmptyState
                          icon="readiness"
                          title="No criteria in this filter"
                          description="Switch back to all criteria to view your full readiness checklist."
                          actionLabel="Show all criteria"
                          onAction={() => setFilter('all')}
                        />
                      ) : (
                        <div className="fm-list">
                          {visibleItems.map((item) => {
                            const idx = items.findIndex((x) => x.criterion_id === item.criterion_id);
                            const signedOn = formatSignedOff(item.signed_off_at);
                            const editing = evidenceFor === item.criterion_id;
                            const isBusy = busyId === item.criterion_id;

                            return (
                              <div
                                key={item.criterion_id}
                                style={{
                                  padding: '18px 0',
                                  borderBottom: '1px solid var(--fm-border)',
                                }}
                              >
                                <div
                                  style={{
                                    display: 'flex',
                                    flexWrap: 'wrap',
                                    alignItems: 'flex-start',
                                    justifyContent: 'space-between',
                                    gap: 10,
                                  }}
                                >
                                  <div style={{ fontWeight: 700, fontSize: 15 }}>
                                    {idx + 1}. {item.title}
                                  </div>
                                  <Badge variant={badgeVariantForStatus(item.status)}>
                                    {READINESS_LABEL[item.status] || item.status}
                                  </Badge>
                                </div>

                                {item.description && (
                                  <p className="fm-muted" style={{ fontSize: 13, margin: '6px 0 0', lineHeight: 1.5 }}>
                                    {item.description}
                                  </p>
                                )}

                                {editing ? (
                                  <div style={{ marginTop: 12 }}>
                                    <label
                                      htmlFor={`evidence-${item.criterion_id}`}
                                      style={{ display: 'block', fontSize: 13, fontWeight: 600, marginBottom: 6 }}
                                    >
                                      Evidence
                                    </label>
                                    <textarea
                                      id={`evidence-${item.criterion_id}`}
                                      value={evidenceDraft}
                                      onChange={(e) => setEvidenceDraft(e.target.value)}
                                      rows={3}
                                      maxLength={2000}
                                      placeholder="Describe the evidence: what exists, where it lives, who reviewed it."
                                      style={{
                                        width: '100%',
                                        padding: '10px 12px',
                                        borderRadius: 'var(--fm-r-sm)',
                                        border: `1px solid ${fieldErrs.evidence ? 'var(--fm-amber-ink)' : 'var(--fm-border)'}`,
                                        background: 'var(--fm-surface)',
                                        color: 'var(--fm-ink)',
                                        fontSize: 13,
                                        lineHeight: 1.5,
                                      }}
                                    />
                                    {fieldErrs.evidence && (
                                      <p style={{ fontSize: 12, color: 'var(--fm-amber-ink)', margin: '6px 0 0' }}>
                                        {fieldErrs.evidence}
                                      </p>
                                    )}
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
                                      <Button
                                        variant="dark"
                                        loading={isBusy}
                                        onClick={() => saveEvidence(item)}
                                        style={{ minHeight: 38, padding: '0 14px', fontSize: 13 }}
                                      >
                                        {isBusy ? 'Saving…' : 'Save evidence'}
                                      </Button>
                                      <Button
                                        variant="ghost"
                                        onClick={() => {
                                          setEvidenceFor(null);
                                          setFieldErrs({});
                                        }}
                                        style={{ minHeight: 38, padding: '0 14px', fontSize: 13 }}
                                      >
                                        Cancel
                                      </Button>
                                    </div>
                                  </div>
                                ) : (
                                  <div
                                    style={{
                                      marginTop: 10,
                                      display: 'flex',
                                      alignItems: 'flex-start',
                                      gap: 8,
                                      fontSize: 13,
                                    }}
                                  >
                                    <Icon name="documents" size={15} />
                                    <span className={item.evidence ? '' : 'fm-muted'}>
                                      {item.evidence || 'No evidence yet'}
                                    </span>
                                  </div>
                                )}

                                {item.status === 'rejected' && item.notes && (
                                  <div
                                    style={{
                                      marginTop: 10,
                                      padding: '10px 12px',
                                      borderRadius: 'var(--fm-r-sm)',
                                      background: 'var(--fm-amber-bg)',
                                      border: '1px solid var(--fm-amber-border)',
                                      color: 'var(--fm-amber-ink)',
                                      fontSize: 12,
                                      lineHeight: 1.45,
                                    }}
                                  >
                                    Changes requested: {item.notes}
                                  </div>
                                )}

                                {item.status === 'not_started' && !editing && (
                                  <div style={{ marginTop: 12 }}>
                                    {canEdit ? (
                                      <Button
                                        variant="ghost"
                                        onClick={() => openEvidence(item)}
                                        style={{ minHeight: 36, padding: '0 14px', fontSize: 13 }}
                                      >
                                        Add evidence
                                      </Button>
                                    ) : (
                                      <span className="fm-muted" style={{ fontSize: 12 }}>
                                        Only the startup team can add evidence.
                                      </span>
                                    )}
                                  </div>
                                )}

                                {(item.status === 'in_progress' || item.status === 'rejected') && !editing && (
                                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
                                    {canEdit ? (
                                      <>
                                        <Button
                                          variant="ghost"
                                          onClick={() => openEvidence(item)}
                                          style={{ minHeight: 36, padding: '0 14px', fontSize: 13 }}
                                        >
                                          {item.status === 'rejected' ? 'Edit and resubmit' : 'Edit evidence'}
                                        </Button>
                                        <Button
                                          variant="primary"
                                          loading={isBusy}
                                          onClick={() => submitItem(item)}
                                          style={{ minHeight: 36, padding: '0 14px', fontSize: 13 }}
                                        >
                                          Submit for sign-off
                                        </Button>
                                      </>
                                    ) : (
                                      <span className="fm-muted" style={{ fontSize: 12 }}>
                                        Read-only: your workspace role cannot edit readiness items.
                                      </span>
                                    )}
                                  </div>
                                )}

                                {item.status === 'submitted' && (
                                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 12, marginTop: 12 }}>
                                    <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-amber-ink)' }}>
                                      Waiting for platform review.
                                    </span>
                                    {canEdit && (
                                      <Button
                                        variant="sm"
                                        loading={isBusy}
                                        onClick={() => withdrawItem(item)}
                                      >
                                        Withdraw
                                      </Button>
                                    )}
                                  </div>
                                )}

                                {item.status === 'signed_off' && (
                                  <div style={{ marginTop: 10, fontSize: 12, fontWeight: 600, color: 'var(--fm-green)' }}>
                                    Signed off{signedOn ? ` · ${signedOn}` : ''}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </>
                  )}
                </Card>

                <aside
                  style={{
                    flex: '1 1 300px',
                    minWidth: 0,
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 'var(--fm-gap)',
                  }}
                >
                  <Card>
                    <div className="fm-eyebrow">Score breakdown</div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10, fontSize: 13 }}>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span className="fm-muted">Signed off</span>
                        <strong>{counts.signed_off}</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span className="fm-muted">Submitted for review</span>
                        <strong>{counts.submitted}</strong>
                      </div>
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span className="fm-muted">Needs action</span>
                        <strong>{counts.action}</strong>
                      </div>
                    </div>
                  </Card>

                  <Card>
                    <div className="fm-eyebrow">Reviewers</div>
                    <p className="fm-muted" style={{ fontSize: 13, margin: '8px 0 14px', lineHeight: 1.5 }}>
                      Readiness items are reviewed by the platform team and your active mentors to verify investment readiness.
                    </p>
                    <Link href="/startup/mentors/find" className="fm-btn fm-btn--sm-outline" style={{ color: 'var(--fm-green)' }}>
                      <span>Find a mentor</span>
                      <Icon name="next" size={14} />
                    </Link>
                  </Card>
                </aside>
              </div>
            </>
          ) : null}
        </div>
      )}
    </AppShell>
  );
}

export default function ReadinessPage() {
  return (
    <ToastProvider>
      <ReadinessContent />
    </ToastProvider>
  );
}
