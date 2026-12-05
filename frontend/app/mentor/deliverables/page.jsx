'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  Drawer,
  EmptyState,
  FilterChips,
  Icon,
  Modal,
  PageHeader,
  SearchPill,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, ApiError } from '@/lib/api/client';
import { FieldError } from '@/components/async-state';
import { MentorDeliverablesSkeleton } from './loading';

const STATUS_LABEL = {
  not_started: 'Not started',
  in_progress: 'In progress',
  submitted: 'Submitted',
  changes_requested: 'Changes requested',
  accepted: 'Accepted',
  overdue: 'Overdue',
};

function statusBadgeVariant(status, isOverdue) {
  if (status === 'accepted') return 'green';
  if (isOverdue || status === 'submitted' || status === 'changes_requested' || status === 'overdue') {
    return 'warn';
  }
  return 'neutral';
}

const TAB_STATUS = {
  'Awaiting review': 'submitted',
  'Changes requested': 'changes_requested',
  Accepted: 'accepted',
};

const INPUT_STYLE = {
  width: '100%',
  minHeight: 42,
  padding: '8px 12px',
  borderRadius: 'var(--fm-r-sm)',
  border: '1px solid var(--fm-border)',
  background: 'var(--fm-surface)',
  color: 'var(--fm-ink)',
  fontSize: 13,
};

function formatDay(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' });
}

function formatStamp(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return `${d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short' })} · ${d.toLocaleTimeString(
    'en-IN',
    { hour: '2-digit', minute: '2-digit' },
  )}`;
}

/** "3 hours" / "4 days" since submission — derived, never stored. */
function waitingFor(value) {
  if (!value) return '—';
  const then = new Date(value).getTime();
  if (Number.isNaN(then)) return '—';
  const mins = Math.max(0, Math.round((Date.now() - then) / 60000));
  if (mins < 60) return `${mins} min`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'}`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'}`;
}

/** Map server 422 details onto the field that caused them. */
function fieldErrors(err) {
  const out = {};
  const details = err instanceof ApiError && Array.isArray(err.details) ? err.details : [];
  details.forEach((d) => {
    const loc = Array.isArray(d?.loc) ? d.loc : [];
    const field = loc[loc.length - 1];
    if (typeof field === 'string' && !out[field]) out[field] = d.msg || 'Invalid value.';
  });
  return out;
}

function MentorDeliverablesContent() {
  const { toast } = useToast();
  const [deliveryTab, setDeliveryTab] = useState('Awaiting review');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(null);
  const [drawer, setDrawer] = useState(false);
  const [schedule, setSchedule] = useState(false);
  const [reviewErr, setReviewErr] = useState('');
  const [busy, setBusy] = useState(false);

  const [mentorships, setMentorships] = useState([]);
  const [rows, setRows] = useState([]);
  const [phase, setPhase] = useState('loading'); // loading|ready|error|nomentorship
  const [error, setError] = useState('');
  const [partial, setPartial] = useState(0);
  const [reload, setReload] = useState(0);

  const [form, setForm] = useState({
    mentorship_id: '',
    title: '',
    description: '',
    due_on: '',
    linked_criterion: '',
  });
  const [formErrs, setFormErrs] = useState({});
  const [formError, setFormError] = useState('');
  const [criteria, setCriteria] = useState([]);
  const [members, setMembers] = useState([]);
  const [membersError, setMembersError] = useState('');
  const [ownerId, setOwnerId] = useState('');

  const notify = (s, variant = 'success') => {
    toast({ title: s, variant });
  };

  useEffect(() => {
    let alive = true;
    (async () => {
      setPhase('loading');
      setError('');
      try {
        const startups = [];
        for (let offset = 0; ;) {
          const page = await api.mentorships.mentorStartups({ limit: 50, offset });
          startups.push(...page.items);
          offset += page.items.length;
          if (!page.items.length || offset >= page.total) break;
        }
        if (!alive) return;
        const active = startups.filter((m) => m.status === 'active');
        setMentorships(active);
        if (active.length === 0) {
          setRows([]);
          setPhase('nomentorship');
          return;
        }

        const results = await Promise.allSettled(
          active.map(async (m) => {
            const items = [];
            for (let offset = 0; ;) {
              const page = await api.deliverables.list(m.id, { limit: 50, offset });
              items.push(...page.items);
              offset += page.items.length;
              if (!page.items.length || offset >= page.total) break;
            }
            return { items };
          }),
        );
        if (!alive) return;
        const merged = [];
        let failed = 0;
        results.forEach((res) => {
          if (res.status === 'fulfilled') merged.push(...res.value.items);
          else failed += 1;
        });
        merged.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
        setRows(merged);
        setPartial(failed);
        setPhase('ready');
      } catch (err) {
        if (!alive) return;
        setError(err instanceof ApiError ? err.message : 'Could not load deliverables.');
        setPhase('error');
      }
    })();
    return () => {
      alive = false;
    };
  }, [reload]);

  useEffect(() => {
    if (!schedule || criteria.length > 0) return undefined;
    let alive = true;
    api.readiness
      .criteria()
      .then((list) => {
        if (alive) setCriteria(list.filter((c) => c.code && c.title));
      })
      .catch(() => {
        if (alive) setCriteria([]);
      });
    return () => {
      alive = false;
    };
  }, [schedule, criteria.length]);

  useEffect(() => {
    const orgId = mentorships.find((m) => m.id === form.mentorship_id)?.startup_org_id;
    if (!schedule || !orgId) {
      setMembers([]);
      return undefined;
    }
    let alive = true;
    setMembersError('');
    api.organizations
      .members(orgId, { limit: 100, status: 'active' })
      .then((page) => {
        if (alive) setMembers(page.items);
      })
      .catch(() => {
        if (alive) {
          setMembers([]);
          setMembersError('Member list unavailable; assignment cannot be selected.');
        }
      });
    return () => {
      alive = false;
    };
  }, [schedule, form.mentorship_id, mentorships]);

  const reloadRows = useCallback(() => setReload((n) => n + 1), []);

  const visible = useMemo(() => {
    const wanted = TAB_STATUS[deliveryTab];
    return rows.filter((d) => {
      if (wanted && d.status !== wanted) return false;
      if (!search) return true;
      return `${d.title} ${d.owner?.display_name || ''}`
        .toLowerCase()
        .includes(search.toLowerCase());
    });
  }, [rows, deliveryTab, search]);

  const stats = useMemo(() => {
    const awaiting = rows.filter((d) => d.status === 'submitted').length;
    const overdue = rows.filter((d) => d.is_overdue).length;
    const accepted = rows.filter((d) => d.status === 'accepted').length;
    const reviewed = rows.filter((d) => d.reviewed_at && d.submitted_at);
    const avgDays = reviewed.length
      ? reviewed.reduce(
          (sum, d) =>
            sum +
            Math.max(
              0,
              (new Date(d.reviewed_at).getTime() - new Date(d.submitted_at).getTime()) /
                86400000,
            ),
          0,
        ) / reviewed.length
      : null;
    return { awaiting, overdue, accepted, avgDays };
  }, [rows]);

  const mentorshipName = (id) => {
    const m = mentorships.find((x) => x.id === id);
    return m?.startup?.display_name || 'Startup';
  };

  const runReview = async (status) => {
    if (!selected) return;
    setBusy(true);
    setReviewErr('');
    try {
      await api.deliverables.update(selected.id, { status });
      setDrawer(false);
      notify(status === 'accepted' ? 'Deliverable accepted.' : 'Changes requested.');
      reloadRows();
    } catch (err) {
      const errs = fieldErrors(err);
      setReviewErr(
        errs.status || (err instanceof ApiError ? err.message : 'Could not save the review.'),
      );
    } finally {
      setBusy(false);
    }
  };

  const submitNew = async () => {
    setFormErrs({});
    setFormError('');
    if (!form.mentorship_id) {
      setFormErrs({ mentorship_id: 'Choose a startup.' });
      return;
    }
    if (!form.title.trim()) {
      setFormErrs({ title: 'Add a title.' });
      return;
    }
    setBusy(true);
    try {
      await api.deliverables.create(form.mentorship_id, {
        title: form.title.trim(),
        description: form.description.trim() || null,
        due_on: form.due_on || null,
        linked_criterion: form.linked_criterion || null,
        owner_id: ownerId || null,
      });
      setSchedule(false);
      setForm({ mentorship_id: '', title: '', description: '', due_on: '', linked_criterion: '' });
      setOwnerId('');
      notify('Deliverable created.');
      reloadRows();
    } catch (err) {
      const errs = fieldErrors(err);
      setFormErrs(errs);
      if (Object.keys(errs).length === 0) {
        setFormError(err instanceof ApiError ? err.message : 'Could not create the deliverable.');
      }
    } finally {
      setBusy(false);
    }
  };

  const noActiveMentorship = phase === 'nomentorship';

  return (
    <AppShell role="mentor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Mentor workspace', href: '/mentor/dashboard' },
            { label: 'Deliverables review' },
          ]}
          title="Deliverables review"
          subtitle="Review submitted work across your mentorships."
          actions={
            <Button
              variant="dark"
              disabled={noActiveMentorship}
              onClick={() => setSchedule(true)}
            >
              <Icon name="add" size={16} />
              <span>Add deliverable</span>
            </Button>
          }
        />

        {/* KPI Stat Row */}
        <div className="fm-row">
          <div style={{ flex: '1 1 180px', minWidth: 0 }}>
            <StatCard
              label="Awaiting review"
              icon="deliverables"
              value={phase === 'ready' ? stats.awaiting : undefined}
              hint="Submitted by startups"
            />
          </div>
          <div style={{ flex: '1 1 180px', minWidth: 0 }}>
            <StatCard
              label="Overdue by startup"
              icon="warning"
              value={phase === 'ready' ? stats.overdue : undefined}
              hint="Past due date"
            />
          </div>
          <div style={{ flex: '1 1 180px', minWidth: 0 }}>
            <StatCard
              label="Accepted"
              icon="done"
              value={phase === 'ready' ? stats.accepted : undefined}
              hint="Signed off deliverables"
            />
          </div>
          <div style={{ flex: '1 1 180px', minWidth: 0 }}>
            <StatCard
              label="Average review time"
              icon="runway"
              value={
                phase === 'ready'
                  ? stats.avgDays === null
                    ? 'No reviews yet'
                    : `${stats.avgDays.toFixed(1)} days`
                  : undefined
              }
              hint="Submission to decision"
            />
          </div>
        </div>

        {/* Tabs & Search Bar */}
        <Card>
          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <FilterChips
              value={deliveryTab}
              onChange={setDeliveryTab}
              options={['Awaiting review', 'Changes requested', 'Accepted', 'All'].map((x) => ({
                value: x,
                label: x,
              }))}
            />
            <div style={{ minWidth: 220, flex: '1 1 240px', maxWidth: 340 }}>
              <SearchPill
                value={search}
                onChange={setSearch}
                placeholder="Search deliverables or startups"
              />
            </div>
          </div>
        </Card>

        {phase === 'loading' && <MentorDeliverablesSkeleton />}

        {phase === 'error' && (
          <Card variant="warn">
            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                <Icon name="warning" size={18} />
                <span>{error || 'Could not load deliverables.'}</span>
              </div>
              <Button variant="sm" onClick={() => setReload((n) => n + 1)}>
                Retry
              </Button>
            </div>
          </Card>
        )}

        {noActiveMentorship && (
          <Card variant="lg">
            <EmptyState
              icon="deliverables"
              title="No active mentorship yet"
              description="Deliverables are created inside an active mentorship. Accept a request or ask a startup to work with you, then come back."
              action={
                <Link href="/mentor/requests" className="fm-btn fm-btn--primary">
                  Review requests
                </Link>
              }
            />
          </Card>
        )}

        {phase === 'ready' && (
          <>
            {partial > 0 && (
              <Banner>
                Could not load {partial} mentorship{partial === 1 ? '' : 's'}. Everything else is shown below.
              </Banner>
            )}

            <Card variant="lg">
              <h2 className="fm-section-title" style={{ marginBottom: 14 }}>
                {deliveryTab === 'All' ? 'All deliverables' : deliveryTab}
              </h2>

              {visible.length === 0 ? (
                <EmptyState
                  icon={search ? 'search' : 'deliverables'}
                  title={
                    rows.length === 0
                      ? 'No deliverables yet'
                      : search
                        ? 'No deliverables match this search'
                        : 'No deliverables in this view right now'
                  }
                  description={
                    rows.length === 0
                      ? 'Use “Add deliverable” to ask a startup for work.'
                      : search
                        ? 'Clear the search filter to see all deliverables.'
                        : 'Switch tabs or add a new deliverable.'
                  }
                  action={
                    search ? (
                      <Button variant="ghost" onClick={() => setSearch('')}>
                        Clear search
                      </Button>
                    ) : rows.length === 0 ? (
                      <Button variant="primary" onClick={() => setSchedule(true)}>
                        <Icon name="add" size={16} />
                        <span>Add deliverable</span>
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
                <div style={{ overflowX: 'auto' }}>
                  <table style={{ width: '100%', minWidth: 820, borderCollapse: 'collapse', textAlign: 'left', fontSize: 13 }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--fm-border)', color: 'var(--fm-muted)', fontSize: 12 }}>
                        <th style={{ padding: '10px 8px', fontWeight: 600 }}>Deliverable</th>
                        <th style={{ padding: '10px 8px', fontWeight: 600 }}>Startup</th>
                        <th style={{ padding: '10px 8px', fontWeight: 600 }}>Linked goal / item</th>
                        <th style={{ padding: '10px 8px', fontWeight: 600 }}>Due</th>
                        <th style={{ padding: '10px 8px', fontWeight: 600 }}>Submitted</th>
                        <th style={{ padding: '10px 8px', fontWeight: 600 }}>Waiting</th>
                        <th style={{ padding: '10px 8px', fontWeight: 600 }}>Status</th>
                        <th style={{ padding: '10px 8px', fontWeight: 600 }}>Owner</th>
                        <th style={{ padding: '10px 8px', fontWeight: 600, textAlign: 'right' }}>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {visible.map((d) => (
                        <tr key={d.id} style={{ borderBottom: '1px solid var(--fm-border)' }}>
                          <td style={{ padding: '12px 8px', fontWeight: 700 }}>{d.title}</td>
                          <td style={{ padding: '12px 8px' }}>{mentorshipName(d.mentorship_id)}</td>
                          <td style={{ padding: '12px 8px' }} className="fm-muted">
                            {d.linked_criterion_title || '—'}
                          </td>
                          <td
                            style={{
                              padding: '12px 8px',
                              fontWeight: d.is_overdue ? 700 : 400,
                              color: d.is_overdue ? 'var(--fm-amber-ink)' : 'var(--fm-muted)',
                            }}
                          >
                            {formatDay(d.due_on)}
                          </td>
                          <td style={{ padding: '12px 8px' }} className="fm-muted">
                            {formatStamp(d.submitted_at)}
                          </td>
                          <td style={{ padding: '12px 8px' }} className="fm-muted">
                            {d.status === 'submitted' ? waitingFor(d.submitted_at) : '—'}
                          </td>
                          <td style={{ padding: '12px 8px' }}>
                            <Badge variant={statusBadgeVariant(d.status, d.is_overdue)}>
                              {d.is_overdue && d.status !== 'accepted'
                                ? 'Overdue'
                                : STATUS_LABEL[d.status] || d.status}
                            </Badge>
                          </td>
                          <td style={{ padding: '12px 8px' }} className="fm-muted">
                            {d.owner?.display_name || 'Unassigned'}
                          </td>
                          <td style={{ padding: '12px 8px', textAlign: 'right' }}>
                            <Button
                              variant="sm"
                              onClick={() => {
                                setSelected(d);
                                setReviewErr('');
                                setDrawer(true);
                              }}
                            >
                              Review
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </Card>
          </>
        )}

        {/* Review Submission Drawer */}
        <Drawer
          open={Boolean(drawer && selected)}
          onOpenChange={setDrawer}
          title={selected?.title || 'Review submission'}
          description={selected ? `${mentorshipName(selected.mentorship_id)} · Shared submission` : undefined}
        >
          {selected && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <Card>
                <div className="fm-eyebrow" style={{ marginBottom: 8 }}>Submission</div>
                <div style={{ fontWeight: 700, fontSize: 14 }}>
                  {selected.description || selected.title}
                </div>
                <div className="fm-muted" style={{ fontSize: 12, marginTop: 6 }}>
                  Due {formatDay(selected.due_on)} · Submitted {formatStamp(selected.submitted_at)}
                </div>

                {selected.evidence ? (
                  <div
                    style={{
                      marginTop: 12,
                      padding: 12,
                      borderRadius: 'var(--fm-r-sm)',
                      border: '1px solid var(--fm-border)',
                      background: 'var(--fm-bg)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: 10,
                      fontSize: 13,
                    }}
                  >
                    <Icon name="documents" size={16} />
                    <span style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {selected.evidence}
                    </span>
                  </div>
                ) : (
                  <div
                    className="fm-muted"
                    style={{
                      marginTop: 12,
                      padding: 12,
                      borderRadius: 'var(--fm-r-sm)',
                      border: '1px dashed var(--fm-border)',
                      background: 'var(--fm-bg)',
                      fontSize: 12,
                    }}
                  >
                    No evidence attached yet.
                  </div>
                )}

                {selected.reviewed_at && (
                  <div className="fm-muted" style={{ fontSize: 12, marginTop: 10 }}>
                    Last reviewed {formatStamp(selected.reviewed_at)}
                    {selected.status === 'changes_requested' ? ' · changes requested' : ''}
                  </div>
                )}
              </Card>

              <Card>
                <div className="fm-eyebrow" style={{ marginBottom: 8 }}>Your review</div>
                <p className="fm-muted" style={{ fontSize: 12, margin: 0 }}>
                  Review comments are not supported yet.
                </p>
                {reviewErr && (
                  <div style={{ marginTop: 10 }}>
                    <FieldError>{reviewErr}</FieldError>
                  </div>
                )}
                <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8, marginTop: 14 }}>
                  <Button
                    variant="ghost"
                    disabled={busy || selected.status !== 'submitted'}
                    onClick={() => runReview('changes_requested')}
                    style={{ color: 'var(--fm-amber-ink)', borderColor: 'var(--fm-amber-border)' }}
                  >
                    Request changes
                  </Button>
                  <Button
                    variant="primary"
                    loading={busy}
                    disabled={busy || selected.status !== 'submitted'}
                    onClick={() => runReview('accepted')}
                  >
                    Accept deliverable
                  </Button>
                </div>
                {selected.status !== 'submitted' && (
                  <p className="fm-muted" style={{ fontSize: 12, margin: '8px 0 0', textAlign: 'right' }}>
                    Only a submitted deliverable can be reviewed.
                  </p>
                )}
              </Card>
            </div>
          )}
        </Drawer>

        {/* Add Deliverable Modal */}
        <Modal
          open={schedule}
          onOpenChange={setSchedule}
          title="Add deliverable"
          footer={
            <>
              <Button variant="ghost" onClick={() => setSchedule(false)}>
                Cancel
              </Button>
              <Button variant="primary" loading={busy} disabled={busy} onClick={submitNew}>
                {busy ? 'Creating…' : 'Create deliverable'}
              </Button>
            </>
          }
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
              <span>Startup</span>
              <select
                value={form.mentorship_id}
                onChange={(e) => {
                  setForm((f) => ({ ...f, mentorship_id: e.target.value }));
                  setOwnerId('');
                }}
                style={INPUT_STYLE}
              >
                <option value="">Choose an active mentorship…</option>
                {mentorships.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.startup?.display_name || 'Startup'}
                  </option>
                ))}
              </select>
              <FieldError>{formErrs.mentorship_id}</FieldError>
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
              <span>Title</span>
              <input
                aria-label="Deliverable title"
                placeholder="Deliverable title"
                value={form.title}
                onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))}
                style={INPUT_STYLE}
              />
              <FieldError>{formErrs.title}</FieldError>
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
              <span>Description</span>
              <textarea
                rows={3}
                value={form.description}
                onChange={(e) => setForm((f) => ({ ...f, description: e.target.value }))}
                style={{ ...INPUT_STYLE, minHeight: 88, lineHeight: 1.5 }}
              />
              <FieldError>{formErrs.description}</FieldError>
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
              <span>Due date</span>
              <input
                aria-label="Select date"
                type="date"
                value={form.due_on}
                onChange={(e) => setForm((f) => ({ ...f, due_on: e.target.value }))}
                style={INPUT_STYLE}
              />
              <FieldError>{formErrs.due_on}</FieldError>
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
              <span>Assign to</span>
              <select
                value={ownerId}
                onChange={(e) => setOwnerId(e.target.value)}
                disabled={!form.mentorship_id}
                style={INPUT_STYLE}
              >
                <option value="">Leave unassigned</option>
                {members.map((m) => (
                  <option key={m.user_id} value={m.user_id}>
                    {m.display_name}
                  </option>
                ))}
              </select>
              <FieldError>{formErrs.owner_id || membersError}</FieldError>
            </label>

            <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
              <span>Link readiness item</span>
              <select
                value={form.linked_criterion}
                onChange={(e) => setForm((f) => ({ ...f, linked_criterion: e.target.value }))}
                style={INPUT_STYLE}
              >
                <option value="">Not linked</option>
                {criteria.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.title}
                  </option>
                ))}
              </select>
              <FieldError>{formErrs.linked_criterion}</FieldError>
            </label>

            {formError && <FieldError>{formError}</FieldError>}
          </div>
        </Modal>
      </div>
    </AppShell>
  );
}

export default function MentorDeliverablesPage() {
  return (
    <ToastProvider>
      <Suspense fallback={<MentorDeliverablesSkeleton />}>
        <MentorDeliverablesContent />
      </Suspense>
    </ToastProvider>
  );
}
