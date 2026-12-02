'use client';

/**
 * Step 15f: moderation decisions about the selected organization and its
 * job listings, and appeals of them (GET /moderation/decisions,
 * POST /appeals). Organization owners and admins see and appeal them;
 * members and viewers get a 403 from the API, shown as a plain notice.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { ShieldAlert, X } from 'lucide-react';
import { EmployerBtn } from '@/components';
import { EmptyBlock, ErrorBlock, FieldError, LoadingBlock, fieldErrorsFrom } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { fmtDay } from './verification';

const APPEAL_MIN = 20;
const APPEAL_MAX = 4000;
const MANAGER_ROLES = new Set(['owner', 'admin']);

const ACTION_TEXT = {
  warned: 'Warning issued',
  removed: 'Listing removed',
  suspended: 'Organization suspended',
  dismissed: 'Report dismissed',
};
const SUBJECT_TEXT = { job: 'Job', organization: 'Organization', user: 'Account', review: 'Review' };
const CATEGORY_TEXT = {
  spam: 'Spam',
  scam: 'Scam',
  impersonation: 'Impersonation',
  harassment: 'Harassment',
  inappropriate: 'Inappropriate content',
  misleading: 'Misleading information',
  discrimination: 'Discrimination',
  no_show: 'No-show',
  confidentiality_breach: 'Confidentiality breach',
  privacy: 'Privacy',
  other: 'Other',
};

/** "Under review" / "Overturned" / … for an appeal the organization filed. */
export function appealStatusText(appeal) {
  if (!appeal) return null;
  if (appeal.status === 'resolved') return appeal.outcome === 'overturned' ? 'Appeal accepted, decision reversed' : 'Appeal rejected, decision stands';
  return appeal.status === 'in_review' ? 'Appeal in review' : 'Appeal submitted';
}

/**
 * Decisions for `org` (null while verification loads). `allowed` is false
 * for members and viewers; `page.active_disputes` feeds the Overview card.
 */
export function useModerationDecisions(org) {
  const allowed = Boolean(org && MANAGER_ROLES.has(org.my_role));
  const [state, setState] = useState({ loading: false, error: '', page: null });
  const [reloadKey, setReloadKey] = useState(0);
  const reload = useCallback(() => setReloadKey((k) => k + 1), []);
  const orgId = org?.id || null;

  useEffect(() => {
    if (!orgId || !allowed) {
      setState({ loading: false, error: '', page: null });
      return undefined;
    }
    const controller = new AbortController();
    setState((s) => ({ ...s, loading: true, error: '' }));
    api.moderationDecisions
      .list({ organization_id: orgId, limit: 50 }, controller.signal)
      .then((page) => {
        if (!controller.signal.aborted) setState({ loading: false, error: '', page });
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          setState({ loading: false, error: err?.message || 'Could not load moderation decisions.', page: null });
        }
      });
    return () => controller.abort();
  }, [orgId, allowed, reloadKey]);

  return { ...state, allowed, items: state.page?.items || [], activeDisputes: state.page?.active_disputes ?? null, reload };
}

/** The "Reports and flags" tab body. */
export function DecisionsList({ org, orgLoading, decisions, onAppeal }) {
  if (orgLoading || (decisions.loading && !decisions.page)) return <LoadingBlock label="Loading moderation decisions" rows={2} />;
  if (!org) {
    return <EmptyBlock title="No organization yet" hint="Moderation decisions appear here once you run an active employer or startup organization." />;
  }
  if (!decisions.allowed) {
    return <EmptyBlock title="Only owners and admins can see moderation decisions" hint={`Ask an owner or admin of ${org.name} for details.`} />;
  }
  if (decisions.error) return <ErrorBlock title="Could not load moderation decisions" message={decisions.error} onRetry={decisions.reload} />;
  if (decisions.items.length === 0) {
    return <EmptyBlock title="No moderation decisions" hint={`Nothing about ${org.name} or its listings has been actioned by the trust team.`} />;
  }
  const now = Date.now();
  return (
    <div className="space-y-3">
      {decisions.items.map((d) => {
        const windowOpen = d.appealable && new Date(d.appeal_deadline).getTime() > now;
        const status = appealStatusText(d.appeal);
        return (
          <div key={d.case_id} className="rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldAlert size={16} className="text-amber-600" />
                <span className="font-semibold text-[#0F1B2D]">
                  {ACTION_TEXT[d.action] || d.action}: {SUBJECT_TEXT[d.subject.type] || d.subject.type} {d.subject.label ? `“${d.subject.label}”` : ''}
                </span>
              </div>
              <span className="text-[#4A5568] font-medium">Decided {fmtDay(d.resolved_at)}</span>
            </div>
            {d.categories.length > 0 && (
              <p className="text-[#4A5568]">Reported for: {d.categories.map((c) => CATEGORY_TEXT[c] || c).join(', ')}</p>
            )}
            {d.appeal ? (
              <div className="rounded-lg border border-[#E5E1D8] bg-white p-3 space-y-1">
                <p className={`font-medium ${d.appeal.outcome === 'overturned' ? 'text-emerald-700' : d.appeal.outcome === 'upheld' ? 'text-rose-700' : 'text-[#806236]'}`}>
                  {status}
                  {d.appeal.decided_at ? ` on ${fmtDay(d.appeal.decided_at)}` : ` (filed ${fmtDay(d.appeal.created_at)})`}
                </p>
                {d.appeal.decision_note && <p className="text-[#4A5568] whitespace-pre-line">{d.appeal.decision_note}</p>}
              </div>
            ) : windowOpen ? (
              <div className="flex flex-wrap items-center gap-3">
                <EmployerBtn variant="secondary" size="sm" onClick={() => onAppeal(d)}>
                  File Clarification / Appeal
                </EmployerBtn>
                <span className="text-[#4A5568]">You can appeal until {fmtDay(d.appeal_deadline)}.</span>
              </div>
            ) : (
              <p className="text-[#4A5568]">
                {d.appealable ? `The appeal window closed on ${fmtDay(d.appeal_deadline)}.` : 'This decision cannot be appealed.'}
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** The appeal dialog (same markup as before); `decision` is a MyDecision. */
export function AppealModal({ decision, onClose, onSubmitted }) {
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const length = reason.trim().length;

  const submit = async (e) => {
    e.preventDefault();
    setErrors({});
    setFormError('');
    if (length < APPEAL_MIN) {
      setErrors({ reason: `Please explain in at least ${APPEAL_MIN} characters.` });
      return;
    }
    setSaving(true);
    try {
      const appeal = await api.appeals.create({ case_id: decision.case_id, reason: reason.trim() });
      onSubmitted(appeal);
    } catch (err) {
      const found = fieldErrorsFrom(err);
      setErrors(found);
      setFormError(found.reason ? '' : err?.message || 'The appeal could not be sent.');
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="appeal-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
    >
      <div className="w-full max-w-lg rounded-2xl border border-[#E5E1D8] bg-white p-6 shadow-2xl">
        <div className="flex items-center justify-between pb-3 border-b border-[#E5E1D8]">
          <h3 id="appeal-modal-title" className="text-base font-semibold text-[#0F1B2D]">
            Submit Compliance Appeal
          </h3>
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="text-[#4A5568] hover:text-[#0F1B2D]"
            aria-label="Close dialog"
          >
            <X size={18} />
          </button>
        </div>
        <form onSubmit={submit} className="mt-4 space-y-4">
          <p className="text-xs text-[#4A5568]">
            {ACTION_TEXT[decision.action] || decision.action}: {decision.subject.label || SUBJECT_TEXT[decision.subject.type]}. Explain why the decision was wrong; a different trust team member reviews it. Each decision can be appealed once.
          </p>
          <div>
            <label htmlFor="appeal-text" className="block text-xs font-medium text-[#0F1B2D] mb-1">
              Appeal Explanation & Context
            </label>
            <textarea
              id="appeal-text"
              rows={4}
              required
              maxLength={APPEAL_MAX}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Explain what was misunderstood and what has changed since…"
              aria-invalid={Boolean(errors.reason)}
              aria-describedby="appeal-text-count"
              className="w-full rounded-lg border border-[#E5E1D8] p-2.5 text-xs text-[#0F1B2D] focus:border-[#B8955A] focus:outline-none"
            />
            <span id="appeal-text-count" className="text-[11px] text-[#4A5568]">
              {length} / {APPEAL_MAX} characters (at least {APPEAL_MIN})
            </span>
            <FieldError>{errors.reason}</FieldError>
          </div>
          {formError && <p role="alert" className="text-xs text-rose-700">{formError}</p>}
          <div className="flex justify-end gap-2 pt-2">
            <EmployerBtn variant="secondary" size="sm" onClick={onClose} disabled={saving}>
              Cancel
            </EmployerBtn>
            <EmployerBtn type="submit" variant="primary" size="sm" disabled={saving}>
              {saving ? 'Submitting…' : 'Submit Appeal'}
            </EmployerBtn>
          </div>
        </form>
      </div>
    </div>
  );
}
