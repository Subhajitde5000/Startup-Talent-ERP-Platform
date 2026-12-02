'use client';
/**
 * Step 15d: the verification part of /employer/trust. The rest of the trust
 * page (standing, reports, disputes, appeals, posting rules) belongs to later
 * steps and still uses demo data.
 *
 * Any active member of the organization can read its requests; only owners
 * and admins can submit (the server says why not in `options[].blocked_reason`).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Clock, FileQuestion, ShieldAlert, Upload, X } from 'lucide-react';
import { EmployerBtn } from '@/components';
import { ErrorBlock, FieldError, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAuth } from '@/lib/auth-context';
import { checkLabel, typeLabel } from '@/app/admin/verifications/format';

const IMAGE_EXT = ['png', 'jpg', 'jpeg', 'webp'];
const ACCEPT = '.pdf,.docx,.txt,.png,.jpg,.jpeg,.webp';

export const fmtDay = (value) =>
  value ? new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium' }) : '—';
export const fmtMonth = (value) =>
  value ? new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', month: 'short', year: 'numeric' }) : '—';

const VERIFIABLE_ORG_TYPES = new Set(['employer', 'startup', 'agency']);

/** The signed-in user's active employer or startup organization plus its verification requests. */
export function useEmployerVerification(selectedOrgId) {
  const { user, loading: authLoading } = useAuth();
  const [state, setState] = useState({ loading: true, error: '', orgs: [], page: null });
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    if (authLoading || !user) return undefined;
    const controller = new AbortController();
    setState((s) => ({ ...s, loading: true, error: '' }));
    (async () => {
      const all = await api.organizations.mine(controller.signal);
      const orgs = all.filter((o) => VERIFIABLE_ORG_TYPES.has(o.type) && o.status === 'active');
      const org =
        orgs.find((o) => o.id === selectedOrgId) ||
        orgs.find((o) => o.type === 'employer') ||
        orgs[0] ||
        null;
      const page = org ? await api.verifications.listOrganization(org.id, { limit: 50 }, controller.signal) : null;
      return { orgs, org, page };
    })()
      .then(({ orgs, org, page }) => {
        if (!controller.signal.aborted) setState({ loading: false, error: '', orgs, org, page });
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setState({ loading: false, error: err?.message || 'Could not load your verification status.', orgs: [], page: null });
        }
      });
    return () => controller.abort();
  }, [authLoading, user, selectedOrgId, reloadKey]);

  const items = state.page?.items || [];
  const now = Date.now();
  const company = items.filter((v) => v.verification_type === 'company');
  const currentCompany = company.find(
    (v) => v.status === 'verified' && v.expires_at && new Date(v.expires_at).getTime() > now,
  );
  const pendingCompany = company.find((v) => v.status === 'pending');
  return {
    ...state,
    org: state.org || null,
    items,
    options: state.page?.options || [],
    verified: Boolean(state.org?.verified_at),
    currentCompany: currentCompany || null,
    pendingCompany: pendingCompany || null,
    reload,
  };
}

const RESULT_ROW = {
  passed: { icon: CheckCircle2, color: 'text-emerald-600', status: 'Approved', statusColor: 'text-emerald-700' },
  skipped: { icon: CheckCircle2, color: 'text-emerald-600', status: 'Not required', statusColor: 'text-emerald-700' },
  pending: { icon: Clock, color: 'text-amber-600', status: 'In review', statusColor: 'text-amber-700' },
  failed: { icon: ShieldAlert, color: 'text-rose-600', status: 'Not approved', statusColor: 'text-rose-700' },
};

const STATUS_TEXT = {
  pending: 'Under review',
  verified: 'Verified',
  rejected: 'Not approved',
  expired: 'Expired',
  revoked: 'Revoked',
};

const BLOCKED_TEXT = {
  PENDING: 'A request of this type is already under review.',
  ROLE: 'Only organization owners and admins can request verification.',
};

/** Body of the "Verification & Compliance" tab. */
export function VerificationTab({ v, onRequest }) {
  if (v.loading && !v.page) return <LoadingBlock label="Loading verification status" />;
  if (v.error) return <ErrorBlock title="Could not load your verification status" message={v.error} onRetry={v.reload} />;
  if (!v.org) {
    return (
      <p className="rounded-xl border border-dashed border-[#E5E1D8] bg-white p-4 text-[#4A5568]">
        You do not belong to an active employer or startup organization, so there is nothing to verify yet.
      </p>
    );
  }

  // Newest request per type (the API lists newest first).
  const latest = [];
  for (const item of v.items) if (!latest.some((l) => l.verification_type === item.verification_type)) latest.push(item);

  return (
    <div className="space-y-4">
      {latest.length === 0 && (
        <div className="flex items-center gap-2.5 rounded-xl border border-dashed border-[#E5E1D8] bg-white p-3">
          <FileQuestion size={16} className="text-[#A0A7B4]" />
          <div>
            <p className="font-semibold text-[#0F1B2D]">No verification requested yet</p>
            <p className="text-[#4A5568]">Submit your company documents below to get the verified badge.</p>
          </div>
        </div>
      )}

      {latest.map((req) => (
        <div key={req.id} className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold text-[#0F1B2D]">
              {typeLabel(req.verification_type)} verification · {STATUS_TEXT[req.status] || req.status}
            </p>
            <p className="text-[#4A5568]">
              Submitted {fmtDay(req.submitted_at)}
              {req.status === 'verified' && req.expires_at && ` · Valid until ${fmtDay(req.expires_at)}`}
              {req.status === 'expired' && req.expires_at && ` · Expired ${fmtDay(req.expires_at)}`}
            </p>
          </div>
          {req.applicant_message && (req.status === 'rejected' || req.status === 'revoked') && (
            <div className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-rose-800">
              <p className="font-semibold">Message from the Forma trust team</p>
              <p>{req.applicant_message}</p>
            </div>
          )}
          {req.checks.map((c) => {
            const row = RESULT_ROW[c.result] || RESULT_ROW.pending;
            const Icon = row.icon;
            const decided = req.status !== 'pending' && req.reviewed_at;
            return (
              <div key={c.check_name} className="flex items-center justify-between rounded-xl border border-[#E5E1D8] bg-white p-3">
                <div className="flex items-center gap-2.5">
                  <Icon size={16} className={row.color} />
                  <div>
                    <p className="font-semibold text-[#0F1B2D]">{checkLabel(c.check_name)}</p>
                    <p className="text-[#4A5568]">
                      {c.requires_document
                        ? c.evidence_state === 'deleted'
                          ? 'Document deleted after submission'
                          : 'Document submitted'
                        : 'Reviewed by the trust team'}
                      {decided && c.result === 'passed' ? ` · Verified ${fmtDay(req.reviewed_at)}` : ''}
                    </p>
                  </div>
                </div>
                <span className={`font-semibold ${row.statusColor}`}>{row.status}</span>
              </div>
            );
          })}
        </div>
      ))}

      {v.options.map((opt) => {
        const renewal = v.items.some((i) => i.verification_type === opt.verification_type && i.status === 'verified');
        return (
          <div
            key={opt.verification_type}
            className="flex flex-col gap-2 rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-3 sm:flex-row sm:items-center sm:justify-between"
          >
            <div>
              <p className="font-semibold text-[#0F1B2D]">{typeLabel(opt.verification_type)} verification</p>
              <p className="text-[#4A5568]">
                {opt.can_submit
                  ? `Needs: ${opt.checks.filter((c) => c.requires_document).map((c) => checkLabel(c.check_name)).join(', ') || 'no documents'}.`
                  : opt.blocked_reason === 'VERIFIED'
                    ? `Verified. Renewal opens ${fmtDay(opt.renewal_opens_at)}.`
                    : BLOCKED_TEXT[opt.blocked_reason] || 'Not available right now.'}
              </p>
            </div>
            {opt.can_submit && (
              <EmployerBtn primary small onClick={() => onRequest(opt)}>
                <Upload size={14} className="mr-1 inline" />
                {renewal ? 'Renew verification' : 'Request verification'}
              </EmployerBtn>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** `documents.<i>.file_id` 422s land on the matching file input. */
function documentErrors(err, documents) {
  const out = {};
  for (const d of Array.isArray(err?.details) ? err.details : []) {
    const loc = (Array.isArray(d.loc) ? d.loc : []).filter((p) => p !== 'body');
    if (loc[0] === 'documents' && typeof loc[1] === 'number' && documents[loc[1]]) {
      out[documents[loc[1]].check_name] = d.msg || 'Invalid document.';
    } else if (loc[0] === 'documents') {
      out._documents = d.msg || 'Check the attached documents.';
    } else if (loc[0] === 'verification_type') {
      out._type = d.msg || 'Choose a verification type.';
    }
  }
  return out;
}

/** Same modal pattern as the page's appeal / report dialogs. */
export function RequestVerificationModal({ org, option, onClose, onSubmitted }) {
  const docChecks = option.checks.filter((c) => c.requires_document);
  const [files, setFiles] = useState({});
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [step, setStep] = useState('');

  const submit = async (e) => {
    e.preventDefault();
    const missing = {};
    for (const c of docChecks) if (!files[c.check_name]) missing[c.check_name] = 'Attach a file for this check.';
    setErrors(missing);
    setFormError('');
    if (Object.keys(missing).length) return;
    const documents = [];
    try {
      for (const c of docChecks) {
        const file = files[c.check_name];
        setStep(`Uploading ${checkLabel(c.check_name)}…`);
        const ext = file.name.split('.').pop()?.toLowerCase() || '';
        const kind = IMAGE_EXT.includes(ext) ? 'image' : 'document';
        try {
          const uploaded = await api.files.uploadOrganization(org.id, kind, file);
          documents.push({ check_name: c.check_name, file_id: uploaded.id });
        } catch (err) {
          setErrors({ [c.check_name]: err?.details?.[0]?.msg || err?.message || 'Upload failed.' });
          setStep('');
          return;
        }
      }
      setStep('Submitting request…');
      const created = await api.verifications.submitOrganization(org.id, {
        verification_type: option.verification_type,
        documents,
      });
      onSubmitted(created);
    } catch (err) {
      const fields = documentErrors(err, documents);
      setErrors(fields);
      if (!Object.keys(fields).some((k) => !k.startsWith('_'))) {
        setFormError(fields._documents || fields._type || err?.message || 'The request could not be submitted.');
      }
      setStep('');
    }
  };

  const busy = Boolean(step);
  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="verification-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div className="w-full max-w-lg rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-2xl">
        <div className="flex items-center justify-between pb-3 border-b border-[#E5E1D8]">
          <h3 id="verification-modal-title" className="text-base font-semibold text-[#0F1B2D]">
            Request {typeLabel(option.verification_type)} Verification
          </h3>
          <button
            type="button"
            onClick={busy ? undefined : onClose}
            className="text-[#4A5568] hover:text-[#0F1B2D]"
            aria-label="Close dialog"
          >
            <X size={18} />
          </button>
        </div>
        <form onSubmit={submit} className="mt-4 space-y-4">
          <p className="text-xs text-[#4A5568]">
            Documents for {org.name} are stored privately and reviewed by the Forma trust team. You will get an e-mail
            when the review is done.
          </p>
          {docChecks.map((c) => (
            <div key={c.check_name}>
              <label htmlFor={`doc-${c.check_name}`} className="block text-xs font-medium text-[#0F1B2D] mb-1">
                {checkLabel(c.check_name)}
              </label>
              <input
                id={`doc-${c.check_name}`}
                type="file"
                accept={ACCEPT}
                disabled={busy}
                onChange={(e) => setFiles({ ...files, [c.check_name]: e.target.files?.[0] || null })}
                aria-invalid={Boolean(errors[c.check_name])}
                className="block w-full text-xs text-[#4A5568] file:mr-3 file:rounded-lg file:border file:border-[#E5E1D8] file:bg-[#FAF8F4] file:px-3 file:py-1.5 file:text-xs"
              />
              <FieldError>{errors[c.check_name]}</FieldError>
            </div>
          ))}
          {option.checks.some((c) => !c.requires_document) && (
            <p className="text-[11px] text-[#A0A7B4]">
              Also checked by the team, no upload needed:{' '}
              {option.checks.filter((c) => !c.requires_document).map((c) => checkLabel(c.check_name)).join(', ')}.
            </p>
          )}
          {formError && <p role="alert" className="text-xs text-rose-700">{formError}</p>}
          {step && <p role="status" className="text-xs text-[#4A5568]">{step}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <EmployerBtn secondary small onClick={onClose} disabled={busy}>
              Cancel
            </EmployerBtn>
            <EmployerBtn type="submit" primary small disabled={busy}>
              Submit for Review
            </EmployerBtn>
          </div>
        </form>
      </div>
    </div>
  );
}
