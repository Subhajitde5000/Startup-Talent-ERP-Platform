'use client';

/**
 * /admin/matching (Step 15n): matching rules from /admin/matching/rules and
 * the latest fairness measurements from /admin/matching/fairness-metrics.
 * Analysts and above read; managers calibrate weights (POST
 * /rules/calibrate, all or nothing, with a reason). This is a registry only:
 * no ranking code reads these weights yet, so the page says so. Match
 * latency is not measured, and the old sandbox / simulation / guardrail
 * controls had nothing behind them and are gone.
 */
import React, { useState, useMemo, useCallback, useEffect } from 'react';
import {
  Sliders,
  CheckCircle2,
  AlertTriangle,
  ShieldCheck,
  Target,
  RotateCcw,
  Save,
  SlidersHorizontal,
  History,
  ChevronRight,
} from 'lucide-react';
import { AdminShell } from '@/components';
import RoleGuard from '@/components/role-guard';
import { EmptyBlock, ErrorBlock, FieldError, LoadingBlock } from '@/components/async-state';
import { api } from '@/lib/api/client';
import { useAdminAuth } from '@/lib/auth-context';
import { Card, Btn, ResponsiveTable, DetailDrawer, MetricCard, toast } from '@/components/admin-ui';
import { ActionToast, apiFieldErrors } from '../users/reason-dialog';
import { fmtDateTime, label } from '../users/format';

const SURFACES = {
  investor_discover: 'Investor Dealflow Discover',
  job_recommendations: 'Candidate Job Recommendations',
  mentor_matching: 'Startup Mentor Requests',
  job_search: 'Public Job Search',
};
const RULE_STATUS = { active: 'Live', paused: 'Paused', draft: 'Draft' };
const surfaceLabel = (s) => SURFACES[s] ?? (s ? label(s) : 'All surfaces');
const weightText = (r) => (r.kind === 'cap' ? `Cap ${Number(r.weight)}% Max` : `${Number(r.weight)}%`);

function metricValue(m) {
  if (m.value === null || m.value === undefined) return null;
  const n = Number(m.value);
  const shown = Number.isFinite(n) ? n.toLocaleString('en-IN', { maximumFractionDigits: 2 }) : m.value;
  return m.unit === 'percent' ? `${shown}%` : shown;
}

const METRIC_TONE = {
  ok: { icon: CheckCircle2, cls: 'text-[#2E7D5B]', text: 'OK' },
  watch: { icon: AlertTriangle, cls: 'text-[#B7791F]', text: 'Watch' },
  breach: { icon: AlertTriangle, cls: 'text-[#B42318]', text: 'Breach' },
};

export default function AdminMatchingPage() {
  return (
    <RoleGuard adminLevel="analyst">
      <MatchingConsole />
    </RoleGuard>
  );
}

function useLoad(load, reload) {
  const [state, setState] = useState({ data: null, error: '' });
  useEffect(() => {
    const controller = new AbortController();
    load(controller.signal)
      .then((data) => setState({ data, error: '' }))
      .catch((err) => {
        if (err?.name !== 'AbortError') setState({ data: null, error: err?.message || 'Could not load this section.' });
      });
    return () => controller.abort();
  }, [load, reload]);
  return state;
}

const loadRules = (signal) => api.admin.matching.listRules({ limit: 100 }, signal);
const loadMetrics = (signal) => api.admin.matching.listMetrics({ limit: 1 }, signal);

function MatchingConsole() {
  const { hasPermission } = useAdminAuth();
  const canManage = hasPermission('matching.manage');
  const [reload, setReload] = useState(0);
  const rules = useLoad(loadRules, reload);
  const metrics = useLoad(loadMetrics, reload);
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedRule, setSelectedRule] = useState(null);
  const [ruleDetail, setRuleDetail] = useState({ rule: null, error: '' });
  const [isCalibrating, setIsCalibrating] = useState(false);

  const refresh = useCallback(() => setReload((k) => k + 1), []);
  const items = useMemo(() => rules.data?.items ?? [], [rules.data]);
  const counts = rules.data?.counts;
  const latest = useMemo(() => metrics.data?.latest ?? [], [metrics.data]);

  useEffect(() => {
    if (!selectedRule) return undefined;
    const controller = new AbortController();
    setRuleDetail({ rule: null, error: '' });
    api.admin.matching
      .getRule(selectedRule.id, controller.signal)
      .then((rule) => setRuleDetail({ rule, error: '' }))
      .catch((err) => {
        if (err?.name !== 'AbortError') setRuleDetail({ rule: null, error: err?.message || 'Could not load the history.' });
      });
    return () => controller.abort();
  }, [selectedRule]);

  const lastChange = useMemo(() => {
    if (!items.length) return null;
    return items.reduce((a, b) => (new Date(b.updated_at) > new Date(a.updated_at) ? b : a));
  }, [items]);

  const filteredRules = useMemo(() => {
    if (!searchQuery.trim()) return items;
    const q = searchQuery.toLowerCase();
    return items.filter(
      (r) => r.name.toLowerCase().includes(q) || r.key.toLowerCase().includes(q) || surfaceLabel(r.surface).toLowerCase().includes(q),
    );
  }, [items, searchQuery]);

  const okCount = latest.filter((m) => m.status === 'ok').length;

  return (
    <AdminShell active="Matching & Search" onRefresh={refresh}>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6 border-b border-[#E5E1D8] pb-5">
        <div>
          <div className="flex items-center gap-2 mb-1">
            <span className="px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider bg-[#F3EBDD] text-[#8C6B32]">
              Rules Registry
            </span>
            <span className="text-xs text-[#A0A7B4]">•</span>
            <span className="text-xs text-[#4A5568]">Recorded weights; ranking does not read them yet</span>
          </div>
          <h1 className="text-xl sm:text-2xl font-serif font-bold text-[#0F1B2D]">
            Matching, Ranking & Search Algorithms
          </h1>
          <p className="text-xs text-[#4A5568] mt-1 max-w-2xl">
            Configuration of candidate-job fit, mentor discovery, investor dealflow prioritization, and fairness guardrails.
          </p>
        </div>

        {canManage && (
          <div className="flex items-center gap-2">
            <Btn icon={Sliders} onClick={() => setIsCalibrating(true)} disabled={!items.length} title="Open the weight calibration drawer">
              Calibrate Weights
            </Btn>
          </div>
        )}
      </div>

      {/* KPI & Calibration Status Bar */}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 mb-6">
        <MetricCard
          label="Active Ranking Engines"
          value={counts ? String(counts.active) : '…'}
          sub={counts ? `${counts.paused} paused · ${counts.draft} draft` : 'Loading'}
          status="live"
        />
        <MetricCard
          label="Fairness Compliance"
          value={metrics.data ? (latest.length ? `${okCount} of ${latest.length}` : '—') : '…'}
          sub={latest.length ? 'Metrics OK at their latest measurement' : 'No measurements recorded'}
          status="verified"
        />
        <MetricCard label="Average Match Latency" value="—" sub="Not measured" status="standard" />
        <MetricCard
          label="Last Rule Change"
          value={lastChange ? fmtDateTime(lastChange.updated_at).split(',')[0] : '—'}
          sub={lastChange ? `${lastChange.name}${lastChange.updated_by ? ` · ${lastChange.updated_by.display_name}` : ''}` : 'No rules yet'}
          status="live"
        />
      </div>

      {/* Fairness Ribbon */}
      <Card title="Algorithm Fairness & Exposure Guardrails" titleIcon={ShieldCheck} className="mb-6">
        {metrics.error ? (
          <ErrorBlock message={metrics.error} onRetry={refresh} title="Could not load fairness metrics" />
        ) : !metrics.data ? (
          <LoadingBlock label="Loading fairness metrics" rows={1} />
        ) : latest.length === 0 ? (
          <p className="text-xs text-[#4A5568]">No fairness measurements have been recorded yet.</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-3 text-xs">
            {latest.map((fm) => {
              const tone = METRIC_TONE[fm.status] ?? METRIC_TONE.ok;
              const Icon = tone.icon;
              const value = metricValue(fm);
              return (
                <div key={fm.id} className="p-3.5 rounded-xl border border-[#E5E1D8] bg-[#FAF8F4]">
                  <span className="text-[11px] text-[#4A5568] block mb-1">{fm.label}</span>
                  <span className="font-semibold text-[#0F1B2D] flex items-center gap-1.5">
                    <Icon size={14} className={tone.cls} />
                    {[value, fm.note].filter(Boolean).join(' · ') || tone.text}
                  </span>
                  <span className="text-[10px] text-[#A0A7B4] block mt-1">
                    {tone.text} · measured {fmtDateTime(fm.measured_at)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Matching Rules Table */}
      <Card
        title="Active Ranking & Recommendation Engines"
        titleIcon={Target}
        action={
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search engine or key..."
              aria-label="Search rules"
              className="h-8 rounded-lg border border-[#E5E1D8] bg-white px-2.5 text-xs w-48 outline-none focus:border-[#B8955A]"
            />
          </div>
        }
      >
        {rules.error ? (
          <ErrorBlock message={rules.error} onRetry={refresh} title="Could not load matching rules" />
        ) : !rules.data ? (
          <LoadingBlock label="Loading matching rules" rows={2} />
        ) : filteredRules.length === 0 ? (
          <EmptyBlock title={searchQuery ? 'No rules match this search' : 'No matching rules yet'} />
        ) : (
          <ResponsiveTable>
            <table className="w-full text-left text-xs">
              <thead className="bg-[#FAF8F4] text-[#4A5568] border-b border-[#E5E1D8]">
                <tr>
                  <th className="py-3 px-4 font-medium">Rule Name & Key</th>
                  <th className="py-3 px-4 font-medium">Surface</th>
                  <th className="py-3 px-4 font-medium">Influence Weight</th>
                  <th className="py-3 px-4 font-medium">Description</th>
                  <th className="py-3 px-4 font-medium">Fairness Audit</th>
                  <th className="py-3 px-4 font-medium">Status</th>
                  <th className="py-3 px-4 font-medium">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E1D8]">
                {filteredRules.map((r) => (
                  <tr key={r.id} onClick={() => setSelectedRule(r)} className="hover:bg-[#FAF8F4]/50 cursor-pointer transition">
                    <td className="py-3 px-4 font-medium text-[#0F1B2D]">
                      <div>{r.name}</div>
                      <span className="font-mono text-[11px] text-[#A0A7B4]">{r.key}</span>
                    </td>
                    <td className="py-3 px-4 text-[#0F1B2D] whitespace-nowrap">{surfaceLabel(r.surface)}</td>
                    <td className="py-3 px-4 font-mono font-bold text-[#B8955A] whitespace-nowrap">{weightText(r)}</td>
                    <td className="py-3 px-4 text-[#4A5568] max-w-sm">{r.description || '—'}</td>
                    <td className="py-3 px-4 text-[#286749] font-medium whitespace-nowrap">{r.fairness_check || '—'}</td>
                    <td className="py-3 px-4 whitespace-nowrap">
                      <span className={`inline-flex items-center gap-1 font-medium ${r.status === 'active' ? 'text-[#286749]' : 'text-[#9A7A45]'}`}>
                        <span className={`h-1.5 w-1.5 rounded-full ${r.status === 'active' ? 'bg-[#2E7D5B]' : 'bg-[#B8955A]'}`} />
                        {RULE_STATUS[r.status] ?? r.status}
                      </span>
                    </td>
                    <td className="py-3 px-4 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        onClick={() => (canManage ? setIsCalibrating(true) : setSelectedRule(r))}
                        className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#B8955A] hover:text-[#8C6B32] transition"
                      >
                        <span>{canManage ? 'Adjust' : 'View'}</span>
                        <ChevronRight size={12} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </ResponsiveTable>
        )}
      </Card>

      {isCalibrating && (
        <CalibrationDrawer
          rules={items}
          onClose={() => setIsCalibrating(false)}
          onSaved={(result) => {
            setIsCalibrating(false);
            toast(`${result.changed} weight${result.changed === 1 ? '' : 's'} recorded`);
            refresh();
          }}
        />
      )}

      {/* Rule details drawer */}
      {selectedRule && !isCalibrating && (
        <DetailDrawer open={!!selectedRule} onClose={() => setSelectedRule(null)} title={`Algorithm Rule: ${selectedRule.key}`}>
          <div className="space-y-4 text-xs">
            <div className="p-3 rounded-xl border border-[#E5E1D8] bg-[#FAF8F4] space-y-1">
              <div className="font-semibold text-sm text-[#0F1B2D]">{selectedRule.name}</div>
              <div className="text-[11px] text-[#4A5568]">
                Surface: <strong>{surfaceLabel(selectedRule.surface)}</strong> • Influence Weight:{' '}
                <strong className="font-mono text-[#B8955A]">{weightText(selectedRule)}</strong> • {RULE_STATUS[selectedRule.status]}
              </div>
            </div>

            <div>
              <span className="text-[#A0A7B4] block text-[11px] mb-1">Rule Logic Description</span>
              <div className="p-3 rounded-lg border border-[#E5E1D8] bg-white text-[#4A5568] leading-relaxed">
                {selectedRule.description || 'No description.'}
              </div>
            </div>

            <div>
              <span className="text-[#A0A7B4] block text-[11px] mb-1">Fairness Check</span>
              <div className="p-3 rounded-lg border border-[#E5E1D8] bg-white">
                <div className="flex items-center gap-1.5 text-[#286749] font-medium">
                  <CheckCircle2 size={13} />
                  <span>{selectedRule.fairness_check || 'None recorded'}</span>
                </div>
                <div className="text-[11px] text-[#A0A7B4] mt-1">Written by staff when the rule was set up or changed.</div>
              </div>
            </div>

            <div>
              <span className="text-[#A0A7B4] block text-[11px] mb-1 flex items-center gap-1">
                <History size={11} /> Change History
              </span>
              <div className="p-3 rounded-lg border border-[#E5E1D8] bg-white space-y-2">
                {ruleDetail.error ? (
                  <p className="text-[#B42318]">{ruleDetail.error}</p>
                ) : !ruleDetail.rule ? (
                  <p className="text-[#A0A7B4]">Loading…</p>
                ) : ruleDetail.rule.history.length === 0 ? (
                  <p className="text-[#A0A7B4]">No recorded changes.</p>
                ) : (
                  ruleDetail.rule.history.map((h) => (
                    <div key={h.id} className="border-b border-[#E5E1D8] pb-1.5 last:border-0 last:pb-0">
                      <div className="flex justify-between gap-2">
                        <span className="font-medium text-[#0F1B2D]">
                          {label(h.action.replace('matching.rule.', ''))}
                        </span>
                        <span className="text-[#A0A7B4] whitespace-nowrap">{fmtDateTime(h.created_at)}</span>
                      </div>
                      <div className="text-[11px] text-[#4A5568]">
                        {h.actor?.display_name ?? 'System'}
                        {h.reason ? ` — ${h.reason}` : ''}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>

            <div className="flex gap-2 pt-2">
              {canManage && (
                <Btn
                  className="flex-1"
                  icon={Sliders}
                  onClick={() => {
                    setSelectedRule(null);
                    setIsCalibrating(true);
                  }}
                >
                  Calibrate Weights
                </Btn>
              )}
              <Btn secondary onClick={() => setSelectedRule(null)} className="w-24">
                Close
              </Btn>
            </div>
          </div>
        </DetailDrawer>
      )}
      <ActionToast />
    </AdminShell>
  );
}

/** Manager only: sliders per rule, one reason, POST /rules/calibrate with the changed ones. */
function CalibrationDrawer({ rules, onClose, onSaved }) {
  const saved = useMemo(() => Object.fromEntries(rules.map((r) => [r.id, Number(r.weight)])), [rules]);
  const [weights, setWeights] = useState(saved);
  const [reason, setReason] = useState('');
  const [errors, setErrors] = useState({});
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);

  const changed = rules.filter((r) => weights[r.id] !== saved[r.id]);

  const submit = async (e) => {
    e?.preventDefault();
    if (!changed.length) {
      setFormError('No weight has changed.');
      return;
    }
    setSaving(true);
    setErrors({});
    setFormError('');
    try {
      const result = await api.admin.matching.calibrate({
        reason,
        rules: changed.map((r) => ({ id: r.id, weight: String(weights[r.id]) })),
      });
      onSaved(result);
    } catch (err) {
      setSaving(false);
      const fields = apiFieldErrors(err);
      setErrors(fields);
      if (!fields.reason) setFormError(err?.message || 'The calibration could not be saved.');
    }
  };

  return (
    <DetailDrawer open onClose={saving ? () => {} : onClose} title="Algorithm Weight Calibration Suite">
      <form onSubmit={submit} className="space-y-5 text-xs">
        <div className="p-3.5 rounded-xl border border-[#B8955A]/50 bg-[#FAF8F4] space-y-1.5">
          <span className="text-[10px] uppercase font-bold tracking-wider text-[#B8955A]">Recorded weights</span>
          <p className="text-[#4A5568] text-xs leading-relaxed">
            Saving records the new weights and your reason in the audit log. The ranking code does not read these rules
            yet, so nothing is re-ranked.
          </p>
        </div>

        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <span className="text-[#0F1B2D] font-semibold text-xs flex items-center gap-1.5">
              <SlidersHorizontal size={13} className="text-[#B8955A]" />
              <span>Individual Surface Weights</span>
            </span>
            <button
              type="button"
              onClick={() => setWeights(saved)}
              className="inline-flex items-center gap-1 text-[11px] text-[#B8955A] hover:underline"
            >
              <RotateCcw size={10} />
              <span>Reset to saved values</span>
            </button>
          </div>

          {rules.map((rule, i) => {
            const currentVal = weights[rule.id];
            return (
              <div key={rule.id} className="p-3 rounded-xl border border-[#E5E1D8] bg-white hover:border-[#B8955A]/50 transition space-y-2">
                <div className="flex items-center justify-between">
                  <div>
                    <div className="font-semibold text-[#0F1B2D] text-xs">{rule.name}</div>
                    <div className="text-[10px] font-mono text-[#A0A7B4]">
                      {rule.key} • {surfaceLabel(rule.surface)} • {rule.kind === 'cap' ? 'cap' : 'weight'}
                    </div>
                  </div>
                  <span className="font-mono font-bold text-sm text-[#B8955A] bg-[#FAF8F4] px-2 py-0.5 rounded border border-[#E5E1D8]">
                    {currentVal}%
                  </span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={currentVal}
                  aria-label={`Weight for ${rule.name}`}
                  onChange={(e) => setWeights((prev) => ({ ...prev, [rule.id]: Number(e.target.value) }))}
                  className="w-full accent-[#B8955A] cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-[#A0A7B4]">
                  <span>0%</span>
                  <span>Saved: {saved[rule.id]}%</span>
                  <span>100%</span>
                </div>
                <FieldError>{errors[`rules.${changed.indexOf(rule)}.weight`] || errors[`rules.${i}.id`]}</FieldError>
              </div>
            );
          })}
        </div>

        <div>
          <label htmlFor="calibration-reason" className="text-[#A0A7B4] block text-[11px] mb-1">
            Reason (recorded in the audit log)
          </label>
          <textarea
            id="calibration-reason"
            rows={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Why are these weights changing? (3–500 characters)"
            aria-invalid={Boolean(errors.reason)}
            className="w-full rounded-lg border border-[#E5E1D8] bg-white p-2.5 text-xs text-[#0F1B2D] outline-none"
          />
          <FieldError>{errors.reason}</FieldError>
        </div>

        {formError && (
          <p role="alert" className="rounded-lg border border-[#F1C6C1] bg-[#FEF3F2] p-2.5 text-xs text-[#B42318]">
            {formError}
          </p>
        )}

        <div className="pt-2 space-y-2">
          <Btn className="w-full" icon={Save} type="submit" disabled={saving}>
            {saving ? 'Saving…' : `Save Calibration${changed.length ? ` (${changed.length} changed)` : ''}`}
          </Btn>
          <Btn className="w-full" secondary type="button" onClick={onClose} disabled={saving}>
            Cancel
          </Btn>
        </div>
      </form>
    </DetailDrawer>
  );
}
