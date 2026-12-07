'use client';

import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  AppShell,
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
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { api, ApiError, type OrganizationRead, type UserMeRead } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { jobError } from '@/components/employer-jobs-workspace';
import { FieldError, fieldErrorsFrom } from '@/components/async-state';
import { useCareerResource } from '@/components/career-data';
import { formatDate } from '@/lib/mentorship-labels';
import { EmployerTemplatesSkeletonContent } from './loading';

type OnboardingTemplate = Awaited<ReturnType<typeof api.onboardingTemplates.list>>['items'][number];
type ScorecardTemplate = Awaited<ReturnType<typeof api.scorecards.list>>['items'][number];
type AuthUser = UserMeRead & {
  organizations?: Array<{ type?: string; membership_type?: string }>;
};

interface CombinedTemplate {
  id: string;
  name: string;
  type: 'Onboarding' | 'Scorecard';
  badge: string;
  itemCount: number;
  is_platform: boolean;
  updated_at?: string | null;
  raw: OnboardingTemplate | ScorecardTemplate;
}

interface NewOnboardingItem {
  section: string;
  title: string;
  owner_role: string;
  due_offset_days: string;
}

interface NewCriterion {
  name: string;
  weight: string;
}

function EmployerTemplatesInner({
  org,
  orgs,
  onSwitchOrg,
}: {
  org: OrganizationRead;
  orgs: OrganizationRead[];
  onSwitchOrg: (orgId: string) => void;
}) {
  const { toast } = useToast();
  const canWrite = ['owner', 'admin'].includes(org?.my_role ?? '');

  const [activeTab, setActiveTab] = useState('All');
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [searchQuery, setSearchQuery] = useState('');

  // New Template Modal
  const [showNewModal, setShowNewModal] = useState(false);
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState<'Onboarding' | 'Scorecards'>('Onboarding');
  const [newItems, setNewItems] = useState<NewOnboardingItem[]>([
    { section: 'Week 1', title: '', owner_role: '', due_offset_days: '1' },
  ]);
  const [newCriteria, setNewCriteria] = useState<NewCriterion[]>([{ name: '', weight: '1' }]);
  const [newErrors, setNewErrors] = useState<Record<string, string>>({});
  const [newError, setNewError] = useState('');
  const [newBusy, setNewBusy] = useState(false);

  // Preview Modal
  const [previewTemplate, setPreviewTemplate] = useState<CombinedTemplate | null>(null);
  const [previewDetails, setPreviewDetails] = useState<Record<string, unknown> | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);

  const onboardingRes = useCareerResource(
    org?.id ? `onboarding-templates:${org.id}` : '',
    (signal: AbortSignal) =>
      api.onboardingTemplates.list(org.id, { limit: 100 }, signal).catch(() => ({ items: [] })),
  );

  const scorecardsRes = useCareerResource(
    org?.id ? `scorecards:${org.id}` : '',
    (signal: AbortSignal) =>
      api.scorecards.list(org.id, { limit: 100 }, signal).catch(() => ({ items: [] })),
  );

  const blankItem = (): NewOnboardingItem => ({
    section: 'Week 1',
    title: '',
    owner_role: '',
    due_offset_days: '1',
  });

  const blankCriterion = (): NewCriterion => ({
    name: '',
    weight: '1',
  });

  const openNewModal = () => {
    setNewErrors({});
    setNewError('');
    setNewTitle('');
    setNewCategory(activeTab === 'Scorecards' ? 'Scorecards' : 'Onboarding');
    setNewItems([
      { section: 'Admin', title: 'Contract, system setup and tool access', owner_role: 'admin', due_offset_days: '0' },
      { section: 'Week 1', title: 'Team introduction and initial orientation', owner_role: 'owner', due_offset_days: '2' },
    ]);
    setNewCriteria([
      { name: 'Core Technical Competence', weight: '2' },
      { name: 'Problem Solving & Systems Architecture', weight: '2' },
      { name: 'Communication & Team Collaboration', weight: '1' },
    ]);
    setShowNewModal(true);
  };

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    setNewErrors({});
    setNewError('');

    if (!newTitle.trim()) {
      setNewErrors({ name: 'Template title is required.' });
      return;
    }

    setNewBusy(true);
    try {
      if (newCategory === 'Onboarding') {
        const cleanedItems = newItems
          .filter((it) => it.title.trim())
          .map((it) => ({
            section: it.section.trim() || 'General',
            title: it.title.trim(),
            owner_role: (it.owner_role || null) as 'owner' | 'admin' | 'member' | null,
            due_offset_days: it.due_offset_days === '' ? null : Number(it.due_offset_days),
          }));

        if (cleanedItems.length === 0) {
          setNewError('Please add at least one checklist item with a title.');
          setNewBusy(false);
          return;
        }

        await api.onboardingTemplates.create(org.id, {
          name: newTitle.trim(),
          items: cleanedItems,
        });
        onboardingRes.reload();
      } else {
        const cleanedCriteria = newCriteria
          .filter((c) => c.name.trim())
          .map((c) => ({
            name: c.name.trim(),
            weight: Math.max(1, Math.min(10, Number(c.weight) || 1)),
            anchors: [],
          }));

        if (cleanedCriteria.length === 0) {
          setNewError('Please add at least one evaluation criterion.');
          setNewBusy(false);
          return;
        }

        await api.scorecards.create(org.id, {
          name: newTitle.trim(),
          criteria: cleanedCriteria,
        });
        scorecardsRes.reload();
      }

      setShowNewModal(false);
      toast({ title: `Template "${newTitle.trim()}" created successfully.` });
    } catch (error) {
      if (error instanceof ApiError && error.status === 422) {
        setNewErrors(fieldErrorsFrom(error) as Record<string, string>);
      }
      setNewError(
        error instanceof ApiError ? error.message : 'Could not create template. Please try again.',
      );
    } finally {
      setNewBusy(false);
    }
  };

  const handleOpenPreview = async (tmpl: CombinedTemplate) => {
    setPreviewTemplate(tmpl);
    setPreviewDetails(null);

    if (tmpl.type === 'Scorecard') {
      setPreviewLoading(true);
      try {
        const fullCard = await api.scorecards.get(org.id, tmpl.id);
        setPreviewDetails(fullCard as unknown as Record<string, unknown>);
      } catch {
        setPreviewDetails(tmpl.raw as unknown as Record<string, unknown>);
      } finally {
        setPreviewLoading(false);
      }
    } else {
      setPreviewDetails(tmpl.raw as unknown as Record<string, unknown>);
    }
  };

  const allTemplates = useMemo<CombinedTemplate[]>(() => {
    const obItems = (onboardingRes.data?.items || []) as OnboardingTemplate[];
    const scItems = (scorecardsRes.data?.items || []) as ScorecardTemplate[];

    const ob: CombinedTemplate[] = obItems.map((t) => ({
      id: t.id,
      name: t.name,
      type: 'Onboarding',
      badge: 'Checklist',
      itemCount: (t as OnboardingTemplate & { item_count?: number }).item_count ?? (t.items?.length || 0),
      is_platform: Boolean(t.is_platform),
      updated_at: t.updated_at,
      raw: t,
    }));

    const sc: CombinedTemplate[] = scItems.map((t) => ({
      id: t.id,
      name: t.name,
      type: 'Scorecard',
      badge: 'Rubric',
      itemCount: (t as ScorecardTemplate & { criteria?: unknown[] }).criteria?.length || 0,
      is_platform: Boolean(t.is_platform),
      updated_at: t.updated_at,
      raw: t,
    }));

    return [...ob, ...sc];
  }, [onboardingRes.data, scorecardsRes.data]);

  const filteredTemplates = useMemo(() => {
    return allTemplates.filter((t) => {
      if (activeTab === 'Onboarding' && t.type !== 'Onboarding') return false;
      if (activeTab === 'Scorecards' && t.type !== 'Scorecard') return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        return t.name.toLowerCase().includes(q) || t.type.toLowerCase().includes(q);
      }
      return true;
    });
  }, [allTemplates, activeTab, searchQuery]);

  const totalOnboarding = (onboardingRes.data?.items || []).length;
  const totalScorecards = (scorecardsRes.data?.items || []).length;
  const totalTemplates = allTemplates.length;
  const totalItemsCount = allTemplates.reduce((sum, t) => sum + t.itemCount, 0);

  const mostRecentUpdated = useMemo(() => {
    let latest = 0;
    for (const t of allTemplates) {
      if (t.updated_at) {
        const ms = new Date(t.updated_at).getTime();
        if (ms > latest) latest = ms;
      }
    }
    return latest ? new Date(latest).toISOString() : null;
  }, [allTemplates]);

  const isLoading = onboardingRes.loading || scorecardsRes.loading;
  const hasError = Boolean(onboardingRes.error || scorecardsRes.error);

  const previewItems = (previewDetails?.items as Array<{
    id?: string;
    title: string;
    section?: string;
    owner_role?: string | null;
    due_offset_days?: number | null;
  }>) || [];

  const previewCriteria = (previewDetails?.criteria as Array<{
    id?: string;
    name: string;
    weight: number;
  }>) || [];

  return (
    <div className="fm-page-enter" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Employer', href: '/employer/dashboard' },
          { label: 'Templates' },
        ]}
        title="Hiring Templates & Rubrics"
        subtitle={`${org.name} · Manage organization onboarding checklists and interview evaluation scorecards.`}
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
            {canWrite && (
              <Button variant="primary" onClick={openNewModal}>
                <Icon name="add" size={16} />
                New template
              </Button>
            )}
          </>
        }
      />

      {/* 5 Stat Cards */}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
        <StatCard
          className="fm-stat-flex"
          label="Total Templates"
          value={isLoading ? null : totalTemplates}
          icon="documents"
          hint="Checklists & scorecards"
        />
        <StatCard
          className="fm-stat-flex"
          label="Onboarding Checklists"
          value={isLoading ? null : totalOnboarding}
          icon="tasks"
          hint="Hire task templates"
        />
        <StatCard
          className="fm-stat-flex"
          label="Scorecard Rubrics"
          value={isLoading ? null : totalScorecards}
          icon="deliverables"
          hint="Candidate scoring rubrics"
        />
        <StatCard
          className="fm-stat-flex"
          label="Items & Criteria"
          value={isLoading ? null : totalItemsCount}
          icon="readiness"
          hint="Active evaluation points"
        />
        <StatCard
          className="fm-stat-flex"
          label="Last Updated"
          value={isLoading ? null : mostRecentUpdated ? formatDate(mostRecentUpdated) : null}
          icon="calendar"
          hint="Recent modification"
        />
      </div>

      {/* Filter Bar */}
      <Card>
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <FilterChips
            options={[
              { value: 'All', label: 'All', count: totalTemplates },
              { value: 'Onboarding', label: 'Onboarding', count: totalOnboarding },
              { value: 'Scorecards', label: 'Scorecards', count: totalScorecards },
            ]}
            value={activeTab}
            onChange={setActiveTab}
            ariaLabel="Filter templates by category"
          />

          <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 10 }}>
            <SearchPill
              label="Search templates"
              placeholder="Search templates..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              style={{ width: 220 }}
            />
            <div style={{ display: 'flex', gap: 6 }}>
              <Button
                variant={viewMode === 'cards' ? 'dark' : 'ghost'}
                onClick={() => setViewMode('cards')}
                aria-label="Grid view"
                aria-pressed={viewMode === 'cards'}
              >
                <Icon name="dashboard" size={16} />
              </Button>
              <Button
                variant={viewMode === 'table' ? 'dark' : 'ghost'}
                onClick={() => setViewMode('table')}
                aria-label="List view"
                aria-pressed={viewMode === 'table'}
              >
                <Icon name="tasks" size={16} />
              </Button>
            </div>
          </div>
        </div>
      </Card>

      {/* Templates Display */}
      {isLoading ? (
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
      ) : hasError ? (
        <Banner
          action={
            <Button
              variant="sm"
              onClick={() => {
                onboardingRes.reload();
                scorecardsRes.reload();
              }}
            >
              Retry
            </Button>
          }
        >
          <strong>Could not load templates from server.</strong>
        </Banner>
      ) : filteredTemplates.length === 0 ? (
        <Card>
          <EmptyState
            icon="documents"
            title={
              searchQuery
                ? `No templates match “${searchQuery}”`
                : activeTab === 'Onboarding'
                  ? 'No onboarding checklists yet'
                  : activeTab === 'Scorecards'
                    ? 'No scorecard rubrics yet'
                    : 'No templates created yet'
            }
            description={
              searchQuery
                ? 'Clear the search to see all templates.'
                : 'Create your first template to standardize onboarding checklists and candidate scorecards across your organization.'
            }
            actionLabel={searchQuery ? 'Clear Search' : canWrite ? 'New template' : undefined}
            onAction={searchQuery ? () => setSearchQuery('') : canWrite ? openNewModal : undefined}
          />
        </Card>
      ) : viewMode === 'cards' ? (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
          {filteredTemplates.map((t) => (
            <Card key={t.id} style={{ flex: '1 1 280px', minWidth: 0 }}>
              <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: 14, height: '100%' }}>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <Badge variant={t.type === 'Onboarding' ? 'soft' : 'warn'}>{t.type}</Badge>
                    <Badge variant="neutral">{t.badge}</Badge>
                  </div>

                  <h3 className="fm-card-title" style={{ margin: 0 }}>
                    {t.name}
                  </h3>

                  <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                    {t.type === 'Onboarding'
                      ? `${t.itemCount} checklist item${t.itemCount === 1 ? '' : 's'}`
                      : `${t.itemCount} evaluation criteria`}
                  </p>

                  <p style={{ margin: 0, fontSize: 12, color: 'var(--fm-muted)' }}>
                    Updated {t.updated_at ? formatDate(t.updated_at) : '—'}
                  </p>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderTop: '1px solid var(--fm-border)', paddingTop: 12 }}>
                  <Button variant="sm" onClick={() => handleOpenPreview(t)}>
                    Preview
                  </Button>
                  <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                    {t.is_platform ? 'Platform verified' : 'Company owned'}
                  </span>
                </div>
              </div>
            </Card>
          ))}
        </div>
      ) : (
        <Card>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {filteredTemplates.map((t, idx) => (
              <div
                key={t.id}
                style={{
                  display: 'flex',
                  flexWrap: 'wrap',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                  padding: '12px 0',
                  borderTop: idx === 0 ? '1px solid var(--fm-border)' : 'none',
                  borderBottom: '1px solid var(--fm-border)',
                }}
              >
                <div style={{ minWidth: 0, flex: '1 1 260px' }}>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                    <strong style={{ fontSize: 14, color: 'var(--fm-ink)' }}>{t.name}</strong>
                    <Badge variant={t.type === 'Onboarding' ? 'soft' : 'warn'}>{t.type}</Badge>
                  </div>
                  <div style={{ marginTop: 4, display: 'flex', flexWrap: 'wrap', gap: 8, fontSize: 12, color: 'var(--fm-muted)' }}>
                    <span>
                      {t.type === 'Onboarding'
                        ? `${t.itemCount} checklist item${t.itemCount === 1 ? '' : 's'}`
                        : `${t.itemCount} criteria`}
                    </span>
                    <span>· {t.is_platform ? 'Platform' : 'Company'}</span>
                    <span>· Updated {t.updated_at ? formatDate(t.updated_at) : '—'}</span>
                  </div>
                </div>

                <Button variant="sm" onClick={() => handleOpenPreview(t)}>
                  Preview
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* New Template Modal */}
      <Modal
        open={showNewModal}
        onOpenChange={setShowNewModal}
        title="Create Organization Template"
      >
        <form onSubmit={handleCreateTemplate} style={{ display: 'flex', flexDirection: 'column', gap: 14, maxHeight: '70vh', overflowY: 'auto' }}>
          <div>
            <label htmlFor="tmpl-category" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
              Template Category
            </label>
            <select
              id="tmpl-category"
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value as 'Onboarding' | 'Scorecards')}
              className="fm-input"
            >
              <option value="Onboarding">Onboarding Checklist</option>
              <option value="Scorecards">Interview Scorecard Rubric</option>
            </select>
          </div>

          <div>
            <label htmlFor="tmpl-name" style={{ display: 'block', fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)', marginBottom: 6 }}>
              Template Title *
            </label>
            <input
              id="tmpl-name"
              type="text"
              required
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder={
                newCategory === 'Onboarding'
                  ? 'e.g. Engineering Onboarding Checklist'
                  : 'e.g. Senior Backend Engineer Scorecard'
              }
              className="fm-input"
            />
            <FieldError>{newErrors.name}</FieldError>
          </div>

          {newCategory === 'Onboarding' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 13, color: 'var(--fm-ink)' }}>Checklist Items</strong>
                <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Day-1 to Day-30 tasks</span>
              </div>

              {newItems.map((item, idx) => (
                <div
                  key={idx}
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'flex-end',
                    gap: 8,
                    borderRadius: 'var(--fm-r-sm)',
                    border: '1px solid var(--fm-border)',
                    background: 'var(--fm-bg)',
                    padding: 10,
                  }}
                >
                  <label style={{ flex: '1 1 90px', fontSize: 11, color: 'var(--fm-muted)' }}>
                    Section
                    <input
                      className="fm-input"
                      style={{ marginTop: 4 }}
                      value={item.section}
                      onChange={(e) =>
                        setNewItems(newItems.map((it, i) => (i === idx ? { ...it, section: e.target.value } : it)))
                      }
                    />
                  </label>
                  <label style={{ flex: '2 1 160px', fontSize: 11, color: 'var(--fm-muted)' }}>
                    Item title *
                    <input
                      placeholder="e.g. Set up laptop and repo access"
                      className="fm-input"
                      style={{ marginTop: 4 }}
                      value={item.title}
                      onChange={(e) =>
                        setNewItems(newItems.map((it, i) => (i === idx ? { ...it, title: e.target.value } : it)))
                      }
                    />
                  </label>
                  <label style={{ flex: '1 1 100px', fontSize: 11, color: 'var(--fm-muted)' }}>
                    Owner role
                    <select
                      className="fm-input"
                      style={{ marginTop: 4 }}
                      value={item.owner_role || ''}
                      onChange={(e) =>
                        setNewItems(newItems.map((it, i) => (i === idx ? { ...it, owner_role: e.target.value } : it)))
                      }
                    >
                      <option value="">Unassigned</option>
                      <option value="owner">Owner</option>
                      <option value="admin">Admin</option>
                      <option value="member">Member</option>
                    </select>
                  </label>
                  <label style={{ flex: '0 1 72px', fontSize: 11, color: 'var(--fm-muted)' }}>
                    Due (day)
                    <input
                      type="number"
                      min="0"
                      placeholder="0"
                      className="fm-input"
                      style={{ marginTop: 4 }}
                      value={item.due_offset_days}
                      onChange={(e) =>
                        setNewItems(
                          newItems.map((it, i) => (i === idx ? { ...it, due_offset_days: e.target.value } : it)),
                        )
                      }
                    />
                  </label>
                  <Button
                    variant="sm"
                    onClick={() => setNewItems(newItems.filter((_, i) => i !== idx))}
                    aria-label="Remove item"
                  >
                    <Icon name="delete" size={14} />
                  </Button>
                </div>
              ))}

              <Button variant="ghost" onClick={() => setNewItems([...newItems, blankItem()])}>
                <Icon name="add" size={16} />
                Add checklist item
              </Button>
            </div>
          )}

          {newCategory === 'Scorecards' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <strong style={{ fontSize: 13, color: 'var(--fm-ink)' }}>Evaluation Criteria</strong>
                <span style={{ fontSize: 12, color: 'var(--fm-muted)' }}>Criteria with weights</span>
              </div>

              {newCriteria.map((c, idx) => (
                <div
                  key={idx}
                  style={{
                    display: 'flex',
                    flexWrap: 'wrap',
                    alignItems: 'flex-end',
                    gap: 8,
                    borderRadius: 'var(--fm-r-sm)',
                    border: '1px solid var(--fm-border)',
                    background: 'var(--fm-bg)',
                    padding: 10,
                  }}
                >
                  <label style={{ flex: '2 1 180px', fontSize: 11, color: 'var(--fm-muted)' }}>
                    Criterion Name *
                    <input
                      placeholder="e.g. System Design, Communication"
                      className="fm-input"
                      style={{ marginTop: 4 }}
                      value={c.name}
                      onChange={(e) =>
                        setNewCriteria(
                          newCriteria.map((item, i) => (i === idx ? { ...item, name: e.target.value } : item)),
                        )
                      }
                    />
                  </label>
                  <label style={{ flex: '0 1 90px', fontSize: 11, color: 'var(--fm-muted)' }}>
                    Weight (1–10)
                    <input
                      type="number"
                      min="1"
                      max="10"
                      className="fm-input"
                      style={{ marginTop: 4 }}
                      value={c.weight}
                      onChange={(e) =>
                        setNewCriteria(
                          newCriteria.map((item, i) => (i === idx ? { ...item, weight: e.target.value } : item)),
                        )
                      }
                    />
                  </label>
                  <Button
                    variant="sm"
                    onClick={() => setNewCriteria(newCriteria.filter((_, i) => i !== idx))}
                    aria-label="Remove criterion"
                  >
                    <Icon name="delete" size={14} />
                  </Button>
                </div>
              ))}

              <Button variant="ghost" onClick={() => setNewCriteria([...newCriteria, blankCriterion()])}>
                <Icon name="add" size={16} />
                Add criterion
              </Button>
            </div>
          )}

          {newError && <Banner>{newError}</Banner>}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
            <Button variant="ghost" onClick={() => setShowNewModal(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" loading={newBusy}>
              {newBusy ? 'Saving…' : 'Save Template'}
            </Button>
          </div>
        </form>
      </Modal>

      {/* Preview Modal */}
      <Modal
        open={Boolean(previewTemplate)}
        onOpenChange={(open) => {
          if (!open) {
            setPreviewTemplate(null);
            setPreviewDetails(null);
          }
        }}
        title={previewTemplate?.name || 'Template Preview'}
        description={
          previewTemplate
            ? `${previewTemplate.type === 'Onboarding' ? 'Onboarding Checklist' : 'Scorecard Rubric'} · ${previewTemplate.is_platform ? 'Platform Template' : 'Organization Owned'}`
            : undefined
        }
      >
        {previewTemplate && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14, maxHeight: '65vh', overflowY: 'auto' }}>
            {previewLoading ? (
              <SkeletonRow />
            ) : previewTemplate.type === 'Onboarding' ? (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                  <strong>Checklist Items ({previewItems.length || previewTemplate.itemCount})</strong>
                  <span style={{ color: 'var(--fm-muted)' }}>Applied when creating a hire</span>
                </div>
                {previewItems.length === 0 ? (
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                    This checklist has no items yet.
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {previewItems.map((item, idx) => (
                      <div
                        key={item.id || idx}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 10,
                          padding: 10,
                          borderRadius: 'var(--fm-r-sm)',
                          border: '1px solid var(--fm-border)',
                          background: 'var(--fm-bg)',
                        }}
                      >
                        <div>
                          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--fm-ink)' }}>
                            {item.title}
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--fm-muted)' }}>
                            Section: {item.section || 'General'}
                          </div>
                        </div>
                        <div style={{ textAlign: 'right', fontSize: 12 }}>
                          <Badge variant="neutral">
                            {item.owner_role ? `@${item.owner_role}` : 'unassigned'}
                          </Badge>
                          {item.due_offset_days != null && (
                            <div style={{ marginTop: 4, color: 'var(--fm-muted)' }}>
                              Due Day +{item.due_offset_days}
                            </div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                  <strong>Scorecard Criteria ({previewCriteria.length || previewTemplate.itemCount})</strong>
                  <span style={{ color: 'var(--fm-muted)' }}>Used by interviewing panels</span>
                </div>
                {previewCriteria.length === 0 ? (
                  <p style={{ margin: 0, fontSize: 13, color: 'var(--fm-muted)' }}>
                    This scorecard has no criteria configured yet.
                  </p>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {previewCriteria.map((crit, idx) => (
                      <div
                        key={crit.id || idx}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          padding: 10,
                          borderRadius: 'var(--fm-r-sm)',
                          border: '1px solid var(--fm-border)',
                          background: 'var(--fm-bg)',
                        }}
                      >
                        <strong style={{ fontSize: 13, color: 'var(--fm-ink)' }}>{crit.name}</strong>
                        <Badge variant="soft">Weight: {crit.weight}x</Badge>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <Button
                variant="ghost"
                onClick={() => {
                  setPreviewTemplate(null);
                  setPreviewDetails(null);
                }}
              >
                Close Preview
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

function EmployerTemplatesContent() {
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
    return <EmployerTemplatesSkeletonContent />;
  }

  if (orgState.error) {
    return (
      <Banner
        action={
          <Button variant="sm" onClick={() => setOrgRetry((n) => n + 1)}>
            Retry
          </Button>
        }
      >
        <strong>Could not load your organizations.</strong> {orgState.error}
      </Banner>
    );
  }

  if (!orgState.orgs.length) {
    return (
      <Card variant="lg">
        <EmptyState
          icon="documents"
          title="No active employer organization"
          description="Create or activate an employer organization before managing templates."
          actionLabel="View Organization Profile"
          actionHref="/employer/profile"
        />
      </Card>
    );
  }

  if (!org) {
    return (
      <Card variant="lg">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 420 }}>
          <label htmlFor="templates-org-select" style={{ fontSize: 14, fontWeight: 600, color: 'var(--fm-ink)' }}>
            Organization
          </label>
          <select
            id="templates-org-select"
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
    );
  }

  return (
    <EmployerTemplatesInner
      key={org.id}
      org={org}
      orgs={orgState.orgs}
      onSwitchOrg={(id) => router.push(`${pathname}?org_id=${encodeURIComponent(id)}`)}
    />
  );
}

export default function EmployerTemplatesPage() {
  return (
    <ToastProvider>
      <AppShell role="employer">
        <Suspense fallback={<EmployerTemplatesSkeletonContent />}>
          <EmployerTemplatesContent />
        </Suspense>
      </AppShell>
    </ToastProvider>
  );
}
