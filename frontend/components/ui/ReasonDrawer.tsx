'use client';

import React, { useEffect, useState } from 'react';
import { Banner } from './Banner';
import { Button } from './Button';
import { Drawer } from './Drawer';

export interface ReasonChoice {
  value: string;
  label: string;
}

export interface ReasonSubmitValues {
  reason: string;
  confirm_email: string;
  choice: string;
  applicant_message?: string;
}

export interface ReasonDrawerProps {
  open: boolean;
  title: string;
  description?: string;
  confirmLabel: string;
  destructive?: boolean;
  confirmEmail?: string;
  choices?: ReasonChoice[];
  initialChoice?: string;
  choiceLabel?: string;
  choiceField?: string;
  messageLabel?: string;
  messagePlaceholder?: string;
  messageField?: string;
  messageMaxLength?: number;
  messageRequired?: boolean;
  onSubmit: (values: ReasonSubmitValues) => Promise<void>;
  onClose: () => void;
}

function apiFieldErrors(err: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  const e = err as {
    message?: string;
    details?: Array<{ loc?: unknown[]; msg?: string }> | { field?: string };
  };
  if (e && Array.isArray(e.details)) {
    for (const d of e.details) {
      const loc = (Array.isArray(d.loc) ? d.loc : []).filter(
        (p) => p !== 'body' && p !== 'query',
      );
      const key = loc.join('.');
      if (key && !out[key]) out[key] = d.msg || 'Invalid value.';
    }
  } else if (e?.details && !Array.isArray(e.details) && typeof e.details.field === 'string') {
    out[e.details.field] = e.message || 'Invalid value.';
  }
  return out;
}

export function ReasonDrawer({
  open,
  title,
  description,
  confirmLabel,
  destructive = false,
  confirmEmail,
  choices,
  initialChoice,
  choiceLabel = 'New state',
  choiceField,
  messageLabel,
  messagePlaceholder,
  messageField = 'applicant_message',
  messageMaxLength = 1000,
  messageRequired = false,
  onSubmit,
  onClose,
}: ReasonDrawerProps) {
  const [reason, setReason] = useState('');
  const [email, setEmail] = useState('');
  const [message, setMessage] = useState('');
  const [choice, setChoice] = useState(initialChoice ?? choices?.[0]?.value ?? '');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setReason('');
      setEmail('');
      setMessage('');
      setChoice(initialChoice ?? choices?.[0]?.value ?? '');
      setErrors({});
      setFormError('');
      setSaving(false);
    }
  }, [open, initialChoice, choices]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setErrors({});
    setFormError('');
    try {
      await onSubmit({
        reason,
        confirm_email: email,
        choice,
        applicant_message: message.trim() || undefined,
      });
    } catch (err: unknown) {
      const fields = apiFieldErrors(err);
      setErrors(fields);
      const known = ['reason', 'confirm_email', 'state', 'verified', messageField, choiceField].filter(
        Boolean,
      ) as string[];
      if (!known.some((k) => fields[k])) {
        const msg = (err as { message?: string })?.message;
        setFormError(msg || 'The action could not be completed.');
      }
      setSaving(false);
    }
  };

  const choiceError = errors.state || errors.verified || (choiceField ? errors[choiceField] : '');

  return (
    <Drawer
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen && !saving) onClose();
      }}
      title={title}
      description={description}
    >
      <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {choices && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label htmlFor="fm-reason-choice" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
              {choiceLabel}
            </label>
            <select
              id="fm-reason-choice"
              value={choice}
              onChange={(e) => setChoice(e.target.value)}
              className="fm-input"
              style={{ minHeight: 44 }}
            >
              {choices.map((c) => (
                <option key={c.value} value={c.value}>
                  {c.label}
                </option>
              ))}
            </select>
            {choiceError && (
              <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                {choiceError}
              </span>
            )}
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <label htmlFor="fm-reason-text" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
            Reason (recorded in the audit log)
          </label>
          <textarea
            id="fm-reason-text"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            rows={4}
            maxLength={500}
            placeholder="Why is this needed? (3–500 characters)"
            aria-invalid={Boolean(errors.reason)}
            className="fm-input"
            style={{ minHeight: 100, padding: '10px 12px', resize: 'vertical' }}
          />
          {errors.reason && (
            <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
              {errors.reason}
            </span>
          )}
        </div>

        {messageLabel && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label htmlFor="fm-reason-message" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
              {messageLabel}
            </label>
            <textarea
              id="fm-reason-message"
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              rows={3}
              maxLength={messageMaxLength}
              required={messageRequired}
              placeholder={messagePlaceholder}
              aria-invalid={Boolean(errors[messageField])}
              className="fm-input"
              style={{ minHeight: 84, padding: '10px 12px', resize: 'vertical' }}
            />
            {errors[messageField] && (
              <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                {errors[messageField]}
              </span>
            )}
          </div>
        )}

        {confirmEmail && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <label htmlFor="fm-reason-email" style={{ fontSize: 12, fontWeight: 600, color: 'var(--fm-muted)' }}>
              Type <strong style={{ color: 'var(--fm-ink)' }}>{confirmEmail}</strong> to confirm
            </label>
            <input
              id="fm-reason-email"
              type="text"
              autoComplete="off"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              aria-invalid={Boolean(errors.confirm_email)}
              className="fm-input"
              style={{ minHeight: 44 }}
            />
            {errors.confirm_email && (
              <span role="alert" style={{ fontSize: 12, color: 'var(--fm-amber-ink)' }}>
                {errors.confirm_email}
              </span>
            )}
          </div>
        )}

        {formError && <Banner>{formError}</Banner>}

        <div style={{ display: 'flex', gap: 10, paddingTop: 8 }}>
          <Button
            type="submit"
            variant={destructive ? 'dark' : 'primary'}
            loading={saving}
            style={{ flex: 1 }}
          >
            {saving ? 'Saving…' : confirmLabel}
          </Button>
          <Button variant="ghost" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
        </div>
      </form>
    </Drawer>
  );
}
