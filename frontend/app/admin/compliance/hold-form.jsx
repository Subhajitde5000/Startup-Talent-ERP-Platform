'use client';
/**
 * Step 15k: "Place new legal hold" (manager and above, POST
 * /admin/compliance/legal-holds). A hold is a record only: nothing deletes
 * data automatically yet, so it blocks nothing. The target must exist for
 * its type (422 on `target_id`) and is left out for "other". Server
 * validation errors land on the matching field.
 */
import React, { useState } from 'react';
import { Btn, DetailDrawer } from '@/components/admin-ui';
import { FieldError } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { apiFieldErrors } from '../users/reason-dialog';

const TARGET_TYPES = [
  { value: 'user', label: 'User account' },
  { value: 'organization', label: 'Organization' },
  { value: 'support_ticket', label: 'Support ticket' },
  { value: 'moderation_case', label: 'Moderation case' },
  { value: 'data_request', label: 'Data request' },
  { value: 'other', label: 'Other (no linked record)' },
];

const REQUESTERS = [
  { value: 'legal', label: 'Legal' },
  { value: 'compliance', label: 'Compliance' },
  { value: 'regulator', label: 'Regulator' },
  { value: 'law_enforcement', label: 'Law enforcement' },
  { value: 'court', label: 'Court' },
];

const FIELDS = ['scope', 'target_type', 'target_id', 'hold_reason', 'requested_by', 'reason'];
const input = 'h-9 w-full rounded-lg border border-[#E5E1D8] bg-white px-2.5 text-xs text-[#0F1B2D] outline-none';
const area = 'w-full rounded-lg border border-[#E5E1D8] bg-white p-2.5 text-xs text-[#0F1B2D] outline-none';
const labelCls = 'text-[#A0A7B4] block text-[11px] mb-1';

export default function HoldForm({ onClose, onPlaced }) {
  const [form, setForm] = useState({
    scope: '',
    target_type: 'user',
    target_id: '',
    hold_reason: '',
    requested_by: 'legal',
    reason: '',
  });
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const linked = form.target_type !== 'other';

  const submit = async (e) => {
    e.preventDefault();
    setSaving(true);
    setErrors({});
    setFormError('');
    try {
      const hold = await api.admin.compliance.placeHold({
        scope: form.scope,
        target_type: form.target_type,
        target_id: linked ? form.target_id.trim() || null : null,
        hold_reason: form.hold_reason,
        requested_by: form.requested_by,
        reason: form.reason,
      });
      onPlaced(hold);
    } catch (err) {
      const fields = apiFieldErrors(err);
      setErrors(fields);
      if (!FIELDS.some((k) => fields[k])) setFormError(err?.message || 'The hold could not be placed.');
      setSaving(false);
    }
  };

  return (
    <DetailDrawer open onClose={saving ? () => {} : onClose} title="Place a legal hold">
      <form onSubmit={submit} className="space-y-4 text-xs">
        <p className="text-[#4A5568] leading-relaxed">
          The hold is recorded and audited. Automatic deletion does not exist yet, so it does not block anything.
        </p>
        <div>
          <label htmlFor="hold-scope" className={labelCls}>Scope (what is held)</label>
          <input id="hold-scope" value={form.scope} onChange={set('scope')} maxLength={200} className={input} aria-invalid={Boolean(errors.scope)} />
          <FieldError>{errors.scope}</FieldError>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label htmlFor="hold-target-type" className={labelCls}>Linked record</label>
            <select id="hold-target-type" value={form.target_type} onChange={set('target_type')} className={input}>
              {TARGET_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
            </select>
            <FieldError>{errors.target_type}</FieldError>
          </div>
          <div>
            <label htmlFor="hold-requested-by" className={labelCls}>Requested by</label>
            <select id="hold-requested-by" value={form.requested_by} onChange={set('requested_by')} className={input}>
              {REQUESTERS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
            </select>
            <FieldError>{errors.requested_by}</FieldError>
          </div>
        </div>
        {linked && (
          <div>
            <label htmlFor="hold-target-id" className={labelCls}>Record id</label>
            <input
              id="hold-target-id"
              value={form.target_id}
              onChange={set('target_id')}
              placeholder="The record's id (UUID)"
              autoComplete="off"
              className={`${input} font-mono`}
              aria-invalid={Boolean(errors.target_id)}
            />
            <FieldError>{errors.target_id}</FieldError>
          </div>
        )}
        <div>
          <label htmlFor="hold-reason-text" className={labelCls}>Why the data must be preserved</label>
          <textarea id="hold-reason-text" value={form.hold_reason} onChange={set('hold_reason')} rows={3} maxLength={1000} className={area} aria-invalid={Boolean(errors.hold_reason)} />
          <FieldError>{errors.hold_reason}</FieldError>
        </div>
        <div>
          <label htmlFor="hold-audit-reason" className={labelCls}>Reason (recorded in the audit log)</label>
          <textarea
            id="hold-audit-reason"
            value={form.reason}
            onChange={set('reason')}
            rows={2}
            maxLength={500}
            placeholder="3–500 characters"
            className={area}
            aria-invalid={Boolean(errors.reason)}
          />
          <FieldError>{errors.reason}</FieldError>
        </div>
        {formError && <p role="alert" className="text-[11px] text-rose-700">{formError}</p>}
        <div className="flex gap-2 pt-2">
          <Btn type="submit" disabled={saving} className="flex-1">{saving ? 'Saving…' : 'Place hold'}</Btn>
          <Btn secondary onClick={onClose} disabled={saving}>Cancel</Btn>
        </div>
      </form>
    </DetailDrawer>
  );
}
