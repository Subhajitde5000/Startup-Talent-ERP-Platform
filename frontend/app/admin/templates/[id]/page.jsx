'use client';

/**
 * /admin/templates/[id] (Step 15p): edit any content item (template,
 * announcement or rubric) from /admin/content/{id}. "Save Changes" adds a
 * new body version when the body changed (POST /versions, numbered by the
 * server) and PATCHes changed metadata, with one reason. Support edits drafts
 * and items under review; managers also publish, archive and edit published
 * items. Earlier versions can be opened and loaded back into the editor.
 */
import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { ArrowLeft, FileText, Save, Code, Eye, Info, History, RotateCcw } from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { ErrorBlock, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { Card, Btn, DetailDrawer, toast } from '@/components/admin-ui';
import ReasonDialog, { ActionToast, apiFieldErrors } from '../../users/reason-dialog';
import { fmtDateTime, label } from '../../users/format';
import ContentFields, { BodyEditor, useOwnerOptions } from '../content-fields';
import {
  audiencesLabel,
  categoryLabel,
  changedItemFields,
  contentStatusChoices,
  contentStatusLabel,
  contentTypeLabel,
  formFromItem,
  itemErrorsByField,
} from '../templates-data';

export default function TemplateEditorPage({ params }) {
  return (
    <RoleGuard adminLevel="analyst">
      <ContentEditor itemId={params?.id} />
    </RoleGuard>
  );
}

function ContentEditor({ itemId }) {
  const { admin, hasPermission } = useAdminAuth();
  const canEdit = hasPermission('content.edit');
  const isManager = hasPermission('content.publish');

  const [reload, setReload] = useState(0);
  const [state, setState] = useState({ item: null, error: '' });
  const [form, setForm] = useState(formFromItem(null));
  const [body, setBody] = useState('');
  const [errors, setErrors] = useState({});
  const [confirming, setConfirming] = useState(false);
  const [version, setVersion] = useState(null); // { summary, body, error }

  const load = useCallback((item) => {
    setState({ item, error: '' });
    setForm(formFromItem(item, item.content_type));
    setBody(item.body);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    api.admin.content
      .get(itemId, controller.signal)
      .then(load)
      .catch((err) => {
        if (err?.name !== 'AbortError') setState({ item: null, error: err?.message || 'Could not load this document.' });
      });
    return () => controller.abort();
  }, [itemId, reload, load]);

  const ownerOptions = useOwnerOptions({ admin, isManager, current: state.item?.owner ?? null });
  const refresh = useCallback(() => setReload((k) => k + 1), []);
  const item = state.item;
  const backHref = item?.content_type === 'template' ? '/admin/templates' : '/admin/content';

  if (state.error || !item) {
    return (
      <AdminShell active="Templates & Rubrics">
        <div className="mb-4">
          <Link href="/admin/templates" className="inline-flex items-center gap-1 text-xs text-[#718096] hover:text-[#0F1B2D]">
            <ArrowLeft size={13} /> Templates
          </Link>
        </div>
        {state.error ? (
          <ErrorBlock message={state.error} onRetry={refresh} title="Could not load this document" />
        ) : (
          <LoadingBlock label="Loading document" rows={3} />
        )}
      </AdminShell>
    );
  }

  const typeLabel = contentTypeLabel(item.content_type);
  const editable = canEdit && item.status !== 'archived' && (isManager || ['draft', 'under_review'].includes(item.status));
  const metaChanges = changedItemFields(form, item);
  const bodyChanged = body !== item.body;
  const readOnlyNote = !canEdit
    ? 'Read-only: your level can view content but not change it.'
    : item.status === 'archived'
      ? 'Archived content is final and cannot be changed.'
      : !editable
        ? 'Only a manager can change published content.'
        : '';

  const handleSave = (e) => {
    e?.preventDefault();
    if (!editable) return;
    if (!bodyChanged && !Object.keys(metaChanges).length) {
      toast('Nothing has changed');
      return;
    }
    const missing = {};
    if (!form.title.trim()) missing.title = 'Give it a title.';
    if (!body.trim()) missing.body = 'The document body cannot be empty.';
    if (!form.audiences.length) missing.audiences = 'Pick at least one audience.';
    setErrors(missing);
    if (!Object.keys(missing).length) setConfirming(true);
  };

  const save = async ({ reason }) => {
    try {
      // Body first, so a status change (e.g. publish) applies to the new version.
      if (bodyChanged) await api.admin.content.addVersion(item.id, { reason, body });
      if (Object.keys(metaChanges).length) await api.admin.content.update(item.id, { reason, ...metaChanges });
      const fresh = await api.admin.content.get(item.id);
      setConfirming(false);
      setErrors({});
      load(fresh);
      toast(`${fresh.reference} saved (${fresh.version}, ${contentStatusLabel(fresh.status)})`);
    } catch (err) {
      const onForm = itemErrorsByField(apiFieldErrors(err));
      if (Object.keys(onForm).length) {
        setErrors(onForm);
        setConfirming(false);
        if (bodyChanged && !onForm.body) refresh(); // the new version may already be saved
        return;
      }
      throw err;
    }
  };

  const openVersion = async (summary) => {
    setVersion({ summary, body: null, error: '' });
    try {
      const v = await api.admin.content.getVersion(item.id, summary.id);
      setVersion({ summary, body: v.body, error: '' });
    } catch (err) {
      setVersion({ summary, body: null, error: err?.message || 'Could not load this version.' });
    }
  };

  const changeSummary = [
    bodyChanged ? 'new body version' : null,
    ...Object.keys(metaChanges).map((k) => (k === 'owner_id' ? 'owner' : label(k))),
  ].filter(Boolean);

  return (
    <AdminShell active="Templates & Rubrics" onRefresh={refresh}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 border-b border-[#E5E1D8] pb-5">
        <div className="flex items-start gap-3">
          <Link
            href={backHref}
            className="p-2 rounded-lg border border-[#E5E1D8] bg-white text-[#4A5568] hover:text-[#0F1B2D] transition shrink-0 mt-1"
            title="Back"
          >
            <ArrowLeft size={16} />
          </Link>
          <div>
            <div className="flex items-center gap-2 mb-1">
              <span className="font-mono text-xs font-bold text-[#B8955A]">{item.reference}</span>
              <span className="px-2 py-0.5 rounded text-[10px] bg-[#FAF8F4] border border-[#E5E1D8] text-[#4A5568] font-medium">
                {item.content_type === 'template' ? categoryLabel(item.category) : typeLabel}
              </span>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                  item.status === 'published' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                }`}
              >
                {contentStatusLabel(item.status)}
              </span>
            </div>
            <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">
              {editable ? 'Edit' : 'View'} {typeLabel}: {item.title}
            </h1>
            <p className="text-xs text-[#4A5568] mt-0.5">
              Markdown document editor with placeholder tokens, live preview and version history.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-auto">
          <Link
            href={backHref}
            className="px-3 py-1.5 rounded-lg border border-[#E5E1D8] bg-white text-xs font-medium text-[#4A5568] hover:text-[#0F1B2D] transition"
          >
            {editable ? 'Cancel' : 'Back'}
          </Link>
          {editable && (
            <Btn small icon={Save} onClick={handleSave}>
              Save Changes
            </Btn>
          )}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-6">
          <Card title={item.content_type === 'template' ? 'Contract Template Configuration' : `${typeLabel} Configuration`} titleIcon={FileText}>
            <form onSubmit={handleSave} className="space-y-4">
              {readOnlyNote && (
                <p className="rounded-lg border border-[#E5E1D8] bg-[#FAF8F4] p-2.5 text-xs text-[#4A5568]">{readOnlyNote}</p>
              )}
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

          <Card title={item.content_type === 'template' ? 'Contract Document Content' : 'Document Content'} titleIcon={Code}>
            <BodyEditor body={body} setBody={setBody} error={errors.body} disabled={!editable} />
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="Live Template Inspector" titleIcon={Eye}>
            <div className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-4 space-y-3">
              <div className="flex items-center justify-between">
                <span className="font-mono text-xs font-bold text-[#B8955A]">{item.reference}</span>
                <span className="text-[10px] px-2 py-0.5 rounded font-semibold bg-emerald-100 text-emerald-800">
                  {contentStatusLabel(form.status)}
                </span>
              </div>
              <h3 className="font-serif font-bold text-sm text-[#0F1B2D] leading-snug">{form.title || `Untitled ${typeLabel}`}</h3>
              <p className="text-xs text-[#4A5568] line-clamp-3">{form.description || 'No description provided.'}</p>
              <div className="pt-2 border-t border-[#E5E1D8] space-y-1.5 text-xs">
                {item.content_type === 'template' && (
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
                  <span className="font-mono font-medium text-[#0F1B2D]">
                    {item.version}
                    {bodyChanged ? ' (unsaved edits)' : ''}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#A0A7B4]">Owner:</span>
                  <span className="font-medium text-[#0F1B2D]">
                    {ownerOptions.find((o) => o.value === form.owner_id)?.label ?? item.owner?.display_name ?? '—'}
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
                Every change is recorded with your reason. Offer and document generators do not read this library yet,
                so saving changes nothing outside this console.
              </p>
            </div>

            {editable && (
              <div className="mt-4 pt-2">
                <Btn className="w-full" icon={Save} onClick={handleSave}>
                  Save Changes
                </Btn>
              </div>
            )}
          </Card>

          <Card title="Version History" titleIcon={History}>
            <ul className="space-y-2 text-xs">
              {item.versions.map((v) => (
                <li key={v.id} className="flex items-center justify-between gap-2 border-b border-[#E5E1D8] pb-2 last:border-0 last:pb-0">
                  <div>
                    <span className="font-mono font-semibold text-[#0F1B2D]">{v.version}</span>
                    {v.version === item.version && <span className="ml-1.5 text-[10px] text-[#286749]">current</span>}
                    <div className="text-[11px] text-[#A0A7B4]">
                      {v.created_by?.display_name ?? 'System'} · {fmtDateTime(v.created_at)} · {v.body_length} chars
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openVersion(v)}
                    className="text-[11px] font-semibold text-[#B8955A] hover:underline shrink-0"
                  >
                    View
                  </button>
                </li>
              ))}
            </ul>
            {item.history.length > 0 && (
              <div className="mt-3 pt-3 border-t border-[#E5E1D8] space-y-2 text-xs">
                <span className="text-[11px] text-[#A0A7B4] block">Change log</span>
                {item.history.map((h) => (
                  <div key={h.id}>
                    <div className="flex justify-between gap-2">
                      <span className="font-medium text-[#0F1B2D]">{label(h.action.replace('content.', '').replace('.', ' '))}</span>
                      <span className="text-[#A0A7B4] whitespace-nowrap">{fmtDateTime(h.created_at)}</span>
                    </div>
                    <div className="text-[11px] text-[#4A5568]">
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

      {version && (
        <DetailDrawer open onClose={() => setVersion(null)} title={`${item.reference} · ${version.summary.version}`}>
          <div className="space-y-3 text-xs">
            <p className="text-[#4A5568]">
              Saved by {version.summary.created_by?.display_name ?? 'System'} on {fmtDateTime(version.summary.created_at)}.
            </p>
            <div className="p-3 rounded-lg border border-[#E5E1D8] bg-white font-mono text-[11px] text-[#0F1B2D] max-h-[60vh] overflow-y-auto whitespace-pre-wrap leading-relaxed">
              {version.error ? (
                <span className="text-[#B42318]">{version.error}</span>
              ) : version.body === null ? (
                <span className="text-[#A0A7B4]">Loading…</span>
              ) : (
                version.body
              )}
            </div>
            <div className="flex gap-2">
              {editable && version.body !== null && version.summary.version !== item.version && (
                <Btn
                  className="flex-1"
                  icon={RotateCcw}
                  onClick={() => {
                    setBody(version.body);
                    setVersion(null);
                    toast(`Loaded ${version.summary.version} into the editor; save to make it the current version`);
                  }}
                >
                  Load into editor
                </Btn>
              )}
              <Btn secondary onClick={() => setVersion(null)} className="w-24">
                Close
              </Btn>
            </div>
          </div>
        </DetailDrawer>
      )}

      {confirming && (
        <ReasonDialog
          title={`Save changes to ${item.reference}?`}
          description={`Changing: ${changeSummary.join(', ')}.`}
          confirmLabel="Save changes"
          onSubmit={save}
          onClose={() => setConfirming(false)}
        />
      )}
      <ActionToast />
    </AdminShell>
  );
}
