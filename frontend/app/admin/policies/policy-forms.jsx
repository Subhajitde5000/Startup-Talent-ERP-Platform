'use client';

/**
 * Step 15g: manager-only edit forms of the policies console (policy, rule,
 * blocklist). Each form sends only what changed plus the audit `reason`,
 * and shows the server's 422 messages under the matching input.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { Btn, DetailDrawer } from '@/components/admin-ui';
import { ErrorBlock, FieldError, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { apiFieldErrors } from '../users/reason-dialog';
import { fmtDateTime } from '../users/format';
import { POLICY_ACTION_LABEL, policyActionLabel } from '../moderation/format';

export const SURFACE_LABEL = {
  job_posting: 'Job Postings',
  screening_question: 'Screening Questions',
  message: 'Messages',
  offer_letter: 'Offer Letters',
  assessment: 'Assessment Prompts',
  profile: 'Profiles',
  mentorship_session: 'Mentorship Sessions',
  applicant_note: 'Applicant Notes',
  data_room: 'Data Rooms',
  review: 'Reviews',
};
export const surfaceLabel = (s) => SURFACE_LABEL[s] || (s ? String(s).replace(/_/g, ' ') : 'All surfaces');

export const RULE_TYPE_LABEL = {
  keyword: 'Keyword Match',
  blocklist: 'Blocklist Match',
  regex: 'Pattern (not run yet)',
  classifier: 'Classifier (not run yet)',
  heuristic: 'Heuristic (not run yet)',
};
export const EXECUTABLE_TYPES = new Set(['keyword', 'blocklist']);
export const SEVERITIES = ['info', 'low', 'medium', 'high', 'critical'];
export const RULE_STATE_LABEL = { active: 'Live', paused: 'Paused', draft: 'Draft' };
export const POLICY_STATUS_LABEL = { active: 'Active', draft: 'Draft', retired: 'Retired' };

const inputClass = 'h-9 w-full rounded-lg border border-[#E5E1D8] bg-white px-2.5 text-xs text-[#0F1B2D] outline-none focus:border-[#B8955A]';
const areaClass = 'w-full rounded-lg border border-[#E5E1D8] bg-white p-2.5 text-xs text-[#0F1B2D] outline-none focus:border-[#B8955A]';
const labelClass = 'text-[#A0A7B4] block text-[11px] mb-1';

const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

function useSubmit(fields) {
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const run = async (fn) => {
    setErrors({});
    setFormError('');
    setSaving(true);
    try {
      await fn();
    } catch (err) {
      const found = apiFieldErrors(err);
      setErrors(found);
      const shown = Object.keys(found).some((k) => fields.includes(k.split('.')[0]));
      const bodyMsg = Array.isArray(err?.details)
        ? err.details.find((d) => Array.isArray(d.loc) && d.loc.every((x) => x === 'body'))?.msg
        : null;
      setFormError(shown ? '' : (bodyMsg && String(bodyMsg).replace(/^Value error, /, '')) || err?.message || 'Could not save.');
      setSaving(false);
    }
  };
  return { errors, formError, saving, run };
}

function CheckGroup({ legend, options, value, onChange, error }) {
  return (
    <fieldset>
      <legend className={labelClass}>{legend}</legend>
      <div className="flex flex-wrap gap-x-3 gap-y-1.5">
        {options.map(([key, text]) => (
          <label key={key} className="inline-flex items-center gap-1.5 text-[#0F1B2D]">
            <input
              type="checkbox"
              checked={value.includes(key)}
              onChange={(e) => onChange(e.target.checked ? [...value, key] : value.filter((v) => v !== key))}
            />
            {text}
          </label>
        ))}
      </div>
      <FieldError>{error}</FieldError>
    </fieldset>
  );
}

function ReasonField({ id, value, onChange, error }) {
  return (
    <div>
      <label htmlFor={id} className={labelClass}>Reason (recorded in the audit log)</label>
      <textarea
        id={id}
        rows={2}
        maxLength={500}
        className={areaClass}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Why this change? (3–500 characters)"
        aria-invalid={Boolean(error)}
      />
      <FieldError>{error}</FieldError>
    </div>
  );
}

function FormButtons({ saving, label, onClose, formError }) {
  return (
    <>
      {formError && <p role="alert" className="text-[11px] text-rose-700">{formError}</p>}
      <div className="flex gap-2 pt-2">
        <Btn type="submit" disabled={saving} className="flex-1 justify-center">{saving ? 'Saving…' : label}</Btn>
        <Btn secondary onClick={onClose} disabled={saving}>Cancel</Btn>
      </div>
    </>
  );
}

/* ---------------------------------------------------------------- policy */

const POLICY_FIELDS = ['title', 'version', 'category', 'effective_date', 'severity', 'status', 'summary', 'surfaces', 'actions', 'reason'];

/** Create (no `policy`) or edit a policy. Calls `onSaved(detail)`. */
export function PolicyFormDrawer({ policy, onClose, onSaved }) {
  const editing = Boolean(policy);
  const [form, setForm] = useState(() => ({
    title: policy?.title || '',
    version: policy?.version || '1.0',
    category: policy?.category || '',
    effective_date: policy?.effective_date || '',
    severity: policy?.severity || 'medium',
    status: policy?.status || 'draft',
    summary: policy?.summary || '',
    surfaces: policy?.surfaces || [],
    actions: policy?.actions || [],
  }));
  const [reason, setReason] = useState('');
  const { errors, formError, saving, run } = useSubmit(POLICY_FIELDS);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      const body = {
        ...form,
        effective_date: form.effective_date || null,
        summary: form.summary.trim() || null,
      };
      let saved;
      if (editing) {
        const changed = { reason };
        for (const [k, v] of Object.entries(body)) {
          const before = k === 'effective_date' || k === 'summary' ? policy[k] || null : policy[k];
          if (JSON.stringify(before) !== JSON.stringify(v)) changed[k] = v;
        }
        saved = await api.admin.policies.update(policy.id, changed);
      } else {
        saved = await api.admin.policies.create({ ...body, reason });
      }
      onSaved(saved);
    });
  };

  return (
    <DetailDrawer open onClose={saving ? () => {} : onClose} title={editing ? `Edit ${policy.title}` : 'Draft a new policy'}>
      <form onSubmit={submit} className="space-y-4 text-xs">
        <div>
          <label htmlFor="pol-title" className={labelClass}>Title</label>
          <input id="pol-title" className={inputClass} maxLength={200} value={form.title} onChange={(e) => set('title')(e.target.value)} aria-invalid={Boolean(errors.title)} />
          <FieldError>{errors.title}</FieldError>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="pol-category" className={labelClass}>Category</label>
            <input id="pol-category" className={inputClass} maxLength={60} value={form.category} onChange={(e) => set('category')(e.target.value)} placeholder="Fair Recruitment" aria-invalid={Boolean(errors.category)} />
            <FieldError>{errors.category}</FieldError>
          </div>
          <div>
            <label htmlFor="pol-version" className={labelClass}>Version</label>
            <input id="pol-version" className={inputClass} maxLength={20} value={form.version} onChange={(e) => set('version')(e.target.value)} aria-invalid={Boolean(errors.version)} />
            <FieldError>{errors.version}</FieldError>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div>
            <label htmlFor="pol-effective" className={labelClass}>Effective date</label>
            <input id="pol-effective" type="date" className={inputClass} value={form.effective_date} onChange={(e) => set('effective_date')(e.target.value)} aria-invalid={Boolean(errors.effective_date)} />
            <FieldError>{errors.effective_date}</FieldError>
          </div>
          <div>
            <label htmlFor="pol-severity" className={labelClass}>Severity</label>
            <select id="pol-severity" className={inputClass} value={form.severity} onChange={(e) => set('severity')(e.target.value)}>
              {SEVERITIES.map((s) => <option key={s} value={s}>{cap(s)}</option>)}
            </select>
            <FieldError>{errors.severity}</FieldError>
          </div>
          <div>
            <label htmlFor="pol-status" className={labelClass}>Status</label>
            <select id="pol-status" className={inputClass} value={form.status} onChange={(e) => set('status')(e.target.value)}>
              <option value="draft">Draft</option>
              <option value="active">Active</option>
              {editing && <option value="retired">Retired</option>}
            </select>
            <FieldError>{errors.status}</FieldError>
          </div>
        </div>
        <div>
          <label htmlFor="pol-summary" className={labelClass}>Summary</label>
          <textarea id="pol-summary" rows={4} maxLength={4000} className={areaClass} value={form.summary} onChange={(e) => set('summary')(e.target.value)} aria-invalid={Boolean(errors.summary)} />
          <FieldError>{errors.summary}</FieldError>
        </div>
        <CheckGroup legend="Surfaces it covers" options={Object.entries(SURFACE_LABEL)} value={form.surfaces} onChange={set('surfaces')} error={errors.surfaces} />
        <CheckGroup legend="Enforcement actions" options={Object.entries(POLICY_ACTION_LABEL)} value={form.actions} onChange={set('actions')} error={errors.actions} />
        <ReasonField id="pol-reason" value={reason} onChange={setReason} error={errors.reason} />
        <FormButtons saving={saving} label={editing ? 'Save Policy' : 'Create Policy'} onClose={onClose} formError={formError} />
      </form>
    </DetailDrawer>
  );
}

/* ------------------------------------------------------------------ rule */

const RULE_FIELDS = ['name', 'rule_type', 'surface', 'severity', 'action', 'state', 'pattern', 'blocklist_id', 'reason'];

/**
 * Create a rule (pick its policy) or edit `rule`. `policies` are the
 * non-retired policies; `blocklists` the dictionaries a blocklist rule uses.
 */
export function RuleFormDrawer({ rule, policies, blocklists, onClose, onSaved }) {
  const editing = Boolean(rule);
  const [policyId, setPolicyId] = useState(rule?.policy.id || policies[0]?.id || '');
  const [form, setForm] = useState(() => ({
    name: rule?.name || '',
    rule_type: rule?.rule_type || 'keyword',
    surface: rule?.surface || '',
    severity: rule?.severity || 'medium',
    action: rule?.action || 'flag',
    state: rule?.state || 'draft',
    pattern: rule?.pattern || '',
    blocklist_id: rule?.blocklist?.id || '',
  }));
  const [reason, setReason] = useState('');
  const { errors, formError, saving, run } = useSubmit([...RULE_FIELDS, 'policy']);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  const policy = policies.find((p) => p.id === policyId);
  const surfaces = policy?.surfaces?.length ? policy.surfaces : Object.keys(SURFACE_LABEL);
  const executable = EXECUTABLE_TYPES.has(form.rule_type);

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      const body = {
        name: form.name,
        surface: form.surface || null,
        severity: form.severity,
        action: form.action,
        state: executable ? form.state : 'draft',
        pattern: form.rule_type === 'blocklist' ? null : form.pattern.trim() || null,
        blocklist_id: form.rule_type === 'blocklist' ? form.blocklist_id || null : null,
      };
      let saved;
      if (editing) {
        const before = {
          name: rule.name,
          surface: rule.surface,
          severity: rule.severity,
          action: rule.action,
          state: rule.state,
          pattern: rule.pattern,
          blocklist_id: rule.blocklist?.id || null,
        };
        const changed = { reason };
        for (const [k, v] of Object.entries(body)) if (before[k] !== v) changed[k] = v;
        saved = await api.admin.policies.updateRule(rule.id, changed);
      } else {
        if (!policyId) throw Object.assign(new Error('Pick the policy this rule belongs to.'), { details: [] });
        saved = await api.admin.policies.createRule(policyId, { ...body, rule_type: form.rule_type, reason });
      }
      onSaved(saved);
    });
  };

  return (
    <DetailDrawer open onClose={saving ? () => {} : onClose} title={editing ? `Edit rule: ${rule.name}` : 'Add an automatic check'}>
      <form onSubmit={submit} className="space-y-4 text-xs">
        {!editing && (
          <div>
            <label htmlFor="rule-policy" className={labelClass}>Policy</label>
            <select id="rule-policy" className={inputClass} value={policyId} onChange={(e) => setPolicyId(e.target.value)}>
              {policies.map((p) => (
                <option key={p.id} value={p.id}>{p.title} · v{p.version}</option>
              ))}
            </select>
          </div>
        )}
        <div>
          <label htmlFor="rule-name" className={labelClass}>Name</label>
          <input id="rule-name" className={inputClass} maxLength={200} value={form.name} onChange={(e) => set('name')(e.target.value)} aria-invalid={Boolean(errors.name)} />
          <FieldError>{errors.name}</FieldError>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <div>
            <label htmlFor="rule-type" className={labelClass}>Type</label>
            <select id="rule-type" className={inputClass} value={form.rule_type} disabled={editing} onChange={(e) => set('rule_type')(e.target.value)}>
              {Object.entries(RULE_TYPE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <FieldError>{errors.rule_type}</FieldError>
          </div>
          <div>
            <label htmlFor="rule-surface" className={labelClass}>Surface</label>
            <select id="rule-surface" className={inputClass} value={form.surface} onChange={(e) => set('surface')(e.target.value)}>
              <option value="">All of the policy&apos;s surfaces</option>
              {surfaces.map((s) => <option key={s} value={s}>{surfaceLabel(s)}</option>)}
            </select>
            <FieldError>{errors.surface}</FieldError>
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <div>
            <label htmlFor="rule-severity" className={labelClass}>Severity</label>
            <select id="rule-severity" className={inputClass} value={form.severity} onChange={(e) => set('severity')(e.target.value)}>
              {SEVERITIES.map((s) => <option key={s} value={s}>{cap(s)}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="rule-action" className={labelClass}>Action</label>
            <select id="rule-action" className={inputClass} value={form.action} onChange={(e) => set('action')(e.target.value)}>
              {Object.keys(POLICY_ACTION_LABEL).map((a) => <option key={a} value={a}>{policyActionLabel(a)}</option>)}
            </select>
            <FieldError>{errors.action}</FieldError>
          </div>
          <div>
            <label htmlFor="rule-state" className={labelClass}>State</label>
            <select id="rule-state" className={inputClass} value={executable ? form.state : 'draft'} disabled={!executable} onChange={(e) => set('state')(e.target.value)}>
              {Object.entries(RULE_STATE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <FieldError>{errors.state}</FieldError>
          </div>
        </div>
        {!executable && (
          <p className="text-[11px] text-[#9A6210] bg-[#FDF3E0] rounded-lg p-2">
            Pattern, classifier and heuristic rules are recorded as descriptions only and stay in draft: the platform runs keyword and blocklist rules today.
          </p>
        )}
        {form.rule_type === 'blocklist' ? (
          <div>
            <label htmlFor="rule-blocklist" className={labelClass}>Blocklist</label>
            <select id="rule-blocklist" className={inputClass} value={form.blocklist_id} onChange={(e) => set('blocklist_id')(e.target.value)} aria-invalid={Boolean(errors.blocklist_id)}>
              <option value="">Pick a blocklist…</option>
              {blocklists.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.entry_count} entries)</option>)}
            </select>
            <FieldError>{errors.blocklist_id}</FieldError>
          </div>
        ) : (
          <div>
            <label htmlFor="rule-pattern" className={labelClass}>
              {form.rule_type === 'keyword' ? 'Phrases (one per line, whole-word, case-insensitive)' : 'Description'}
            </label>
            <textarea id="rule-pattern" rows={5} maxLength={4000} className={`${areaClass} font-mono`} value={form.pattern} onChange={(e) => set('pattern')(e.target.value)} aria-invalid={Boolean(errors.pattern)} />
            <FieldError>{errors.pattern}</FieldError>
          </div>
        )}
        <ReasonField id="rule-reason" value={reason} onChange={setReason} error={errors.reason} />
        <FormButtons saving={saving} label={editing ? 'Save Rule' : 'Add Rule'} onClose={onClose} formError={formError} />
      </form>
    </DetailDrawer>
  );
}

/* ------------------------------------------------------------- blocklist */

const BLOCKLIST_FIELDS = ['name', 'category', 'entries', 'reason'];

/**
 * View a blocklist's entries (support) or create / edit one (manager).
 * `blocklistId` null with `canManage` = create.
 */
export function BlocklistDrawer({ blocklistId, canManage, onClose, onSaved }) {
  const creating = !blocklistId;
  const [detail, setDetail] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [form, setForm] = useState({ name: '', category: '', entries: '' });
  const [reason, setReason] = useState('');
  const { errors, formError, saving, run } = useSubmit(BLOCKLIST_FIELDS);

  useEffect(() => {
    if (creating) return undefined;
    const controller = new AbortController();
    api.admin.policies
      .getBlocklist(blocklistId, controller.signal)
      .then((d) => {
        setDetail(d);
        setForm({ name: d.name, category: d.category, entries: d.entries.join('\n') });
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') setLoadError(err?.message || 'Could not load this blocklist.');
      });
    return () => controller.abort();
  }, [blocklistId, creating]);

  const entries = useMemo(
    () => form.entries.split('\n').map((s) => s.trim()).filter(Boolean),
    [form.entries],
  );

  const submit = (e) => {
    e.preventDefault();
    run(async () => {
      let saved;
      if (creating) {
        saved = await api.admin.policies.createBlocklist({ name: form.name, category: form.category, entries, reason });
      } else {
        const changed = { reason };
        if (form.name !== detail.name) changed.name = form.name;
        if (form.category !== detail.category) changed.category = form.category;
        if (JSON.stringify(entries) !== JSON.stringify(detail.entries)) changed.entries = entries;
        saved = await api.admin.policies.updateBlocklist(detail.id, changed);
      }
      onSaved(saved);
    });
  };

  const title = creating ? 'New blocklist' : detail ? detail.name : 'Blocklist';
  return (
    <DetailDrawer open onClose={saving ? () => {} : onClose} title={title}>
      {loadError ? (
        <ErrorBlock title="Could not load this blocklist" message={loadError} />
      ) : !creating && !detail ? (
        <LoadingBlock label="Loading the blocklist" rows={3} />
      ) : !canManage ? (
        <div className="space-y-3 text-xs">
          <div className="flex items-center justify-between text-[#4A5568]">
            <span>{detail.entry_count} entries · used by {detail.rule_count} rule{detail.rule_count === 1 ? '' : 's'}</span>
            <span>Updated {fmtDateTime(detail.updated_at)}</span>
          </div>
          <ul className="p-3 rounded-lg bg-[#FAF8F4] border border-[#E5E1D8] max-h-96 overflow-y-auto space-y-1 font-mono text-[11px] text-[#0F1B2D]">
            {detail.entries.length ? detail.entries.map((en) => <li key={en}>{en}</li>) : <li className="text-[#718096]">No entries.</li>}
          </ul>
          <p className="text-[11px] text-[#718096]">Editing blocklists needs manager level.</p>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-4 text-xs">
          {detail && (
            <p className="text-[#4A5568]">Used by {detail.rule_count} rule{detail.rule_count === 1 ? '' : 's'}. Changes apply to those rules at once.</p>
          )}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label htmlFor="blk-name" className={labelClass}>Name</label>
              <input id="blk-name" className={inputClass} maxLength={120} value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} aria-invalid={Boolean(errors.name)} />
              <FieldError>{errors.name}</FieldError>
            </div>
            <div>
              <label htmlFor="blk-category" className={labelClass}>Category</label>
              <input id="blk-category" className={inputClass} maxLength={60} value={form.category} onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))} placeholder="Scam Prevention" aria-invalid={Boolean(errors.category)} />
              <FieldError>{errors.category}</FieldError>
            </div>
          </div>
          <div>
            <label htmlFor="blk-entries" className={labelClass}>Entries (one per line, up to 1,000; each up to 120 characters)</label>
            <textarea id="blk-entries" rows={12} className={`${areaClass} font-mono`} value={form.entries} onChange={(e) => setForm((f) => ({ ...f, entries: e.target.value }))} aria-invalid={Boolean(errors.entries)} />
            <span className="text-[11px] text-[#718096]">{entries.length} entries</span>
            <FieldError>{errors.entries || Object.entries(errors).find(([k]) => k.startsWith('entries.'))?.[1]}</FieldError>
          </div>
          <ReasonField id="blk-reason" value={reason} onChange={setReason} error={errors.reason} />
          <FormButtons saving={saving} label={creating ? 'Create Blocklist' : 'Save Blocklist'} onClose={onClose} formError={formError} />
        </form>
      )}
    </DetailDrawer>
  );
}
