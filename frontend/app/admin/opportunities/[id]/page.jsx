'use client';

/**
 * /admin/opportunities/[id] (Step 15n): one listing from
 * /admin/opportunities/{id}, with its change history. Support edits drafts
 * and listings under review; managers also publish, pause, archive and edit
 * live listings. Others see the form read-only. Saving sends only the changed
 * fields with a reason (ReasonDialog). Referrals, link health and scam
 * checks are not tracked yet and say so.
 */
import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Award, Save, ExternalLink, History } from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { ErrorBlock, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { Card, Btn, toast } from '@/components/admin-ui';
import ReasonDialog, { ActionToast, apiFieldErrors } from '../../users/reason-dialog';
import { fmtDateTime, label } from '../../users/format';
import OpportunityFields, { statusChoices } from '../opportunity-fields';
import {
  STATUS_MOVES,
  changedFields,
  errorsByField,
  formFromOpportunity,
  stagesLabel,
  statusLabel,
  verificationLabel,
} from '../opportunities-data';

export default function OpportunityEditorPage({ params }) {
  return (
    <RoleGuard adminLevel="analyst">
      <OpportunityEditor oppId={params?.id} />
    </RoleGuard>
  );
}

function OpportunityEditor({ oppId }) {
  const router = useRouter();
  const { hasPermission } = useAdminAuth();
  const canEdit = hasPermission('opportunities.edit');
  const canPublish = hasPermission('opportunities.publish');

  const [reload, setReload] = useState(0);
  const [state, setState] = useState({ opp: null, error: '' });
  const [form, setForm] = useState(formFromOpportunity(null));
  const [errors, setErrors] = useState({});
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    api.admin.opportunities
      .get(oppId, controller.signal)
      .then((opp) => {
        setState({ opp, error: '' });
        setForm(formFromOpportunity(opp));
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') setState({ opp: null, error: err?.message || 'Could not load this opportunity.' });
      });
    return () => controller.abort();
  }, [oppId, reload]);

  const refresh = useCallback(() => setReload((k) => k + 1), []);
  const opp = state.opp;
  const editable =
    Boolean(opp) && canEdit && opp.status !== 'archived' && (canPublish || ['draft', 'under_review'].includes(opp.status));

  const handleSave = (e) => {
    e?.preventDefault();
    if (!editable) return;
    if (!Object.keys(changedFields(form, opp)).length) {
      toast('Nothing has changed');
      return;
    }
    const missing = {};
    if (!form.name.trim()) missing.name = 'Give the programme a name.';
    if (!form.support_summary.trim()) missing.support_summary = 'Describe the grant value or support.';
    if (!form.stages.length) missing.stages = 'Pick at least one stage.';
    setErrors(missing);
    if (Object.keys(missing).length) return;
    setConfirming(true);
  };

  const save = async ({ reason }) => {
    try {
      const updated = await api.admin.opportunities.update(opp.id, { reason, ...changedFields(form, opp) });
      setConfirming(false);
      setErrors({});
      setState({ opp: updated, error: '' });
      setForm(formFromOpportunity(updated));
      toast(`Opportunity ${updated.reference} saved (${statusLabel(updated.status)})`);
    } catch (err) {
      const onForm = errorsByField(apiFieldErrors(err));
      if (Object.keys(onForm).length) {
        setErrors(onForm);
        setConfirming(false);
        return;
      }
      throw err;
    }
  };

  if (state.error || !opp) {
    return (
      <AdminShell active="Grants & Incubators">
        <div className="mb-4">
          <Link href="/admin/opportunities" className="inline-flex items-center gap-1 text-xs text-[#718096] hover:text-[#0F1B2D]">
            <ArrowLeft size={13} /> Grants & Incubators Directory
          </Link>
        </div>
        {state.error ? (
          <ErrorBlock message={state.error} onRetry={refresh} title="Could not load this opportunity" />
        ) : (
          <LoadingBlock label="Loading opportunity" rows={3} />
        )}
      </AdminShell>
    );
  }

  const readOnlyNote = !canEdit
    ? 'Read-only: your level can view listings but not change them.'
    : opp.status === 'archived'
      ? 'Archived listings are final and cannot be changed.'
      : !editable
        ? 'Only a manager can change a live or paused listing.'
        : '';

  return (
    <AdminShell active="Grants & Incubators" onRefresh={refresh}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 border-b border-[#E5E1D8] pb-5">
        <div className="flex items-start gap-3">
          <Link
            href="/admin/opportunities"
            className="p-2 rounded-lg border border-[#E5E1D8] bg-white text-[#4A5568] hover:text-[#0F1B2D] transition shrink-0 mt-1"
            title="Back to Opportunities"
          >
            <ArrowLeft size={16} />
          </Link>
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="font-mono text-xs font-bold text-[#B8955A]">{opp.reference}</span>
              <span className="px-2 py-0.5 rounded text-[10px] bg-[#E7F3EC] text-[#286749] font-medium">
                {verificationLabel(opp.verification_source)}
              </span>
              <span className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                opp.status === 'active' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
              }`}>
                {statusLabel(opp.status)}
                {opp.is_expired ? ' · deadline passed' : ''}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">
              {editable ? 'Edit' : 'View'} Grant / Program: {opp.name}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {opp.url && (
            <a
              href={opp.url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E5E1D8] bg-white text-xs font-medium text-[#0F1B2D] hover:bg-[#FAF8F4] transition"
            >
              <span>Visit Portal</span>
              <ExternalLink size={13} className="text-[#B8955A]" />
            </a>
          )}
          {editable && (
            <Btn icon={Save} onClick={handleSave}>
              Save Changes
            </Btn>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        {/* Main Opportunity Form (2 cols) */}
        <div className="lg:col-span-2">
          <Card title="Grant & Program Configuration" titleIcon={Award}>
            <form onSubmit={handleSave} className="space-y-4 text-xs">
              {readOnlyNote && (
                <p className="rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] p-2.5 text-[#4A5568]">{readOnlyNote}</p>
              )}
              <OpportunityFields
                idPrefix="opp"
                form={form}
                setForm={setForm}
                errors={errors}
                disabled={!editable}
                descriptionRows={4}
                statusOptions={statusChoices({ current: opp.status, isManager: canPublish, moves: STATUS_MOVES })}
              />

              {editable && (
                <div className="flex gap-2 pt-2 border-t border-[#E5E1D8]">
                  <Btn type="submit" className="flex-1" icon={Save}>
                    Save Changes
                  </Btn>
                  <Btn type="button" secondary onClick={() => router.push('/admin/opportunities')} className="flex-1">
                    Cancel
                  </Btn>
                </div>
              )}
            </form>
          </Card>
        </div>

        {/* Sidebar Context */}
        <div className="space-y-4 text-xs">
          <Card title="Traffic & Referrals">
            <div className="space-y-3">
              <div className="flex justify-between py-1.5 border-b border-[#E5E1D8]">
                <span className="text-[#4A5568]">Total Referrals</span>
                <span className="font-bold text-[#0F1B2D]">—</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#E5E1D8]">
                <span className="text-[#4A5568]">Link Health</span>
                <span className="text-[#718096]">Not checked</span>
              </div>
              <div className="flex justify-between py-1.5 border-b border-[#E5E1D8]">
                <span className="text-[#4A5568]">Scam Verification</span>
                <span className="text-[#718096]">Not tracked</span>
              </div>
              <p className="text-[11px] text-[#A0A7B4] leading-relaxed">
                Startups cannot apply through the platform yet, so there are no referrals or link checks to show.
              </p>
            </div>
          </Card>

          <Card title="Founder Stage Targeting">
            <p className="text-[#4A5568] leading-relaxed mb-2">Startup stages this listing accepts:</p>
            <div className="p-2.5 rounded-lg bg-[#FAF8F4] border border-[#E5E1D8] font-medium text-[#0F1B2D]">
              {stagesLabel(opp.stages)}
            </div>
          </Card>

          <Card title="Change History" titleIcon={History}>
            {opp.history?.length ? (
              <ul className="space-y-2.5">
                {opp.history.map((h) => (
                  <li key={h.id} className="border-b border-[#E5E1D8] pb-2 last:border-0 last:pb-0">
                    <div className="flex justify-between gap-2">
                      <span className="font-medium text-[#0F1B2D]">{label(h.action.replace('opportunity.', ''))}</span>
                      <span className="text-[#A0A7B4] whitespace-nowrap">{fmtDateTime(h.created_at)}</span>
                    </div>
                    <div className="text-[11px] text-[#4A5568]">
                      {h.actor?.display_name ?? 'System'}
                      {h.reason ? ` — ${h.reason}` : ''}
                    </div>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-[#A0A7B4]">No recorded changes.</p>
            )}
          </Card>
        </div>
      </div>

      {confirming && (
        <ReasonDialog
          title={`Save changes to ${opp.reference}?`}
          description={`Changed: ${Object.keys(changedFields(form, opp)).map(label).join(', ')}.`}
          confirmLabel="Save changes"
          onSubmit={save}
          onClose={() => setConfirming(false)}
        />
      )}
      <ActionToast />
    </AdminShell>
  );
}
