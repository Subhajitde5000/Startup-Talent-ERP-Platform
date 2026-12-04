'use client';
/**
 * Step 15c: the confirmation drawer every user / organization write goes
 * through. The API requires a `reason` (3–500 characters) on each action and
 * records it in the audit log; deleting an account also needs the account's
 * email typed back (`confirm_email`). Server validation errors land on the
 * matching field; anything else (409 SELF_ACTION, ADMIN_ACCOUNT,
 * INVALID_STATE, 403, 429) is shown as the server's own message.
 */
import React, { useEffect, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Btn, DetailDrawer, onToast } from '@/components/admin-ui';
import { FieldError } from '@/components/async-state';

/**
 * admin-ui's toast() only notifies listeners; this shows them (same style as
 * /admin/audit and /admin/profile) so every action gets visible feedback.
 */
export function ActionToast() {
  const [message, setMessage] = useState('');
  useEffect(() => {
    let timer;
    const off = onToast((msg) => {
      setMessage(msg);
      clearTimeout(timer);
      timer = setTimeout(() => setMessage(''), 4000);
    });
    return () => {
      off();
      clearTimeout(timer);
    };
  }, []);
  if (!message) return null;
  return (
    <div role="status" className="fixed bottom-6 right-6 z-50 flex items-center gap-2 rounded-lg bg-[#0F1B2D] px-4 py-3 text-xs font-semibold text-white shadow-xl">
      <CheckCircle2 size={16} className="text-[#B8955A]" />
      <span>{message}</span>
    </div>
  );
}

/** 422s: Pydantic `loc` after "body"/"query" joined with dots, or `details.field`. */
export function apiFieldErrors(err) {
  const out = {};
  if (err && Array.isArray(err.details)) {
    for (const d of err.details) {
      const loc = (Array.isArray(d.loc) ? d.loc : []).filter((p) => p !== 'body' && p !== 'query');
      const key = loc.join('.');
      if (key && !out[key]) out[key] = d.msg || 'Invalid value.';
    }
  } else if (err?.details && typeof err.details.field === 'string') {
    out[err.details.field] = err.message;
  }
  return out;
}

/**
 * `onSubmit({ reason, confirm_email, choice, applicant_message })` must
 * return a promise; the drawer closes itself only through `onClose` after
 * the caller is done. `choices` (optional) renders a select above the
 * reason, e.g. the target verification state. `messageLabel` (optional,
 * Step 15d) adds a second text box for a message the affected user sees.
 * Step 15f/15g: `choiceField` / `messageField` name the API fields the
 * select and the second box are sent as (e.g. `outcome`, `decision_note`),
 * so a 422 on them lands under the right input; `choiceLabel`,
 * `messageMaxLength` and `messageRequired` adjust the controls.
 */
export default function ReasonDialog({
  title,
  description,
  confirmLabel,
  destructive = false,
  confirmEmail,
  choices,
  initialChoice,
  messageLabel,
  messagePlaceholder,
  choiceLabel = 'New state',
  choiceField,
  messageField = 'applicant_message',
  messageMaxLength = 1000,
  messageRequired = false,
  onSubmit,
  onClose,
}) {
  const [reason, setReason] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [choice, setChoice] = useState(initialChoice ?? choices?.[0]?.value ?? '');
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setErrors({});
    setFormError('');
    try {
      await onSubmit({ reason, confirm_email: email, choice, applicant_message: message.trim() || undefined });
    } catch (err) {
      const fields = apiFieldErrors(err);
      setErrors(fields);
      const known = ['reason', 'confirm_email', 'state', 'verified', messageField, choiceField].filter(Boolean);
      if (!known.some((k) => fields[k])) {
        setFormError(err?.message || 'The action could not be completed.');
      }
      setSaving(false);
    }
  };

  return (
    <DetailDrawer open onClose={saving ? () => {} : onClose} title={title}>
      <form onSubmit={submit} className="space-y-4 text-xs">
        {description && <p className="text-[#4A5568] leading-relaxed">{description}</p>}

        {choices && (
          <div>
            <label htmlFor="reason-dialog-choice" className="text-[#A0A7B4] block text-[11px] mb-1">
              {choiceLabel}
            </label>
            <select
              id="reason-dialog-choice"
              value={choice}
              onChange={(e) => setChoice(e.target.value)}
              className="h-9 w-full rounded-lg border border-[#E5E1D8] bg-white px-2.5 text-xs text-[#0F1B2D] outline-none"
            >
              {choices.map((c) => (
                <option key={c.value} value={c.value}>{c.label}</option>
              ))}
            </select>
            <FieldError>{errors.state || errors.verified || (choiceField && errors[choiceField])}</FieldError>
          </div>
        )}

        <div>
          <label htmlFor="reason-dialog-reason" className="text-[#A0A7B4] block text-[11px] mb-1">
            Reason (recorded in the audit log)
          </label>
          <textarea
            id="reason-dialog-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={4}
            maxLength={500}
            placeholder="Why is this needed? (3–500 characters)"
            aria-invalid={Boolean(errors.reason)}
            className="w-full rounded-lg border border-[#E5E1D8] bg-white p-2.5 text-xs text-[#0F1B2D] outline-none"
          />
          <FieldError>{errors.reason}</FieldError>
        </div>

        {messageLabel && (
          <div>
            <label htmlFor="reason-dialog-message" className="text-[#A0A7B4] block text-[11px] mb-1">
              {messageLabel}
            </label>
            <textarea
              id="reason-dialog-message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              rows={3}
              maxLength={messageMaxLength}
              required={messageRequired}
              placeholder={messagePlaceholder}
              aria-invalid={Boolean(errors[messageField])}
              className="w-full rounded-lg border border-[#E5E1D8] bg-white p-2.5 text-xs text-[#0F1B2D] outline-none"
            />
            <FieldError>{errors[messageField]}</FieldError>
          </div>
        )}

        {confirmEmail && (
          <div>
            <label htmlFor="reason-dialog-email" className="text-[#A0A7B4] block text-[11px] mb-1">
              Type <span className="font-mono text-[#0F1B2D]">{confirmEmail}</span> to confirm
            </label>
            <input
              id="reason-dialog-email"
              type="text"
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={Boolean(errors.confirm_email)}
              className="h-9 w-full rounded-lg border border-[#E5E1D8] bg-white px-2.5 text-xs text-[#0F1B2D] outline-none"
            />
            <FieldError>{errors.confirm_email}</FieldError>
          </div>
        )}

        {formError && <p role="alert" className="text-[11px] text-rose-700">{formError}</p>}

        <div className="flex gap-2 pt-2">
          <Btn type="submit" destructive={destructive} disabled={saving} className="flex-1">
            {saving ? 'Saving…' : confirmLabel}
          </Btn>
          <Btn secondary onClick={onClose} disabled={saving}>Cancel</Btn>
        </div>
      </form>
    </DetailDrawer>
  );
}
