'use client';

/**
 * /admin/templates/new (Step 15p): create a template, announcement or rubric
 * (?type=template|announcement|rubric; support and above). "Save Draft"
 * stores a server-side draft; the main button submits for review (support)
 * or creates and publishes (managers). Every save asks for a reason; field
 * errors from the API show under the fields. Nothing is kept in the browser.
 */
import React, { useState, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, FileText, Save, CheckCircle2, Eye, Code, Info } from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { useAdminAuth } from '@/lib/auth-context';
import { Card, Btn, toast } from '@/components/admin-ui';
import ReasonDialog, { ActionToast, apiFieldErrors } from '../../users/reason-dialog';
import ContentFields, { BodyEditor, useOwnerOptions } from '../content-fields';
import { createContent } from '../content-actions';
import {
  CONTENT_TYPES,
  audiencesLabel,
  categoryLabel,
  contentStatusChoices,
  contentStatusLabel,
  contentTypeLabel,
  formFromItem,
  itemErrorsByField,
  tagList,
} from '../templates-data';

const STARTER_BODY = {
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

export default function NewTemplatePage({ searchParams }) {
  const requested = searchParams?.type;
  const type = CONTENT_TYPES.some((t) => t.value === requested) ? requested : 'template';
  return (
    <RoleGuard adminLevel="support">
      <NewContent key={type} type={type} />
    </RoleGuard>
  );
}

function NewContent({ type }) {
  const router = useRouter();
  const { admin, hasPermission } = useAdminAuth();
  const isManager = hasPermission('content.publish');
  const typeLabel = contentTypeLabel(type);
  const prefix = CONTENT_TYPES.find((t) => t.value === type)?.prefix ?? 'TPL';

  const [form, setForm] = useState(() => formFromItem(null, type));
  const [body, setBody] = useState(STARTER_BODY[type]);
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(null); // 'draft' | 'submit'
  const ownerOptions = useOwnerOptions({ admin, isManager, current: null });

  const submitLabel = isManager ? `Publish ${typeLabel}` : 'Submit for Review';

  const start = (mode) => (e) => {
    e?.preventDefault();
    const missing = {};
    if (!form.title.trim()) missing.title = 'Give it a title.';
    if (!body.trim()) missing.body = 'Write the document body.';
    if (!form.audiences.length) missing.audiences = 'Pick at least one audience.';
    setErrors(missing);
    if (!Object.keys(missing).length) setSaving(mode);
  };

  const save = async ({ reason }) => {
    const draft = saving === 'draft';
    const values = { ...form, status: draft ? 'draft' : isManager ? form.status : 'under_review' };
    try {
      const item = await createContent(values, body, reason, { publish: !draft && isManager });
      setSaving(null);
      toast(`${typeLabel} ${item.reference} saved (${contentStatusLabel(item.status)})`);
      router.push(draft ? `/admin/templates/${item.id}` : type === 'template' ? '/admin/templates' : '/admin/content');
    } catch (err) {
      if (err?.createdId) {
        setSaving(null);
        toast(`Saved for review, but publishing failed: ${err.message}`);
        router.push(`/admin/templates/${err.createdId}`);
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

  return (
    <AdminShell active="Templates & Rubrics">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 border-b border-[#E5E1D8] pb-5">
        <div className="flex items-start gap-3">
          <Link
            href={type === 'template' ? '/admin/templates' : '/admin/content'}
            className="p-2 rounded-lg border border-[#E5E1D8] bg-white text-[#4A5568] hover:text-[#0F1B2D] transition shrink-0 mt-1"
            title="Back"
          >
            <ArrowLeft size={16} />
          </Link>
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="font-mono text-xs font-bold text-[#B8955A]">NEW {typeLabel.toUpperCase()}</span>
              <span className="px-2 py-0.5 rounded text-[10px] bg-amber-100 text-amber-800 font-medium">Not saved yet</span>
            </div>
            <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">
              {type === 'template' ? 'Create New Contract & Offer Template' : `Create New ${typeLabel}`}
            </h1>
            <p className="text-xs text-[#4A5568] mt-0.5">
              Draft a standardized document with placeholder tokens and a live preview. Drafts are saved on the server.
            </p>
          </div>
        </div>

        {/* Action Controls */}
        <div className="flex items-center gap-2 self-start sm:self-auto">
          <Btn small secondary icon={Save} onClick={start('draft')} title="Save as a draft">
            Save Draft
          </Btn>
          <Btn small icon={CheckCircle2} onClick={start('submit')}>
            {submitLabel}
          </Btn>
        </div>
      </div>

      {/* Main Grid: Form / Body + Inspector */}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-6">
          <Card title={type === 'template' ? 'Contract Template Information' : `${typeLabel} Information`} titleIcon={FileText}>
            <form onSubmit={start('submit')} className="space-y-4">
              <ContentFields
                form={form}
                setForm={setForm}
                errors={errors}
                typeLabel={typeLabel}
                statusOptions={contentStatusChoices(null, isManager)}
                ownerOptions={ownerOptions}
              />

              <div className="flex flex-col sm:flex-row gap-2 pt-3 border-t border-[#E5E1D8]">
                <Btn type="submit" className="flex-1" icon={CheckCircle2}>
                  {submitLabel}
                </Btn>
                <Btn type="button" secondary onClick={start('draft')} className="flex-1" icon={Save}>
                  Save Draft
                </Btn>
                <Btn type="button" secondary onClick={() => router.back()} className="px-4">
                  Cancel
                </Btn>
              </div>
            </form>
          </Card>

          <Card title={type === 'template' ? 'Contract Document Content' : 'Document Content'} titleIcon={Code}>
            <BodyEditor body={body} setBody={setBody} error={errors.body} />
          </Card>
        </div>

        {/* Right 1 Col: Live Inspector & Completion Progress */}
        <div className="space-y-6">
          <Card title="Form Progress & Live Inspector" titleIcon={Eye}>
            <div className="mb-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs font-semibold text-[#0F1B2D]">
                <span>Document Completeness</span>
                <span className="font-mono text-[#B8955A]">{completionPercentage}%</span>
              </div>
              <div className="w-full h-2 rounded-full bg-gray-100 overflow-hidden">
                <div className="h-full bg-[#B8955A] transition-all duration-300" style={{ width: `${completionPercentage}%` }} />
              </div>
            </div>

            <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-bold text-[#B8955A]">{prefix}-NEW-DRAFT</span>
                <span className="text-[10px] px-2 py-0.5 rounded font-semibold bg-amber-100 text-amber-800">
                  {contentStatusLabel(form.status)}
                </span>
              </div>
              <h3 className="font-serif font-bold text-sm text-[#0F1B2D] leading-snug">{form.title || `Untitled ${typeLabel}`}</h3>
              <p className="text-xs text-[#4A5568] line-clamp-3">{form.description || 'No description provided yet.'}</p>
              <div className="pt-2 border-t border-[#E5E1D8] space-y-1.5 text-xs">
                {type === 'template' && (
                  <div className="flex justify-between">
                    <span className="text-[#A0A7B4]">Category:</span>
                    <span className="font-medium text-[#0F1B2D]">{categoryLabel(form.category)}</span>
                  </div>
                )}
                <div className="flex justify-between gap-2">
                  <span className="text-[#A0A7B4]">Audience:</span>
                  <span className="font-medium text-[#0F1B2D] text-right">{audiencesLabel(form.audiences)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#A0A7B4]">Version:</span>
                  <span className="font-mono font-medium text-[#0F1B2D]">v1</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#A0A7B4]">Owner:</span>
                  <span className="font-medium text-[#0F1B2D]">
                    {ownerOptions.find((o) => o.value === form.owner_id)?.label ?? 'You'}
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-4 p-3 rounded-lg border border-[#E5E1D8] bg-white space-y-2 text-xs">
              <div className="font-semibold text-[#0F1B2D] flex items-center gap-1.5">
                <Info size={13} className="text-[#B8955A]" />
                <span>Governance & Verification</span>
              </div>
              <p className="text-[11px] text-[#4A5568] leading-relaxed">
                Publishing marks the document as approved and records who did it and why. Offer and document generators
                do not read this library yet.
              </p>
            </div>

            <div className="mt-4 pt-2 space-y-2">
              <Btn className="w-full" icon={CheckCircle2} onClick={start('submit')}>
                {submitLabel}
              </Btn>
              <Btn className="w-full" secondary icon={Save} onClick={start('draft')}>
                Save as Draft
              </Btn>
            </div>
          </Card>
        </div>
      </div>

      {saving && (
        <ReasonDialog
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
          onSubmit={save}
          onClose={() => setSaving(null)}
        />
      )}
      <ActionToast />
    </AdminShell>
  );
}
