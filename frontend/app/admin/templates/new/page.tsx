'use client';

import React, { Suspense, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import RoleGuard from '@/components/role-guard';
import { useAdminAuth } from '@/lib/auth-context';
import { ApiError } from '@/lib/api/client';
import {
  AppShell,
  Badge,
  Button,
  Card,
  Icon,
  PageHeader,
  ProgressBar,
  ToastProvider,
  useToast,
} from '@/components/ui/index';
import { ReasonDrawer, type ReasonSubmitValues } from '@/components/ui/ReasonDrawer';
import {
  BodyEditor,
  CONTENT_TYPES,
  ContentFields,
  audiencesLabel,
  categoryLabel,
  contentStatusChoices,
  contentStatusLabel,
  contentTypeLabel,
  createContent,
  formFromItem,
  itemErrorsByField,
  tagList,
  useOwnerOptions,
  type ContentFormState,
  type ContentType,
} from '@/components/ui/ContentFields';
import { AdminNewTemplateSkeletonContent } from './loading';

const AdminRoleGuard = RoleGuard as unknown as React.ComponentType<{
  adminLevel?: string;
  children: React.ReactNode;
}>;

const STARTER_BODY: Record<ContentType, string> = {
  template: `### CONTRACT AGREEMENT

**EFFECTIVE DATE**: {{EFFECTIVE_DATE}}
**PARTIES**: {{COMPANY_NAME}} & {{CANDIDATE_NAME}}

1. **APPOINTMENT**
   Position: {{ROLE_TITLE}}

2. **COMPENSATION & TERMS**
   - Annual CTC: ₹{{ANNUAL_CTC}}
   - Equity Allocation: {{EQUITY_PERCENTAGE}}%

3. **GOVERNING LAW**
   This agreement is subject to the jurisdiction of the High Court of Karnataka/Delhi.`,
  announcement: '',
  rubric: '',
};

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

function NewContentView({ type }: { type: ContentType }) {
  const router = useRouter();
  const adminAuth = useAdminAuth() as unknown as {
    admin?: { id?: string; display_name?: string | null } | null;
    hasPermission?: (perm: string) => boolean;
  } | null;
  const admin = adminAuth?.admin ?? null;
  const isManager = adminAuth?.hasPermission?.('content.publish') ?? false;
  const { toast } = useToast();

  const typeLabel = contentTypeLabel(type);
  const prefix = CONTENT_TYPES.find((t) => t.value === type)?.prefix ?? 'TPL';

  const [form, setForm] = useState<ContentFormState>(() => formFromItem(null, type));
  const [body, setBody] = useState(STARTER_BODY[type]);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState<'draft' | 'submit' | null>(null);
  const ownerOptions = useOwnerOptions({ admin, isManager, current: null });

  const submitLabel = isManager ? `Publish ${typeLabel}` : 'Submit for Review';

  const start = (mode: 'draft' | 'submit') => (e?: React.FormEvent) => {
    e?.preventDefault();
    const missing: Record<string, string> = {};
    if (!form.title.trim()) missing.title = 'Give it a title.';
    if (!body.trim()) missing.body = 'Write the document body.';
    if (!form.audiences.length) missing.audiences = 'Pick at least one audience.';
    setErrors(missing);
    if (!Object.keys(missing).length) setSaving(mode);
  };

  const save = async ({ reason }: ReasonSubmitValues) => {
    if (!saving) return;
    const draft = saving === 'draft';
    const values: ContentFormState = {
      ...form,
      status: draft ? 'draft' : isManager ? form.status : 'under_review',
    };
    try {
      const item = await createContent(values, body, reason, { publish: !draft && isManager });
      setSaving(null);
      toast({
        title: `${typeLabel} ${item.reference} saved`,
        description: `Status: ${contentStatusLabel(item.status)}.`,
      });
      router.push(
        draft ? `/admin/templates/${item.id}` : type === 'template' ? '/admin/templates' : '/admin/content'
      );
    } catch (err) {
      const createdId = (err as { createdId?: string })?.createdId;
      if (createdId) {
        setSaving(null);
        toast({
          title: 'Saved for review',
          description: `Publishing failed: ${err instanceof ApiError ? err.message : 'Unknown error'}`,
          variant: 'warn',
        });
        router.push(`/admin/templates/${createdId}`);
        return;
      }
      const onForm = itemErrorsByField(apiFieldErrors(err));
      if (Object.keys(onForm).length) {
        setErrors(onForm);
        setSaving(null);
        return;
      }
      throw err;
    }
  };

  const completionPercentage = useMemo(() => {
    let score = 0;
    if (form.title.trim()) score += 25;
    if (form.category || type !== 'template') score += 15;
    if (form.audiences.length) score += 10;
    if (form.description.trim()) score += 15;
    if (body.trim()) score += 25;
    if (tagList(form.tags).length) score += 10;
    return score;
  }, [form, body, type]);

  const backHref = type === 'template' ? '/admin/templates' : '/admin/content';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <PageHeader
        breadcrumbs={[
          { label: 'Hiring & Legal Toolkit' },
          { label: type === 'template' ? 'Templates' : 'Content CMS', href: backHref },
          { label: `New ${typeLabel}` },
        ]}
        title={type === 'template' ? 'Create New Contract & Offer Template' : `Create New ${typeLabel}`}
        subtitle="Draft a standardized document with placeholder tokens and a live preview. Drafts are saved on the server."
        actions={
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <Link href={backHref} style={{ textDecoration: 'none' }}>
              <Button variant="light">Back</Button>
            </Link>
            <Button variant="light" onClick={() => start('draft')()}>
              Save Draft
            </Button>
            <Button variant="primary" onClick={() => start('submit')()}>
              <Icon name="done" size={16} />
              {submitLabel}
            </Button>
          </div>
        }
      />

      <div className="fm-row">
        <div style={{ flex: '2 1 460px', minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
              <Icon name="documents" size={18} />
              <div style={{ fontSize: 16, fontWeight: 700 }}>
                {type === 'template' ? 'Contract Template Information' : `${typeLabel} Information`}
              </div>
            </div>

            <form onSubmit={start('submit')} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <ContentFields
                form={form}
                setForm={setForm}
                errors={errors}
                typeLabel={typeLabel}
                statusOptions={contentStatusChoices(null, isManager)}
                ownerOptions={ownerOptions}
              />

              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', paddingTop: 12, borderTop: '1px solid var(--fm-track)' }}>
                <Button type="submit" variant="primary" style={{ flex: 1 }}>
                  <Icon name="done" size={16} />
                  {submitLabel}
                </Button>
                <Button variant="light" onClick={() => start('draft')()} style={{ flex: 1 }}>
                  Save Draft
                </Button>
                <Button variant="light" onClick={() => router.back()}>
                  Cancel
                </Button>
              </div>
            </form>
          </Card>

          <Card>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 14 }}>
              <Icon name="edit" size={18} />
              <div style={{ fontSize: 16, fontWeight: 700 }}>
                {type === 'template' ? 'Contract Document Content' : 'Document Content'}
              </div>
            </div>
            <BodyEditor body={body} setBody={setBody} error={errors.body} />
          </Card>
        </div>

        <Card variant="hero" style={{ flex: '1 1 280px', minWidth: 0, alignSelf: 'flex-start' }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span style={{ fontSize: 14, fontWeight: 700 }}>Document Completeness</span>
                <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{completionPercentage}%</span>
              </div>
              <ProgressBar value={completionPercentage} />
            </div>

            <div
              style={{
                padding: 14,
                borderRadius: 'var(--fm-r-md)',
                background: 'rgba(255,255,255,0.08)',
                display: 'flex',
                flexDirection: 'column',
                gap: 8,
                fontSize: 12,
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <span style={{ fontFamily: 'monospace', fontWeight: 700 }}>{prefix}-NEW-DRAFT</span>
                <Badge variant="warn">{contentStatusLabel(form.status)}</Badge>
              </div>
              <div style={{ fontSize: 15, fontWeight: 700 }}>{form.title || `Untitled ${typeLabel}`}</div>
              <div style={{ opacity: 0.85, lineHeight: 1.5 }}>
                {form.description || 'No description provided yet.'}
              </div>
              <div style={{ borderTop: '1px solid rgba(255,255,255,0.12)', paddingTop: 8, display: 'flex', flexDirection: 'column', gap: 4 }}>
                {type === 'template' && (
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
                  <span style={{ fontFamily: 'monospace' }}>v1</span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span style={{ opacity: 0.78 }}>Owner</span>
                  <span>{ownerOptions.find((o) => o.value === form.owner_id)?.label ?? 'You'}</span>
                </div>
              </div>
            </div>

            <div style={{ fontSize: 12, opacity: 0.82, lineHeight: 1.5 }}>
              <strong>Governance &amp; Verification:</strong> Publishing marks the document as approved and records who
              did it and why. Offer and document generators do not read this library yet.
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <Button variant="primary" onClick={() => start('submit')()}>
                <Icon name="done" size={16} />
                {submitLabel}
              </Button>
              <Button variant="light" onClick={() => start('draft')()}>
                Save as Draft
              </Button>
            </div>
          </div>
        </Card>
      </div>

      <ReasonDrawer
        open={Boolean(saving)}
        title={
          saving === 'draft'
            ? `Save this ${typeLabel.toLowerCase()} as a draft?`
            : isManager
              ? `Publish this ${typeLabel.toLowerCase()}?`
              : 'Submit for review?'
        }
        description={
          saving === 'draft'
            ? 'The draft is saved on the server and opens in the editor.'
            : isManager
              ? 'It is created and then published; both steps are recorded with your reason.'
              : 'A manager reviews and publishes it.'
        }
        confirmLabel={saving === 'draft' ? 'Save draft' : submitLabel}
        messageLabel="Audit Reason"
        messageRequired
        onSubmit={save}
        onClose={() => setSaving(null)}
      />
    </div>
  );
}

function NewTemplateRouter() {
  const searchParams = useSearchParams();
  const requested = searchParams?.get('type') ?? '';
  const type: ContentType = CONTENT_TYPES.some((t) => t.value === requested)
    ? (requested as ContentType)
    : 'template';

  return <NewContentView key={type} type={type} />;
}

export default function AdminNewTemplatePage() {
  return (
    <AdminRoleGuard adminLevel="support">
      <ToastProvider>
        <AppShell role="admin">
          <Suspense fallback={<AdminNewTemplateSkeletonContent />}>
            <NewTemplateRouter />
          </Suspense>
        </AppShell>
      </ToastProvider>
    </AdminRoleGuard>
  );
}
