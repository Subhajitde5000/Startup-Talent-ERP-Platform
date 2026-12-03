'use client';

/**
 * /admin/opportunities/new (Step 15n): create a listing (support and above).
 * "Save Draft" stores a server-side draft and opens it; the main button saves
 * with the chosen status (draft, under review, or, for managers, active,
 * which creates the listing and then publishes it). The reason is asked for
 * in ReasonDialog; field errors from the API show under the fields.
 */
import React, { useState, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Award, Save, CheckCircle2, Trash2, Eye } from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { useAdminAuth } from '@/lib/auth-context';
import { Card, Btn, toast } from '@/components/admin-ui';
import ReasonDialog, { ActionToast, apiFieldErrors } from '../../users/reason-dialog';
import OpportunityFields, { statusChoices } from '../opportunity-fields';
import { createOpportunity } from '../opportunity-actions';
import {
  STATUS_MOVES,
  categoryLabel,
  errorsByField,
  fmtDeadline,
  formFromOpportunity,
  stagesLabel,
  statusLabel,
  verificationLabel,
} from '../opportunities-data';

const SUBMIT_LABEL = {
  draft: 'Save Draft',
  under_review: 'Submit for Review',
  active: 'Publish Opportunity',
};

export default function NewOpportunityPage() {
  return (
    <RoleGuard adminLevel="support">
      <NewOpportunity />
    </RoleGuard>
  );
}

function NewOpportunity() {
  const router = useRouter();
  const { hasPermission } = useAdminAuth();
  const isManager = hasPermission('opportunities.publish');
  const emptyForm = () => ({ ...formFromOpportunity(null), status: isManager ? 'active' : 'under_review' });

  const [form, setForm] = useState(emptyForm);
  const [errors, setErrors] = useState({});
  const [confirming, setConfirming] = useState(null); // status being saved

  const handleDiscard = () => {
    setForm(emptyForm());
    setErrors({});
    toast('Form cleared');
  };

  const startSave = (status) => (e) => {
    e?.preventDefault();
    const missing = {};
    if (!form.name.trim()) missing.name = 'Give the programme a name.';
    if (!form.support_summary.trim()) missing.support_summary = 'Describe the grant value or support.';
    if (!form.stages.length) missing.stages = 'Pick at least one stage.';
    setErrors(missing);
    if (Object.keys(missing).length) return;
    setConfirming(status);
  };

  // Called by ReasonDialog: field errors close it and show on the form.
  const save = async ({ reason }) => {
    try {
      const saved = await createOpportunity({ ...form, status: confirming }, reason);
      setConfirming(null);
      toast(`Opportunity "${saved.name}" saved as ${statusLabel(saved.status)}`);
      router.push(confirming === 'draft' ? `/admin/opportunities/${saved.id}` : '/admin/opportunities');
    } catch (err) {
      if (err?.createdId) {
        setConfirming(null);
        toast(`Saved as a draft, but publishing failed: ${err.message}`);
        router.push(`/admin/opportunities/${err.createdId}`);
        return;
      }
      const onForm = errorsByField(apiFieldErrors(err));
      if (Object.keys(onForm).length) {
        setErrors(onForm);
        setConfirming(null);
        return;
      }
      throw err;
    }
  };

  // Readiness Checklist completeness
  const isNameDone = Boolean(form.name.trim());
  const isProviderDone = Boolean(form.provider.trim());
  const isAmountDone = Boolean(form.support_summary.trim());
  const isUrlDone = form.url.startsWith('https://') && form.url.length > 10;
  const isDescriptionDone = form.description.trim().length > 15;

  const completionPercent = useMemo(() => {
    const checks = [isNameDone, isProviderDone, isAmountDone, isUrlDone, isDescriptionDone];
    return Math.round((checks.filter(Boolean).length / checks.length) * 100);
  }, [isNameDone, isProviderDone, isAmountDone, isUrlDone, isDescriptionDone]);

  const checklist = [
    [isNameDone, 'Program name defined'],
    [isProviderDone, 'Agency / Provider assigned'],
    [isAmountDone, 'Grant amount / terms set'],
    [isUrlDone, 'Official application portal URL (https)'],
  ];

  return (
    <AdminShell active="Grants & Incubators">
      {/* Breadcrumb Navigation */}
      <div className="flex items-center gap-2 text-xs text-[#718096] mb-4">
        <Link href="/admin/opportunities" className="hover:text-[#0F1B2D] transition flex items-center gap-1">
          <ArrowLeft size={13} />
          <span>Grants & Incubators Directory</span>
        </Link>
        <span>/</span>
        <span className="text-[#0F1B2D] font-medium">Curate New Funding Opportunity</span>
      </div>

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 border-b border-[#E5E1D8] pb-5">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-[#B8955A]/15 text-[#8C6D37]">
              NEW OPPORTUNITY SYSTEM
            </span>
            <span className="px-2 py-0.5 rounded text-[10px] font-semibold bg-blue-100 text-blue-800">
              Not saved yet
            </span>
          </div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">
            Curate New Funding Opportunity
          </h1>
          <p className="text-xs text-[#4A5568] mt-1 max-w-2xl">
            Configure non-dilutive government schemes, corporate incubators, and global seed accelerators for verified founders.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Btn small secondary icon={Save} onClick={startSave('draft')} title="Save as a draft listing">
            Save Draft
          </Btn>
          <Btn small secondary icon={Trash2} onClick={handleDiscard} title="Clear the form">
            Discard
          </Btn>
          <Btn icon={CheckCircle2} onClick={startSave(form.status)}>
            {SUBMIT_LABEL[form.status]}
          </Btn>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Main Opportunity Form (2 cols) */}
        <div className="lg:col-span-2">
          <Card title="Program Specifications" titleIcon={Award}>
            <form onSubmit={startSave(form.status)} className="space-y-4 text-xs">
              <OpportunityFields
                form={form}
                setForm={setForm}
                errors={errors}
                descriptionRows={4}
                statusOptions={statusChoices({ current: null, isManager, moves: STATUS_MOVES })}
              />

              {/* Form Action Controls */}
              <div className="flex flex-col sm:flex-row gap-2 pt-3 border-t border-[#E5E1D8]">
                <Btn type="submit" className="flex-1" icon={CheckCircle2}>
                  {SUBMIT_LABEL[form.status]}
                </Btn>
                <Btn type="button" secondary onClick={startSave('draft')} className="flex-1" icon={Save}>
                  Save Draft
                </Btn>
                <Btn type="button" secondary onClick={() => router.push('/admin/opportunities')} className="px-4">
                  Cancel
                </Btn>
              </div>
            </form>
          </Card>
        </div>

        {/* Sidebar: Live Card Preview & Checklist */}
        <div className="space-y-4 text-xs">
          <Card title="Founder Directory Card Preview" titleIcon={Eye}>
            <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4]/80 p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-semibold text-[#B8955A] bg-[#F3EBDD] px-2 py-0.5 rounded">
                  {categoryLabel(form.category)}
                </span>
                <span className="inline-flex items-center gap-1 text-[10px] text-[#286749]">
                  <CheckCircle2 size={12} />
                  {verificationLabel(form.verification_source)}
                </span>
              </div>

              <div>
                <h4 className="text-sm font-serif font-bold text-[#0F1B2D] line-clamp-2">
                  {form.name || 'Sample Program Name (Draft)'}
                </h4>
                <p className="text-[11px] text-[#4A5568] mt-0.5">{form.provider || 'Funding Agency'}</p>
              </div>

              <p className="text-xs text-[#4A5568] leading-relaxed line-clamp-3">
                {form.description || 'No description yet.'}
              </p>

              <div className="space-y-1 text-[11px] bg-white border border-[#E5E1D8] p-2.5 rounded-lg">
                <div className="flex justify-between">
                  <span className="text-[#4A5568]">Grant Value:</span>
                  <span className="font-bold text-[#0F1B2D]">{form.support_summary || '—'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#4A5568]">Target Stage:</span>
                  <span className="font-medium text-[#0F1B2D]">{stagesLabel(form.stages)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#4A5568]">Deadline:</span>
                  <span className="font-mono text-[#B42318]">{fmtDeadline(form.deadline)}</span>
                </div>
              </div>
            </div>
          </Card>

          <Card title="Publishing Readiness Checklist">
            <div className="space-y-3">
              <div>
                <div className="flex justify-between text-xs mb-1">
                  <span className="text-[#4A5568]">Form Completeness</span>
                  <span className="font-bold text-[#0F1B2D]">{completionPercent}%</span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-[#E5E1D8] overflow-hidden">
                  <div className="h-full bg-emerald-600 transition-all duration-300" style={{ width: `${completionPercent}%` }} />
                </div>
              </div>

              <div className="space-y-1.5 text-xs">
                {checklist.map(([done, text]) => (
                  <div key={text} className="flex items-center gap-2">
                    <span className={`w-4 h-4 rounded-full flex items-center justify-center text-[10px] ${
                      done ? 'bg-emerald-100 text-emerald-800' : 'bg-gray-100 text-gray-400'
                    }`}>
                      ✓
                    </span>
                    <span className={done ? 'text-[#0F1B2D]' : 'text-[#A0A7B4]'}>{text}</span>
                  </div>
                ))}
              </div>
            </div>
          </Card>
        </div>
      </div>

      {confirming && (
        <ReasonDialog
          title={confirming === 'active' ? 'Publish this opportunity?' : `Save as ${statusLabel(confirming)}?`}
          description={
            confirming === 'active'
              ? 'The listing is created and then made active; both steps are recorded with your reason.'
              : 'The listing is saved on the server; you can keep editing it afterwards.'
          }
          confirmLabel={SUBMIT_LABEL[confirming]}
          onSubmit={save}
          onClose={() => setConfirming(null)}
        />
      )}
      <ActionToast />
    </AdminShell>
  );
}
