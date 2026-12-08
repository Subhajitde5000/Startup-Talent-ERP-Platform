'use client';

import React, { Suspense, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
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
  SkeletonRow,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { ReasonDrawer, type ReasonSubmitValues } from '@/components/ui/ReasonDrawer';
import {
  BodyEditor,
  ContentFields,
  audiencesLabel,
  categoryLabel,
  changedItemFields,
  contentStatusChoices,
  contentStatusLabel,
  contentTypeLabel,
  formFromItem,
  itemErrorsByField,
  useOwnerOptions,
  type ContentFormState,
  type ContentItem,
  type ContentUpdateBody,
} from '@/components/ui/ContentFields';
import { fmtDateTime, label } from '../../users/format';
import { AdminTemplateDetailSkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

type VersionSummary = ContentItem['versions'][number];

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

function ContentEditorView() {
  const params = useParams<{ id: string }>();
  const itemId = params?.id ?? '';

  const adminAuth = useAdminAuth() as unknown as {
    admin?: { id?: string; display_name?: string | null } | null;
    hasPermission?: (perm: string) => boolean;
  } | null;
  const admin = adminAuth?.admin ?? null;
  const canEdit = adminAuth?.hasPermission?.('content.edit') ?? false;
  const isManager = adminAuth?.hasPermission?.('content.publish') ?? false;
  const { toast } = useToast();

  const [reload, setReload] = useState(0);
  const [state, setState] = useState<{ item: ContentItem | null; loading: boolean; error: string }>({
    item: null,
    loading: true,
    error: '',
  });
  const [form, setForm] = useState<ContentFormState>(() => formFromItem(null));
  const [body, setBody] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirming, setConfirming] = useState(false);
  const [version, setVersion] = useState<{
    summary: VersionSummary;
    body: string | null;
    error: string;
  } | null>(null);

  const applyItem = useCallback((item: ContentItem) => {
    setState({ item, loading: false, error: '' });
    setForm(formFromItem(item, item.content_type));
    setBody(item.body);
  }, []);

  useEffect(() => {
    if (!itemId) return undefined;
    const controller = new AbortController();
    setState((s) => ({ item: s.item, loading: true, error: '' }));
    api.admin.content
      .get(itemId, controller.signal)
      .then(applyItem)
      .catch((err) => {
        if ((err as { name?: string })?.name !== 'AbortError') {
          setState({
            item: null,
            loading: false,
            error: err instanceof ApiError ? err.message : 'Could not load this document.',
          });
        }
      });
    return () => controller.abort();
  }, [itemId, reload, applyItem]);

  const ownerOptions = useOwnerOptions({ admin, isManager, current: state.item?.owner ?? null });
  const refresh = useCallback(() => setReload((k) => k + 1), []);
  const item = state.item;

  if (state.loading && !item) {
    return <AdminTemplateDetailSkeletonContent />;
  }

  if (state.error || !item) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <PageHeader
          breadcrumbs={[
            { label: 'Hiring & Legal Toolkit' },
            { label: 'Templates', href: '/admin/templates' },
            { label: 'Document' },
          ]}
          title="Template / Document"
          actions={
            <Link href="/admin/templates" style={{ textDecoration: 'none' }}>
              <Button variant="light">Back to Templates</Button>
            </Link>
          }
        />
        <Banner action={<Button variant="sm" onClick={refresh}>Retry</Button>}>
          <strong>Could not load this document:</strong> {state.error || 'Not found.'}
        </Banner>
      </div>
    );
  }

  const backHref = item.content_type === 'template' ? '/admin/templates' : '/admin/content';
  const typeLabel = contentTypeLabel(item.content_type);
  const editable =
    canEdit && item.status !== 'archived' && (isManager || ['draft', 'under_review'].includes(item.status));
  const metaChanges = changedItemFields(form, item);
  const bodyChanged = body !== item.body;
  const readOnlyNote = !canEdit
    ? 'Read-only: your level can view content but not change it.'
    : item.status === 'archived'
      ? 'Archived content is final and cannot be changed.'
      : !editable
        ? 'Only a manager can change published content.'
        : '';

  const handleSave = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!editable) return;
    if (!bodyChanged && !Object.keys(metaChanges).length) {
      toast({ title: 'Nothing has changed' });
      return;
    }
    const missing: Record<string, string> = {};
    if (!form.title.trim()) missing.title = 'Give it a title.';
    if (!body.trim()) missing.body = 'The document body cannot be empty.';
    if (!form.audiences.length) missing.audiences = 'Pick at least one audience.';
    setErrors(missing);
    if (!Object.keys(missing).length) setConfirming(true);
  };

  const save = async ({ reason }: ReasonSubmitValues) => {
    try {
      if (bodyChanged) await api.admin.content.addVersion(item.id, { reason, body });
      if (Object.keys(metaChanges).length) {
        await api.admin.content.update(item.id, { reason, ...metaChanges } as ContentUpdateBody);
      }
      const fresh = await api.admin.content.get(item.id);
      setConfirming(false);
      setErrors({});
      applyItem(fresh);
      toast({
        title: `${fresh.reference} saved`,
        description: `${fresh.version} · ${contentStatusLabel(fresh.status)}.`,
      });
    } catch (err) {
      const onForm = itemErrorsByField(apiFieldErrors(err));
      if (Object.keys(onForm).length) {
        setErrors(onForm);
        setConfirming(false);
        if (bodyChanged && !onForm.body) refresh();
        return;
      }
      throw err;
    }
  };

  const openVersion = async (summary: VersionSummary) => {
    setVersion({ summary, body: null, error: '' });
    try {
      const v = await api.admin.content.getVersion(item.id, summary.id);
      setVersion({ summary, body: v.body, error: '' });
    } catch (err) {
      setVersion({
        summary,
        body: null,
        error: err instanceof ApiError ? err.message : 'Could not load this version.',
      });
    }
  };

  const changeSummary = [
    bodyChanged ? 'new body version' : '',
    ...Object.keys(metaChanges).map((k) => (k === 'owner_id' ? 'owner' : label(k))),
  ].filter(Boolean);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Hiring & Legal Toolkit' },
          { label: item.content_type === 'template' ? 'Templates' : 'Content CMS', href: backHref },
          { label: item.reference },
        ]}
        title={`${editable ? 'Edit' : 'View'} ${typeLabel}: ${item.title}`}
        subtitle={`${item.reference} · ${item.content_type === 'template' ? categoryLabel(item.category) : typeLabel} · ${contentStatusLabel(item.status)}`}
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link href={backHref} style={{ textDecoration: 'none' }}>
              <Button variant="light">{editable ? 'Cancel' : 'Back'}</Button>
            </Link>
            {editable && (
              <Button variant="primary" onClick={() => handleSave()}>
                <Icon name="done" size={16} />
                Save Changes
              </Button>
            )}
          </div>
        }
      />

      <div className="fm-row">
        <div style={{ flex: '2 1 460px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
              <Icon name="documents" size={18} />
              <div style={{ fontSize: 16, fontWeight: 700 }}>
                {item.content_type === 'template' ? 'Contract Template Configuration' : `${typeLabel} Configuration`}
              </div>
            </div>

            <form onSubmit={handleSave} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {readOnlyNote && <Banner>{readOnlyNote}</Banner>}
              <ContentFields
                form={form}
                setForm={setForm}
                errors={errors}
                disabled={!editable}
                version={item.version}
                typeLabel={typeLabel}
                statusOptions={contentStatusChoices(item.status, isManager)}
                ownerOptions={ownerOptions}
              />
            </form>
          </Card>

          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
              <Icon name="edit" size={18} />
              <div style={{ fontSize: 16, fontWeight: 700 }}>
                {item.content_type === 'template' ? 'Contract Document Content' : 'Document Content'}
              </div>
            </div>
            <BodyEditor body={body} setBody={setBody} error={errors.body} disabled={!editable} />
          </Card>
        </div>

        <div style={{ flex: '1 1 280px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card variant="hero">
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <span style={{ fontFamily: 'monospace', fontWeight: 700, fontSize: 12 }}>{item.reference}</span>
              <Badge variant={form.status === 'published' ? 'soft' : 'warn'}>
                {contentStatusLabel(form.status)}
              </Badge>
            </div>
            <div style={{ fontSize: 17, fontWeight: 700 }}>{form.title || `Untitled ${typeLabel}`}</div>
            <p style={{ fontSize: 12, opacity: 0.85, lineHeight: 1.5, margin: '6px 0 12px' }}>
              {form.description || 'No description provided.'}
            </p>
            <div
              style={{
                padding: 12,
                borderRadius: 'var(--fm-r-md)',
                background: 'rgba(255,255,255,0.08)',
                display: 'flex',
                flexDirection: 'column',
                gap: 6,
                fontSize: 12,
              }}
            >
              {item.content_type === 'template' && (
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ opacity: 0.78 }}>Category</span>
                  <strong>{categoryLabel(form.category)}</strong>
                </div>
              )}
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                <span style={{ opacity: 0.78 }}>Audience</span>
                <span style={{ textAlign: 'right' }}>{audiencesLabel(form.audiences)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ opacity: 0.78 }}>Version</span>
                <span style={{ fontFamily: 'monospace' }}>
                  {item.version}
                  {bodyChanged ? ' (unsaved edits)' : ''}
                </span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span style={{ opacity: 0.78 }}>Owner</span>
                <span>
                  {ownerOptions.find((o) => o.value === form.owner_id)?.label ?? item.owner?.display_name ?? '—'}
                </span>
              </div>
            </div>
            <div style={{ fontSize: 12, opacity: 0.82, lineHeight: 1.5, marginTop: 12 }}>
              Every change is recorded with your reason. Offer and document generators do not read this library yet.
            </div>
            {editable && (
              <div style={{ marginTop: 12 }}>
                <Button variant="light" onClick={() => handleSave()} style={{ width: '100%' }}>
                  Save Changes
                </Button>
              </div>
            )}
          </Card>

          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <Icon name="runway" size={18} />
              <div style={{ fontSize: 16, fontWeight: 700 }}>Version History</div>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {item.versions.map((v) => (
                <div
                  key={v.id}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: 8,
                    paddingBottom: 8,
                    borderBottom: '1px solid var(--fm-track)',
                    fontSize: 12,
                  }}
                >
                  <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                      <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{v.version}</span>
                      {v.version === item.version && <Badge variant="soft">current</Badge>}
                    </div>
                    <div style={{ color: 'var(--fm-muted)', marginTop: 2 }}>
                      {v.created_by?.display_name ?? 'System'} · {fmtDateTime(v.created_at)} · {v.body_length} chars
                    </div>
                  </div>
                  <Button variant="sm" onClick={() => void openVersion(v)}>
                    View
                  </Button>
                </div>
              ))}
            </div>

            {item.history.length > 0 && (
              <div style={{ marginTop: 14, paddingTop: 12, borderTop: '1px solid var(--fm-track)', display: 'flex', flexDirection: 'column', gap: 8 }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--fm-muted)' }}>Change log</div>
                {item.history.map((h) => (
                  <div key={h.id} style={{ fontSize: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ fontWeight: 600 }}>{label(h.action.replace('content.', '').replace('.', ' '))}</span>
                      <span style={{ color: 'var(--fm-muted)' }}>{fmtDateTime(h.created_at)}</span>
                    </div>
                    <div style={{ color: 'var(--fm-muted)' }}>
                      {h.actor?.display_name ?? 'System'}
                      {h.reason ? ` — ${h.reason}` : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Card>
        </div>
      </div>

      <Drawer
        open={Boolean(version)}
        onOpenChange={(open) => {
          if (!open) setVersion(null);
        }}
        title={version ? `${item.reference} · ${version.summary.version}` : 'Version'}
      >
        {version && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: 13 }}>
            <div style={{ color: 'var(--fm-muted)', fontSize: 12 }}>
              Saved by {version.summary.created_by?.display_name ?? 'System'} on{' '}
              {fmtDateTime(version.summary.created_at)}.
            </div>
            <div
              style={{
                padding: 12,
                borderRadius: 'var(--fm-r-md)',
                border: '1px solid var(--fm-border)',
                fontFamily: 'monospace',
                fontSize: 12,
                maxHeight: '55vh',
                overflowY: 'auto',
                whiteSpace: 'pre-wrap',
                lineHeight: 1.5,
              }}
            >
              {version.error ? (
                <span style={{ color: '#B42318' }}>{version.error}</span>
              ) : version.body === null ? (
                <SkeletonRow />
              ) : (
                version.body
              )}
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              {editable && version.body !== null && version.summary.version !== item.version && (
                <Button
                  variant="primary"
                  style={{ flex: 1 }}
                  onClick={() => {
                    if (version.body !== null) {
                      setBody(version.body);
                      toast({
                        title: `Loaded ${version.summary.version}`,
                        description: 'Save to make it the current version.',
                      });
                    }
                    setVersion(null);
                  }}
                >
                  Load into editor
                </Button>
              )}
              <Button variant="light" onClick={() => setVersion(null)}>
                Close
              </Button>
            </div>
          </div>
        )}
      </Drawer>

      <ReasonDrawer
        open={confirming}
        title={`Save changes to ${item.reference}?`}
        description={`Changing: ${changeSummary.join(', ')}.`}
        confirmLabel="Save changes"
        messageLabel="Audit Reason"
        messageRequired
        onSubmit={save}
        onClose={() => setConfirming(false)}
      />
    </div>
  );
}

export default function AdminTemplateDetailPage() {
  return (
    <AdminRoleGuard adminLevel="analyst">
      <ToastProvider>
        <AppShell role="admin">
          <Suspense fallback={<AdminTemplateDetailSkeletonContent />}>
            <ContentEditorView />
          </Suspense>
        </AppShell>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
