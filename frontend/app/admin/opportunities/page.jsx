'use client';

/**
 * /admin/opportunities (Step 15n): grants, accelerators and incubators from
 * /admin/opportunities. Analysts and above read; support creates and edits
 * drafts and listings under review; managers publish, pause, archive and
 * change live listings (the API answers 403 otherwise). There are no deletes:
 * the trash button archives. Referrals are not tracked yet (no startup apply
 * flow), so that figure shows "—".
 */
import React, { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import {
  ExternalLink,
  Plus,
  Search,
  CheckCircle2,
  Edit,
  Archive,
  Sparkles,
  ArrowRight,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { EmptyBlock, ErrorBlock, FieldError, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { Btn, DetailDrawer, toast } from '@/components/admin-ui';
import ReasonDialog, { ActionToast, apiFieldErrors } from '../users/reason-dialog';
import OpportunityFields, { statusChoices } from './opportunity-fields';
import { createOpportunity, updateOpportunity } from './opportunity-actions';
import {
  STATUS_MOVES,
  categoryLabel,
  errorsByField,
  fmtDeadline,
  formFromOpportunity,
  stagesLabel,
  statusLabel,
  verificationLabel,
} from './opportunities-data';

const LIST_LIMIT = 100;

export default function AdminOpportunitiesPage() {
  return (
    <RoleGuard adminLevel="analyst">
      <OpportunitiesDirectory />
    </RoleGuard>
  );
}

function OpportunitiesDirectory() {
  const { hasPermission } = useAdminAuth();
  const canEdit = hasPermission('opportunities.edit');
  const canPublish = hasPermission('opportunities.publish');

  const [searchQuery, setSearchQuery] = useState('');
  const [query, setQuery] = useState('');
  const [reload, setReload] = useState(0);
  const [state, setState] = useState({ page: null, error: '' });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [editing, setEditing] = useState(null); // null = create, listing = edit
  const [form, setForm] = useState(formFromOpportunity(null));
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [dialog, setDialog] = useState(null);

  useEffect(() => {
    const t = setTimeout(() => setQuery(searchQuery.trim()), 300);
    return () => clearTimeout(t);
  }, [searchQuery]);

  useEffect(() => {
    const controller = new AbortController();
    setState((s) => ({ page: s.page, error: '' }));
    api.admin.opportunities
      .list({ q: query || undefined, limit: LIST_LIMIT }, controller.signal)
      .then((page) => setState({ page, error: '' }))
      .catch((err) => {
        if (err?.name !== 'AbortError') setState({ page: null, error: err?.message || 'Could not load opportunities.' });
      });
    return () => controller.abort();
  }, [query, reload]);

  const refresh = useCallback(() => setReload((k) => k + 1), []);

  /** Support may not change live listings; the API would answer 403. */
  const isEditable = (o) => canEdit && o.status !== 'archived' && (canPublish || ['draft', 'under_review'].includes(o.status));

  const openDrawer = (opp) => {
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

  const handleFormSubmit = async (e) => {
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
        toast(`Opportunity "${updated.name}" updated`);
      } else {
        const created = await createOpportunity(form, reason);
        toast(`Opportunity "${created.name}" saved as ${statusLabel(created.status)}`);
      }
      setSaving(false);
      setDrawerOpen(false);
      setEditing(null);
      refresh();
    } catch (err) {
      setSaving(false);
      if (err?.createdId) {
        setDrawerOpen(false);
        refresh();
        toast(`Saved as a draft, but publishing failed: ${err.message}`);
        return;
      }
      const fields = apiFieldErrors(err);
      setErrors({ ...errorsByField(fields), reason: fields.reason });
      if (!fields.reason && !Object.keys(errorsByField(fields)).length) {
        setFormError(err?.message || 'The opportunity could not be saved.');
      }
    }
  };

  const openArchive = (opp) =>
    setDialog({
      title: `Archive ${opp.name}?`,
      description: 'Archived listings are final: they cannot be edited or published again.',
      confirmLabel: 'Archive',
      destructive: true,
      onSubmit: async ({ reason: why }) => {
        await api.admin.opportunities.update(opp.id, { reason: why, status: 'archived' });
        setDialog(null);
        toast(`Opportunity "${opp.name}" archived`);
        refresh();
      },
    });

  const page = state.page;
  const items = page?.items ?? [];

  return (
    <AdminShell active="Grants & Incubators" onRefresh={refresh}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 border-b border-[#E5E1D8] pb-5">
        <div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">
            Curated Grants, Incubators & Government Programs
          </h1>
          <p className="text-xs text-[#4A5568] mt-1 max-w-2xl">
            Verified funding directory for early-stage and prototype founders. Non-dilutive grants, state seed schemes, and top accelerators.
          </p>
        </div>
        {canEdit && (
          <div className="flex items-center gap-2">
            <Link
              href="/admin/opportunities/new"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E5E1D8] bg-white text-xs font-semibold text-[#0F1B2D] hover:bg-[#FAF8F4] hover:border-[#B8955A] transition shadow-xs"
              title="Open the full page creator"
            >
              <Sparkles size={14} className="text-[#B8955A]" />
              <span>Full Page Creator</span>
            </Link>
            <Btn icon={Plus} onClick={() => openDrawer(null)}>
              Add New Grant Opportunity
            </Btn>
          </div>
        )}
      </div>

      {/* Search & Counter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
        <div className="relative w-full max-w-sm">
          <label htmlFor="opp-search" className="sr-only">Search grants and programs</label>
          <Search className="absolute left-3 top-2.5 text-[#A0A7B4]" size={15} />
          <input
            id="opp-search"
            type="text"
            maxLength={100}
            placeholder="Search by program name, agency, or reference..."
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="w-full h-9 pl-9 pr-3 rounded-lg border border-[#E5E1D8] bg-white text-xs focus:outline-none focus:border-[#B8955A]"
          />
        </div>
        <span className="text-xs text-[#4A5568]">
          {page ? `${page.total} opportunities` : '…'}
          {page?.counts ? ` · ${page.counts.active} active · ${page.counts.expired} past deadline` : ''}
        </span>
      </div>

      {/* Directory Grid */}
      {state.error ? (
        <ErrorBlock message={state.error} onRetry={refresh} title="Could not load opportunities" />
      ) : !page ? (
        <LoadingBlock label="Loading opportunities" rows={3} />
      ) : items.length === 0 ? (
        <EmptyBlock
          title={query ? 'No opportunities match this search' : 'No opportunities yet'}
          hint={query ? 'Try another name, agency or reference.' : canEdit ? 'Add the first grant or programme.' : undefined}
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {items.map((op) => (
            <div
              key={op.id}
              className="rounded-xl border border-[#E5E1D8] bg-white p-5 shadow-xs hover:border-[#B8955A] transition flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-[11px] font-semibold text-[#B8955A] bg-[#F3EBDD] px-2 py-0.5 rounded">
                    {categoryLabel(op.category)}
                  </span>
                  <div className="flex items-center gap-2">
                    <span className={`px-1.5 py-0.2 rounded text-[10px] font-semibold ${
                      op.status === 'active' ? 'bg-emerald-100 text-emerald-800' : 'bg-amber-100 text-amber-800'
                    }`}>
                      {statusLabel(op.status)}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] text-[#286749]">
                      <CheckCircle2 size={13} />
                      {verificationLabel(op.verification_source)}
                    </span>
                  </div>
                </div>

                <h3 className="text-base font-serif font-bold text-[#0F1B2D] mb-1">{op.name}</h3>
                <p className="text-xs text-[#4A5568] mb-3">
                  {op.provider || '—'} <span className="font-mono text-[10px] text-[#A0A7B4]">· {op.reference}</span>
                </p>
                <p className="text-xs text-[#0F1B2D] leading-relaxed mb-4">{op.description}</p>

                <div className="space-y-1.5 text-xs bg-[#FAF8F4] border border-[#E5E1D8] p-3 rounded-lg">
                  <div className="flex justify-between">
                    <span className="text-[#4A5568]">Grant Value:</span>
                    <span className="font-bold text-[#0F1B2D]">{op.support_summary}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#4A5568]">Eligible Stage:</span>
                    <span className="font-medium text-[#0F1B2D]">{stagesLabel(op.stages)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#4A5568]">Application Deadline:</span>
                    <span className="font-mono font-medium text-[#B42318]">
                      {fmtDeadline(op.deadline)}
                      {op.is_expired ? ' (passed)' : ''}
                    </span>
                  </div>
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-[#E5E1D8] flex items-center justify-between text-xs">
                <span className="text-[#4A5568]" title="Referrals are not tracked yet: startups cannot apply through the platform">
                  Referred Founders: <b className="text-[#0F1B2D]">—</b>
                </span>
                <div className="flex items-center gap-2">
                  {isEditable(op) && (
                    <button
                      type="button"
                      onClick={() => openDrawer(op)}
                      className="text-[#4A5568] hover:text-[#0F1B2D] inline-flex items-center gap-1 transition"
                      title="Edit in quick drawer"
                    >
                      <Edit size={12} />
                      <span>Quick Edit</span>
                    </button>
                  )}
                  <Link
                    href={`/admin/opportunities/${op.id}`}
                    className="text-[#B8955A] hover:underline inline-flex items-center gap-0.5 font-medium ml-1"
                    title="Open dedicated page"
                  >
                    <span>{isEditable(op) ? 'Full Edit' : 'View'}</span>
                    <ArrowRight size={11} />
                  </Link>
                  {canPublish && op.status !== 'archived' && (
                    <button
                      type="button"
                      onClick={() => openArchive(op)}
                      className="text-gray-400 hover:text-rose-600 transition inline-flex items-center gap-1 ml-1"
                      title="Archive opportunity"
                      aria-label={`Archive ${op.name}`}
                    >
                      <Archive size={12} />
                    </button>
                  )}
                  {op.url && (
                    <a
                      href={op.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-[#B8955A] font-medium hover:underline inline-flex items-center gap-1 ml-1"
                    >
                      <span>Portal</span>
                      <ExternalLink size={12} />
                    </a>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Create / Edit Opportunity Drawer */}
      {drawerOpen && (
        <DetailDrawer
          open={drawerOpen}
          onClose={closeDrawer}
          title={editing ? `Edit Grant: ${editing.name}` : 'Curate New Grant or Accelerator Opportunity'}
        >
          <div className="space-y-4 text-xs">
            <div className="rounded-xl border border-[#E5E1D8] bg-gradient-to-r from-[#FAF8F4] via-amber-50/40 to-[#FAF8F4] p-3.5 flex items-center justify-between gap-3 shadow-xs">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-[#0F1B2D] text-[#B8955A] flex items-center justify-center shrink-0 shadow-xs">
                  {editing ? <ExternalLink size={16} /> : <Sparkles size={16} />}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-xs text-[#0F1B2D]">
                      {editing ? 'Open Full Opportunity Page' : 'Open Full Opportunity Creator'}
                    </span>
                    <span className="px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold bg-[#B8955A]/15 text-[#8C6D37]">
                      {editing ? editing.reference : '/new'}
                    </span>
                  </div>
                  <p className="text-[11px] text-[#718096] truncate mt-0.5">
                    {editing ? 'Full form with the change history of this listing' : 'Full page form with a live card preview & readiness checklist'}
                  </p>
                </div>
              </div>
              <Link
                href={editing ? `/admin/opportunities/${editing.id}` : '/admin/opportunities/new'}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0F1B2D] text-white hover:bg-[#1C2B42] text-xs font-semibold shrink-0 transition shadow-xs group"
              >
                <span>{editing ? 'Open Page' : 'Open Creator'}</span>
                <ArrowRight size={13} className="text-[#B8955A] group-hover:translate-x-0.5 transition-transform" />
              </Link>
            </div>

            <form onSubmit={handleFormSubmit} className="space-y-4">
              <OpportunityFields
                form={form}
                setForm={setForm}
                errors={errors}
                statusOptions={statusChoices({ current: editing?.status, isManager: canPublish, moves: STATUS_MOVES })}
              />

              <div>
                <label htmlFor="grant-reason" className="block font-semibold text-[#0F1B2D] mb-1">
                  Reason (recorded in the audit log) <span className="text-rose-600">*</span>
                </label>
                <textarea
                  id="grant-reason"
                  rows={2}
                  maxLength={500}
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Why is this change needed? (3–500 characters)"
                  aria-invalid={Boolean(errors.reason)}
                  className="w-full p-3 rounded-lg border border-[#E5E1D8] bg-white text-xs text-[#0F1B2D] focus:outline-none focus:border-[#B8955A]"
                />
                <FieldError>{errors.reason}</FieldError>
              </div>

              {formError && (
                <p role="alert" className="rounded-lg border border-[#F1C6C1] bg-[#FEF3F2] p-2.5 text-xs text-[#B42318]">
                  {formError}
                </p>
              )}

              <div className="pt-2 border-t border-[#E5E1D8] space-y-2">
                <div className="flex gap-2">
                  <Btn type="submit" className="flex-1" icon={editing ? CheckCircle2 : Plus} disabled={saving}>
                    {saving ? 'Saving…' : editing ? 'Save & Update Opportunity' : form.status === 'active' ? 'Publish Opportunity' : 'Save Opportunity'}
                  </Btn>
                  <Btn type="button" secondary onClick={closeDrawer} className="flex-1">
                    Cancel
                  </Btn>
                </div>
              </div>
            </form>
          </div>
        </DetailDrawer>
      )}

      {dialog && <ReasonDialog {...dialog} onClose={() => setDialog(null)} />}
      <ActionToast />
    </AdminShell>
  );
}
