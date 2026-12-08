'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import RoleGuard from '@/components/role-guard';
import { useAdminAuth } from '@/lib/auth-context';
import { api, ApiError } from '@/lib/api/client';
import {
  AppShell,
  Badge,
  Banner,
  Button,
  Card,
  Drawer,
  EmptyState,
  Icon,
  PageHeader,
  SearchPill,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { ReasonDrawer, type ReasonSubmitValues } from '@/components/ui/ReasonDrawer';
import {
  OpportunityFields,
  STATUS_MOVES,
  categoryLabel,
  createOpportunity,
  errorsByField,
  fmtDeadline,
  formFromOpportunity,
  stagesLabel,
  statusChoices,
  statusLabel,
  updateOpportunity,
  verificationLabel,
  type OpportunityFormState,
  type OpportunityItem,
} from '@/components/ui/OpportunityFields';
import { AdminOpportunitiesSkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

type OpportunityPage = Awaited<ReturnType<typeof api.admin.opportunities.list>>;

const LIST_LIMIT = 100;

function apiFieldErrors(err: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  const e = err as { details?: unknown; message?: string };
  if (Array.isArray(e?.details)) {
    for (const d of e.details as Array<{ loc?: unknown[]; msg?: string }>) {
      const loc = (Array.isArray(d.loc) ? d.loc : []).filter((p) => p !== 'body' && p !== 'query');
      const key = loc.join('.');
      if (key && !out[key]) out[key] = d.msg || 'Invalid value.';
    }
  } else if (e?.details && typeof e.details === 'object' && 'field' in e.details) {
    const field = (e.details as { field?: unknown }).field;
    if (typeof field === 'string' && e.message) out[field] = e.message;
  }
  return out;
}

function OpportunitiesDirectoryView() {
  const adminAuth = useAdminAuth() as unknown as {
    hasPermission?: (perm: string) => boolean;
  } | null;
  const canEdit = adminAuth?.hasPermission?.('opportunities.edit') ?? false;
  const canPublish = adminAuth?.hasPermission?.('opportunities.publish') ?? false;
  const { toast } = useToast();

  const [searchQuery, setSearchQuery] = useState('');
  const [query, setQuery] = useState('');
  const [reload, setReload] = useState(0);
  const [state, setState] = useState<{ page: OpportunityPage | null; loading: boolean; error: string }>({
    page: null,
    loading: true,
    error: '',
  });

  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState<OpportunityItem | null>(null);
  const [form, setForm] = useState<OpportunityFormState>(() => formFromOpportunity(null));
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [archiveTarget, setArchiveTarget] = useState<OpportunityItem | null>(null);

  useEffect(() => {
    const t = setTimeout(() => setQuery(searchQuery.trim()), 300);
    return () => clearTimeout(t);
  }, [searchQuery]);

  useEffect(() => {
    const controller = new AbortController();
    setState((s) => ({ page: s.page, loading: true, error: '' }));
    api.admin.opportunities
      .list({ q: query || undefined, limit: LIST_LIMIT }, controller.signal)
      .then((page) => setState({ page, loading: false, error: '' }))
      .catch((err) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setState({
            page: null,
            loading: false,
            error: err instanceof ApiError ? err.message : 'Could not load opportunities.',
          });
        }
      });
    return () => controller.abort();
  }, [query, reload]);

  const refresh = useCallback(() => setReload((k) => k + 1), []);

  const isEditable = (o: OpportunityItem) =>
    canEdit && o.status !== 'archived' && (canPublish || ['draft', 'under_review'].includes(o.status));

  const openDrawer = (opp: OpportunityItem | null) => {
    setEditing(opp);
    setForm(formFromOpportunity(opp));
    setReason('');
    setErrors({});
    setFormError('');
    setDrawerOpen(true);
  };

  const closeDrawer = () => {
    if (saving) return;
    setDrawerOpen(false);
    setEditing(null);
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrors({});
    setFormError('');
    try {
      if (editing) {
        const updated = await updateOpportunity(editing, form, reason);
        if (!updated) {
          setFormError('Nothing has changed.');
          setSaving(false);
          return;
        }
        toast({ title: 'Opportunity updated', description: `"${updated.name}" updated.` });
      } else {
        const created = await createOpportunity(form, reason);
        toast({
          title: 'Opportunity saved',
          description: `"${created.name}" saved as ${statusLabel(created.status)}.`,
        });
      }
      setSaving(false);
      setDrawerOpen(false);
      setEditing(null);
      refresh();
    } catch (err) {
      setSaving(false);
      const createdId = (err as { createdId?: string })?.createdId;
      if (createdId) {
        setDrawerOpen(false);
        refresh();
        toast({
          title: 'Saved as draft',
          description: `Publishing failed: ${err instanceof ApiError ? err.message : 'Unknown error'}`,
          variant: 'warn',
        });
        return;
      }
      const fields = apiFieldErrors(err);
      setErrors({ ...errorsByField(fields), ...(fields.reason ? { reason: fields.reason } : {}) });
      if (!fields.reason && !Object.keys(errorsByField(fields)).length) {
        setFormError(err instanceof ApiError ? err.message : 'The opportunity could not be saved.');
      }
    }
  };

  const submitArchive = async ({ reason: why }: ReasonSubmitValues) => {
    if (!archiveTarget) return;
    await api.admin.opportunities.update(archiveTarget.id, { reason: why, status: 'archived' });
    toast({ title: 'Opportunity archived', description: `"${archiveTarget.name}" archived.` });
    setArchiveTarget(null);
    refresh();
  };

  if (state.loading && !state.page) {
    return <AdminOpportunitiesSkeletonContent />;
  }

  const page = state.page;
  const items = page?.items ?? [];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[{ label: 'Ecosystem & Grants' }, { label: 'Opportunities' }]}
        title="Curated Grants, Incubators & Government Programs"
        subtitle="Verified funding directory for early-stage and prototype founders. Non-dilutive grants, state seed schemes, and top accelerators."
        actions={
          canEdit ? (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              <Link href="/admin/opportunities/new" style={{ textDecoration: 'none' }}>
                <Button variant="light">
                  <Icon name="readiness" size={16} />
                  Full Page Creator
                </Button>
              </Link>
              <Button variant="primary" onClick={() => openDrawer(null)}>
                <Icon name="add" size={16} />
                Add New Grant Opportunity
              </Button>
            </div>
          ) : undefined
        }
      />

      <Card>
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 12,
            flexWrap: 'wrap',
          }}
        >
          <SearchPill
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search by program name, agency, or reference…"
            label="Search grants and programs"
          />
          <div style={{ fontSize: 13, color: 'var(--fm-muted)' }}>
            {page
              ? page.total === 0
                ? 'No opportunities in this view'
                : `${page.total} opportunities${page.counts ? ` · ${page.counts.active} active · ${page.counts.expired} past deadline` : ''}`
              : '—'}
          </div>
        </div>
      </Card>

      {state.error ? (
        <Banner action={<Button variant="sm" onClick={refresh}>Retry</Button>}>
          <strong>Could not load opportunities:</strong> {state.error}
        </Banner>
      ) : items.length === 0 ? (
        <Card>
          <EmptyState
            icon="readiness"
            title={query ? 'No opportunities match this search' : 'No opportunities yet'}
            description={
              query
                ? 'Try another program name, agency, or reference.'
                : 'Add the first verified grant, incubator, or government scheme.'
            }
            actionLabel={query ? 'Clear search' : canEdit ? 'Add New Grant Opportunity' : undefined}
            onAction={query ? () => setSearchQuery('') : canEdit ? () => openDrawer(null) : undefined}
          />
        </Card>
      ) : (
        <div className="fm-row">
          {items.map((op) => (
            <Card
              key={op.id}
              style={{
                flex: '1 1 460px',
                minWidth: 0,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                gap: 14,
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                  <Badge variant="soft">{categoryLabel(op.category)}</Badge>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
                    <Badge variant={op.status === 'active' ? 'soft' : 'warn'}>{statusLabel(op.status)}</Badge>
                    <Badge variant="neutral">{verificationLabel(op.verification_source)}</Badge>
                  </div>
                </div>

                <div>
                  <div style={{ fontSize: 17, fontWeight: 700 }}>{op.name}</div>
                  <div style={{ fontSize: 12, color: 'var(--fm-muted)', marginTop: 2 }}>
                    {op.provider || '—'} · <span style={{ fontFamily: 'monospace' }}>{op.reference}</span>
                  </div>
                </div>

                {op.description && (
                  <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: 'var(--fm-ink)' }}>
                    {op.description}
                  </p>
                )}

                <div
                  style={{
                    padding: 12,
                    borderRadius: 'var(--fm-r-md)',
                    border: '1px solid var(--fm-border)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 6,
                    fontSize: 13,
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ color: 'var(--fm-muted)' }}>Grant Value</span>
                    <span style={{ fontWeight: 700 }}>{op.support_summary}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ color: 'var(--fm-muted)' }}>Eligible Stage</span>
                    <span style={{ fontWeight: 600 }}>{stagesLabel(op.stages)}</span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                    <span style={{ color: 'var(--fm-muted)' }}>Application Deadline</span>
                    <span style={{ fontFamily: 'monospace', fontWeight: 600, color: op.is_expired ? '#B42318' : 'var(--fm-ink)' }}>
                      {fmtDeadline(op.deadline)}
                      {op.is_expired ? ' (passed)' : ''}
                    </span>
                  </div>
                </div>
              </div>

              <div
                style={{
                  paddingTop: 12,
                  borderTop: '1px solid var(--fm-track)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                  gap: 8,
                  flexWrap: 'wrap',
                  fontSize: 12,
                }}
              >
                <span style={{ color: 'var(--fm-muted)' }} title="Referrals are not tracked yet: startups cannot apply through the platform">
                  Referred Founders: <strong>—</strong>
                </span>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  {isEditable(op) && (
                    <Button variant="sm" onClick={() => openDrawer(op)}>
                      <Icon name="edit" size={14} />
                      Quick Edit
                    </Button>
                  )}
                  <Link href={`/admin/opportunities/${op.id}`} style={{ textDecoration: 'none' }}>
                    <Button variant="sm">
                      {isEditable(op) ? 'Full Edit' : 'View'}
                      <Icon name="next" size={14} />
                    </Button>
                  </Link>
                  {canPublish && op.status !== 'archived' && (
                    <Button
                      variant="sm"
                      aria-label={`Archive ${op.name}`}
                      onClick={() => setArchiveTarget(op)}
                    >
                      <Icon name="delete" size={14} />
                    </Button>
                  )}
                  {op.url && (
                    <a href={op.url} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}>
                      <Button variant="sm">
                        Portal
                        <Icon name="openElsewhere" size={14} />
                      </Button>
                    </a>
                  )}
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}

      <Drawer
        open={drawerOpen}
        onOpenChange={(open) => {
          if (!open) closeDrawer();
        }}
        title={editing ? `Edit Grant: ${editing.name}` : 'Curate New Grant or Accelerator Opportunity'}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14, fontSize: 13 }}>
          <Card variant="hero">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 11, opacity: 0.78, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                  {editing ? editing.reference : 'Full Page Creator'}
                </div>
                <div style={{ fontSize: 15, fontWeight: 700, marginTop: 2 }}>
                  {editing ? 'Open Full Opportunity Page' : 'Open Full Opportunity Creator'}
                </div>
                <div style={{ fontSize: 12, opacity: 0.8, marginTop: 2 }}>
                  {editing
                    ? 'Full form with the change history of this listing'
                    : 'Full page form with a live card preview & readiness checklist'}
                </div>
              </div>
              <Link
                href={editing ? `/admin/opportunities/${editing.id}` : '/admin/opportunities/new'}
                style={{ textDecoration: 'none', flexShrink: 0 }}
              >
                <Button variant="light">
                  {editing ? 'Open Page' : 'Open Creator'}
                  <Icon name="openElsewhere" size={15} />
                </Button>
              </Link>
            </div>
          </Card>

          <form onSubmit={handleFormSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <OpportunityFields
              form={form}
              setForm={setForm}
              errors={errors}
              statusOptions={statusChoices({
                current: editing?.status,
                isManager: canPublish,
                moves: STATUS_MOVES,
              })}
            />

            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              <label htmlFor="grant-reason" style={{ fontWeight: 600 }}>
                Reason (recorded in the audit log) <span style={{ color: '#B42318' }}>*</span>
              </label>
              <textarea
                id="grant-reason"
                rows={2}
                maxLength={500}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Why is this change needed? (3–500 characters)"
                aria-invalid={Boolean(errors.reason)}
                style={{
                  width: '100%',
                  padding: 10,
                  borderRadius: 'var(--fm-r-sm)',
                  border: '1px solid var(--fm-border)',
                  background: 'var(--fm-surface)',
                }}
              />
              {errors.reason && <span role="alert" style={{ fontSize: 12, color: '#B42318' }}>{errors.reason}</span>}
            </div>

            {formError && (
              <Banner>
                <strong>Error:</strong> {formError}
              </Banner>
            )}

            <div style={{ display: 'flex', gap: 8, paddingTop: 8, borderTop: '1px solid var(--fm-track)' }}>
              <Button type="submit" variant="primary" loading={saving} style={{ flex: 1 }}>
                {saving
                  ? 'Saving…'
                  : editing
                    ? 'Save & Update Opportunity'
                    : form.status === 'active'
                      ? 'Publish Opportunity'
                      : 'Save Opportunity'}
              </Button>
              <Button variant="light" onClick={closeDrawer} disabled={saving}>
                Cancel
              </Button>
            </div>
          </form>
        </div>
      </Drawer>

      <ReasonDrawer
        open={Boolean(archiveTarget)}
        title={archiveTarget ? `Archive ${archiveTarget.name}?` : 'Archive Opportunity'}
        description="Archived listings are final: they cannot be edited or published again."
        confirmLabel="Archive"
        destructive
        messageLabel="Audit Reason"
        messageRequired
        onSubmit={submitArchive}
        onClose={() => setArchiveTarget(null)}
      />
    </div>
  );
}

export default function AdminOpportunitiesPage() {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <ToastProvider>
        <AppShell role="admin">
          <Suspense fallback={<AdminOpportunitiesSkeletonContent />}>
            <OpportunitiesDirectoryView />
          </Suspense>
        </AppShell>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
