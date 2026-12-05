'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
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
  Skeleton,
  SkeletonText,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api } from '@/lib/api/client';
import { InvestorDisclaimer } from '../../../investor-data';

const TABS = [
  'Overview',
  'Checklist',
  'Questions',
  'Findings and risks',
  'Scorecard',
  'Notes',
  'Documents',
];

const OVERALL_OPTIONS = [
  { value: 'not_started', label: 'Not started' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'cleared', label: 'Cleared' },
  { value: 'concern', label: 'Concern' },
];

const ITEM_STATUSES = [
  { value: 'not_started', label: 'Not started' },
  { value: 'in_progress', label: 'In progress' },
  { value: 'needs_info', label: 'Needs info' },
  { value: 'concern', label: 'Concern' },
  { value: 'cleared', label: 'Cleared' },
  { value: 'na', label: 'N/A' },
  { value: 'answered', label: 'Answered' },
  { value: 'awaiting', label: 'Awaiting' },
];

const SEVERITIES = [
  { value: 'high', label: 'High risk' },
  { value: 'medium', label: 'Medium risk' },
  { value: 'low', label: 'Low risk' },
  { value: 'strength', label: 'Strength' },
];

const SCORE_WEIGHTS = [
  ['Team', 25],
  ['Market TAM', 20],
  ['Product & IP', 20],
  ['Traction & Moat', 20],
  ['Round Terms & Cap Table', 15],
];

function statusBadgeVariant(status) {
  if (status === 'cleared' || status === 'answered' || status === 'strength') return 'green';
  if (status === 'concern' || status === 'high' || status === 'needs_info') return 'warn';
  return 'neutral';
}

function StartupDiligenceContent() {
  const params = useParams();
  const startupId = params?.startupId || 'acme';
  const { toast } = useToast();

  const [startup, setStartup] = useState(null);
  const [checklist, setChecklist] = useState(null);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(null);

  const [tab, setTab] = useState('Overview');
  const [notes, setNotes] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);

  const [scores, setScores] = useState(() =>
    SCORE_WEIGHTS.reduce((acc, [key]) => ({ ...acc, [key]: 3 }), {}),
  );
  const [savingScores, setSavingScores] = useState(false);

  const [newItemCategory, setNewItemCategory] = useState('Legal & Cap Table');
  const [newItemTitle, setNewItemTitle] = useState('');
  const [newItemOwner, setNewItemOwner] = useState('');
  const [addingItem, setAddingItem] = useState(false);

  const [newQuestion, setNewQuestion] = useState('');
  const [sendingQuestion, setSendingQuestion] = useState(false);

  const [newFindingTitle, setNewFindingTitle] = useState('');
  const [newFindingSeverity, setNewFindingSeverity] = useState('medium');
  const [newFindingDetail, setNewFindingDetail] = useState('');
  const [addingFinding, setAddingFinding] = useState(false);

  const loadWorkspace = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [discoveryRes, checklistsRes] = await Promise.all([
        api.investorDiscovery.list({ limit: 50 }),
        api.diligence.listChecklists({ limit: 100 }),
      ]);

      const startupsList = discoveryRes?.items || discoveryRes || [];
      const match = Array.isArray(startupsList)
        ? startupsList.find((s) => s.id === startupId || s.slug === startupId || s.org_id === startupId)
        : null;

      setStartup(match || { id: startupId, name: startupId, org_id: startupId });

      const checklistsList = checklistsRes?.items || checklistsRes || [];
      let activeChecklist = Array.isArray(checklistsList)
        ? checklistsList.find(
            (c) =>
              c.startup_org_id === match?.org_id ||
              c.startup_id === startupId ||
              c.startup_org_id === startupId,
          )
        : null;

      if (!activeChecklist && match?.org_id) {
        activeChecklist = await api.diligence.createChecklist({ startup_org_id: match.org_id });
      }

      if (activeChecklist) {
        setChecklist(activeChecklist);
        setNotes(activeChecklist.notes || '');
        if (activeChecklist.scorecard && typeof activeChecklist.scorecard === 'object') {
          setScores((prev) => ({ ...prev, ...activeChecklist.scorecard }));
        }
        const itemsRes = await api.diligence.listItems(activeChecklist.id, { limit: 100 });
        setItems(Array.isArray(itemsRes?.items) ? itemsRes.items : Array.isArray(itemsRes) ? itemsRes : []);
      }
    } catch (err) {
      setLoadError(err?.message || 'Unable to load diligence workspace.');
    } finally {
      setLoading(false);
    }
  }, [startupId]);

  useEffect(() => {
    loadWorkspace();
  }, [loadWorkspace]);

  const checklistItems = useMemo(
    () => items.filter((it) => !it.item_type || it.item_type === 'checklist'),
    [items],
  );
  const questions = useMemo(
    () => items.filter((it) => it.item_type === 'question'),
    [items],
  );
  const findings = useMemo(
    () => items.filter((it) => it.item_type === 'finding'),
    [items],
  );

  const clearedCount = useMemo(
    () => checklistItems.filter((it) => it.status === 'cleared' || it.status === 'na').length,
    [checklistItems],
  );

  const progressPct = checklistItems.length
    ? Math.round((clearedCount / checklistItems.length) * 100)
    : 0;

  const compositeScore = useMemo(() => {
    const total = SCORE_WEIGHTS.reduce((sum, [key, weight]) => {
      const val = Number(scores[key] || 0);
      return sum + (val / 5) * weight;
    }, 0);
    return Math.round(total);
  }, [scores]);

  const handleOverallChange = async (nextStatus) => {
    if (!checklist) return;
    try {
      const updated = await api.diligence.updateChecklist(checklist.id, { overall_status: nextStatus });
      setChecklist(updated || { ...checklist, overall_status: nextStatus });
      toast({ title: 'Overall diligence status updated.', variant: 'success' });
    } catch (err) {
      toast({ title: err?.message || 'Could not update status.', variant: 'error' });
    }
  };

  const setItemStatus = async (item, status) => {
    if (!checklist) return;
    try {
      const updated = await api.diligence.updateItem(checklist.id, item.id, { status });
      setItems((prev) => prev.map((it) => (it.id === item.id ? updated || { ...it, status } : it)));
    } catch (err) {
      toast({ title: err?.message || 'Could not update item status.', variant: 'error' });
    }
  };

  const removeItem = async (item) => {
    if (!checklist) return;
    try {
      await api.diligence.deleteItem(checklist.id, item.id);
      setItems((prev) => prev.filter((it) => it.id !== item.id));
      toast({ title: 'Item removed.', variant: 'info' });
    } catch (err) {
      toast({ title: err?.message || 'Could not remove item.', variant: 'error' });
    }
  };

  const addItem = async (e) => {
    e.preventDefault();
    if (!checklist || !newItemTitle.trim() || addingItem) return;
    setAddingItem(true);
    try {
      const created = await api.diligence.createItem(checklist.id, {
        item_type: 'checklist',
        category: newItemCategory,
        title: newItemTitle.trim(),
        owner_name: newItemOwner.trim() || undefined,
        status: 'not_started',
      });
      if (created) setItems((prev) => [...prev, created]);
      setNewItemTitle('');
      setNewItemOwner('');
      toast({ title: 'Checklist item added.', variant: 'success' });
    } catch (err) {
      toast({ title: err?.message || 'Could not add checklist item.', variant: 'error' });
    } finally {
      setAddingItem(false);
    }
  };

  const sendQuestion = async (e) => {
    e.preventDefault();
    if (!checklist || !newQuestion.trim() || sendingQuestion) return;
    setSendingQuestion(true);
    try {
      const created = await api.diligence.createItem(checklist.id, {
        item_type: 'question',
        category: 'Founder Q&A',
        title: newQuestion.trim(),
        status: 'awaiting',
      });
      if (created) setItems((prev) => [...prev, created]);
      setNewQuestion('');
      toast({ title: 'Question logged for founder.', variant: 'success' });
    } catch (err) {
      toast({ title: err?.message || 'Could not log question.', variant: 'error' });
    } finally {
      setSendingQuestion(false);
    }
  };

  const addFinding = async (e) => {
    e.preventDefault();
    if (!checklist || !newFindingTitle.trim() || addingFinding) return;
    setAddingFinding(true);
    try {
      const created = await api.diligence.createItem(checklist.id, {
        item_type: 'finding',
        category: newFindingSeverity,
        title: newFindingTitle.trim(),
        notes: newFindingDetail.trim() || undefined,
        status: newFindingSeverity === 'strength' ? 'cleared' : 'concern',
      });
      if (created) setItems((prev) => [...prev, created]);
      setNewFindingTitle('');
      setNewFindingDetail('');
      toast({ title: 'Finding added.', variant: 'success' });
    } catch (err) {
      toast({ title: err?.message || 'Could not add finding.', variant: 'error' });
    } finally {
      setAddingFinding(false);
    }
  };

  const saveScorecard = async () => {
    if (!checklist || savingScores) return;
    setSavingScores(true);
    try {
      const updated = await api.diligence.updateChecklist(checklist.id, { scorecard: scores });
      if (updated) setChecklist(updated);
      toast({ title: 'Scorecard saved.', variant: 'success' });
    } catch (err) {
      toast({ title: err?.message || 'Could not save scorecard.', variant: 'error' });
    } finally {
      setSavingScores(false);
    }
  };

  const saveNotes = async () => {
    if (!checklist || savingNotes) return;
    setSavingNotes(true);
    try {
      const updated = await api.diligence.updateChecklist(checklist.id, { notes });
      if (updated) setChecklist(updated);
      toast({ title: 'Diligence notes saved.', variant: 'success' });
    } catch (err) {
      toast({ title: err?.message || 'Could not save notes.', variant: 'error' });
    } finally {
      setSavingNotes(false);
    }
  };

  const tabOptions = useMemo(() => TABS.map((t) => ({ value: t, label: t })), []);

  if (loading) {
    return (
      <AppShell role="investor">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <div className="fm-page-header">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <Skeleton style={{ width: 200, height: 14 }} />
              <Skeleton style={{ width: 320, height: 32 }} />
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <Skeleton style={{ width: 110, height: 36, borderRadius: 'var(--fm-r-pill)' }} />
              <Skeleton style={{ width: 120, height: 36, borderRadius: 'var(--fm-r-pill)' }} />
            </div>
          </div>
          <div className="fm-bento" style={{ gridTemplateColumns: '2fr 1fr' }}>
            <div className="fm-card fm-card--hero" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <Skeleton style={{ width: '55%', height: 22 }} />
              <Skeleton style={{ width: '100%', height: 10, borderRadius: 'var(--fm-r-pill)' }} />
              <Skeleton style={{ width: '40%', height: 14 }} />
            </div>
            <div className="fm-card fm-card--lg" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <Skeleton style={{ width: '50%', height: 16 }} />
              <Skeleton style={{ width: '45%', height: 32 }} />
            </div>
          </div>
          <div className="fm-card" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <Skeleton style={{ width: 160, height: 20 }} />
            <SkeletonText lines={4} />
          </div>
        </div>
      </AppShell>
    );
  }

  if (loadError) {
    return (
      <AppShell role="investor">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
          <PageHeader
            breadcrumbs={[
              { label: 'Pipeline', href: '/investor/pipeline' },
              { label: 'Diligence' },
            ]}
            title="Diligence workspace"
            subtitle="Private evaluation & IC checklist"
          />
          <Card>
            <EmptyState
              icon="shield"
              title="Unable to load diligence workspace"
              description={loadError}
              action={
                <Button variant="primary" onClick={loadWorkspace}>
                  Retry
                </Button>
              }
            />
          </Card>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell role="investor">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Pipeline', href: '/investor/pipeline' },
            { label: startup?.name || 'Startup', href: `/investor/startups/${startupId}` },
            { label: 'Diligence' },
          ]}
          title={`${startup?.name || 'Startup'} · Diligence`}
          subtitle="Private diligence checklist, founder Q&A, scorecard, and investment committee notes."
          actions={
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Link href={`/investor/startups/${startupId}`} className="fm-btn fm-btn--light">
                <Icon name="arrowLeft" size={14} />
                Startup profile
              </Link>
              <Link href="/investor/pipeline" className="fm-btn fm-btn--light">
                Pipeline
              </Link>
              <Button
                variant="primary"
                onClick={() => toast({ title: 'Diligence memo exported.', variant: 'success' })}
              >
                <Icon name="fileText" size={14} />
                Export memo
              </Button>
            </div>
          }
        />

        {/* Hero Row (2:1) */}
        <div className="fm-bento" style={{ gridTemplateColumns: '2fr 1fr' }}>
          <Card variant="hero">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
                <div>
                  <span className="fm-eyebrow">Workspace status</span>
                  <h2 className="fm-h2" style={{ margin: '4px 0 0' }}>
                    {clearedCount} of {checklistItems.length} items cleared
                  </h2>
                </div>
                <select
                  className="fm-select"
                  value={checklist?.overall_status || 'not_started'}
                  onChange={(e) => handleOverallChange(e.target.value)}
                  aria-label="Overall diligence status"
                >
                  {OVERALL_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <ProgressBar value={progressPct} />

              <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap', fontSize: 13 }}>
                <span><strong>{questions.length}</strong> founder questions</span>
                <span><strong>{findings.length}</strong> findings & risks</span>
                <span><strong>{progressPct}%</strong> checklist complete</span>
              </div>
            </div>
          </Card>

          <Card variant="lg">
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14, height: '100%', justifyContent: 'space-between' }}>
              <div>
                <span className="fm-eyebrow">Composite scorecard</span>
                <div style={{ fontSize: 32, fontWeight: 700, marginTop: 6 }}>{compositeScore}/100</div>
                <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                  Weighted across Team, Market, Product, Traction, and Terms.
                </p>
              </div>
              <Link href={`/investor/data-rooms/${startupId}`} className="fm-btn fm-btn--dark fm-btn--sm">
                <Icon name="folder" size={14} />
                Open data room
              </Link>
            </div>
          </Card>
        </div>

        <FilterChips options={tabOptions} value={tab} onChange={setTab} />

        {tab === 'Overview' && (
          <div className="fm-bento" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <Card>
              <h3 className="fm-h3" style={{ marginTop: 0 }}>Diligence summary</h3>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 13.5 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span className="fm-muted">Overall status</span>
                  <Badge variant={statusBadgeVariant(checklist?.overall_status)}>
                    {OVERALL_OPTIONS.find((o) => o.value === checklist?.overall_status)?.label || 'Not started'}
                  </Badge>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span className="fm-muted">Checklist completion</span>
                  <span style={{ fontWeight: 600 }}>{clearedCount} / {checklistItems.length}</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span className="fm-muted">Open questions</span>
                  <span style={{ fontWeight: 600 }}>
                    {questions.filter((q) => q.status !== 'answered').length}
                  </span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span className="fm-muted">Composite score</span>
                  <span style={{ fontWeight: 600 }}>{compositeScore} / 100</span>
                </div>
              </div>
            </Card>

            <Card>
              <h3 className="fm-h3" style={{ marginTop: 0 }}>Latest IC notes</h3>
              <p className="fm-muted" style={{ margin: '0 0 12px', fontSize: 13.5, lineHeight: 1.6 }}>
                {notes ? notes : 'No internal diligence notes recorded yet.'}
              </p>
              <Button variant="light" size="sm" onClick={() => setTab('Notes')}>
                Edit notes
              </Button>
            </Card>
          </div>
        )}

        {tab === 'Checklist' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
            <Card>
              <h3 className="fm-h3" style={{ marginTop: 0 }}>Add diligence item</h3>
              <form
                onSubmit={addItem}
                style={{
                  display: 'grid',
                  gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))',
                  gap: 10,
                  alignItems: 'end',
                }}
              >
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, fontWeight: 600 }}>
                  Category
                  <select
                    className="fm-select"
                    value={newItemCategory}
                    onChange={(e) => setNewItemCategory(e.target.value)}
                  >
                    <option value="Legal & Cap Table">Legal & Cap Table</option>
                    <option value="Financials & Unit Economics">Financials & Unit Economics</option>
                    <option value="Product & IP">Product & IP</option>
                    <option value="Customer References">Customer References</option>
                    <option value="Team & Background">Team & Background</option>
                  </select>
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, fontWeight: 600 }}>
                  Item title
                  <input
                    className="fm-input"
                    type="text"
                    value={newItemTitle}
                    onChange={(e) => setNewItemTitle(e.target.value)}
                    placeholder="e.g. Verify SHA & founder vesting"
                  />
                </label>
                <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5, fontWeight: 600 }}>
                  Owner (optional)
                  <input
                    className="fm-input"
                    type="text"
                    value={newItemOwner}
                    onChange={(e) => setNewItemOwner(e.target.value)}
                    placeholder="e.g. Legal counsel"
                  />
                </label>
                <Button type="submit" variant="primary" disabled={addingItem || !newItemTitle.trim()}>
                  {addingItem ? 'Adding...' : 'Add item'}
                </Button>
              </form>
            </Card>

            <Card>
              <h3 className="fm-h3" style={{ marginTop: 0 }}>Checklist items ({checklistItems.length})</h3>
              {checklistItems.length === 0 ? (
                <EmptyState
                  icon="checkCircle"
                  title="No checklist items yet"
                  description="Add diligence items above to track legal, financial, and technical verification."
                />
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {checklistItems.map((item) => (
                    <div
                      key={item.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 12,
                        padding: 12,
                        borderRadius: 'var(--fm-r-md)',
                        background: 'var(--fm-surface-2)',
                      }}
                    >
                      <div style={{ minWidth: 200, flex: 1 }}>
                        <div style={{ fontWeight: 600 }}>{item.title}</div>
                        <div className="fm-muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                          {item.category || 'General'}
                          {item.owner_name ? ` · Owner: ${item.owner_name}` : ''}
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <select
                          className="fm-select"
                          value={item.status || 'not_started'}
                          onChange={(e) => setItemStatus(item, e.target.value)}
                          aria-label={`Status for ${item.title}`}
                        >
                          {ITEM_STATUSES.map((st) => (
                            <option key={st.value} value={st.value}>
                              {st.label}
                            </option>
                          ))}
                        </select>
                        <Button variant="ghost" size="sm" onClick={() => removeItem(item)}>
                          <Icon name="xCircle" size={14} />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        )}

        {tab === 'Questions' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
            <Card>
              <h3 className="fm-h3" style={{ marginTop: 0 }}>Log a founder question</h3>
              <form onSubmit={sendQuestion} style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <input
                  className="fm-input"
                  style={{ flex: 1, minWidth: 240 }}
                  type="text"
                  value={newQuestion}
                  onChange={(e) => setNewQuestion(e.target.value)}
                  placeholder="Ask about unit economics, customer churn, or IP ownership..."
                />
                <Button type="submit" variant="primary" disabled={sendingQuestion || !newQuestion.trim()}>
                  <Icon name="send" size={14} />
                  {sendingQuestion ? 'Logging...' : 'Add question'}
                </Button>
              </form>
            </Card>

            <Card>
              <h3 className="fm-h3" style={{ marginTop: 0 }}>Questions ({questions.length})</h3>
              {questions.length === 0 ? (
                <EmptyState
                  icon="messageSquare"
                  title="No questions logged"
                  description="Track open questions for the founder team here."
                />
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {questions.map((q) => (
                    <div
                      key={q.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        flexWrap: 'wrap',
                        gap: 10,
                        padding: 12,
                        borderRadius: 'var(--fm-r-md)',
                        background: 'var(--fm-surface-2)',
                      }}
                    >
                      <div style={{ flex: 1, minWidth: 220, fontWeight: 500 }}>{q.title}</div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        <select
                          className="fm-select"
                          value={q.status || 'awaiting'}
                          onChange={(e) => setItemStatus(q, e.target.value)}
                        >
                          <option value="awaiting">Awaiting</option>
                          <option value="answered">Answered</option>
                          <option value="needs_info">Needs follow-up</option>
                        </select>
                        <Button variant="ghost" size="sm" onClick={() => removeItem(q)}>
                          <Icon name="xCircle" size={14} />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        )}

        {tab === 'Findings and risks' && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--fm-gap)' }}>
            <Card>
              <h3 className="fm-h3" style={{ marginTop: 0 }}>Record finding or risk</h3>
              <form onSubmit={addFinding} style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 10 }}>
                  <input
                    className="fm-input"
                    type="text"
                    value={newFindingTitle}
                    onChange={(e) => setNewFindingTitle(e.target.value)}
                    placeholder="Finding or risk headline"
                  />
                  <select
                    className="fm-select"
                    value={newFindingSeverity}
                    onChange={(e) => setNewFindingSeverity(e.target.value)}
                  >
                    {SEVERITIES.map((sev) => (
                      <option key={sev.value} value={sev.value}>
                        {sev.label}
                      </option>
                    ))}
                  </select>
                </div>
                <textarea
                  className="fm-textarea"
                  rows={2}
                  value={newFindingDetail}
                  onChange={(e) => setNewFindingDetail(e.target.value)}
                  placeholder="Supporting evidence or mitigation notes..."
                />
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                  <Button type="submit" variant="primary" disabled={addingFinding || !newFindingTitle.trim()}>
                    {addingFinding ? 'Saving...' : 'Add finding'}
                  </Button>
                </div>
              </form>
            </Card>

            <Card>
              <h3 className="fm-h3" style={{ marginTop: 0 }}>Findings & risks ({findings.length})</h3>
              {findings.length === 0 ? (
                <EmptyState
                  icon="shield"
                  title="No findings logged yet"
                  description="Capture key strengths, red flags, and diligence risks here."
                />
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  {findings.map((f) => (
                    <div
                      key={f.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                        gap: 12,
                        padding: 12,
                        borderRadius: 'var(--fm-r-md)',
                        background: 'var(--fm-surface-2)',
                      }}
                    >
                      <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <Badge variant={statusBadgeVariant(f.category)}>
                            {SEVERITIES.find((s) => s.value === f.category)?.label || f.category || 'Finding'}
                          </Badge>
                          <span style={{ fontWeight: 600 }}>{f.title}</span>
                        </div>
                        {f.notes ? (
                          <p className="fm-muted" style={{ margin: '6px 0 0', fontSize: 13 }}>{f.notes}</p>
                        ) : null}
                      </div>
                      <Button variant="ghost" size="sm" onClick={() => removeItem(f)}>
                        <Icon name="xCircle" size={14} />
                      </Button>
                    </div>
                  ))}
                </div>
              )}
            </Card>
          </div>
        )}

        {tab === 'Scorecard' && (
          <Card>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16, flexWrap: 'wrap', gap: 8 }}>
              <div>
                <h3 className="fm-h3" style={{ margin: 0 }}>Weighted investment scorecard</h3>
                <p className="fm-muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                  Rate each dimension from 1 (weak) to 5 (exceptional). Composite: {compositeScore}/100.
                </p>
              </div>
              <Button variant="primary" onClick={saveScorecard} disabled={savingScores}>
                {savingScores ? 'Saving...' : 'Save scorecard'}
              </Button>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {SCORE_WEIGHTS.map(([label, weight]) => (
                <div
                  key={label}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    flexWrap: 'wrap',
                    gap: 12,
                    padding: 12,
                    borderRadius: 'var(--fm-r-md)',
                    background: 'var(--fm-surface-2)',
                  }}
                >
                  <div>
                    <div style={{ fontWeight: 600 }}>{label}</div>
                    <div className="fm-muted" style={{ fontSize: 12.5 }}>Weight: {weight}%</div>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {[1, 2, 3, 4, 5].map((val) => (
                      <Button
                        key={val}
                        variant={Number(scores[label]) === val ? 'dark' : 'light'}
                        size="sm"
                        onClick={() => setScores((prev) => ({ ...prev, [label]: val }))}
                      >
                        {val}
                      </Button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </Card>
        )}

        {tab === 'Notes' && (
          <Card>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
              <h3 className="fm-h3" style={{ margin: 0 }}>Private investment committee notes</h3>
              <Button variant="primary" onClick={saveNotes} disabled={savingNotes}>
                {savingNotes ? 'Saving...' : 'Save notes'}
              </Button>
            </div>
            <textarea
              className="fm-textarea"
              rows={8}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Write private diligence synthesis, conviction thesis, and open IC questions..."
            />
          </Card>
        )}

        {tab === 'Documents' && (
          <Card>
            <EmptyState
              icon="folder"
              title="Review startup data room"
              description="Access NDA-protected financials, cap table, and legal documents inside the dedicated data room."
              action={
                <Link href={`/investor/data-rooms/${startupId}`} className="fm-btn fm-btn--primary">
                  <Icon name="folder" size={14} />
                  Open data room
                </Link>
              }
            />
          </Card>
        )}

        <InvestorDisclaimer
          onLearnMore={() => toast({ title: 'Platform disclaimer opened.', variant: 'info' })}
        />
      </div>
    </AppShell>
  );
}

export default function StartupDiligencePage() {
  return (
    <ToastProvider>
      <StartupDiligenceContent />
    </ToastProvider>
  );
}
